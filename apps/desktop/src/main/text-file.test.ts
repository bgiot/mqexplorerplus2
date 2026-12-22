import { describe, expect, it } from 'vitest';
import { decodeTextFile, splitLines } from './text-file.ts';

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
