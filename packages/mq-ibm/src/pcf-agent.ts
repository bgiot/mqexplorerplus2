/**
 * PCF engine (spec 08 §4): request to the command server, replies on a temporary dynamic queue.
 */
import { UTF8_CCSID } from '@mqx/codepages';
import {
  createResponseTracker,
  decodeMessage,
  encodeCommand,
  throwIfFailed,
  type ByteOrder,
  type PcfMessage,
  type PcfParameterInput,
  type PcfPlatform,
} from '@mqx/pcf';
import { close, getGrowing, isIbmMqError, MQC, mq, open, put, type HConn, type HObj } from './mqi.ts';

const MODEL_QUEUE = 'SYSTEM.DEFAULT.MODEL.QUEUE';
/** MQO-050: replies are awaited 30 s. */
export const PCF_WAIT_MS = 30_000;
const NATIVE_BYTE_ORDER: ByteOrder = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1 ? 'little-endian' : 'big-endian';

export class PcfTimeoutError extends Error {
  constructor(
    readonly command: number,
    waitMs: number,
  ) {
    super(`No reply from the command server within ${waitMs / 1000} s`);
    this.name = 'PcfTimeoutError';
  }
}

/** Opens a queue that commands need. That one is missing says nothing about the object the command is for, so it is another error. */
function openOwn(hConn: HConn, od: mq.MQOD, options: number): HObj {
  const name = od.ObjectName;
  try {
    return open(hConn, od, options | MQC.MQOO_FAIL_IF_QUIESCING);
  } catch (e) {
    if (isIbmMqError(e) && e.mqrc === MQC.MQRC_UNKNOWN_OBJECT_NAME) throw new Error(`${name}, which commands need, does not exist`, { cause: e });
    throw e;
  }
}

export class PcfAgent {
  private replyQueue: { hObj: HObj; name: string } | undefined;
  private commandQueue: HObj | undefined;
  private sentCount = 0;

  constructor(
    private readonly hConn: HConn,
    private readonly platform: PcfPlatform,
    private readonly commandQueueName: string,
  ) {}

  /** Number of commands handed to the queue manager. Once sent, a command may run even if its reply never comes. */
  get sent(): number {
    return this.sentCount;
  }

  /** MQO-054 [C]: one reply queue per connection, opened on first use and kept. */
  private ensureQueues(): { reply: { hObj: HObj; name: string }; command: HObj } {
    if (!this.replyQueue) {
      const od = new mq.MQOD();
      od.ObjectName = MODEL_QUEUE;
      // Input only: no MQOO_INQUIRE, so users need just +get on the model queue (MQO-057).
      const hObj = openOwn(this.hConn, od, MQC.MQOO_INPUT_AS_Q_DEF);
      this.replyQueue = { hObj, name: od.ObjectName.trim() };
    }
    if (!this.commandQueue) {
      const od = new mq.MQOD();
      od.ObjectName = this.commandQueueName;
      this.commandQueue = openOwn(this.hConn, od, MQC.MQOO_OUTPUT);
    }
    return { reply: this.replyQueue, command: this.commandQueue };
  }

  /** Sends one command and returns all its replies; throws PcfError for a failed reply (MQO-053). */
  send(command: number, parameters: readonly PcfParameterInput[], waitMs = PCF_WAIT_MS): PcfMessage[] {
    const replies = this.sendRaw(command, parameters, waitMs);
    throwIfFailed(replies);
    return replies;
  }

  /** Like `send`, without turning failed replies into an error. */
  sendRaw(command: number, parameters: readonly PcfParameterInput[], waitMs = PCF_WAIT_MS): PcfMessage[] {
    const { reply, command: commandQueue } = this.ensureQueues();

    const md = new mq.MQMD();
    md.MsgType = MQC.MQMT_REQUEST;
    md.Format = MQC.MQFMT_ADMIN;
    md.ReplyToQ = reply.name;
    md.Encoding = MQC.MQENC_NATIVE; // matches NATIVE_BYTE_ORDER used to encode the body
    md.CodedCharSetId = UTF8_CCSID;
    md.Feedback = MQC.MQFB_NONE;
    md.Report = MQC.MQRO_NONE;
    const pmo = new mq.MQPMO();
    pmo.Options = MQC.MQPMO_NEW_MSG_ID | MQC.MQPMO_NO_SYNCPOINT | MQC.MQPMO_FAIL_IF_QUIESCING;

    const body = encodeCommand(command, parameters, { platform: this.platform, byteOrder: NATIVE_BYTE_ORDER });
    put(commandQueue, md, pmo, Buffer.from(body.buffer, body.byteOffset, body.byteLength));
    this.sentCount++;
    const correlId = Buffer.from(md.MsgId);

    const tracker = createResponseTracker(this.platform);
    const replies: PcfMessage[] = [];
    for (;;) {
      let got: ReturnType<typeof getGrowing>;
      try {
        got = getGrowing(
          reply.hObj,
          () => {
            const rmd = new mq.MQMD();
            rmd.CorrelId = correlId;
            // Ask MQ to convert MQFMT_ADMIN replies to our encoding and UTF-8 (z/OS answers in EBCDIC).
            rmd.Encoding = md.Encoding;
            rmd.CodedCharSetId = UTF8_CCSID;
            return rmd;
          },
          () => {
            const gmo = new mq.MQGMO();
            gmo.Options = MQC.MQGMO_WAIT | MQC.MQGMO_FAIL_IF_QUIESCING | MQC.MQGMO_CONVERT | MQC.MQGMO_NO_SYNCPOINT;
            gmo.MatchOptions = MQC.MQMO_MATCH_CORREL_ID;
            gmo.WaitInterval = waitMs;
            return gmo;
          },
          64 * 1024,
        );
      } catch (e) {
        if (e instanceof mq.MQError && e.mqrc === MQC.MQRC_NO_MSG_AVAILABLE) throw new PcfTimeoutError(command, waitMs);
        throw e;
      }
      // If conversion failed (CC=1), the data is in the sender's encoding/CCSID: decode with what the MQMD says.
      const message = decodeMessage(new Uint8Array(got.data), { encoding: got.md.Encoding, ccsid: got.md.CodedCharSetId });
      replies.push(message);
      if (tracker.add(message)) return replies;
    }
  }

  /** Closes the queues; the temporary dynamic reply queue is deleted by MQ when closed. */
  close(): void {
    for (const hObj of [this.commandQueue, this.replyQueue?.hObj]) {
      if (!hObj) continue;
      try {
        close(hObj);
      } catch {
        // The connection may already be gone; nothing to clean up then.
      }
    }
    this.commandQueue = undefined;
    this.replyQueue = undefined;
  }
}
