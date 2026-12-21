import { describe, expect, it } from 'vitest';
import { canDecode, ccsidToCodePage, decode, UnsupportedCcsidError } from './index.ts';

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

  it('rejects EBCDIC until its tables exist', () => {
    expect(canDecode(37)).toBe(false);
    expect(() => decode(new Uint8Array([0xc1]), 37)).toThrow(UnsupportedCcsidError);
  });
});
