import { describe, expect, it } from 'vitest';
import { compileTextCriterion, isPropertyValue, matchesMqmd, parsePutTime, previewText, PROPERTY_NAME } from './index.ts';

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

describe('message properties (MSG-069)', () => {
  it.each(['colour', '_a1', 'aJMS'])('accepts the name %s', (name) => expect(PROPERTY_NAME.test(name)).toBe(true));
  it.each(['', '1a', 'a b', 'a.b', 'é', 'JMSType', 'a\n'])('refuses the name %j', (name) => expect(PROPERTY_NAME.test(name)).toBe(false));
  it.each([
    ['string', 'a\tb é', true],
    ['string', 'a\u0001', false],
    ['i4', '-2147483648', true],
    ['i4', '2147483648', false],
    ['i8', '9223372036854775807', true],
    ['i8', '9223372036854775808', false],
    ['i8', '', false],
    ['r8', '-1.5E3', true],
    ['r8', '1e999', false],
    ['r8', '.', false],
    ['boolean', '1', true],
    ['boolean', 'true', false],
  ] as const)('%s %j: %s', (type, value, ok) => expect(isPropertyValue(type, value)).toBe(ok));
});
