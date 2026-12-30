import { describe, expect, it } from 'vitest';
import { canDecode, ccsidToCodePage, decode, decodeForDisplay, decodeMessageText, EBCDIC_CCSIDS, UnsupportedCcsidError } from './index.ts';

describe('ccsidToCodePage (MQO-060)', () => {
  it.each([
    [273, 20273], [277, 20277], [278, 20278], [280, 20280], [284, 20284], [285, 20285], [290, 20290],
    [297, 20297], [420, 20420], [423, 20423], [424, 20424], [838, 20838], [871, 20871], [880, 20880],
    [905, 20905], [1025, 21025],
    [813, 28597], [819, 28591], [912, 28592], [913, 28593], [915, 28595], [916, 28598], [920, 28599],
    [921, 28603], [923, 28605], [943, 932], [878, 20866], [954, 51932], [5050, 51932], [33722, 51932],
    [970, 51949], [1089, 28596], [1202, 1200], [1208, 65001], [1232, 65006], [1234, 65005],
    [1381, 54936], [1383, 54936], [1386, 54936], [5488, 54936], [2022, 50220], [5601, 949],
  ])('maps CCSID %i to code page %i', (ccsid, cp) => {
    expect(ccsidToCodePage(ccsid)).toBe(cp);
  });

  it('uses unmapped CCSIDs as code pages', () => {
    expect(ccsidToCodePage(1252)).toBe(1252);
    expect(ccsidToCodePage(37)).toBe(37);
  });
});

describe('decode', () => {
  it('decodes UTF-8', () => {
    expect(decode(new Uint8Array([0x63, 0x61, 0x66, 0xc3, 0xa9]), 1208)).toBe('café');
  });

  it('decodes 819 as true Latin-1, not windows-1252', () => {
    expect(decode(new Uint8Array([0x41, 0x80, 0xe9]), 819)).toBe('A\u0080é');
  });

  it('decodes windows-1252', () => {
    expect(decode(new Uint8Array([0x80]), 1252)).toBe('€');
  });

  it.each([
    [37, [0xc1, 0x81, 0xf0, 0x5b, 0x4a], 'Aa0$¢'],
    [500, [0xc1, 0x81, 0xf0, 0x5b, 0x4a], 'Aa0$['],
    [1047, [0xad, 0xbd, 0x15, 0x25], '[]\u0085\n'],
    [297, [0xc0, 0xd0, 0x7c], 'éèà'],
    [1148, [0x9f], '€'],
  ] as [number, number[], string][])('decodes EBCDIC %i', (ccsid, bytes, text) => {
    expect(decode(new Uint8Array(bytes), ccsid)).toBe(text);
  });

  it.each([
    [437, [0x82, 0x9b], 'é¢'],
    [850, [0x82, 0x85, 0x87, 0xd5], 'éàçı'],
    [858, [0x82, 0xd5], 'é€'],
    [866, [0x80, 0xe0], 'Ар'],
    [5348, [0x80, 0xe9], '€é'],
    [5346, [0xb9], 'ą'],
    [874, [0xa1], 'ก'],
    [936, [0xd6, 0xd0], '中'],
    [950, [0xa4, 0xa4], '中'],
    [1370, [0xa3, 0xe1], '€'],
    [1363, [0xb0, 0xa1], '가'],
  ] as [number, number[], string][])('decodes DOS and Windows CCSID %i', (ccsid, bytes, text) => {
    expect(canDecode(ccsid)).toBe(true);
    expect(decode(new Uint8Array(bytes), ccsid)).toBe(text);
  });

  it('has a full table for every offered EBCDIC code page (MSG-052)', () => {
    expect(EBCDIC_CCSIDS).toEqual(expect.arrayContaining([37, 273, 277, 278, 280, 284, 285, 297, 500, 871, 1047, 1140, 1149]));
    const all = Uint8Array.from({ length: 256 }, (_, i) => i);
    for (const ccsid of EBCDIC_CCSIDS) expect(decode(all, ccsid)).toHaveLength(256);
  });

  it('rejects a CCSID without decoder', () => {
    expect(canDecode(838)).toBe(false);
    expect(() => decode(new Uint8Array([0xc1]), 838)).toThrow(UnsupportedCcsidError);
  });
});

describe('decodeMessageText (MSG-050)', () => {
  it('takes the byte order of UTF-16 from the encoding', () => {
    expect(decodeMessageText(new Uint8Array([0, 0x41]), 1200, 273)).toBe('A');
    expect(decodeMessageText(new Uint8Array([0x41, 0]), 1200, 546)).toBe('A');
  });
  it('keeps a byte order mark, as positions count from it', () => {
    expect(decodeMessageText(new Uint8Array([0xef, 0xbb, 0xbf, 0x41]), 1208, 546)).toBe('\ufeffA');
    expect(decodeMessageText(new Uint8Array([0xfe, 0xff, 0, 0x41]), 1200, 273)).toBe('\ufeffA');
    expect(decodeMessageText(new Uint8Array([0xff, 0xfe, 0x41, 0]), 1202, 546)).toBe('\ufeffA');
  });
  it('falls back to Latin-1 for an unknown CCSID', () => {
    expect(decodeMessageText(new Uint8Array([0x41, 0xe9]), 9999, 273)).toBe('Aé');
  });
});

describe('decodeForDisplay (MSG-031)', () => {
  it('keeps one character per byte', () => {
    expect(decodeForDisplay(new Uint8Array([0x41, 0, 0x0a, 0x81, 0xe9]), 1252)).toBe('A...é');
    expect(decodeForDisplay(new Uint8Array([0xc1, 0x15, 0xc2]), 500)).toBe('A.B');
  });
});
