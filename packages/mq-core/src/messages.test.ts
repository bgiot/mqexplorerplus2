import { describe, expect, it } from 'vitest';
import { compileTextCriterion, matchesMqmd, parsePutTime, previewText } from './index.ts';

describe('parsePutTime', () => {
  it('reads the GMT date and time of the MQMD', () => {
    expect(parsePutTime('20261222', '08423273')).toBe(Date.UTC(2026, 11, 22, 8, 42, 32, 730));
  });
  it('is undefined for blank fields', () => {
    expect(parsePutTime('        ', '        ')).toBeUndefined();
  });
});

describe('message criteria (MSG-024)', () => {
  const m = { priority: 5, putTime: 1000 };
  it('combines priority and time, with an exclusive end', () => {
    expect(matchesMqmd(m, {})).toBe(true);
    expect(matchesMqmd(m, { priority: 4 })).toBe(false);
    expect(matchesMqmd(m, { priority: 5, from: 1000, before: 1001 })).toBe(true);
    expect(matchesMqmd(m, { before: 1000 })).toBe(false);
    expect(matchesMqmd(m, { from: 1001 })).toBe(false);
  });
  it('matches text without case, and reports an invalid expression', () => {
    expect(compileTextCriterion('order \\d+')?.test('ORDER 12')).toBe(true);
    expect(compileTextCriterion('')).toBeUndefined();
    expect(() => compileTextCriterion('(')).toThrow(SyntaxError);
  });
});

it('previews text on one line', () => {
  expect(previewText('a\r\nb\nc')).toBe('abc');
  expect(previewText('x'.repeat(5000))).toHaveLength(200);
});
