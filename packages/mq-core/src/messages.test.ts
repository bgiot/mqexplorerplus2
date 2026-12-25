import { describe, expect, it } from 'vitest';
import { compileTextCriterion, containsBytes, errorDetails, isPropertyValue, matchesMqmd, parsePutTime, previewText, PROPERTY_NAME, readHexCriterion, readId } from './index.ts';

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

describe('hex criterion (MSG-028)', () => {
  it('reads whole bytes, with or without spaces', () => {
    expect(readHexCriterion(' D4 e2\t00')).toBe('d4e200');
    for (const wrong of ['', ' ', 'D', 'D4E', 'xy', '0xD4']) expect(readHexCriterion(wrong)).toBeUndefined();
  });
  it('does not match across half bytes', () => {
    expect(containsBytes('0a1b2c', '1b2c')).toBe(true);
    expect(containsBytes('0a1b2c', 'a1b2')).toBe(false);
    expect(containsBytes('a1b0a1b0', '1b')).toBe(false);
    expect(containsBytes('ab1bab', '1b')).toBe(true);
    expect(containsBytes('01100110', '10')).toBe(true); // first at half a byte, then at a whole one
  });
  it('looks in one ID, and leaves the body to the worker', () => {
    const m = { priority: 1, putTime: 1000, msgId: '00aa', correlId: '00bb', groupId: '00cc' };
    expect(matchesMqmd(m, { hex: { in: 'correlId', digits: 'bb' } })).toBe(true);
    expect(matchesMqmd(m, { hex: { in: 'msgId', digits: 'bb' } })).toBe(false);
    expect(matchesMqmd(m, { hex: { in: 'groupId', digits: 'cc' }, priority: 2 })).toBe(false);
    expect(matchesMqmd(m, { hex: { in: 'data', digits: 'ff' } })).toBe(true);
  });
});

it('gives all details of an error (UI-033)', () => {
  const error = { message: 'Cannot put', completionCode: 2, reasonCode: 2051, reasonName: 'MQRC_PUT_INHIBITED', details: { Queue: 'Q' } };
  expect(errorDetails(error)).toBe('Cannot put: MQRC_PUT_INHIBITED (2051)\nCompletion code: 2\nQueue: Q');
  expect(errorDetails({ message: 'No', details: {} })).toBe('No');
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

it('reads an ID and fills it up with zeros (DMP-033)', () => {
  expect(readId(' AB cd ')).toBe(`abcd${'0'.repeat(44)}`);
  expect(readId('1f'.repeat(24))).toBe('1f'.repeat(24));
  for (const wrong of ['', 'a', 'zz', '00'.repeat(25)]) expect(readId(wrong)).toBeUndefined();
});
