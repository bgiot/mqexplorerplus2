import type { BrowseRequest, ConnectionParams, PutOptions } from '@mqx/mq-core';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { z } from 'zod';
import { Channels } from './channels.ts';
import { requests, type Received } from './ipc-contract.ts';
import type { QueueParserSchema, RecentConnectionSchema } from './schemas.ts';
import type { ConnectRequest, DumpRequest, PutFileRequest, QueueParser, RecentConnection, ReconnectRequest, Settings } from './types.ts';

/** With every optional field required, a field that a schema lacks is an error. zod would drop it without a word. */
type Full<T> = T extends object ? { [K in keyof T]-?: Full<T[K]> } : T;

describe('IPC contract (ARC-030)', () => {
  it('has a channel of its own for every request', () => {
    const names = Object.keys(requests).map((method) => Channels[method as keyof typeof requests]);
    expect(names).not.toContain(undefined);
    expect(new Set(names).size).toBe(names.length);
  });

  // Checked by `pnpm typecheck`; there is nothing to see when it runs.
  it('has schemas that know every field of the types', () => {
    expectTypeOf<Full<Received<'openQueueManager'>>>().toExtend<Full<Omit<ConnectRequest, 'params'>>>();
    expectTypeOf<Full<Received<'openQueueManager'>['params']>>().toExtend<Full<ConnectionParams>>();
    expectTypeOf<Full<Received<'reconnect'>>>().toExtend<Full<ReconnectRequest>>();
    expectTypeOf<Full<Received<'startBrowse'>['request']>>().toExtend<Full<BrowseRequest>>();
    expectTypeOf<Full<Received<'putMessages'>['request']>>().toExtend<Full<PutOptions>>();
    expectTypeOf<Full<Received<'putFile'>['request']>>().toExtend<Full<PutFileRequest>>();
    expectTypeOf<Full<Received<'startDump'>['request']>>().toExtend<Full<DumpRequest>>();
    expectTypeOf<Full<Received<'saveSettings'>>>().toExtend<Full<Settings>>();
    // Kept in settings.json.
    expectTypeOf<Full<z.output<typeof RecentConnectionSchema>>>().toExtend<Full<RecentConnection>>();
    expectTypeOf<Full<z.output<typeof QueueParserSchema>>>().toExtend<Full<QueueParser>>();
  });
});
