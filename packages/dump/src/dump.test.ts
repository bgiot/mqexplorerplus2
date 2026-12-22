import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EBCDIC_CCSIDS } from '@mqx/codepages';
import type { MessageDescriptor, RawMessage } from '@mqx/mq-core';
import { asciiIdToEbcdic, ebcdicIdToAscii } from './ids.ts';
import { DumpReader, type DumpReadOptions } from './reader.ts';
import { dumpHeader, writeDumpMessage, type DumpWriteOptions } from './writer.ts';

const golden = join(import.meta.dirname, '../golden');
const file = (path: string) => readFileSync(join(golden, path), 'latin1');

/** What was given to the v1 writer. */
const messages: RawMessage[] = (JSON.parse(file('messages.json')) as { md: Record<string, number | string>; body: string }[]).map(({ md, body }) => ({
  md: Object.fromEntries(Object.entries(md).map(([k, v]) => [k, typeof v === 'string' ? new Uint8Array(Buffer.from(v, 'hex')) : v])) as MessageDescriptor,
  body: new Uint8Array(Buffer.from(body, 'hex')),
}));

function write(list: readonly RawMessage[], options: Partial<DumpWriteOptions> = {}): string {
  let out = '';
  const all = { messageIndex: false, descriptor: true, asciiColumn: false, asciiFile: false, dataWidth: 25, ...options };
  list.forEach((m, i) => writeDumpMessage(m, i + 1, all, (text) => (out += text)));
  return out;
}

function read(text: string, options?: DumpReadOptions, size = text.length): RawMessage[] {
  const reader = new DumpReader(options);
  const found: RawMessage[] = [];
  for (let at = 0; at < text.length; at += size) found.push(...reader.push(text.slice(at, at + size)));
  return [...found, ...reader.end()];
}

const text = (bytes: Uint8Array | undefined) => Buffer.from(bytes ?? []).toString('latin1');
/** A field of NULs only is written without a value, and then has its default. */
const comparable = (list: readonly RawMessage[]) =>
  list.map(({ md, body }) => {
    const fields = Object.entries(md).map(([k, v]) => [k, typeof v === 'number' ? v : text(v).replace(/\0+$/u, '')] as const);
    return { body: text(body), ...Object.fromEntries(fields.filter(([, v]) => v !== '')) };
  });

describe('files of v1 (DMP-060)', () => {
  const files = readdirSync(join(golden, 'v1')).filter((f) => f.startsWith('options-'));

  it('has every combination of options', () => expect(files).toHaveLength(24));

  it.each(files)('writes the same bytes: %s', (name) => {
    const on = (letter: string) => (/-(\w*)/u.exec(name)?.[1] ?? '').includes(letter);
    const mine = write(messages, {
      messageIndex: on('i'),
      descriptor: on('d'),
      asciiColumn: on('c'),
      asciiFile: on('a'),
      convertId: on('e') ? ebcdicIdToAscii(500) : undefined,
    });
    // Without descriptors v1 leaves out the N lines, and cannot read its own file.
    expect(on('d') ? mine : mine.replaceAll(/^N\n/gmu, '')).toBe(file(`v1/${name}`));
  });

  it.each(files.filter((f) => /-i?d[ca]*\./u.test(f)))('reads %s', (name) => {
    expect(comparable(read(file(`v1/${name}`)))).toEqual(comparable(messages));
  });

  it('refuses its files without descriptors: nothing tells where a message starts', () => {
    expect(() => read(file('v1/options-.qdump'))).toThrow('Expected message attribute at line 1');
  });

  it('writes the same header, apart from the product and the date', () => {
    const [first, ...others] = file('v1/header.qdump').split('\n').slice(0, 4);
    const [mine, ...rest] = dumpHeader('QM1', 'MQX.TMP.DUMP', new Date(0)).split('\n').slice(0, 4);
    expect(rest).toEqual(others);
    expect(first).toMatch(/^\* QLOAD .*Created:/u);
    expect(mine).toBe('* QLOAD (MQ Explorer Plus 2) Created:1970-01-01T00:00:00.000Z');
    expect(read(file('v1/header.qdump'))).toHaveLength(messages.length);
  });
});

describe('files of dmpmqmsg (DMP-060)', () => {
  const rfh2 = '524648200200000048000000220200' + '00B80400004D5153545220202000000000B8040000' + '20000000';
  const bodies = [
    'Hello world, plain text that is longer than fifty characters to see the wrapping.',
    'say "hi" ~ tilde\0\x01\xff end',
    '',
    'line one\nline two\r\n  three \n',
    'caf\xe9 \xa9',
    `${Buffer.from(rfh2, 'hex').toString('latin1')}<usr><colour>blue</colour></usr>with property`,
  ];

  it.each(readdirSync(join(golden, 'dmpmqmsg')))('reads %s', (name) => {
    const found = read(file(`dmpmqmsg/${name}`));
    expect(found.map((m) => text(m.body))).toEqual(bodies);
    if (name === 'no-mqmd.qdump') {
      expect(found.every((m) => Object.keys(m.md).length === 0)).toBe(true);
      return;
    }
    expect(found.map((m) => [m.md.ccsid, text(m.md.format), m.md.priority, text(m.md.replyToQMgr).trim()])).toEqual(
      [1208, 1208, 1208, 1208, 819, 1208].map((ccsid, i) => [ccsid, ['MQSTR   ', '        ', 'MQSTR   ', 'MQSTR   ', 'MQSTR   ', 'MQHRF2  '][i], 4, 'QM1']),
    );
    expect(found.every((m) => text(m.md.applIdentityData) === ' '.repeat(32) && text(m.md.applOriginData) === '    ')).toBe(true);
  });

  // Without the header, which names the product, and the expiry, which counted down between the files.
  const sameExpiry = (dump: string) => dump.replaceAll(/^A EXP \d+$/gmu, 'A EXP');
  const withoutHeader = (name: string) => sameExpiry(file(`dmpmqmsg/${name}`).split('\n').slice(4).join('\n'));
  it.each([
    ['default.qdump', {}],
    ['ascii.qdump', { asciiFile: true }],
    ['width-10.qdump', { dataWidth: 10 }],
    ['no-mqmd.qdump', { descriptor: false }],
  ] as const)('writes the same bytes: %s', (name, options) => {
    expect(sameExpiry(write(read(file('dmpmqmsg/default.qdump')), options))).toBe(withoutHeader(name));
  });
});

