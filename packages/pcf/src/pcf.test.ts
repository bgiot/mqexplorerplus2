import { describe, expect, it } from 'vitest';
import {
  createResponseTracker,
  decodeMessage,
  encodeCommand,
  getBytes,
  getInt,
  getIntList,
  getString,
  getStringList,
  getStringListOrEmpty,
  MQ,
  PcfDecodeError,
  PcfError,
  PcfParameterError,
  throwIfFailed,
  type PcfMessage,
} from './index.ts';

const BE = { encoding: MQ.MQENC_INTEGER_NORMAL, ccsid: 1208 };
const LE = { encoding: MQ.MQENC_INTEGER_REVERSED, ccsid: 1208 };

/** Independent little writer for building test replies, so decode tests do not rely on the encoder. */
class Builder {
  private bytes: number[] = [];
  constructor(private readonly le = false) {}
  int(v: number): this {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setInt32(0, v, this.le);
    this.bytes.push(...b);
    return this;
  }
  int64(v: bigint): this {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigInt64(0, v, this.le);
    this.bytes.push(...b);
    return this;
  }
  ascii(s: string): this {
    for (const c of s) this.bytes.push(c.charCodeAt(0));
    return this;
  }
  raw(...b: number[]): this {
    this.bytes.push(...b);
    return this;
  }
  header(o: { type?: number; command: number; control?: number; compCode?: number; reason?: number; count: number }): this {
    return this.int(o.type ?? MQ.MQCFT_RESPONSE).int(36).int(1).int(o.command).int(1)
      .int(o.control ?? MQ.MQCFC_LAST).int(o.compCode ?? 0).int(o.reason ?? 0).int(o.count);
  }
  build(): Uint8Array {
    return Uint8Array.from(this.bytes);
  }
}

describe('encodeCommand', () => {
  it('writes MQCFH + MQCFST + MQCFIN exactly as v1 does for INQUIRE_Q_NAMES (big-endian)', () => {
    const bytes = encodeCommand(
      MQ.MQCMD_INQUIRE_Q_NAMES,
      [
        { kind: 'string', id: MQ.MQCA_Q_NAME, value: '*' },
        { kind: 'int', id: MQ.MQIA_Q_TYPE, value: MQ.MQQT_ALL },
      ],
      { platform: 'distributed', byteOrder: 'big-endian' },
    );
    const expected = new Builder()
      // MQCFH: Type, StrucLength, Version, Command, MsgSeqNumber, Control, CompCode, Reason, ParameterCount
      .int(MQ.MQCFT_COMMAND).int(36).int(1).int(MQ.MQCMD_INQUIRE_Q_NAMES).int(1).int(1).int(0).int(0).int(2)
      // MQCFST: Type, StrucLength (20 + 1 + 3 padding), Parameter, CCSID, StringLength, '*', padding
      .int(MQ.MQCFT_STRING).int(24).int(MQ.MQCA_Q_NAME).int(0).int(1).ascii('*').raw(0, 0, 0)
      // MQCFIN
      .int(MQ.MQCFT_INTEGER).int(16).int(MQ.MQIA_Q_TYPE).int(MQ.MQQT_ALL)
      .build();
    expect(bytes).toEqual(expected);
  });

  it('uses MQCFT_COMMAND_XR and MQCFH version 3 for z/OS (MQO-051)', () => {
    const bytes = encodeCommand(MQ.MQCMD_INQUIRE_Q_NAMES, [], { platform: 'zos', byteOrder: 'big-endian' });
    const msg = decodeMessage(bytes, BE);
    expect(msg.header.type).toBe(MQ.MQCFT_COMMAND_XR);
    expect(msg.header.version).toBe(MQ.MQCFH_VERSION_3);
    expect(msg.header.parameterCount).toBe(0);
  });

  it('pads string lists to the longest string instead of truncating (v1 bug)', () => {
    const bytes = encodeCommand(
      MQ.MQCMD_INQUIRE_Q,
      [{ kind: 'string-list', id: MQ.MQCACF_Q_NAMES, values: ['A', 'LONGER.NAME'] }],
      { platform: 'distributed', byteOrder: 'little-endian' },
    );
    const msg = decodeMessage(bytes, LE);
    const p = msg.parameters[0];
    expect(p).toMatchObject({ kind: 'string-list', values: ['A          ', 'LONGER.NAME'] });
    expect(getStringList(msg, MQ.MQCACF_Q_NAMES)).toEqual(['A', 'LONGER.NAME']);
    expect(bytes.length % 4).toBe(0);
  });

  it.each(['big-endian', 'little-endian'] as const)('round-trips every parameter kind (%s)', (byteOrder) => {
    const bytes = encodeCommand(
      MQ.MQCMD_INQUIRE_CHANNEL,
      [
        { kind: 'int', id: MQ.MQIACH_CHANNEL_TYPE, value: -1 },
        { kind: 'int-list', id: MQ.MQIACF_CHANNEL_ATTRS, values: [MQ.MQCACH_CHANNEL_NAME, MQ.MQIACH_CHANNEL_TYPE] },
        { kind: 'string', id: MQ.MQCACH_CHANNEL_NAME, value: 'SYSTEM.DEF.SVRCONN' },
        { kind: 'string-list', id: MQ.MQCACH_CHANNEL_NAMES, values: ['A', 'BB', 'CCC'] },
        { kind: 'bytes', id: MQ.MQBACF_RESPONSE_ID, value: new Uint8Array([1, 2, 3, 4, 5]) },
      ],
      { platform: 'distributed', byteOrder },
    );
    const msg = decodeMessage(bytes, byteOrder === 'big-endian' ? BE : LE);
    expect(msg.header.command).toBe(MQ.MQCMD_INQUIRE_CHANNEL);
    expect(getInt(msg, MQ.MQIACH_CHANNEL_TYPE)).toBe(-1);
    expect(getIntList(msg, MQ.MQIACF_CHANNEL_ATTRS)).toEqual([MQ.MQCACH_CHANNEL_NAME, MQ.MQIACH_CHANNEL_TYPE]);
    expect(getString(msg, MQ.MQCACH_CHANNEL_NAME)).toBe('SYSTEM.DEF.SVRCONN');
    expect(getStringList(msg, MQ.MQCACH_CHANNEL_NAMES)).toEqual(['A', 'BB', 'CCC']);
    expect(getBytes(msg, MQ.MQBACF_RESPONSE_ID)).toEqual(new Uint8Array([1, 2, 3, 4, 5]));
  });
});

