import { describe, expect, it } from 'vitest';
import { canEncode, decode, decodeMessageText, EBCDIC_CCSIDS, encode, UnencodableTextError, UnsupportedCcsidError } from './index.ts';

describe('encode (MSG-064)', () => {
  it.each([
    [500, 'Hello é\n', [0xc8, 0x85, 0x93, 0x93, 0x96, 0x40, 0x51, 0x25]],
    [437, 'é', [0x82]],
    [858, '€', [0xd5]],
    [5348, '€', [0x80]],
    [819, 'é', [0xe9]],
    [1208, 'é€', [0xc3, 0xa9, 0xe2, 0x82, 0xac]],
    [1200, 'A€', [0x41, 0, 0xac, 0x20]],
    [1201, 'A', [0, 0x41]],
    [943, 'あa', [0x82, 0xa0, 0x61]],
    [936, '中', [0xd6, 0xd0]],
    [1370, '中€', [0xa4, 0xa4, 0xa3, 0xe1]],
  ] as [number, string, number[]][])('encodes for CCSID %i', (ccsid, text, bytes) => {
    expect([...encode(text, ccsid)]).toEqual(bytes);
  });

  it.each([...EBCDIC_CCSIDS, 437, 850, 852, 866, 1250, 1251, 1252, 1257, 5348, 819, 923])('reverses decode for every character of CCSID %i', (ccsid) => {
    const text = decode(Uint8Array.from({ length: 256 }, (_, i) => i), ccsid).replaceAll('\ufffd', '');
    expect(decode(encode(text, ccsid), ccsid)).toBe(text);
  });

  it('writes UTF-16 the way the message list reads it', () => {
    expect(decodeMessageText(encode('é😀', 1200), 1200, 546)).toBe('é😀');
  });

  it('names the characters a code page lacks instead of losing them', () => {
    expect(() => encode('10 € 中 €', 850)).toThrow(new UnencodableTextError(850, ['€', '中']));
    expect(() => encode('é', 367)).toThrow(UnencodableTextError);
  });

  it('rejects CCSIDs it cannot write', () => {
    expect(canEncode(930)).toBe(false);
    expect(canEncode(2022)).toBe(false);
    expect(() => encode('a', 930)).toThrow(UnsupportedCcsidError);
  });
});
