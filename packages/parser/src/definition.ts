/** Reads message parser definitions (spec 07 §1): all those v1 accepts, with every problem and its place. */
import { readXml, writeXml, XmlError, type Range, type XmlElement } from './xml.ts';

export type Item =
  | { kind: 'field'; label: string; length: number; id?: string }
  | { kind: 'const'; label: string; value: string }
  | { kind: 'group'; label: string; items: Item[] }
  /** The attributes are numbers, or references to an id such as `{N}`. */
  | { kind: 'loop'; label: string; from: string; to: string; step: string; items: Item[] }
  | { kind: 'switch'; label: string; on: string; cases: Case[] }
  | { kind: 'partRef'; label: string; partId: string };

export interface Case {
  label: string;
  /** Absent for `else`. */
  when?: string;
  items: Item[];
}

export interface Definition {
  message: Item[];
  parts: ReadonlyMap<string, Item[]>;
}

export interface Problem extends Range {
  /** A definition with only warnings can be used. */
  severity: 'error' | 'warning';
  message: string;
  /** Counted from 1. */
  line: number;
}

interface ElementRule {
  attributes: Record<string, 'required' | 'optional'>;
  children: readonly string[];
}

const EVERYWHERE = ['field', 'const', 'group', 'loop', 'switch', 'partRef'] as const;

/** PRS-002, used for validation and for completion in the editor. */
export const ELEMENTS: Readonly<Record<string, ElementRule>> = {
  parser: { attributes: {}, children: ['parts', 'message'] },
  parts: { attributes: {}, children: ['part'] },
  // `loop` is not in the schema of v1, but v1 accepts it.
  part: { attributes: { id: 'required' }, children: ['field', 'const', 'group', 'loop'] },
  message: { attributes: {}, children: EVERYWHERE },
  field: { attributes: { label: 'required', length: 'required', id: 'optional' }, children: [] },
  const: { attributes: { label: 'required', value: 'required' }, children: [] },
  group: { attributes: { label: 'required' }, children: EVERYWHERE },
  loop: { attributes: { label: 'required', from: 'required', to: 'required', step: 'optional' }, children: EVERYWHERE },
  switch: { attributes: { label: 'required', on: 'required' }, children: ['case', 'else'] },
  case: { attributes: { label: 'required', when: 'required' }, children: EVERYWHERE },
  else: { attributes: { label: 'required' }, children: EVERYWHERE },
  partRef: { attributes: { label: 'required', partId: 'required' }, children: [] },
};

const MAX_INT = 2 ** 31 - 1;

/** A whole number as v1 reads it from a value: spaces and a sign are allowed. */
export function toInteger(text: string): number | undefined {
  const n = Number(text);
  return /^\s*[+-]?\d+\s*$/u.test(text) && n <= MAX_INT && n >= -MAX_INT - 1 ? n : undefined;
}

/** The id in `{id}`. */
export const referencedId = (value: string): string | undefined => (value.length >= 2 && value.startsWith('{') && value.endsWith('}') ? value.slice(1, -1) : undefined);

