import {
  applyFilter,
  connectionInfo,
  describeConnection,
  formatMqError,
  isReconnectReason,
  pcfNamePattern,
  platformFamily,
  queueManagerUniqueId,
  MQRC,
  type ChannelRow,
  type ConnectionParams,
  type ListenerRow,
  type MqError,
  type ObjectNameFilter,
  type QueueManagerConnection,
  type QueueManagerInfo,
  type QueueRow,
} from '@mqx/mq-core';
import { getString, getStringListOrEmpty, MQ, PcfError, type PcfParameterInput } from '@mqx/pcf';
import {
  channelDefinition,
  channelStatus,
  hasQueueStatus,
  listenerDefinition,
  listenerStatus,
  queueAttributes,
  queueStatus,
  type SendPcf,
} from './details.ts';
import { toMqError } from './errors.ts';
import { close, connect, disconnect, inquire, MQC, mq, open, type HConn } from './mqi.ts';
import { PcfAgent, PcfTimeoutError } from './pcf-agent.ts';
import { inquireQueueWithMqi } from './queue-fallback.ts';

const APPL_NAME = 'MQ Explorer Plus';

/** Thrown by every operation: the serialisable error plus the original cause for logs. */
export class MqOperationError extends Error {
  constructor(readonly error: MqError, override readonly cause?: unknown) {
    super(error.message);
    this.name = 'MqOperationError';
  }
}

function buildCno(params: ConnectionParams): mq.MQCNO {
  const cno = new mq.MQCNO();
  cno.ApplName = APPL_NAME;
  if (params.kind === 'local') {
    cno.Options = MQC.MQCNO_STANDARD_BINDING;
    return cno;
  }
  cno.Options = MQC.MQCNO_CLIENT_BINDING;
  const cd = new mq.MQCD();
  cd.ConnectionName = `${params.host}(${params.port})`;
  cd.ChannelName = params.channel;
  cno.ClientConn = cd;
  if (params.userId) {
    // CON-041: MQCSP, never compatibility mode, so long passwords work.
    const csp = new mq.MQCSP();
    csp.UserId = params.userId;
    csp.Password = params.password ?? '';
    cno.SecurityParms = csp;
  }
  return cno;
}

interface Session {
  hConn: HConn;
  info: QueueManagerInfo;
  pcf: PcfAgent;
}

/** MQO-001: name, CCSID, platform and command queue of the connected queue manager. */
function openSession(params: ConnectionParams): Session {
  const hConn = connect(params.queueManager, buildCno(params));
  try {
    const od = new mq.MQOD();
    od.ObjectType = MQC.MQOT_Q_MGR;
    const qmgr = open(hConn, od, MQC.MQOO_INQUIRE | MQC.MQOO_FAIL_IF_QUIESCING);
    let values: (number | string)[];
    try {
      values = inquire(qmgr, [MQC.MQCA_Q_MGR_NAME, MQC.MQIA_CODED_CHAR_SET_ID, MQC.MQIA_PLATFORM, MQC.MQCA_COMMAND_INPUT_Q_NAME]);
    } finally {
      close(qmgr);
    }
    const [name, ccsid, platform, commandQueue] = values;
    const actualName = String(name).trim();
    const info: QueueManagerInfo = {
      name: actualName,
      ccsid: Number(ccsid),
      platform: Number(platform),
      commandInputQueue: String(commandQueue).trim(),
      uniqueId: queueManagerUniqueId(params, actualName),
      connectionInfo: connectionInfo(params, actualName),
    };
    return { hConn, info, pcf: new PcfAgent(hConn, platformFamily(info.platform), info.commandInputQueue) };
  } catch (e) {
    safeDisconnect(hConn);
    throw e;
  }
}

function safeDisconnect(hConn: HConn): void {
  try {
    disconnect(hConn);
  } catch {
    // Already broken: nothing else to release.
  }
}

/** PCF reasons that mean "no such objects" for a generic inquiry: an empty list, not an error. */
const NOTHING_FOUND = new Set<number>([MQ.MQRCCF_NONE_FOUND, MQ.MQRCCF_CHANNEL_NOT_FOUND]);

