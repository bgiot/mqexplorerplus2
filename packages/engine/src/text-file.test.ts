import { describe, expect, it } from 'vitest';
import { decodeTextFile, isSurelyText, splitLines } from './text-file.ts';

describe('text files to put (MSG-062)', () => {
  it.each([
    ['UTF-8', [0xc3, 0xa9]],
    ['UTF-8 with a byte order mark', [0xef, 0xbb, 0xbf, 0xc3, 0xa9]],
    ['windows-1252', [0xe9]],
    ['UTF-16LE', [0xff, 0xfe, 0xe9, 0]],
    ['UTF-16BE', [0xfe, 0xff, 0, 0xe9]],
  ])('reads %s', (_name, bytes) => expect(decodeTextFile(Uint8Array.from(bytes))).toBe('é'));

  it('splits on any line break and keeps blank lines', () => {
    expect(splitLines('a\r\n\nb\rc\n')).toEqual(['a', '', 'b', 'c']);
    expect(splitLines('a\n\n')).toEqual(['a', '']);
    expect(splitLines('')).toEqual([]);
  });
});

describe('isSurelyText (MSG-067)', () => {
  it.each([
    ['UTF-8', [0xc3, 0xa9, 0x0a], true],
    ['an empty file', [], true],
    ['UTF-16', [0xff, 0xfe, 0xe9, 0x00], true],
    ['windows-1252', [0xe9, 0x0a], false],
    ['EBCDIC', [0xc1, 0x82, 0x40], false],
    ['a NUL', [0x41, 0x00], false],
    ['UTF-16 with a NUL', [0xff, 0xfe, 0x00, 0x00], false],
    ['UTF-16 with half a character', [0xff, 0xfe, 0x41, 0x00, 0x00, 0xd8, 0x42, 0x00], false],
    ['UTF-16BE with half a character', [0xfe, 0xff, 0x00, 0x41, 0xd8, 0x00, 0x00, 0x42], false],
    ['UTF-16 with an odd number of bytes', [0xff, 0xfe, 0x41, 0x00, 0x43], false],
  ])('%s', (_name, bytes, text) => expect(isSurelyText(Uint8Array.from(bytes))).toBe(text));
});
