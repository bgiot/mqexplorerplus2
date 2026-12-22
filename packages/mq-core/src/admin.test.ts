import { describe, expect, it } from 'vitest';
import { canChangeChannel, canChangeQueue, canEmptyQueue } from './admin.ts';
import type { ChannelType, QueueType } from './objects.ts';

const queueTypes: QueueType[] = ['local', 'transmission', 'alias', 'remote', 'model', 'unknown'];
const channelTypes: ChannelType[] = [
  'amqp', 'client-connection', 'server-connection', 'sender', 'receiver', 'server', 'requester', 'cluster-sender', 'cluster-receiver', 'mqtt', 'unknown',
];
const queuesFor = (test: (q: { name: string; type: QueueType }) => boolean) => queueTypes.filter((type) => test({ name: 'Q', type }));
const channelsFor = (change: 'start' | 'reset' | 'resolve') => channelTypes.filter((type) => canChangeChannel({ name: 'C', type }, change));

describe('which objects an action applies to', () => {
  it('queues (spec 04 §2.3)', () => {
    expect(queuesFor((q) => canChangeQueue(q, 'get'))).toEqual(['local', 'transmission', 'alias', 'model']);
    expect(queuesFor((q) => canChangeQueue(q, 'put'))).toEqual(['local', 'transmission', 'alias', 'remote', 'model']);
    expect(queuesFor((q) => canChangeQueue(q, 'truncate'))).toEqual(['local', 'transmission']);
    expect(queuesFor(canEmptyQueue)).toEqual(['local', 'transmission', 'alias']);
  });

  it('channels (EXP-045)', () => {
    expect(channelsFor('start')).toEqual(channelTypes.filter((t) => t !== 'client-connection' && t !== 'unknown'));
    expect(channelsFor('reset')).toEqual(['sender', 'receiver', 'server', 'requester', 'cluster-sender', 'cluster-receiver']);
    expect(channelsFor('resolve')).toEqual(['sender', 'server', 'cluster-sender']);
  });

  it('never applies to a deleted object or one without details', () => {
    expect(canChangeQueue({ name: 'Q', type: 'local', deleted: true }, 'put')).toBe(false);
    expect(canEmptyQueue({ name: 'Q' })).toBe(false);
    expect(canChangeChannel({ name: 'C' }, 'start')).toBe(false);
  });
});
