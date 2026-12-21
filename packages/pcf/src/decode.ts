import { decode as decodeText } from '@mqx/codepages';
import { MQ } from './constants.ts';
import type { ByteOrder, PcfHeader, PcfMessage, PcfParameter } from './types.ts';

export class PcfDecodeError extends Error {
  constructor(message: string, readonly offset: number) {
    super(`${message} (at byte ${offset})`);
    this.name = 'PcfDecodeError';
  }
}

/** Byte order of MQ integers for an `MQMD.Encoding` value. */
export function byteOrderOf(mqmdEncoding: number): ByteOrder {
  return (mqmdEncoding & MQ.MQENC_INTEGER_MASK) === MQ.MQENC_INTEGER_REVERSED ? 'little-endian' : 'big-endian';
}

/** `MQMD.Encoding` integer bits for a byte order (MQENC_INTEGER_*; float and decimal bits left at 0). */
export function encodingOf(byteOrder: ByteOrder): number {
  return byteOrder === 'little-endian' ? MQ.MQENC_INTEGER_REVERSED : MQ.MQENC_INTEGER_NORMAL;
}

class ByteReader {
  private readonly view: DataView;
  pos = 0;

  constructor(readonly data: Uint8Array, private readonly littleEndian: boolean) {
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }

  private need(count: number, what: string): void {
    if (count < 0 || this.pos + count > this.data.length) {
      throw new PcfDecodeError(`Truncated PCF message while reading ${what}`, this.pos);
    }
  }

  int32(what: string): number {
    this.need(4, what);
    const v = this.view.getInt32(this.pos, this.littleEndian);
    this.pos += 4;
    return v;
  }

  int64(what: string): bigint {
    this.need(8, what);
    const v = this.view.getBigInt64(this.pos, this.littleEndian);
    this.pos += 8;
    return v;
  }

  bytes(count: number, what: string): Uint8Array {
    this.need(count, what);
    const v = this.data.slice(this.pos, this.pos + count);
    this.pos += count;
    return v;
  }

  seek(position: number, what: string): void {
    if (position < this.pos || position > this.data.length) {
      throw new PcfDecodeError(`Invalid structure length in ${what}`, this.pos);
    }
    this.pos = position;
  }
}

export interface DecodeOptions {
  /** `MQMD.Encoding` of the received message. */
  encoding: number;
  /** `MQMD.CodedCharSetId` of the received message, used for strings whose own CCSID is 0. */
  ccsid: number;
}

/** Decodes a PCF response or command message (MQO-056). Unknown parameter types are skipped. */
export function decodeMessage(data: Uint8Array, options: DecodeOptions): PcfMessage {
  const r = new ByteReader(data, byteOrderOf(options.encoding) === 'little-endian');
  const header = readHeader(r);
  const parameters: PcfParameter[] = [];
  for (let i = 0; i < header.parameterCount; i++) {
    const p = readParameter(r, options.ccsid);
    if (p) parameters.push(p);
  }
  return { header, parameters };
}

function readHeader(r: ByteReader): PcfHeader {
  const header: PcfHeader = {
    type: r.int32('MQCFH.Type'),
    strucLength: r.int32('MQCFH.StrucLength'),
    version: r.int32('MQCFH.Version'),
    command: r.int32('MQCFH.Command'),
    msgSeqNumber: r.int32('MQCFH.MsgSeqNumber'),
    control: r.int32('MQCFH.Control'),
    compCode: r.int32('MQCFH.CompCode'),
    reason: r.int32('MQCFH.Reason'),
    parameterCount: r.int32('MQCFH.ParameterCount'),
  };
  if (header.strucLength !== MQ.MQCFH_STRUC_LENGTH) {
    throw new PcfDecodeError(`Unexpected MQCFH length ${header.strucLength}`, 4);
  }
  return header;
}

function readParameter(r: ByteReader, messageCcsid: number): PcfParameter | undefined {
  const start = r.pos;
  const type = r.int32('parameter type');
  const strucLength = r.int32('parameter length');
  if (strucLength < 8) throw new PcfDecodeError(`Invalid structure length ${strucLength}`, start + 4);
  const end = start + strucLength;
  const text = (bytes: Uint8Array, ccsid: number): string => decodeText(bytes, ccsid === 0 ? messageCcsid : ccsid);

  let result: PcfParameter | undefined;
  switch (type) {
    case MQ.MQCFT_INTEGER: {
      const id = r.int32('MQCFIN.Parameter');
      result = { kind: 'int', id, value: r.int32('MQCFIN.Value') };
      break;
    }
    case MQ.MQCFT_INTEGER_LIST: {
      const id = r.int32('MQCFIL.Parameter');
      const count = r.int32('MQCFIL.Count');
      const values: number[] = [];
      for (let i = 0; i < count; i++) values.push(r.int32('MQCFIL.Values'));
      result = { kind: 'int-list', id, values };
      break;
    }
    case MQ.MQCFT_INTEGER64: {
      const id = r.int32('MQCFIN64.Parameter');
      r.int32('MQCFIN64.Reserved');
      result = { kind: 'int64', id, value: r.int64('MQCFIN64.Value') };
      break;
    }
    case MQ.MQCFT_INTEGER64_LIST: {
      const id = r.int32('MQCFIL64.Parameter');
      const count = r.int32('MQCFIL64.Count');
      const values: bigint[] = [];
      for (let i = 0; i < count; i++) values.push(r.int64('MQCFIL64.Values'));
      result = { kind: 'int64-list', id, values };
      break;
    }
    case MQ.MQCFT_STRING: {
      const id = r.int32('MQCFST.Parameter');
      const ccsid = r.int32('MQCFST.CodedCharSetId');
      const length = r.int32('MQCFST.StringLength');
      result = { kind: 'string', id, ccsid, value: text(r.bytes(length, 'MQCFST.String'), ccsid) };
      break;
    }
    case MQ.MQCFT_STRING_LIST: {
      const id = r.int32('MQCFSL.Parameter');
      const ccsid = r.int32('MQCFSL.CodedCharSetId');
      const count = r.int32('MQCFSL.Count');
      const length = r.int32('MQCFSL.StringLength');
      const values: string[] = [];
      for (let i = 0; i < count; i++) values.push(text(r.bytes(length, 'MQCFSL.Strings'), ccsid));
      result = { kind: 'string-list', id, ccsid, values };
      break;
    }
    case MQ.MQCFT_GROUP: {
      const id = r.int32('MQCFGR.Parameter');
      const count = r.int32('MQCFGR.ParameterCount');
      r.seek(end, `group at byte ${start}`);
      // The members follow the MQCFGR structure; they are not inside its StrucLength.
      const parameters: PcfParameter[] = [];
      for (let i = 0; i < count; i++) {
        const member = readParameter(r, messageCcsid);
        if (member) parameters.push(member);
      }
      return { kind: 'group', id, parameters };
    }
    case MQ.MQCFT_BYTE_STRING: {
      const id = r.int32('MQCFBS.Parameter');
      const length = r.int32('MQCFBS.StringLength');
      result = { kind: 'bytes', id, value: r.bytes(length, 'MQCFBS.String') };
      break;
    }
    default:
      // Group (MQCFGR), filters and other structures are not used by the app yet: skip them.
      result = undefined;
  }

  r.seek(end, `parameter at byte ${start}`);
  return result;
}
