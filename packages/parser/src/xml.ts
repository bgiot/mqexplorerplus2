/**
 * A small XML reader that keeps positions, so a problem in a definition can be shown where it is, and comments, so
 * saving does not lose them. No DTDs and no external entities. Line breaks and tabs in attribute values stay as they
 * are, as in v1.
 */

/** A part of the text, as offsets. */
export interface Range {
  from: number;
  to: number;
}

export interface XmlAttribute extends Range {
  name: string;
  value: string;
}

export interface XmlElement extends Range {
  type: 'element';
  name: string;
  /** The name in the start tag. */
  nameRange: Range;
  attributes: XmlAttribute[];
  children: XmlNode[];
}

export type XmlNode = XmlElement | ({ type: 'text' | 'comment' | 'instruction'; value: string } & Range);

export class XmlError extends Error {
  constructor(
    message: string,
    readonly range: Range,
  ) {
    super(message);
    this.name = 'XmlError';
  }
}

const NAME = /[\p{L}_:][\p{L}\p{N}_:.\-·]*/uy;
const SPACE = /\s*/uy;
const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const MAX_DEPTH = 200;

/** The nodes on the top level: one element, with only comments and instructions around it. */
export function readXml(text: string): { root: XmlElement; nodes: XmlNode[] } {
  let at = text.startsWith('\uFEFF') ? 1 : 0;

  const fail = (message: string, from: number, to = from + 1): never => {
    throw new XmlError(message, { from: Math.min(from, text.length), to: Math.min(to, text.length) });
  };
  const match = (pattern: RegExp): string => {
    pattern.lastIndex = at;
    const found = pattern.exec(text)?.[0] ?? '';
    at += found.length;
    return found;
  };
  const upTo = (end: string, what: string, from: number): string => {
    const stop = text.indexOf(end, at);
    if (stop < 0) return fail(`This ${what} is not closed`, from, text.length);
    const value = text.slice(at, stop);
    at = stop + end.length;
    return value;
  };
  const decode = (raw: string, from: number): string =>
    raw.replace(/&([^;&\s]*);?/gu, (all: string, name: string, offset: number) => {
      const code = /^#(?:x([\da-f]+)|(\d+))$/iu.exec(name);
      const point = code ? Number.parseInt(code[1] ?? code[2] ?? '', code[1] ? 16 : 10) : undefined;
      const value = point === undefined ? ENTITIES[name] : point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : undefined;
      if (!all.endsWith(';') || value === undefined) return fail(`'${all}' is not a valid entity. Write & as &amp;`, from + offset, from + offset + all.length);
      return value;
    });

  function attributes(tagStart: number): XmlAttribute[] {
    const list: XmlAttribute[] = [];
    for (;;) {
      const space = match(SPACE);
      if (at >= text.length) fail('This tag is not closed', tagStart, text.length);
      if (text[at] === '>' || text[at] === '/') return list;
      const from = at;
      const name = match(NAME);
      if (name === '') fail(`Unexpected '${text[at]}' in a tag`, at);
      if (space === '') fail('A space is missing before this attribute', from, at);
      match(SPACE);
      if (text[at] !== '=') fail(`Attribute '${name}' has no value`, from, at);
      at++;
      match(SPACE);
      const quote = text[at];
      if (quote !== '"' && quote !== "'") return fail(`The value of '${name}' must be between quotes`, from, at + 1);
      const start = ++at;
      const raw = upTo(quote, 'attribute value', from);
      if (raw.includes('<')) fail("Write < as &lt; in an attribute value, or close the quotes", from, start + raw.indexOf('<') + 1);
      if (list.some((a) => a.name === name)) fail(`Attribute '${name}' is there twice`, from, at);
      list.push({ name, value: decode(raw, start), from, to: at });
    }
  }

  function element(depth: number): XmlElement {
    const from = at++;
    const nameRange = { from: at, to: at };
    const name = match(NAME);
    nameRange.to = at;
    if (name === '') fail('Expected the name of an element after <', from);
    if (depth > MAX_DEPTH) fail('The elements are nested too deeply', from, at);
    const e: XmlElement = { type: 'element', name, nameRange, attributes: attributes(from), children: [], from, to: at };
    if (text[at] === '/') {
      if (text[at + 1] !== '>') fail('Expected > after /', at);
      at += 2;
    } else {
      at++;
      e.children = nodes(depth + 1);
      if (at >= text.length) fail(`Element <${name}> is not closed`, from, nameRange.to);
      const close = at;
      at += 2;
      const closing = match(NAME);
      match(SPACE);
      if (closing !== name) fail(`Expected </${name}> here`, close, at);
      if (text[at] !== '>') fail('This tag is not closed', close, at);
      at++;
    }
    e.to = at;
    return e;
  }

  /** Up to the closing tag of the parent, or the end. */
  function nodes(depth: number): XmlNode[] {
    const list: XmlNode[] = [];
    while (at < text.length && !text.startsWith('</', at)) {
      const from = at;
      if (text.startsWith('<!--', at)) {
        at += 4;
        const value = upTo('-->', 'comment', from);
        list.push({ type: 'comment', value, from, to: at });
      } else if (text.startsWith('<?', at)) {
        at += 2;
        const value = upTo('?>', 'instruction', from);
        list.push({ type: 'instruction', value, from, to: at });
      } else if (text.startsWith('<![CDATA[', at)) {
        at += 9;
        const value = upTo(']]>', 'CDATA section', from);
        list.push({ type: 'text', value, from, to: at });
      } else if (text.startsWith('<!', at)) {
        fail('DOCTYPE and other declarations are not supported', from, from + 2);
      } else if (text[at] === '<') {
        list.push(element(depth));
      } else {
        const next = text.indexOf('<', at);
        at = next < 0 ? text.length : next;
        const value = decode(text.slice(from, at), from);
        if (value.trim() !== '') {
          const raw = text.slice(from, at);
          list.push({ type: 'text', value, from: from + raw.length - raw.trimStart().length, to: from + raw.trimEnd().length });
        }
      }
    }
    return list;
  }

  const top = nodes(0);
  if (at < text.length) fail('This closing tag has no start tag', at, text.length);
  const elements = top.filter((n) => n.type === 'element');
  const stray = top.find((n) => n.type === 'text') ?? elements[1];
  if (stray) fail('Only one element is allowed at the top', stray.from, stray.to);
  const [root] = elements;
  if (!root) return fail('There is no XML here', 0, text.length);
  return { root, nodes: top };
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\t': '&#9;', '\n': '&#10;', '\r': '&#13;' };

/** Indented with 3 spaces, like the files of v1 (PRS-032). */
export function writeXml(nodes: readonly XmlNode[]): string {
  const lines: string[] = [];
  const write = (node: XmlNode, indent: string): void => {
    if (node.type === 'element') {
      const attributes = node.attributes.map((a) => ` ${a.name}="${a.value.replaceAll(/[&<>"\t\n\r]/gu, (c) => ESCAPES[c] ?? c)}"`).join('');
      if (node.children.length === 0) {
        lines.push(`${indent}<${node.name}${attributes} />`);
        return;
      }
      lines.push(`${indent}<${node.name}${attributes}>`);
      for (const child of node.children) write(child, `${indent}   `);
      lines.push(`${indent}</${node.name}>`);
    } else if (node.type === 'comment') lines.push(`${indent}<!--${node.value}-->`);
    else if (node.type === 'instruction') lines.push(`${indent}<?${node.value}?>`);
    else lines.push(indent + node.value.trim().replaceAll(/[&<>]/gu, (c) => ESCAPES[c] ?? c));
  };
  for (const node of nodes) write(node, '');
  return `${lines.join('\n')}\n`;
}
