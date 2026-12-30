import {
  applyFilter,
  compileTextCriterion,
  connectionInfo,
  describeConnection,
  formatMqError,
  isReconnectReason,
  isUncertainReason,
  pcfNamePattern,
  platformFamily,
  queueManagerUniqueId,
  MQRC,
  type BodyCriterion,
  type BrowseChunk,
  type ChannelChange,
  type BrowseRequest,
  type ChannelRow,
  type ConnectionParams,
  type EmptyProgress,
  type ListenerChange,
  type ListenerRow,
  type LoadRequest,
  type LoadSession,
  type MessageBody,
  type MessageKey,
  type MessageProperties,
  type MqError,
  type ObjectNameFilter,
  type PutRequest,
  type QueueChange,
  type QueueManagerConnection,
  type QueueManagerInfo,
  type QueueRow,
  type UnloadRequest,
  type UnloadSession,
} from '@mqx/mq-core';
import { UnencodableTextError, UTF8_CCSID, UnsupportedCcsidError } from '@mqx/codepages';
import { getString, getStringListOrEmpty, MQ, PcfError, type PcfParameterInput } from '@mqx/pcf';
import { emptyQueue, setInhibitWithMqi } from './admin-actions.ts';
import { changeChannel, changeListener, setInhibit, truncateQueue } from './admin-commands.ts';
import { BrowseCursor, readMessage } from './browse.ts';
import {
  channelDefinition,
  channelStatus,
  hasQueueStatus,
  listenerDefinition,
  listenerStatus,
  queueAttributes,
  queueManagerCcsid,
  queueStatus,
  type SendPcf,
} from './details.ts';
import { openLoad, openUnload } from './dump-sessions.ts';
import { toMqError } from './errors.ts';
import { deleteMessages, forwardMessages, putMessages, readBodies, toBodies } from './message-actions.ts';
import { readProperties } from './properties.ts';
import { close, connect, disconnect, inquire, MQC, mq, open, type HConn } from './mqi.ts';
import { PcfAgent, PcfTimeoutError } from './pcf-agent.ts';
import { inquireQueueWithMqi } from './queue-fallback.ts';

const APPL_NAME = 'MQ Explorer Plus 2';

/** Thrown by every operation: the serialisable error plus the original cause for logs. */
export class MqOperationError extends Error {
  constructor(readonly error: MqError, override readonly cause?: unknown) {
    super(error.message);
    this.name = 'MqOperationError';
  }
}

