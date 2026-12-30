import { describe, expect, it } from 'vitest';
import { exitCodeOf, toCommandError } from './errors.ts';
import { readTime } from './commands/search.ts';
import { hexDump, Output, plain, table, type Sink } from './output.ts';

function sink(terminal = false): Sink & { text: string } {
  const it = {
    text: '',
    terminal,
    write(t: string | Uint8Array) {
      it.text += String(t);
      return Promise.resolve();
    },
  };
  return it;
}

const columns = [
  { title: 'Name', value: (r: { name: string; depth?: number }) => r.name },
  { title: 'Depth', value: (r: { depth?: number }) => r.depth, right: true },
];
const rows = [{ name: 'A', depth: 12_345_678 }, { name: 'LONG\u001b[31m' }];
async function* parts() {
  yield rows.slice(0, 1);
  yield [];
  yield rows.slice(1);
}

describe('output (CLI-020, CLI-021)', () => {
  it('makes tables without control characters', () => {
    expect(table(columns, rows)).toBe('Name          Depth\nA          12345678\nLONG·[31m\n');
    expect(plain('a\u202eb\u009bc\n')).toBe('a·b·c·');
  });

  it('writes a list as one JSON array, however it comes', async () => {
    const out = sink();
    await new Output(true, out, sink()).list(columns, parts());
    expect(JSON.parse(out.text)).toEqual(rows);
    const none = sink();
    await new Output(true, none, sink()).list(columns, (async function* () {})());
    expect(JSON.parse(none.text)).toEqual([]);
  });

  it('changes the text of a message for a terminal only', async () => {
    const [file, screen] = [sink(), sink(true)];
    await new Output(false, file, sink()).text('a\r\n\u001b]0;x\u0007');
    await new Output(false, screen, sink()).text('a\r\n\u001b]0;x\u0007');
    expect(file.text).toBe('a\r\n\u001b]0;x\u0007');
    expect(screen.text).toBe('a\n·]0;x·\n');
  });

  it('writes errors apart, as JSON when asked', async () => {
    const error = { message: 'No', reasonCode: 2035, reasonName: 'MQRC_NOT_AUTHORIZED', details: { Queue: 'Q' } };
    const [out, err, json] = [sink(), sink(), sink()];
    await new Output(false, out, err).error(error);
    await new Output(true, out, json).error(error);
    expect(out.text).toBe('');
    expect(err.text).toBe('No: MQRC_NOT_AUTHORIZED (2035)\n  Queue: Q\n');
    expect(JSON.parse(json.text)).toEqual({ error });
  });

  it('dumps bytes', () => {
    expect(hexDump(new Uint8Array([0x41, 0x00, 0xff]))).toBe(`00000000  41 00 ff${' '.repeat(39)}  A..`);
  });
});

it('has exit codes that tell what went wrong (CLI-022)', () => {
  const error = (reasonCode?: number) => ({ message: 'x', details: {}, ...(reasonCode ? { reasonCode } : {}) });
  expect([undefined, 2035, 2085, 2009, 2080].map((c) => exitCodeOf(error(c)))).toEqual([1, 3, 4, 5, 1]);
  expect(toCommandError({ error: error(2538) }, true).exitCode).toBe(5);
  expect(toCommandError({ error: error(2035) }, true).exitCode).toBe(3);
  expect(toCommandError(new Error('bad'))).toMatchObject({ exitCode: 1, message: 'bad' });
});

it('reads times as local, unless they have a time zone (CLI-033)', () => {
  expect(readTime('from', '2026-12-25')).toBe(new Date(2026, 11, 25).getTime());
  expect(readTime('from', '2026-12-25 14:30')).toBe(new Date(2026, 11, 25, 14, 30).getTime());
  expect(readTime('from', '2026-12-25T14:30:05Z')).toBe(Date.UTC(2026, 11, 25, 14, 30, 5));
  expect(readTime('from', '2026-12-25T01:00+02:00')).toBe(Date.UTC(2026, 11, 24, 23));
  for (const wrong of ['', 'today', '25/12/2026', '2026-13-01', '2026-02-30', '2026-02-30T10:00Z', '2026-04-31T10:00+02:00', '2026-12-25 25:00']) expect(() => readTime('from', wrong)).toThrow('--from');
});
