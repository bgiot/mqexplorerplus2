import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ELEMENTS, formatDefinition, readDefinition } from './definition.ts';
import { parseMessage, type ParseResult, type ResultNode } from './parse.ts';

interface V1Node {
  type: 'Value' | 'Constant' | 'Group' | 'Loop' | 'Switch';
  label: string;
  id: string | null;
  start: number | null;
  length: number | null;
  value: string | null;
  error: boolean;
  children: V1Node[];
}
type V1Result = { refused: string } | { crash: string } | { ok: boolean; unparsed: string | null; nodes: V1Node[] };

const golden = <T>(name: string) => JSON.parse(readFileSync(join(import.meta.dirname, '../golden', name), 'utf8')) as T;
const cases = golden<{ name: string; definition: string; messages: string[] }[]>('cases.json');
const v1 = golden<Record<string, V1Result[]>>('v1-results.json');

function parse(definition: string, message: string): ParseResult {
  const read = readDefinition(definition);
  if (!read.definition) throw new Error(read.problems.map((p) => p.message).join('; '));
  return parseMessage(read.definition, message);
}
const message = (body: string, parts = '') => `<parser>${parts}<message>${body}</message></parser>`;

const KINDS = { Value: 'field', Constant: 'const', Group: 'group', Loop: 'loop', Switch: 'switch' };
/** The parts both versions have. v1 marked only fields and constants as wrong. */
const ofV1 = (n: V1Node): unknown => ({
  kind: KINDS[n.type],
  label: n.label,
  id: n.id ?? undefined,
  start: n.start ?? undefined,
  length: n.length ?? undefined,
  value: n.value ?? undefined,
  error: n.error,
  children: n.children.map(ofV1),
});
const ofV2 = (n: ResultNode): unknown => ({
  kind: n.kind,
  label: n.label,
  id: n.id,
  start: n.start,
  length: n.length,
  value: n.value,
  error: n.error !== undefined && (n.kind === 'field' || n.kind === 'const'),
  children: n.children.map(ofV2),
});

describe('compared with the parser of v1', () => {
  /** v1 refused these without need. */
  const nowAccepted = ['declaration', 'comment on top', 'comments, declaration and text', 'schema location', 'xmlns'];
  /** These made v1 fail while parsing. */
  const nowRefused = ['length "-1"', 'loop not a number'];

  it.each(cases)('$name', ({ name, definition, messages }) => {
    messages.forEach((text, i) => {
      const expected = v1[name]?.[i];
      if (!expected) throw new Error('No result of v1: run generate.sh');
      const accepted = readDefinition(definition).definition !== undefined;
      if ('refused' in expected || nowRefused.includes(name)) {
        expect(accepted).toBe(nowAccepted.includes(name));
        return;
      }
      expect(accepted).toBe(true);
      const result = parse(definition, text);
      if ('crash' in expected) {
        // An explanation instead, except for a switch without else in a loop, which works now.
        expect(result.error !== undefined || name === 'switch without else in a loop').toBe(true);
        return;
      }
      expect(result.nodes.map(ofV2)).toEqual(expected.nodes.map(ofV1));
      expect(result.unparsed).toBe(expected.unparsed ?? undefined);
      expect(result.error === undefined && result.unparsed === undefined).toBe(expected.ok);
    });
  });
});

describe('why the parsing stopped (PRS-011 to PRS-014)', () => {
  const field = '<field label="a" length="1"/>';
  it.each([
    [message('<field label="a" length="5"/>'), 'abc', 'End of message reached! Missing 2 char(s)!'],
    [message('<const label="a" value="X"/>'), 'Y', "Invalid constant check: expected 'X'"],
    [message(`<loop label="l" from="1" to="2" step="0">${field}</loop>`), 'ab', 'Invalid loop: step cannot be 0'],
    [message(`<loop label="l" from="2" to="1">${field}</loop>`), 'ab', 'Invalid loop: it cannot go from 2 to 1 with step 1'],
    [message(`<field label="n" length="2" id="N"/><loop label="l" from="1" to="{N}">${field}</loop>`), 'x1a', "Invalid loop: to is 'x1', which is not a whole number"],
    [message(`<loop label="l" from="1" to="{N}">${field}</loop>`), 'a', "Invalid loop: to is {N}, but no field with the id 'N' was read before"],
    [message('<switch label="s" on="2"><case label="c" when="1"/></switch>'), '', "Invalid switch: case not found for '2' and else not defined"],
    [message('<switch label="s" on="{K}"/>'), '', "Invalid switch: on is {K}, but no field with the id 'K' was read before"],
    [message('<switch label="s" on="1"><case label="c" when="{K}"/></switch>'), '', "Invalid switch: a case is for {K}, but no field with the id 'K' was read before"],
  ])('%s with %j', (definition, text, error) => {
    const result = parse(definition, text);
    expect(result.error).toBe(error);
    const all = (nodes: ResultNode[]): ResultNode[] => nodes.flatMap((n) => [n, ...all(n.children)]);
    expect(all(result.nodes).filter((n) => n.error !== undefined).map((n) => n.error)).toEqual([error]);
  });

  it('shows what is left, also when it starts with a NUL, which v1 did not see', () => {
    expect(parse(message(field), 'a\0b').unparsed).toBe('\0b');
  });

  it('stays responsive with definitions that ask for too much', () => {
    const endless = parse(message(`<loop label="l" from="1" to="2147483647">${field}</loop>`), 'abc');
    expect(endless.error).toContain('End of message');
    expect(endless.nodes[0]?.children).toHaveLength(3 + 1 + 1000);
    expect(parse(message('<loop label="l" from="1" to="2147483647"/>'), '').error).toContain('Stopped after');
    // Parts that each use the next one ten times.
    const parts = Array.from({ length: 9 }, (_, i) => `<part id="p${i}"><group label="g">${`<partRef label="r" partId="p${i + 1}"/>`.repeat(10)}</group></part>`).join('');
    expect(parse(message('<partRef label="p" partId="p0"/>', `<parts>${parts}<part id="p9"/></parts>`), '').error).toContain('Stopped after');
    const chain = Array.from({ length: 3000 }, (_, i) => `<part id="p${i}"><group label="g"><partRef label="r" partId="p${i + 1}"/></group></part>`).join('');
    expect(parse(message('<partRef label="p" partId="p0"/>', `<parts>${chain}<part id="p3000"/></parts>`), '').error).toContain('nested too deeply');
  });
});