/** The definition is there unless a problem is an error. */
export function readDefinition(text: string): { definition?: Definition; problems: Problem[] } {
  const problems: Problem[] = [];
  const report = (message: string, { from, to }: Range, severity: Problem['severity'] = 'error'): void => {
    problems.push({ severity, message, from, to, line: text.slice(0, from).split('\n').length });
  };
  let root: XmlElement;
  try {
    ({ root } = readXml(text));
  } catch (e) {
    if (!(e instanceof XmlError)) throw e;
    report(e.message, e.range);
    return { problems };
  }

  const parts = new Map<string, Item[]>();
  const partElements = new Map<string, XmlElement>();
  const partRefs: { partId: string; inPart: string | undefined; range: Range }[] = [];
  const ids = new Set<string>();
  const references: { id: string; range: Range }[] = [];
  let currentPart: string | undefined;

  const attributeRange = (e: XmlElement, name: string): Range => e.attributes.find((a) => a.name === name) ?? e.nameRange;

  /** Checks the element itself and returns its attributes. */
  function check(e: XmlElement, rule: ElementRule): Record<string, string> {
    const values: Record<string, string> = {};
    for (const a of e.attributes) {
      if (a.name in rule.attributes) values[a.name] = a.value;
      else if (!/^(?:xmlns|xsi:.*|xmlns:.*)$/u.test(a.name)) report(`<${e.name}> has no attribute '${a.name}'`, a);
    }
    for (const [name, use] of Object.entries(rule.attributes)) {
      if (use === 'required' && !(name in values)) report(`<${e.name}> needs the attribute '${name}'`, e.nameRange);
    }
    return values;
  }

  /** The child elements that are allowed there. */
  function childrenOf(e: XmlElement, rule: ElementRule): XmlElement[] {
    const allowed: XmlElement[] = [];
    for (const child of e.children) {
      if (child.type === 'text') report('Text is not allowed here', child);
      if (child.type !== 'element') continue;
      if (rule.children.includes(child.name)) allowed.push(child);
      else if (rule.children.length === 0) report(`<${e.name}> cannot contain other elements`, child.nameRange);
      else report(`<${child.name}> is not allowed in <${e.name}>. Expected: ${rule.children.join(', ')}`, child.nameRange);
    }
    return allowed;
  }

  /** A value that may refer to an id. */
  const reference = (e: XmlElement, name: string, value: string): string => {
    const id = referencedId(value);
    if (id !== undefined) references.push({ id, range: attributeRange(e, name) });
    return value;
  };
  const number = (e: XmlElement, name: string, value: string): string => {
    if (referencedId(value) === undefined && toInteger(value) === undefined) report(`'${name}' must be a whole number, or an id such as {N}`, attributeRange(e, name));
    return reference(e, name, value);
  };

  function items(parent: XmlElement, rule: ElementRule): Item[] {
    return childrenOf(parent, rule).map((e) => item(e));
  }

  function item(e: XmlElement): Item {
    const rule = ELEMENTS[e.name] ?? { attributes: {}, children: [] };
    const a = check(e, rule);
    const label = a['label'] ?? '';
    switch (e.name) {
      case 'field': {
        childrenOf(e, rule);
        const length = a['length'] === undefined ? 0 : readLength(a['length']);
        if (length === undefined) report("'length' must be a whole number", attributeRange(e, 'length'));
        else if (length === 0 && a['length'] !== undefined) report('A field of length 0 is always empty', attributeRange(e, 'length'), 'warning');
        const id = a['id'];
        if (!id || id === '*') return { kind: 'field', label, length: length ?? 0 };
        ids.add(id);
        return { kind: 'field', label, length: length ?? 0, id };
      }
      case 'const':
        childrenOf(e, rule);
        return { kind: 'const', label, value: a['value'] ?? '' };
      case 'loop': {
        const [from, to, step] = [a['from'], a['to'], a['step'] ?? '1'].map((v, i) => (v === undefined ? '' : number(e, ['from', 'to', 'step'][i] ?? '', v)));
        return { kind: 'loop', label, from: from ?? '', to: to ?? '', step: step ?? '', items: items(e, rule) };
      }
      case 'switch':
        return { kind: 'switch', label, on: reference(e, 'on', a['on'] ?? ''), cases: cases(e, rule) };
      case 'partRef':
        childrenOf(e, rule);
        if (a['partId'] !== undefined) partRefs.push({ partId: a['partId'], inPart: currentPart, range: attributeRange(e, 'partId') });
        return { kind: 'partRef', label, partId: a['partId'] ?? '' };
      default:
        return { kind: 'group', label, items: items(e, rule) };
    }
  }

  function cases(parent: XmlElement, parentRule: ElementRule): Case[] {
    const seen = new Set<string | undefined>();
    return childrenOf(parent, parentRule).map((e) => {
      const rule = ELEMENTS[e.name] ?? parentRule;
      const a = check(e, rule);
      const when = e.name === 'else' ? undefined : (a['when'] ?? '');
      if (seen.has(when)) report(when === undefined ? 'A switch can have only one <else>' : `There is already a case for '${when}'`, when === undefined ? e.nameRange : attributeRange(e, 'when'));
      seen.add(when);
      const label = a['label'] ?? '';
      if (when !== undefined) reference(e, 'when', when);
      return { label, ...(when === undefined ? {} : { when }), items: items(e, rule) };
    });
  }

  const once = (name: string): XmlElement | undefined => {
    const [first, second] = topLevel.filter((e) => e.name === name);
    if (second) report(`There can be only one <${name}>`, second.nameRange);
    return first;
  };

  const rootRule = ELEMENTS['parser'] ?? { attributes: {}, children: [] };
  // v1 never looked at this name.
  if (root.name !== 'parser') report(`The top element should be <parser>, not <${root.name}>`, root.nameRange, 'warning');
  check(root, rootRule);
  const topLevel = childrenOf(root, rootRule);
  const partsElement = once('parts');
  const messageElement = once('message');
  if (partsElement) {
    const rule = ELEMENTS['parts'] ?? rootRule;
    check(partsElement, rule);
    for (const e of childrenOf(partsElement, rule)) {
      const partRule = ELEMENTS['part'] ?? rule;
      const id = check(e, partRule)['id'];
      if (id !== undefined && parts.has(id)) report(`There is already a part '${id}'`, attributeRange(e, 'id'));
      currentPart = id;
      const content = items(e, partRule);
      currentPart = undefined;
      if (id !== undefined && !parts.has(id)) {
        parts.set(id, content);
        partElements.set(id, e);
      }
    }
  }
  let message: Item[] = [];
  if (messageElement) {
    const rule = ELEMENTS['message'] ?? rootRule;
    check(messageElement, rule);
    message = items(messageElement, rule);
  } else {
    report('There is no <message>: nothing will be parsed', root.nameRange, 'warning');
  }

  // PRS-015
  for (const { partId, range } of partRefs) if (!parts.has(partId)) report(`Invalid partRef: unknown part id '${partId}'`, range);
  const uses = new Map<string, string[]>();
  for (const { inPart, partId } of partRefs) if (inPart !== undefined) uses.set(inPart, [...(uses.get(inPart) ?? []), partId]);
  for (const [id, e] of partElements) {
    // v1 never came back from a part that contains itself.
    const reached = new Set(uses.get(id));
    for (const part of reached) for (const next of uses.get(part) ?? []) reached.add(next); // also visits what is added here
    if (reached.has(id)) report(`Part '${id}' contains itself`, attributeRange(e, 'id'));
  }
  for (const { id, range } of references) if (!ids.has(id)) report(`No field has the id '${id}'`, range, 'warning');

  problems.sort((a, b) => a.from - b.from);
  return problems.some((p) => p.severity === 'error') ? { problems } : { definition: { message, parts }, problems };
}

/** v1 also takes hexadecimal numbers here. */
function readLength(text: string): number | undefined {
  const hex = /^(?:0x|#|&h)([\da-f]{1,7})$/iu.exec(text.trim())?.[1];
  const n = hex ? Number.parseInt(hex, 16) : toInteger(text);
  return n === undefined || n < 0 ? undefined : n;
}

/** The same definition, neatly indented (PRS-032). Comments stay. Throws XmlError. */
export function formatDefinition(text: string): string {
  // The files of v1 have no XML declaration, and v1 does not accept one.
  return writeXml(readXml(text).nodes.filter((n) => n.type !== 'instruction' || !/^xml\s/u.test(n.value)));
}
