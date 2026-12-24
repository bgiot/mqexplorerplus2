import { expect, it } from 'vitest';
import { readId } from './hex.ts';

it('reads an ID and fills it up with zeros (DMP-033)', () => {
  expect(readId(' AB cd ')).toBe(`abcd${'0'.repeat(44)}`);
  expect(readId('1f'.repeat(24))).toBe('1f'.repeat(24));
  for (const wrong of ['', 'a', 'zz', '00'.repeat(25)]) expect(readId(wrong)).toBeUndefined();
});