function isUnknownObject(error: MqError): boolean {
  return error.reasonCode === MQRC.UNKNOWN_OBJECT_NAME || error.reasonCode === MQ.MQRCCF_CHANNEL_NOT_FOUND;
}

/** Errors for which trying MQINQ instead of PCF is pointless: the queue or the connection is gone. */
function isFinal(error: MqError): boolean {
  return isReconnectReason(error.reasonCode) || isUnknownObject(error);
}

export class IbmQueueManagerConnection implements QueueManagerConnection {
  private session: Session;

  private constructor(
    private readonly params: ConnectionParams,
    session: Session,
  ) {
    this.session = session;
  }

  get info(): QueueManagerInfo {
    return this.session.info;
  }

  /** CON-010: connect, or throw MqOperationError("Connection failed") with the MQ reason. */
  static async connect(params: ConnectionParams): Promise<IbmQueueManagerConnection> {
    try {
      return new IbmQueueManagerConnection(params, openSession(params));
    } catch (e) {
      throw new MqOperationError(
        toMqError(e, 'Connection failed', { Connection: describeConnection(params), Name: params.queueManager }),
        e,
      );
    }
  }

  /**
   * CON-060: retries once after reconnecting on MQRC_HCONN_ERROR / MQRC_CONNECTION_BROKEN.
   * Every MQ call here is synchronous inside the worker, so operations never overlap (MQO-055).
   */
  private run<T>(what: string, details: Record<string, string>, op: (s: Session) => T): Promise<T> {
    const fullDetails = { Connection: this.session.info.connectionInfo, ...details };
    try {
      return Promise.resolve(op(this.session));
    } catch (first) {
      const firstError = toMqError(first, what, fullDetails);
      if (!isReconnectReason(firstError.reasonCode)) return Promise.reject(new MqOperationError(firstError, first));
      try {
        this.session.pcf.close();
        safeDisconnect(this.session.hConn);
        this.session = openSession(this.params);
        return Promise.resolve(op(this.session));
      } catch (second) {
        return Promise.reject(new MqOperationError(toMqError(second, what, fullDetails), second));
      }
    }
  }

  private inquireNames(command: number, parameters: PcfParameterInput[], pick: (reply: Parameters<typeof getStringListOrEmpty>[0]) => string[]): (s: Session) => string[] {
    return (s) => {
      try {
        return s.pcf.send(command, parameters).flatMap(pick);
      } catch (e) {
        if (e instanceof PcfError && NOTHING_FOUND.has(e.reason)) return [];
        throw e;
      }
    };
  }

  listQueueNames(filter: ObjectNameFilter): Promise<string[]> {
    // CON-013: a static list needs no PCF inquiry.
    if (filter.kind === 'static') return Promise.resolve(applyFilter(filter, filter.names));
    return this.run(
      'Cannot list queues',
      {},
      this.inquireNames(
        MQ.MQCMD_INQUIRE_Q_NAMES,
        [
          { kind: 'string', id: MQ.MQCA_Q_NAME, value: pcfNamePattern(filter) },
          { kind: 'int', id: MQ.MQIA_Q_TYPE, value: MQ.MQQT_ALL },
        ],
        (r) => getStringListOrEmpty(r, MQ.MQCACF_Q_NAMES),
      ),
    ).then((names) => applyFilter(filter, names));
  }

  listChannelNames(filter: ObjectNameFilter): Promise<string[]> {
    if (filter.kind === 'static') return Promise.resolve([]); // CON-013: tab hidden
    return this.run(
      'Cannot list channels',
      {},
      this.inquireNames(
        MQ.MQCMD_INQUIRE_CHANNEL_NAMES,
        [
          { kind: 'string', id: MQ.MQCACH_CHANNEL_NAME, value: pcfNamePattern(filter) },
          { kind: 'int', id: MQ.MQIACH_CHANNEL_TYPE, value: MQ.MQCHT_ALL },
        ],
        (r) => getStringListOrEmpty(r, MQ.MQCACH_CHANNEL_NAMES),
      ),
    ).then((names) => applyFilter(filter, names));
  }

