/** Splits the text of a message according to a definition (spec 07 §2). Gives the same tree as v1. */
import { referencedId, toInteger, type Definition, type Item } from './definition.ts';

export interface ResultNode {
  kind: 'field' | 'const' | 'group' | 'loop' | 'switch';
  label: string;
  /** Id of a field that has one. */
  id?: string;
  /** Position in the text, from 0. Absent when it was not reached. */
  start?: number;
  length?: number;
  /** Text of a field; for a switch and its case, what is compared, as it is in the definition. */
  value?: string;
  /** Why the parsing stopped here. */
  error?: string;
  children: ResultNode[];
}

export interface ParseResult {
  nodes: ResultNode[];
  /** Why the parsing stopped early. */
  error?: string;
  /** What is left after the last field (PRS-016). */
  unparsed?: string;
}

/** Iterations shown without values after an error; v1 showed all of them. */
const MAX_EMPTY_ITERATIONS = 1000;
const MAX_NODES = 500_000;
const MAX_DEPTH = 1000;

/** The definition asks for more than can be shown: ends everything. */
class TooLarge extends Error {}

export function parseMessage(definition: Definition, text: string): ParseResult {
  const values = new Map<string, string>();
  let at = 0;
  let count = 0;
  let error: string | undefined;

  const stop = (node: ResultNode, message: string): void => {
    node.error = message;
    error = message;
  };

  /** False when the text ends first (PRS-011). */
  function read(node: ResultNode, length: number): boolean {
    node.start = at;
    const missing = at + length - text.length;
    node.value = text.slice(at, at + length);
    at += node.value.length;
    if (missing > 0) stop(node, `End of message reached! Missing ${missing} char(s)!`);
    return missing <= 0;
  }

  const resolve = (value: string): { value: string } | { problem: string } => {
    const id = referencedId(value);
    if (id === undefined) return { value };
    const found = values.get(id);
    return found === undefined ? { problem: `no field with the id '${id}' was read before` } : { value: found };
  };

  /** Adds the nodes for the items. After an error they stay without values, so the whole structure still shows. */
  function add(items: readonly Item[], parent: ResultNode[], depth: number): void {
    if (depth > MAX_DEPTH) throw new TooLarge('The definition is nested too deeply');
    for (const item of items) {
      const node: ResultNode = { kind: item.kind === 'partRef' ? 'group' : item.kind, label: item.label, children: [] };
      append(parent, node);
      switch (item.kind) {
        case 'field':
          node.length = item.length;
          if (item.id !== undefined) node.id = item.id;
          if (error === undefined && read(node, item.length) && item.id !== undefined) values.set(item.id, node.value ?? '');
          break;
        case 'const':
          node.length = item.value.length;
          if (error === undefined && read(node, item.value.length) && node.value !== item.value) stop(node, `Invalid constant check: expected '${item.value}'`);
          break;
        case 'group':
          add(item.items, node.children, depth + 1);
          break;
        case 'partRef':
          add(definition.parts.get(item.partId) ?? [], node.children, depth + 1);
          break;
        case 'loop':
          if (error === undefined) loop(item, node, depth);
          break;
        case 'switch':
          node.value = item.on;
          if (error === undefined) choose(item, node, depth);
          break;
      }
    }
  }

  function append(parent: ResultNode[], node: ResultNode): void {
    if (++count > MAX_NODES) throw new TooLarge(`Stopped after ${MAX_NODES.toLocaleString('en')} fields`);
    parent.push(node);
  }

  function loop(item: Extract<Item, { kind: 'loop' }>, node: ResultNode, depth: number): void {
    const bounds: number[] = [];
    for (const [name, raw] of [['from', item.from], ['to', item.to], ['step', item.step]] as const) {
      const found = resolve(raw);
      if ('problem' in found) return stop(node, `Invalid loop: ${name} is ${raw}, but ${found.problem}`);
      const n = toInteger(found.value);
      if (n === undefined) return stop(node, `Invalid loop: ${name} is '${found.value}', which is not a whole number`);
      bounds.push(n);
    }
    const [from = 0, to = 0, step = 1] = bounds;
    if (step === 0) return stop(node, 'Invalid loop: step cannot be 0');
    if (step > 0 ? to < from : to > from) return stop(node, `Invalid loop: it cannot go from ${from} to ${to} with step ${step}`);
    let empty = 0;
    for (let index = from; step > 0 ? index <= to : index >= to; index += step) {
      if (error !== undefined && ++empty > MAX_EMPTY_ITERATIONS) break;
      const iteration: ResultNode = { kind: 'group', label: String(index), children: [] };
      append(node.children, iteration);
      add(item.items, iteration.children, depth + 2);
    }
  }

  function choose(item: Extract<Item, { kind: 'switch' }>, node: ResultNode, depth: number): void {
    const on = resolve(item.on);
    if ('problem' in on) return stop(node, `Invalid switch: on is ${item.on}, but ${on.problem}`);
    let chosen = undefined;
    for (const c of item.cases) {
      if (c.when === undefined) continue;
      const when = resolve(c.when);
      if ('problem' in when) return stop(node, `Invalid switch: a case is for ${c.when}, but ${when.problem}`);
      if (when.value === on.value) {
        chosen = c;
        break;
      }
    }
    chosen ??= item.cases.find((c) => c.when === undefined);
    if (!chosen) return stop(node, `Invalid switch: case not found for '${on.value}' and else not defined`);
    const group: ResultNode = { kind: 'group', label: chosen.label, ...(chosen.when === undefined ? {} : { value: chosen.when }), children: [] };
    append(node.children, group);
    add(chosen.items, group.children, depth + 2);
  }

  const nodes: ResultNode[] = [];
  try {
    add(definition.message, nodes, 0);
  } catch (e) {
    if (!(e instanceof TooLarge)) throw e;
    return { nodes, error: e.message };
  }
  if (error !== undefined) return { nodes, error };
  return at < text.length ? { nodes, unparsed: text.slice(at) } : { nodes };
}