function buildCno(params: ConnectionParams, applicationName = APPL_NAME): mq.MQCNO {
  const cno = new mq.MQCNO();
  cno.ApplName = applicationName;
  if (params.kind === 'local') {
    cno.Options = MQC.MQCNO_STANDARD_BINDING;
    return cno;
  }
  cno.Options = MQC.MQCNO_CLIENT_BINDING | (params.reconnect ? MQC.MQCNO_RECONNECT_Q_MGR : MQC.MQCNO_RECONNECT_DISABLED);
  const { tls } = params;
  if (params.ccdtUrl === undefined) {
    const cd = new mq.MQCD();
    cd.ConnectionName = `${params.host}(${params.port})`;
    cd.ChannelName = params.channel;
    if (tls) cd.SSLCipherSpec = tls.cipherSpec;
    if (tls?.peerName) cd.SSLPeerName = tls.peerName;
    if (params.securityExit) {
      cd.SecurityExit = params.securityExit.name;
      if (params.securityExit.data) cd.SecurityUserData = params.securityExit.data;
    }
    cno.ClientConn = cd;
  } else cno.CCDTUrl = params.ccdtUrl; // its channel has the cipher, the peer name and the exits
  if (tls) {
    const sco = new mq.MQSCO();
    sco.KeyRepository = tls.keyRepository;
    if (tls.keyRepositoryPassword) sco.KeyRepoPassword = tls.keyRepositoryPassword;
    if (tls.certificateLabel) sco.CertificateLabel = tls.certificateLabel;
    sco.FipsRequired = tls.fips ?? false;
    cno.SSLConfig = sco;
  }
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

/** MQO-001: name, platform and command queue of the connected queue manager, and its CCSID over a local connection. */
function openSession(params: ConnectionParams, applicationName?: string): Session {
  const hConn = connect(params.queueManager, buildCno(params, applicationName));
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
      // A client connection answers with the CCSID of this computer: see readCcsid.
      ...(params.kind === 'local' ? { ccsid: Number(ccsid) } : {}),
      platform: Number(platform),
      commandInputQueue: String(commandQueue).trim(),
      uniqueId: queueManagerUniqueId(params, actualName),
      connectionInfo: connectionInfo(params, actualName),
      ...(params.kind === 'remote' && params.ccdtUrl === undefined ? { channel: params.channel } : {}),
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

/** Opening a queue manager does not wait long for its CCSID. */
const CCSID_WAIT_MS = 5000;
/**
 * For message text without a CCSID of its own, and for the texts of descriptors (MQO-005). Only a local connection knows
 * the CCSID of the queue manager here; over a client connection MQ translates descriptors to UTF-8.
 */
const textCcsid = ({ info }: Session): number => info.ccsid ?? UTF8_CCSID;

/** PCF reasons that mean "no such objects" for a generic inquiry: an empty list, not an error. */
const NOTHING_FOUND = new Set<number>([MQ.MQRCCF_NONE_FOUND, MQ.MQRCCF_CHANNEL_NOT_FOUND]);

function isUnknownObject(error: MqError): boolean {
  return error.reasonCode === MQRC.UNKNOWN_OBJECT_NAME || error.reasonCode === MQ.MQRCCF_CHANNEL_NOT_FOUND;
}

/** Errors for which trying MQINQ instead of PCF is pointless: the queue or the connection is gone. */
function isFinal(error: MqError): boolean {
  return isReconnectReason(error.reasonCode) || isUnknownObject(error);
}

export interface ConnectionOptions {
  /** MQO-021: read and change queues through the MQI, for users who may not use the command server. */
  avoidPcf?: boolean;
  /** Shown by the queue manager for this connection. */
  applicationName?: string;
}

export class IbmQueueManagerConnection implements QueueManagerConnection {
  private session: Session;
  private readonly browses = new Map<number, BrowseCursor>();
  private nextBrowseId = 1;
  /** By queue, what its last browse read; only when the MQ client reconnects by itself. */
  private readonly seen = new Map<string, Set<string>>();

  private constructor(
    private readonly params: ConnectionParams,
    session: Session,
    private readonly options: ConnectionOptions,
  ) {
    this.session = session;
  }

  get info(): QueueManagerInfo {
    return this.session.info;
  }

  readCcsid(): Promise<number | undefined> {
    const { info, pcf } = this.session;
    if (info.ccsid !== undefined || this.options.avoidPcf) return Promise.resolve(info.ccsid);
    try {
      return Promise.resolve(queueManagerCcsid((command, parameters) => pcf.send(command, parameters, CCSID_WAIT_MS)));
    } catch {
      return Promise.resolve(undefined); // no command server, or no authority for it: the connection works without
    }
  }

  /** CON-010: connect, or throw MqOperationError("Connection failed") with the MQ reason. */
  static async connect(params: ConnectionParams, options: ConnectionOptions = {}): Promise<IbmQueueManagerConnection> {
    try {
      return new IbmQueueManagerConnection(params, openSession(params, options.applicationName), options);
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
   * `mayRepeat` says whether it is safe to run `op` again: never once messages have been put.
   */
  private run<T>(what: string, details: Record<string, string>, op: (s: Session) => T, mayRepeat: () => boolean = () => true): Promise<T> {
    const fullDetails = { Connection: this.session.info.connectionInfo, ...details };
    try {
      return Promise.resolve(op(this.session));
    } catch (first) {
      const firstError = toMqError(first, what, fullDetails);
      if (!isReconnectReason(firstError.reasonCode) || !mayRepeat()) return Promise.reject(new MqOperationError(firstError, first));
      try {
        this.session.pcf.close();
        safeDisconnect(this.session.hConn);
        this.session = openSession(this.params, this.options.applicationName);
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
      if (this.options.avoidPcf) {
        try {
          return inquireQueueWithMqi(s.hConn, name);
        } catch (e) {
          const error = toMqError(e, 'Cannot read the queue', { Queue: name });
          if (isFinal(error)) throw e;
          return { name, error };
        }
      }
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

  startBrowse(request: BrowseRequest): Promise<number> {
    let seen: Set<string> | undefined;
    if (this.params.kind === 'remote' && this.params.reconnect) {
      seen = (request.after && this.seen.get(request.queue)) ?? new Set();
      this.seen.set(request.queue, seen);
    }
    const cursor = new BrowseCursor(request, seen);
    return this.run('Cannot browse the queue', { Queue: request.queue }, (s) => {
      cursor.open(s.hConn);
      const id = this.nextBrowseId++;
      this.browses.set(id, cursor);
      return id;
    });
  }

  async browseNext(browseId: number, max: number): Promise<BrowseChunk> {
    const cursor = this.browses.get(browseId);
    if (!cursor) throw new MqOperationError({ message: 'This browse has ended', details: {} });
    try {
      // After a reconnect (CON-060) the cursor opens the queue again and goes back to its last message.
      const chunk = await this.run('Cannot browse the queue', { Queue: cursor.queue }, (s) => cursor.next(s.hConn, textCcsid(s), max));
      if (chunk.end) await this.stopBrowse(browseId);
      return chunk;
    } catch (e) {
      await this.stopBrowse(browseId);
      throw e;
    }
  }

  stopBrowse(browseId: number): Promise<void> {
    this.browses.get(browseId)?.close();
    this.browses.delete(browseId);
    return Promise.resolve();
  }

  readMessage(queue: string, key: MessageKey, maxBytes: number): Promise<MessageBody | null> {
    return this.run('Cannot read the message', { Queue: queue }, (s) => readMessage(s.hConn, textCcsid(s), queue, key, maxBytes));
  }

  readProperties(queue: string, key: MessageKey): Promise<MessageProperties | null> {
    return this.run('Cannot read the properties of the message', { Queue: queue }, (s) => readProperties(s.hConn, textCcsid(s), queue, key));
  }

  readBodies(queue: string, keys: readonly MessageKey[]): Promise<(MessageBody | null)[]> {
    return this.run('Cannot read the messages', { Queue: queue }, (s) => readBodies(s.hConn, textCcsid(s), queue, keys));
  }

  async matchBodies(queue: string, keys: readonly MessageKey[], criterion: BodyCriterion): Promise<(boolean | null)[]> {
    if ('hex' in criterion) {
      const wanted = Buffer.from(criterion.hex, 'hex');
      return (await this.readBodies(queue, keys)).map((b) => b && Buffer.from(b.data.buffer, b.data.byteOffset, b.data.byteLength).includes(wanted));
    }
    const expression = compileTextCriterion(criterion.text);
    const bodies = await this.readBodies(queue, keys);
    return bodies.map((b) => b && (b.text === undefined || !expression || expression.test(b.text)));
  }

  async putMessages(request: PutRequest): Promise<number> {
    const details: Record<string, string> = { Queue: request.queue };
    let bodies: Buffer[];
    try {
      bodies = toBodies(request);
    } catch (e) {
      if (!(e instanceof UnencodableTextError || e instanceof UnsupportedCcsidError)) throw e;
      const message = e instanceof UnsupportedCcsidError ? `Text cannot be written in CCSID ${e.ccsid}` : e.message;
      throw new MqOperationError({ message, details: { ...details, Put: '0' } }, e);
    }
    let opened = false;
    let count = 0;
    try {
      await this.run(
        'Cannot put the message',
        details,
        (s) =>
          putMessages(
            s.hConn,
            request,
            bodies,
            () => (opened = true),
            () => count++,
          ),
        () => !opened,
      );
    } catch (e) {
      if (e instanceof MqOperationError) e.error.details['Put'] = String(count);
      throw e;
    }
    return count;
  }

  async deleteMessages(queue: string, keys: readonly MessageKey[]): Promise<number> {
    // Counted here: after a reconnect the messages deleted before are gone, and must not be forgotten.
    let count = 0;
    try {
      await this.run('Cannot delete the messages', { Queue: queue }, (s) => deleteMessages(s.hConn, queue, keys, () => count++));
    } catch (e) {
      if (e instanceof MqOperationError) e.error.details['Deleted'] = String(count);
      throw e;
    }
    return count;
  }

  async forwardMessages(queue: string, keys: readonly MessageKey[], destination: string, copy = false): Promise<number> {
    let step: 'opening' | 'started' | 'committing' = 'opening';
    try {
      return await this.run(
        'Cannot forward the messages',
        { Queue: queue, Destination: destination },
        (s) => forwardMessages(s.hConn, queue, keys, destination, copy, (now) => (step = now)),
        () => step === 'opening',
      );
    } catch (e) {
      if (e instanceof MqOperationError && (step as string) === 'committing' && isUncertainReason(e.error.reasonCode)) {
        e.error.message = `The connection was lost while finishing. Check both queues: the last ${keys.length} messages were either all ${copy ? 'copied' : 'moved'}, or none`;
      }
      throw e;
    }
  }

  changeQueue(queue: string, change: QueueChange): Promise<void> {
    if (change.type === 'truncate') {
      return this.command('Cannot empty the queue', { Queue: queue }, (send) => truncateQueue(send, queue));
    }
    // Repeating this is harmless, so it may run again after a reconnect.
    return this.run(`Cannot change the ${change.type} status`, { Queue: queue }, (s) => {
      if (this.options.avoidPcf) {
        setInhibitWithMqi(s.hConn, queue, change);
        return;
      }
      try {
        setInhibit((command, parameters) => s.pcf.send(command, parameters), queue, change);
      } catch (e) {
        const pcfError = toMqError(e, 'The command failed');
        if (isFinal(pcfError)) throw e;
        try {
          setInhibitWithMqi(s.hConn, queue, change);
        } catch (fallback) {
          const error = toMqError(fallback, `Cannot change the ${change.type} status`, { Queue: queue, PCFError: formatMqError(pcfError) });
          if (isReconnectReason(error.reasonCode)) throw fallback;
          throw new MqOperationError(error, fallback);
        }
      }
    });
  }

  async emptyQueue(queue: string): Promise<EmptyProgress> {
    let deleted = 0; // counted here, as in deleteMessages
    try {
      const empty = await this.run('Cannot empty the queue', { Queue: queue }, (s) => emptyQueue(s.hConn, queue, () => deleted++));
      return { deleted, empty };
    } catch (e) {
      if (e instanceof MqOperationError) e.error.details['Deleted'] = String(deleted);
      throw e;
    }
  }

  changeChannel(channel: string, change: ChannelChange): Promise<void> {
    return this.command(`Cannot ${change.type} the channel`, { Channel: channel }, (send) => changeChannel(send, channel, change));
  }

  changeListener(listener: string, change: ListenerChange): Promise<void> {
    return this.command(`Cannot ${change.type} the listener`, { Listener: listener }, (send) => changeListener(send, listener, change));
  }

  /** A command that must not run twice: after a lost connection it is repeated only when it was never sent. */
  private async command(what: string, details: Record<string, string>, op: (send: SendPcf) => void): Promise<void> {
    let sent = false;
    const done = this.run(
      what,
      details,
      (s) =>
        op((command, parameters) => {
          const before = s.pcf.sent;
          try {
            return s.pcf.send(command, parameters);
          } finally {
            sent ||= s.pcf.sent > before;
          }
        }),
      () => !sent,
    );
    try {
      await done;
    } catch (e) {
      // For example after stopping the channel this app is connected through.
      if (e instanceof MqOperationError && sent && (isReconnectReason(e.error.reasonCode) || e.error.reasonCode === MQRC.CONNECTION_QUIESCING)) {
        e.error.message = 'The command was sent, but the connection ended before the answer';
      }
      throw e;
    }
  }

  openUnload(request: UnloadRequest): Promise<UnloadSession> {
    return this.ownConnection('Cannot unload the queue', request.queue, (hConn, checked) => {
      const session = openUnload(hConn, request);
      return {
        read: () => checked(() => session.read()),
        remove: () => checked(() => session.remove()),
        commit: () => checked(() => session.commit()),
        close: () => checked(() => session.close()),
      };
    });
  }

  openLoad(request: LoadRequest): Promise<LoadSession> {
    return this.ownConnection('Cannot load the messages', request.queue, (hConn, checked) => {
      const session = openLoad(hConn, request);
      return {
        put: (message) => checked(() => session.put(message)),
        commit: () => checked(() => session.commit()),
        close: () => checked(() => session.close()),
      };
    });
  }

  /**
   * ARC-011: a second connection, so a unit of work holds the messages of this session only. `checked` runs a call of
   * the session and turns what it throws into an MqOperationError.
   */
  private ownConnection<T>(what: string, queue: string, start: (hConn: HConn, checked: <R>(call: () => R) => R) => T): Promise<T> {
    const wrap = (e: unknown) => new MqOperationError(toMqError(e, what, { Connection: this.info.connectionInfo, Queue: queue }), e);
    const checked = <R>(call: () => R): R => {
      try {
        return call();
      } catch (e) {
        throw wrap(e);
      }
    };
    let hConn: HConn | undefined;
    try {
      // A client that reconnects by itself hides that a unit of work or the place of a cursor was lost.
      const params: ConnectionParams = this.params.kind === 'local' ? this.params : { ...this.params, reconnect: false };
      hConn = connect(params.queueManager, buildCno(params, this.options.applicationName));
      return Promise.resolve(start(hConn, checked));
    } catch (e) {
      if (hConn) safeDisconnect(hConn);
      return Promise.reject(wrap(e));
    }
  }

  disconnect(): Promise<void> {
    for (const cursor of this.browses.values()) cursor.close();
    this.browses.clear();
    this.session.pcf.close();
    safeDisconnect(this.session.hConn);
    return Promise.resolve();
  }
}
