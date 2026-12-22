import type { MessageDescriptor } from '@mqx/mq-core';

type FieldsOf<T> = { [K in keyof MessageDescriptor]-?: NonNullable<MessageDescriptor[K]> extends T ? K : never }[keyof MessageDescriptor];

export type Attribute =
  /** Lines of the format that MQ sets by itself. */
  | { code: 'VER'; kind: 'version' }
  | { code: string; kind: 'int'; field: FieldsOf<number> }
  | {
      code: string;
      kind: 'hex' | 'text';
      field: FieldsOf<Uint8Array>;
      length: number;
      /** Subject to the conversion of IDs (DMP-050). */
      id?: true;
      /** Another way to write the same field, which is read only. */
      readOnly?: true;
    };

/** MQMD lines (spec 06 §1.3), in the order they are written. */
export const ATTRIBUTES: readonly Attribute[] = [
  { code: 'VER', kind: 'version' },
  { code: 'RPT', kind: 'int', field: 'report' },
  { code: 'MST', kind: 'int', field: 'msgType' },
  { code: 'EXP', kind: 'int', field: 'expiry' },
  { code: 'FDB', kind: 'int', field: 'feedback' },
  { code: 'ENC', kind: 'int', field: 'encoding' },
  { code: 'CCS', kind: 'int', field: 'ccsid' },
  { code: 'FMT', kind: 'text', field: 'format', length: 8 },
  { code: 'PRI', kind: 'int', field: 'priority' },
  { code: 'PER', kind: 'int', field: 'persistence' },
  { code: 'MSI', kind: 'hex', field: 'msgId', length: 24, id: true },
  { code: 'COI', kind: 'hex', field: 'correlId', length: 24, id: true },
  { code: 'BOC', kind: 'int', field: 'backoutCount' },
  { code: 'RTQ', kind: 'text', field: 'replyToQ', length: 48 },
  { code: 'RTM', kind: 'text', field: 'replyToQMgr', length: 48 },
  { code: 'USR', kind: 'text', field: 'userId', length: 12 },
  { code: 'ACC', kind: 'hex', field: 'accountingToken', length: 32 },
  { code: 'AID', kind: 'text', field: 'applIdentityData', length: 32, readOnly: true },
  { code: 'AIX', kind: 'hex', field: 'applIdentityData', length: 32 },
  { code: 'PAT', kind: 'int', field: 'putApplType' },
  { code: 'PAN', kind: 'text', field: 'putApplName', length: 28 },
  { code: 'PTD', kind: 'text', field: 'putDate', length: 8 },
  { code: 'PTT', kind: 'text', field: 'putTime', length: 8 },
  { code: 'AOD', kind: 'text', field: 'applOriginData', length: 4, readOnly: true },
  { code: 'AOX', kind: 'hex', field: 'applOriginData', length: 4 },
  { code: 'GRP', kind: 'hex', field: 'groupId', length: 24, id: true },
  { code: 'MSQ', kind: 'int', field: 'msgSeqNumber' },
  { code: 'OFF', kind: 'int', field: 'offset' },
  { code: 'MSF', kind: 'int', field: 'msgFlags' },
  { code: 'ORL', kind: 'int', field: 'originalLength' },
];

/** Values of a new MQMD (MQMD_DEFAULT), for fields a message does not have. */
export const INT_DEFAULTS: Partial<Record<FieldsOf<number>, number>> = {
  msgType: 8, // MQMT_DATAGRAM
  expiry: -1, // MQEI_UNLIMITED
  encoding: 546, // MQENC_NATIVE
  priority: -1, // MQPRI_PRIORITY_AS_Q_DEF
  persistence: 2, // MQPER_PERSISTENCE_AS_Q_DEF
  msgSeqNumber: 1,
  originalLength: -1, // MQOL_UNDEFINED
};