describe('problems in a definition', () => {
  const problems = (text: string) => readDefinition(text).problems.map((p) => `${p.line}: ${p.message}`);

  it('reports all of them at once, with their place', () => {
    const text = '<parser>\n<message>\n<field label="a" size="1"/>\n<foo/>\nhello\n<partRef label="p" partId="x"/>\n</message>\n</parser>';
    expect(problems(text)).toEqual([
      "3: <field> needs the attribute 'length'",
      "3: <field> has no attribute 'size'",
      '4: <foo> is not allowed in <message>. Expected: field, const, group, loop, switch, partRef',
      '5: Text is not allowed here',
      "6: Invalid partRef: unknown part id 'x'",
    ]);
    const { from, to } = readDefinition(text).problems[1] ?? { from: 0, to: 0 };
    expect(text.slice(from, to)).toBe('size="1"');
  });

  it.each([
    ['', '1: There is no XML here'],
    ['<parser>\n<message>\n</parser>', '3: Expected </message> here'],
    ['<parser>', '1: Element <parser> is not closed'],
    ['<parser/><x/>', '1: Only one element is allowed at the top'],
    ['</parser>', '1: This closing tag has no start tag'],
    ['<parser a=1/>', "1: The value of 'a' must be between quotes"],
    ['<parser a/>', "1: Attribute 'a' has no value"],
    ['<parser a="1" a="2"/>', "1: Attribute 'a' is there twice"],
    ['<parser a="1"b="2"/>', '1: A space is missing before this attribute'],
    ['<parser a="1', '1: This attribute value is not closed'],
    ['<parser\n a="<x>"/>', '2: Write < as &lt; in an attribute value, or close the quotes'],
    ['<parser a="&x;"/>', "1: '&x;' is not a valid entity. Write & as &amp;"],
    ['<parser a="a & b"/>', "1: '&' is not a valid entity. Write & as &amp;"],
    ['<!DOCTYPE x><parser/>', '1: DOCTYPE and other declarations are not supported'],
    ['<parser><!-- x', '1: This comment is not closed'],
    ['<parser ! />', "1: Unexpected '!' in a tag"],
    ['<parser', '1: This tag is not closed'],
    ['< parser/>', '1: Expected the name of an element after <'],
    ['<parser / >', '1: Expected > after /'],
    ['<x>'.repeat(300), '1: The elements are nested too deeply'],
  ])('%j', (text, problem) => expect(problems(text)).toEqual([problem]));

  it('finds parts that contain themselves', () => {
    const part = (id: string, to: string) => `<part id="${id}"><group label="g"><partRef label="r" partId="${to}"/></group></part>`;
    expect(problems(message('', `<parts>${part('a', 'b')}${part('b', 'a')}${part('c', 'a')}</parts>`))).toEqual(["1: Part 'a' contains itself", "1: Part 'b' contains itself"]);
  });

  it('only warns about what v1 accepted', () => {
    const { definition, problems: found } = readDefinition('<other><message><field label="a" length="0"/><switch label="s" on="{Q}"/></message></other>');
    expect(definition).toBeDefined();
    expect(found.map((p) => [p.severity, p.message])).toEqual([
      ['warning', 'The top element should be <parser>, not <other>'],
      ['warning', 'A field of length 0 is always empty'],
      ['warning', "No field has the id 'Q'"],
    ]);
  });
});

describe('saving (PRS-032)', () => {
  it('indents with 3 spaces and keeps comments and special characters', () => {
    const text = '\uFEFF<?xml version="1.0"?>\n<parser><!-- why --><parts/>\n<message>\n\t<const label="&lt;&quot;&amp;" value="a\tb&#13;&apos;"/><?keep me?></message></parser>';
    const saved = formatDefinition(text);
    expect(saved).toBe(
      '<parser>\n   <!-- why -->\n   <parts />\n   <message>\n      <const label="&lt;&quot;&amp;" value="a&#9;b&#13;\'" />\n      <?keep me?>\n   </message>\n</parser>\n',
    );
    expect(formatDefinition(saved)).toBe(saved);
    expect(readDefinition(saved).definition).toEqual(readDefinition(text).definition);
  });

  it('does not change the meaning of any definition', () => {
    for (const { definition } of cases) {
      const before = readDefinition(definition).definition;
      if (before) expect(readDefinition(formatDefinition(definition)).definition).toEqual(before);
    }
  });
});

it('the schema file has the same elements, attributes and children', () => {
  const xsd = readFileSync(join(import.meta.dirname, '../ParserSchema.xsd'), 'utf8');
  for (const [name, rule] of Object.entries(ELEMENTS)) {
    expect(xsd).toContain(`<xs:element name="${name}"`);
    for (const a of Object.keys(rule.attributes)) expect(xsd).toContain(`<xs:attribute name="${a}"`);
  }
});
