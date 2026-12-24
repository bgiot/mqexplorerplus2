import { describe, expect, it } from 'vitest';
import { flagNames, REPORT_GROUPS } from './flags.ts';

const NAMES = new Map([
  [0, 'NONE'],
  [0x100, 'COA'],
  [0x700, 'COA_WITH_FULL_DATA'],
  [0x0100_0000, 'EXCEPTION'],
  [0x40, 'PASS_CORREL_ID'],
]);
const lookup = (value: number): string => NAMES.get(value) ?? '';

describe('flagNames (MSG-036)', () => {
  it.each([
    [0, 'NONE'],
    [0x100, 'COA'],
    [0x0100_0740, 'EXCEPTION, COA_WITH_FULL_DATA, PASS_CORREL_ID'],
    [0x4000_0000, '0x40000000'],
    [-0x8000_0000, '0x80000000'],
  ])('%i: %s', (flags, names) => expect(flagNames(flags, lookup, REPORT_GROUPS)).toBe(names));
});