  listListenerNames(filter: ObjectNameFilter): Promise<string[]> {
    if (filter.kind === 'static') return Promise.resolve([]);
    return this.run('Cannot list listeners', {}, (s) => {
      try {
        return s.pcf
          .send(MQ.MQCMD_INQUIRE_LISTENER, [{ kind: 'string', id: MQ.MQCACH_LISTENER_NAME, value: pcfNamePattern(filter) }])
          .map((r) => getString(r, MQ.MQCACH_LISTENER_NAME));
      } catch (e) {
        // MQO-011: no listener support (z/OS) means an empty list.
        if (e instanceof PcfError && (e.reason === MQ.MQRCCF_CFH_COMMAND_ERROR || NOTHING_FOUND.has(e.reason))) return [];
        throw e;
      }
    }).then((names) => applyFilter(filter, names));
  }

  describeQueues(names: readonly string[]): Promise<QueueRow[]> {
    return this.describe<QueueRow>('Queue', names, (s, send, name) => {
      let row: QueueRow = { name };
      try {
        row = queueAttributes(send, name);
        return hasQueueStatus(row) ? { ...row, ...queueStatus(send, name) } : row;
      } catch (e) {
        const pcfError = toMqError(e, 'Cannot read the queue');
        if (isFinal(pcfError)) throw e;
        try {
          return { ...row, ...inquireQueueWithMqi(s.hConn, name) };
        } catch (fallback) {
          const error = toMqError(fallback, 'Cannot read the queue', { Queue: name, PCFError: formatMqError(pcfError) });
          if (isFinal(error)) throw fallback;
          return { ...row, error };
        }
      }
    });
  }

  describeChannels(names: readonly string[]): Promise<ChannelRow[]> {
    return this.describe<ChannelRow>('Channel', names, (_s, send, name) => {
      const row = channelDefinition(send, name);
      return { ...row, ...this.partial(() => channelStatus(send, name), 'Cannot read the channel status', { Channel: name }) };
    });
  }

  describeListeners(names: readonly string[]): Promise<ListenerRow[]> {
    return this.describe<ListenerRow>('Listener', names, (_s, send, name) => {
      const row = listenerDefinition(send, name);
      return { ...row, ...this.partial(() => listenerStatus(send, name), 'Cannot read the listener status', { Listener: name }) };
    });
  }

  /** Status of an object whose definition is known: a failure only leaves those columns empty (EXP-008). */
  private partial<T extends object>(read: () => T, what: string, details: Record<string, string>): T | { error: MqError } {
    try {
      return read();
    } catch (e) {
      const error = toMqError(e, what, details);
      if (isReconnectReason(error.reasonCode)) throw e;
      return { error };
    }
  }

  private describe<R extends { name: string; deleted?: boolean; error?: MqError }>(
    kind: string,
    names: readonly string[],
    read: (s: Session, send: SendPcf, name: string) => R,
  ): Promise<R[]> {
    return this.run(`Cannot read ${kind.toLowerCase()} details`, {}, (s) => {
      // Without a command server every inquiry would wait 30 s: after one timeout, stop asking it.
      let timeout: PcfTimeoutError | undefined;
      const send: SendPcf = (command, parameters) => {
        if (timeout) throw timeout;
        try {
          return s.pcf.send(command, parameters);
        } catch (e) {
          if (e instanceof PcfTimeoutError) timeout = e;
          throw e;
        }
      };
      return names.map((name) => {
        try {
          return read(s, send, name);
        } catch (e) {
          const error = toMqError(e, `Cannot read the ${kind.toLowerCase()}`, { [kind]: name });
          if (isReconnectReason(error.reasonCode)) throw e;
          return (isUnknownObject(error) ? { name, deleted: true } : { name, error }) as R;
        }
      });
    });
  }

  disconnect(): Promise<void> {
    this.session.pcf.close();
    safeDisconnect(this.session.hConn);
    return Promise.resolve();
  }
}