describe('reading', () => {
  const body = (lines: string) => text(read(`N\n${lines}`)[0]?.body);

  it('gives the same result whatever the size of the pieces, the line ends and a byte order mark', () => {
    const source = file('v1/options-idca.qdump');
    for (const size of [1, 7, 1000]) expect(comparable(read(source, {}, size))).toEqual(comparable(messages));
    expect(comparable(read(`\xef\xbb\xbf${source.replaceAll('\n', '\r\n')}`))).toEqual(comparable(messages));
    expect(read('')).toEqual([]);
    expect(read('* only a comment\n\n   \n')).toEqual([]);
  });

  it('reads the ways to write data (spec 06 §1.4)', () => {
    expect(body('X   4a4B 4C')).toBe('JK');
    expect(body('X\nS\nT\nX 41')).toBe('A');
    expect(body('S "a~"b~~c" ignored')).toBe('a"b~c');
    expect(body('S   no quotes  ')).toBe('no quotes');
    expect(body('S "\xe9\x80"')).toBe('\xe9\x80');
    expect(body('T  keep "this"  \nX 0A\nT end')).toBe(' keep "this"  \nend');
  });

  it('starts a new message at N, and at the first attribute after data', () => {
    expect(read('N\nX 41\nN\nX 42\nA PRI 3\nX 43\n').map((m) => [text(m.body), m.md.priority])).toEqual([
      ['A', undefined],
      ['B', undefined],
      ['C', 3],
    ]);
  });

  it('keeps the default for an attribute without value, and all 32 bytes of AID (v1 bug)', () => {
    const [m] = read(`N\nA FMT \nA PRI\nA AID ${'0123456789'.repeat(3)}AB\nX 41`);
    expect(Object.keys(m?.md ?? {})).toEqual(['applIdentityData']);
    expect(text(m?.md.applIdentityData)).toBe('012345678901234567890123456789AB');
  });

  it.each([
    ['X 41', 'Expected message attribute at line 1'],
    ['hello', 'Expected message attribute at line 1'],
    ['N\nX 41\n\nP x', 'Expected message attribute at line 4'],
    ['A PRI 1\nQ', 'Expected message at line 2'],
    ['A PR', 'Invalid attribute line on line 1'],
    ['* c\nA XXX 1', 'Unrecognised attribute on line 2'],
    ['A PRI high', 'Invalid message attribute value on line 1'],
    ['A PRI 99999999999', 'Invalid message attribute value on line 1'],
    ['A MSI 4G', 'Invalid message attribute value on line 1'],
    [`A MSI ${'00'.repeat(25)}`, 'Invalid message attribute value on line 1'],
    ['N\nX 4', 'Badly formed HEX string on line 2'],
    ['N\nX 4Z', 'Badly formed HEX string on line 2'],
    ['N\nS "a~b"', 'Unexpected escape sequence on line 2'],
    ['A PRI 1\n', 'Invalid end of file. Expected message data'],
  ])('refuses %j', (source, message) => {
    expect(() => read(source)).toThrow(message);
  });
});

describe('IDs (DMP-050)', () => {
  it('converts text both ways, in every EBCDIC code page of the settings', () => {
    const ascii = Uint8Array.from({ length: 128 }, (_, b) => b);
    const letters = Uint8Array.from(Buffer.from('\0ABCXYZ 0189-./'));
    for (const ccsid of EBCDIC_CCSIDS) expect([ccsid, ebcdicIdToAscii(ccsid)(asciiIdToEbcdic(ccsid)(letters))]).toEqual([ccsid, letters]);
    expect(ebcdicIdToAscii(500)(asciiIdToEbcdic(500)(ascii))).toEqual(ascii);
  });

  it('applies on load to the three IDs only', () => {
    const [m] = read(file('v1/options-de.qdump'), { convertId: asciiIdToEbcdic(500) }).slice(1);
    expect(text(m?.md.msgId)).toBe(text(messages[1]?.md.msgId));
    expect(text(m?.md.correlId)).toBe(text(messages[1]?.md.correlId));
    expect(text(m?.md.accountingToken)).toBe(text(messages[1]?.md.accountingToken));
  });
});

it('writes large bodies in pieces', () => {
  const pieces: string[] = [];
  const body = new Uint8Array(1_000_000).fill(65);
  const options = { messageIndex: false, descriptor: false, asciiColumn: true, asciiFile: false, dataWidth: 25 };
  writeDumpMessage({ md: {}, body }, 1, options, (t) => pieces.push(t));
  expect(Math.max(...pieces.map((p) => p.length))).toBeLessThan(100_000);
  expect(read(pieces.join(''))[0]?.body).toEqual(body);
});
