import { describe, expect, it } from 'vitest';
import type { ChannelChange } from '@mqx/mq-core';
import { MQ, type PcfParameterInput } from '@mqx/pcf';
import { changeChannel } from './admin-commands.ts';

function sent(change: ChannelChange) {
  const calls: [number, unknown[]][] = [];
  changeChannel(
    (command, parameters: readonly PcfParameterInput[]) => {
      calls.push([command, parameters.map((p) => ('value' in p ? [p.id, p.value] : p))]);
      return [];
    },
    'TO.B',
    change,
  );
  return calls;
}
const name = [MQ.MQCACH_CHANNEL_NAME, 'TO.B'];

describe('channel commands (spec 08 §3.4)', () => {
  it('stop sends the mode, and the status only for inactive', () => {
    expect(sent({ type: 'stop', mode: 'force', inactive: false })).toEqual([[MQ.MQCMD_STOP_CHANNEL, [name, [MQ.MQIACF_MODE, MQ.MQMODE_FORCE]]]]);
    expect(sent({ type: 'stop', mode: 'terminate', inactive: true })).toEqual([
      [MQ.MQCMD_STOP_CHANNEL, [name, [MQ.MQIACF_MODE, MQ.MQMODE_TERMINATE], [MQ.MQIACH_CHANNEL_STATUS, MQ.MQCHS_INACTIVE]]],
    ]);
  });

  it('resolve distinguishes commit from backout', () => {
    expect(sent({ type: 'resolve', action: 'commit' })).toEqual([[MQ.MQCMD_RESOLVE_CHANNEL, [name, [MQ.MQIACH_IN_DOUBT, 1]]]]);
    expect(sent({ type: 'resolve', action: 'backout' })).toEqual([[MQ.MQCMD_RESOLVE_CHANNEL, [name, [MQ.MQIACH_IN_DOUBT, 2]]]]);
  });

  it('reset sends the sequence number', () => {
    expect(sent({ type: 'reset', sequenceNumber: 42 })).toEqual([[MQ.MQCMD_RESET_CHANNEL, [name, [MQ.MQIACH_MSG_SEQUENCE_NUMBER, 42]]]]);
  });
});
