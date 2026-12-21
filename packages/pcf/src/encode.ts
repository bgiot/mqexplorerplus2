import { encodeUtf8 } from '@mqx/codepages';
import { MQ } from './constants.ts';
import type { ByteOrder, PcfParameterInput, PcfPlatform } from './types.ts';

/** Number of padding bytes to reach a multiple of 4. */
export function pad4(length: number): number {
  return (4 - (length % 4)) % 4;
}

class ByteWriter {
  private buf = new Uint8Array(256);
  private view = new DataView(this.buf.buffer);
  private pos = 0;

  constructor(private readonly littleEndian: boolean) {}

  private ensure(extra: number): void {
    if (this.pos + extra <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.pos + extra) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.pos));
    this.buf = next;
    this.view = new DataView(next.buffer);
  }

  int32(value: number): void {
    this.ensure(4);
    this.view.setInt32(this.pos, value, this.littleEndian);
    this.pos += 4;
  }

  bytes(value: Uint8Array): void {
    this.ensure(value.length);
    this.buf.set(value, this.pos);
    this.pos += value.length;
  }

  zeros(count: number): void {
    this.ensure(count);
    this.buf.fill(0, this.pos, this.pos + count);
    this.pos += count;
  }

  result(): Uint8Array {
    return this.buf.slice(0, this.pos);
  }
}

export interface EncodeOptions {
  platform: PcfPlatform;
  byteOrder: ByteOrder;
}

/**
 * Builds a PCF command message (MQCFH + parameters), MQO-051 and MQO-056.
 * Distributed queue managers get MQCFT_COMMAND / version 1, z/OS gets MQCFT_COMMAND_XR / version 3.
 * The caller puts it with `MQMD.Format = MQFMT_ADMIN`, `MQMD.Encoding` matching `byteOrder` and
 * `MQMD.CodedCharSetId = 1208` (strings are written as UTF-8 with structure CCSID 0).
 */
export function encodeCommand(command: number, parameters: readonly PcfParameterInput[], options: EncodeOptions): Uint8Array {
  const w = new ByteWriter(options.byteOrder === 'little-endian');
  const zos = options.platform === 'zos';

  w.int32(zos ? MQ.MQCFT_COMMAND_XR : MQ.MQCFT_COMMAND);
  w.int32(MQ.MQCFH_STRUC_LENGTH);
  w.int32(zos ? MQ.MQCFH_VERSION_3 : MQ.MQCFH_VERSION_1);
  w.int32(command);
  w.int32(1); // MsgSeqNumber
  w.int32(MQ.MQCFC_LAST);
  w.int32(MQ.MQCC_OK);
  w.int32(0); // Reason
  w.int32(parameters.length);

  for (const p of parameters) writeParameter(w, p);
  return w.result();
}

function writeParameter(w: ByteWriter, p: PcfParameterInput): void {
  switch (p.kind) {
    case 'int':
      w.int32(MQ.MQCFT_INTEGER);
      w.int32(MQ.MQCFIN_STRUC_LENGTH);
      w.int32(p.id);
      w.int32(p.value);
      return;

    case 'int-list':
      w.int32(MQ.MQCFT_INTEGER_LIST);
      w.int32(MQ.MQCFIL_STRUC_LENGTH_FIXED + p.values.length * 4);
      w.int32(p.id);
      w.int32(p.values.length);
      for (const v of p.values) w.int32(v);
      return;

    case 'string': {
      const data = encodeUtf8(p.value);
      const padding = pad4(MQ.MQCFST_STRUC_LENGTH_FIXED + data.length);
      w.int32(MQ.MQCFT_STRING);
      w.int32(MQ.MQCFST_STRUC_LENGTH_FIXED + data.length + padding);
      w.int32(p.id);
      w.int32(0); // CodedCharSetId: same as the message
      w.int32(data.length);
      w.bytes(data);
      w.zeros(padding);
      return;
    }

    case 'string-list': {
      // Every string in an MQCFSL has the same length: pad the shorter ones with blanks.
      // (v1 used the first string's length and truncated longer ones.)
      const encoded = p.values.map((v) => encodeUtf8(v));
      const stringLength = encoded.reduce((max, e) => Math.max(max, e.length), 0);
      const dataLength = encoded.length * stringLength;
      const padding = pad4(MQ.MQCFSL_STRUC_LENGTH_FIXED + dataLength);
      w.int32(MQ.MQCFT_STRING_LIST);
      w.int32(MQ.MQCFSL_STRUC_LENGTH_FIXED + dataLength + padding);
      w.int32(p.id);
      w.int32(0); // CodedCharSetId
      w.int32(encoded.length);
      w.int32(stringLength);
      for (const e of encoded) {
        w.bytes(e);
        w.bytes(new Uint8Array(stringLength - e.length).fill(0x20));
      }
      w.zeros(padding);
      return;
    }

    case 'bytes': {
      const padding = pad4(MQ.MQCFBS_STRUC_LENGTH_FIXED + p.value.length);
      w.int32(MQ.MQCFT_BYTE_STRING);
      w.int32(MQ.MQCFBS_STRUC_LENGTH_FIXED + p.value.length + padding);
      w.int32(p.id);
      w.int32(p.value.length);
      w.bytes(p.value);
      w.zeros(padding);
      return;
    }
  }
}
