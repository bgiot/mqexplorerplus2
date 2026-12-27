import { describe, expect, it } from 'vitest';
import type { MessageSummary } from '@mqx/mq-core';
import { csvHeader, csvRow } from './csv.ts';

const id = '0'.repeat(48);
const message: MessageSummary = {
  index: 1, msgId: id, correlId: id, groupId: id, putTime: new Date(2026, 0, 5, 7, 8, 9, 120).getTime(), length: 4, format: 'MQSTR', priority: 3, ccsid: 819, encoding: 546, sequence: 1,
};

describe('CSV export (MSG-046)', () => {
  it('quotes every value, doubles quotes and keeps line breaks', () => {
    const body = { data: new Uint8Array([0x61, 0x22, 0x0a, 0xe9]), length: 4, text: 'a"\né' };
    expect(csvHeader(false)).toBe('\ufeff"PutTimestamp","Format","Priority","Length","Data"\r\n');
    expect(csvRow(message, body, false)).toBe('"2026-01-05-07.08.09.120000","MQSTR","3","4","a""\né"\r\n');
    expect(csvHeader(true)).toBe('\ufeff"PutTimestamp","Format","Priority","Length","Data","CCSID","Encoding","Hex"\r\n');
    expect(csvRow(message, body, true)).toBe('"2026-01-05-07.08.09.120000","MQSTR","3","4","a""\né","819","546","61220AE9"\r\n');
  });

  it.each([
    ['=1+1', "'=1+1"],
    ['+cmd', "'+cmd"],
    ['-cmd', "'-cmd"],
    ['@SUM(A1)', "'@SUM(A1)"],
    ['\t=1', "'\t=1"],
    ['\r=1', "'\r=1"],
    ['=HYPERLINK("x")', `'=HYPERLINK(""x"")`],
    ['-12.50', '-12.50'],
    ['+3', '+3'],
    ['a=1', 'a=1'],
    ["'=1", "'=1"],
  ])('keeps a spreadsheet from running a text as a formula: %j (MSG-048)', (text, written) => {
    const body = { data: new Uint8Array([0x3d]), length: 1, text };
    expect(csvRow(message, body, true)).toBe(`"2026-01-05-07.08.09.120000","MQSTR","3","1","${written}","819","546","3D"\r\n`);
    expect(csvRow({ ...message, format: '=1' }, body, false)).toContain(`"'=1","3"`);
  });

  it('leaves the data of a message without text empty', () => {
    const { putTime: _, ...undated } = message;
    expect(csvRow({ ...undated, format: '' }, { data: new Uint8Array([1]), length: 1 }, false)).toBe('"","","3","1",""\r\n');
  });
});
