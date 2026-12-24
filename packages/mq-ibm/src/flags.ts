/** MQRO values that take more than one bit: a report without data, with data, and with full data. */
export const REPORT_GROUPS = [0x0700_0000, 0x00e0_0000, 0x3800, 0x0700];

/** Names of the options in a number of flags (MSG-036); what has no name is given in hexadecimal. */
export function flagNames(flags: unknown, lookup: (value: number) => string | null, groups: readonly number[] = []): string {
  const parts: number[] = [];
  let rest = Number(flags) >>> 0;
  for (const mask of groups) {
    if (rest & mask) parts.push(rest & mask);
    rest = (rest & ~mask) >>> 0;
  }
  for (let bit = 0; bit < 32; bit++) if (rest & (1 << bit)) parts.push((1 << bit) >>> 0);
  if (parts.length === 0) return lookup(0) ?? '';
  return parts.map((p) => lookup(p | 0) || `0x${p.toString(16)}`).join(', ');
}
