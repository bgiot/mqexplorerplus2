/** Changes to queues with MQI calls (spec 08 §3.3). */
import type { EmptyProgress } from '@mqx/mq-core';
import { inhibitAttribute, type Inhibit } from './admin-commands.ts';
import { close, get, isIbmMqError, MQC, mq, open, set, type HConn } from './mqi.ts';

/** MQSET, for users without access to the command server. */
export function setInhibitWithMqi(hConn: HConn, queue: string, change: Inhibit): void {
  const od = new mq.MQOD();
  od.ObjectName = queue;
  const hObj = open(hConn, od, MQC.MQOO_SET | MQC.MQOO_FAIL_IF_QUIESCING);
  // Opening a model queue creates a dynamic queue: changing that one would do nothing useful.
  const isModel = od.ObjectName.trim() !== queue;
  try {
    if (isModel) throw new Error('A model queue can only be changed through the command server');
    set(hObj, ...inhibitAttribute(change));
  } finally {
    close(hObj, isModel ? MQC.MQCO_DELETE_PURGE : MQC.MQCO_NONE);
  }
}

const EMPTY_MS = 250;

/** Deletes messages for a short while, so the caller can show progress and stop in between. */
export function emptyQueue(hConn: HConn, queue: string): EmptyProgress {
  const od = new mq.MQOD();
  od.ObjectName = queue;
  const hObj = open(hConn, od, MQC.MQOO_INPUT_SHARED | MQC.MQOO_FAIL_IF_QUIESCING);
  let deleted = 0;
  const isModel = od.ObjectName.trim() !== queue;
  try {
    if (isModel) throw new Error('A model queue holds no messages');
    const stopAt = Date.now() + EMPTY_MS;
    do {
      const gmo = new mq.MQGMO();
      // Accepting a truncated message removes it without transferring its body.
      gmo.Options = MQC.MQGMO_NO_WAIT | MQC.MQGMO_NO_SYNCPOINT | MQC.MQGMO_FAIL_IF_QUIESCING | MQC.MQGMO_ACCEPT_TRUNCATED_MSG | MQC.MQGMO_NO_PROPERTIES;
      gmo.MatchOptions = MQC.MQMO_NONE;
      try {
        get(hObj, new mq.MQMD(), gmo, Buffer.alloc(0));
      } catch (e) {
        if (isIbmMqError(e) && e.mqrc === MQC.MQRC_NO_MSG_AVAILABLE) return { deleted, empty: true };
        throw e;
      }
      deleted++;
    } while (Date.now() < stopAt);
    return { deleted, empty: false };
  } finally {
    closeQuietly(() => close(hObj, isModel ? MQC.MQCO_DELETE_PURGE : MQC.MQCO_NONE));
  }
}

/** The messages are gone whatever the close says, and an earlier error matters more. */
function closeQuietly(op: () => void): void {
  try {
    op();
  } catch {
    // Nothing left to do.
  }
}
