/** Queue details with MQINQ, for users without access to the command server (spec 08 §3.2 step 3). */
import type { QueueRow } from '@mqx/mq-core';
import { compact, queueType } from './details.ts';
import { close, inquire, MQC, mq, open, type HConn } from './mqi.ts';

export function inquireQueueWithMqi(hConn: HConn, name: string): QueueRow {
  const od = new mq.MQOD();
  od.ObjectName = name;
  const hObj = open(hConn, od, MQC.MQOO_INQUIRE | MQC.MQOO_FAIL_IF_QUIESCING);
  // Opening a model queue creates a dynamic queue: recognise it by the changed name and leave nothing behind.
  const isModel = od.ObjectName.trim() !== name.trim();
  try {
    if (isModel) return { name, type: 'model' };
    // Selectors depend on the queue type (an alias has no depth), so the type comes first.
    const [type] = inquire(hObj, [MQC.MQIA_Q_TYPE]).map(Number);
    const putInhibited = (v: number | string | undefined) => Number(v) === MQC.MQQA_PUT_INHIBITED;
    const getInhibited = (v: number | string | undefined) => Number(v) === MQC.MQQA_GET_INHIBITED;
    const text = (v: number | string | undefined) => String(v ?? '').trim() || undefined;

    if (type === MQC.MQQT_ALIAS) {
      const [base, get, put] = inquire(hObj, [MQC.MQCA_BASE_Q_NAME, MQC.MQIA_INHIBIT_GET, MQC.MQIA_INHIBIT_PUT]);
      return compact<QueueRow>({ name, type: 'alias', baseQueue: text(base), getInhibited: getInhibited(get), putInhibited: putInhibited(put) });
    }
    if (type === MQC.MQQT_REMOTE) {
      const [put, remote, manager, xmit] = inquire(hObj, [
        MQC.MQIA_INHIBIT_PUT,
        MQC.MQCA_REMOTE_Q_NAME,
        MQC.MQCA_REMOTE_Q_MGR_NAME,
        MQC.MQCA_XMIT_Q_NAME,
      ]);
      return compact<QueueRow>({
        name,
        type: 'remote',
        putInhibited: putInhibited(put),
        remoteQueue: text(remote),
        remoteQueueManager: text(manager),
        transmissionQueue: text(xmit),
      });
    }
    if (type !== MQC.MQQT_LOCAL) return { name, type: 'unknown' };
    const [usage, maxDepth, get, put, depth, openInput, openOutput] = inquire(hObj, [
      MQC.MQIA_USAGE,
      MQC.MQIA_MAX_Q_DEPTH,
      MQC.MQIA_INHIBIT_GET,
      MQC.MQIA_INHIBIT_PUT,
      MQC.MQIA_CURRENT_Q_DEPTH,
      MQC.MQIA_OPEN_INPUT_COUNT,
      MQC.MQIA_OPEN_OUTPUT_COUNT,
    ]);
    return {
      name,
      type: queueType(type, Number(usage)),
      maxDepth: Number(maxDepth),
      getInhibited: getInhibited(get),
      putInhibited: putInhibited(put),
      depth: Number(depth),
      openInput: Number(openInput),
      openOutput: Number(openOutput),
      uncommitted: 'unknown',
    };
  } finally {
    close(hObj, isModel ? MQC.MQCO_DELETE_PURGE : MQC.MQCO_NONE);
  }
}
