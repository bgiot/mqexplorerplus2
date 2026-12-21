/** Byte order of MQ integers, from `MQMD.Encoding & MQENC_INTEGER_MASK`. */
export type ByteOrder = 'big-endian' | 'little-endian';

/** Queue manager family: decides the PCF header type and how the end of a response is found (MQO-051, MQO-052). */
export type PcfPlatform = 'distributed' | 'zos';

/** MQCFH: the header of every PCF message. */
export interface PcfHeader {
  type: number;
  strucLength: number;
  version: number;
  command: number;
  msgSeqNumber: number;
  control: number;
  compCode: number;
  reason: number;
  parameterCount: number;
}

/** One PCF parameter structure. `ccsid` is the structure's own CodedCharSetId (0 = the message CCSID). */
export type PcfParameter =
  | { kind: 'int'; id: number; value: number }
  | { kind: 'int-list'; id: number; values: number[] }
  | { kind: 'int64'; id: number; value: bigint }
  | { kind: 'int64-list'; id: number; values: bigint[] }
  | { kind: 'string'; id: number; value: string; ccsid: number }
  | { kind: 'string-list'; id: number; values: string[]; ccsid: number }
  | { kind: 'bytes'; id: number; value: Uint8Array }
  /** MQCFGR: a group whose member parameters follow it in the message. */
  | { kind: 'group'; id: number; parameters: PcfParameter[] };

/** Parameters accepted when building a command. Strings are written as UTF-8 with CCSID 0 (the message CCSID). */
export type PcfParameterInput =
  | { kind: 'int'; id: number; value: number }
  | { kind: 'int-list'; id: number; values: readonly number[] }
  | { kind: 'string'; id: number; value: string }
  | { kind: 'string-list'; id: number; values: readonly string[] }
  | { kind: 'bytes'; id: number; value: Uint8Array };

export interface PcfMessage {
  header: PcfHeader;
  parameters: PcfParameter[];
}
