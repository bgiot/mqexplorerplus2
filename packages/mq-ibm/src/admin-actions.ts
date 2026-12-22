/** Changes to queues, channels and listeners (spec 08 §3.3 to §3.5). */
import type { ChannelChange, EmptyProgress, ListenerChange, QueueChange } from '@mqx/mq-core';
import { findParameter, MQ, PcfError, type PcfParameterInput } from '@mqx/pcf';
import type { SendPcf } from './details.ts';
import { close, get, isIbmMqError, MQC, mq, open, set, type HConn } from './mqi.ts';

const str = (id: number, value: string): PcfParameterInput => ({ kind: 'string', id, value });
const int = (id: number, value: number): PcfParameterInput => ({ kind: 'int', id, value });

type Inhibit = Extract<QueueChange, { type: 'get' | 'put' }>;

function inhibitAttribute({ type, inhibited }: Inhibit): [selector: number, value: number] {
  return type === 'get'
    ? [MQ.MQIA_INHIBIT_GET, inhibited ? MQ.MQQA_GET_INHIBITED : MQ.MQQA_GET_ALLOWED]
    : [MQ.MQIA_INHIBIT_PUT, inhibited ? MQ.MQQA_PUT_INHIBITED : MQ.MQQA_PUT_ALLOWED];
}

export function setInhibit(send: SendPcf, queue: string, change: Inhibit): void {
  // The command needs the type the queue has now, which the list may not know any more.
  const reply = send(MQ.MQCMD_INQUIRE_Q, [str(MQ.MQCA_Q_NAME, queue), { kind: 'int-list', id: MQ.MQIACF_Q_ATTRS, values: [MQ.MQIA_Q_TYPE] }])[0];
  const type = reply && findParameter(reply, MQ.MQIA_Q_TYPE);
  if (type?.kind !== 'int') throw new Error('The queue manager did not return the queue type');
  const [selector, value] = inhibitAttribute(change);
  send(MQ.MQCMD_CHANGE_Q, [str(MQ.MQCA_Q_NAME, queue), int(MQ.MQIA_Q_TYPE, type.value), int(selector, value)]);
}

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

export function truncateQueue(send: SendPcf, queue: string): void {
  send(MQ.MQCMD_CLEAR_Q, [str(MQ.MQCA_Q_NAME, queue)]);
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

const STOP_MODES = { quiesce: MQ.MQMODE_QUIESCE, force: MQ.MQMODE_FORCE, terminate: MQ.MQMODE_TERMINATE };

export function changeChannel(send: SendPcf, channel: string, change: ChannelChange): void {
  const name = str(MQ.MQCACH_CHANNEL_NAME, channel);
  switch (change.type) {
    case 'start':
      send(MQ.MQCMD_START_CHANNEL, [name]);
      return;
    case 'stop':
      try {
        send(MQ.MQCMD_STOP_CHANNEL, [
          name,
          int(MQ.MQIACF_MODE, STOP_MODES[change.mode]),
          ...(change.inactive ? [int(MQ.MQIACH_CHANNEL_STATUS, MQ.MQCHS_INACTIVE)] : []),
        ]);
      } catch (e) {
        // MQ says so when nothing was running, and still marks the channel as stopped: that is what was asked.
        if (!(e instanceof PcfError && e.reason === MQ.MQRCCF_CHANNEL_NOT_ACTIVE)) throw e;
      }
      return;
    case 'reset':
      send(MQ.MQCMD_RESET_CHANNEL, [name, int(MQ.MQIACH_MSG_SEQUENCE_NUMBER, change.sequenceNumber)]);
      return;
    case 'resolve':
      send(MQ.MQCMD_RESOLVE_CHANNEL, [name, int(MQ.MQIACH_IN_DOUBT, change.action === 'commit' ? MQ.MQIDO_COMMIT : MQ.MQIDO_BACKOUT)]);
  }
}

export function changeListener(send: SendPcf, listener: string, change: ListenerChange): void {
  send(change.type === 'start' ? MQ.MQCMD_START_CHANNEL_LISTENER : MQ.MQCMD_STOP_CHANNEL_LISTENER, [str(MQ.MQCACH_LISTENER_NAME, listener)]);
}