describe('decodeMessage', () => {
  it('decodes a queue names reply with blank-padded names', () => {
    const data = new Builder()
      .header({ command: MQ.MQCMD_INQUIRE_Q_NAMES, count: 1 })
      // MQCFSL with 2 strings of 8 bytes: 24 + 16 = 40, no padding
      .int(MQ.MQCFT_STRING_LIST).int(40).int(MQ.MQCACF_Q_NAMES).int(0).int(2).int(8)
      .ascii('Q1      ').ascii('Q.TWO   ')
      .build();
    const msg = decodeMessage(data, BE);
    expect(msg.header).toMatchObject({ type: MQ.MQCFT_RESPONSE, control: MQ.MQCFC_LAST, compCode: 0, parameterCount: 1 });
    expect(getStringList(msg, MQ.MQCACF_Q_NAMES)).toEqual(['Q1', 'Q.TWO']);
  });

  it('uses the structure CCSID when set, else the message CCSID', () => {
    const data = new Builder(true)
      .header({ command: MQ.MQCMD_INQUIRE_Q, count: 2 })
      .int(MQ.MQCFT_STRING).int(24).int(MQ.MQCA_Q_NAME).int(819).int(1).raw(0xe9, 0, 0, 0)
      .int(MQ.MQCFT_STRING).int(24).int(MQ.MQCA_BASE_Q_NAME).int(0).int(2).raw(0xc3, 0xa9, 0, 0)
      .build();
    const msg = decodeMessage(data, LE);
    expect(getString(msg, MQ.MQCA_Q_NAME)).toBe('é');
    expect(getString(msg, MQ.MQCA_BASE_Q_NAME)).toBe('é');
  });

  it('decodes 64-bit integers', () => {
    const data = new Builder()
      .header({ command: MQ.MQCMD_INQUIRE_Q_STATUS, count: 1 })
      .int(MQ.MQCFT_INTEGER64).int(24).int(MQ.MQIA_CURRENT_Q_DEPTH).int(0).int64(5_000_000_000n)
      .build();
    expect(decodeMessage(data, BE).parameters[0]).toEqual({ kind: 'int64', id: MQ.MQIA_CURRENT_Q_DEPTH, value: 5_000_000_000n });
  });

  it('reads group members that follow the MQCFGR structure', () => {
    const data = new Builder()
      .header({ command: MQ.MQCMD_INQUIRE_Q_STATUS, count: 2 })
      .int(MQ.MQCFT_GROUP).int(16).int(1234).int(2)
      .int(MQ.MQCFT_INTEGER).int(16).int(MQ.MQIA_OPEN_INPUT_COUNT).int(3)
      .int(MQ.MQCFT_INTEGER).int(16).int(MQ.MQIA_OPEN_OUTPUT_COUNT).int(4)
      .int(MQ.MQCFT_INTEGER).int(16).int(MQ.MQIA_CURRENT_Q_DEPTH).int(7)
      .build();
    const msg = decodeMessage(data, BE);
    expect(msg.parameters).toHaveLength(2);
    const group = msg.parameters[0];
    expect(group?.kind).toBe('group');
    if (group?.kind === 'group') expect(getInt(group.parameters, MQ.MQIA_OPEN_OUTPUT_COUNT)).toBe(4);
    expect(getInt(msg, MQ.MQIA_CURRENT_Q_DEPTH)).toBe(7);
  });

  it('skips unknown structure types using their length', () => {
    const data = new Builder()
      .header({ command: MQ.MQCMD_INQUIRE_Q, count: 2 })
      .int(99).int(12).int(0)
      .int(MQ.MQCFT_INTEGER).int(16).int(MQ.MQIA_Q_TYPE).int(MQ.MQQT_LOCAL)
      .build();
    const msg = decodeMessage(data, BE);
    expect(msg.parameters).toHaveLength(1);
    expect(getInt(msg, MQ.MQIA_Q_TYPE)).toBe(MQ.MQQT_LOCAL);
  });

  it('rejects truncated messages', () => {
    const data = new Builder()
      .header({ command: MQ.MQCMD_INQUIRE_Q, count: 1 })
      .int(MQ.MQCFT_STRING).int(28).int(MQ.MQCA_Q_NAME).int(0).int(8).ascii('ABC')
      .build();
    expect(() => decodeMessage(data, BE)).toThrow(PcfDecodeError);
    expect(() => decodeMessage(new Uint8Array(10), BE)).toThrow(PcfDecodeError);
  });

  it('treats an absent name list as empty', () => {
    const msg = decodeMessage(new Builder().header({ command: MQ.MQCMD_INQUIRE_CHANNEL_NAMES, count: 0 }).build(), BE);
    expect(getStringListOrEmpty(msg, MQ.MQCACH_CHANNEL_NAMES)).toEqual([]);
  });

  it('reports missing and mistyped parameters', () => {
    const msg = decodeMessage(new Builder().header({ command: MQ.MQCMD_INQUIRE_Q, count: 1 })
      .int(MQ.MQCFT_INTEGER).int(16).int(MQ.MQIA_Q_TYPE).int(1).build(), BE);
    expect(() => getString(msg, MQ.MQIA_Q_TYPE)).toThrow(PcfParameterError);
    expect(() => getInt(msg, MQ.MQCA_Q_NAME)).toThrow(/not-found/u);
  });
});

