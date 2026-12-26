import { describe, expect, it } from 'vitest';
import { descriptorBytes, descriptorText } from './descriptor-text.ts';

describe('descriptorText (MQO-005)', () => {
  it.each([
    [437, 'prog-\x82   ', 'prog-é'],
    [1252, 'prog-\xe9\x80', 'prog-é€'],
    [1208, 'prog-\xc3\xa9\xe2\x82\xac ', 'prog-é€'],
    [1208, 'voil\xc3\xa0', 'voilà'], // ends with the byte of a no-break space
    [99999, 'prog-\xe9', 'prog-é'], // not known: as Latin-1
  ])('reads CCSID %i', (ccsid, raw, text) => {
    expect(descriptorText(raw, ccsid)).toBe(text);
  });

  it('takes a field that is not set for an empty text', () => {
    expect(descriptorText(null, 1208)).toBe('');
  });
});

describe('descriptorBytes (DMP-010)', () => {
  it('keeps every byte, spaces in front included', () => {
    expect([...descriptorBytes(' \x00\x82\xff\xa0', 6)]).toEqual([32, 0, 0x82, 0xff, 0xa0, 32]);
    expect([...descriptorBytes(null, 2)]).toEqual([32, 32]);
  });
});