function reply(o: { control?: number; compCode?: number; reason?: number; set?: number[][]; id?: number[] }): PcfMessage {
  const parameters: PcfMessage['parameters'] = [];
  for (const s of o.set ?? []) parameters.push({ kind: 'bytes', id: MQ.MQBACF_RESPONSE_SET, value: Uint8Array.from(s) });
  if (o.id) parameters.push({ kind: 'bytes', id: MQ.MQBACF_RESPONSE_ID, value: Uint8Array.from(o.id) });
  return {
    header: {
      type: MQ.MQCFT_XR_MSG, strucLength: 36, version: 3, command: MQ.MQCMD_INQUIRE_Q_NAMES, msgSeqNumber: 1,
      control: o.control ?? MQ.MQCFC_LAST, compCode: o.compCode ?? 0, reason: o.reason ?? 0, parameterCount: parameters.length,
    },
    parameters,
  };
}

describe('createResponseTracker (MQO-052)', () => {
  it('distributed: completes on MQCFC_LAST', () => {
    const t = createResponseTracker('distributed');
    expect(t.add(reply({ control: MQ.MQCFC_NOT_LAST }))).toBe(false);
    expect(t.add(reply({ control: MQ.MQCFC_LAST }))).toBe(true);
  });

  it('z/OS: waits until every response set has sent its last message', () => {
    const t = createResponseTracker('zos');
    // First reply names the sets that will answer (QSG with two queue managers).
    expect(t.add(reply({ control: MQ.MQCFC_NOT_LAST, id: [1], set: [[2], [3]] }))).toBe(false);
    expect(t.add(reply({ control: MQ.MQCFC_LAST, id: [1] }))).toBe(false);
    expect(t.add(reply({ control: MQ.MQCFC_LAST, id: [2] }))).toBe(false);
    expect(t.add(reply({ control: MQ.MQCFC_NOT_LAST, id: [3] }))).toBe(false);
    expect(t.add(reply({ control: MQ.MQCFC_LAST, id: [3] }))).toBe(true);
  });

  it('z/OS: a single-set reply completes at once', () => {
    const t = createResponseTracker('zos');
    expect(t.add(reply({ control: MQ.MQCFC_LAST, id: [9] }))).toBe(true);
  });
});

describe('throwIfFailed (MQO-053)', () => {
  it('raises the first failed reply', () => {
    const ok = reply({});
    const bad = reply({ compCode: MQ.MQCC_FAILED, reason: MQ.MQRCCF_CHANNEL_NOT_FOUND });
    expect(() => throwIfFailed([ok])).not.toThrow();
    try {
      throwIfFailed([ok, bad]);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(PcfError);
      expect(e).toMatchObject({ compCode: MQ.MQCC_FAILED, reason: MQ.MQRCCF_CHANNEL_NOT_FOUND });
    }
  });
});
