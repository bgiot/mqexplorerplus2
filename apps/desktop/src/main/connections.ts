/** Open connections: each has its own worker (ARC-010). */
import { app, dialog, type BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { mqDataFolder, workerEnvironment } from '@mqx/engine';
import { describeConnection, documentTitle, filterId, formatMqError, MQRC, NO_FILTER } from '@mqx/mq-core';
import { Channels } from '../shared/channels.ts';
import type { WorkerValues } from '../shared/ipc-contract.ts';
import type { ConnectionFile, ConnectRequest, ObjectKind, PasswordKinds, QueueManagerDocument, QueueManagerInfo, ReconnectReply, ReconnectRequest, Result } from '../shared/types.ts';
import type { AppSettings } from './app-settings.ts';
import type { AppWindow } from './main-window.ts';
import { forReconnect, passwordsIn, replacedSecrets, secretsToSave, withoutPassword, withSavedPasswords, type SecretsToSave } from './passwords.ts';
import { done, fail } from './result.ts';
import type { SecretStore } from './secrets.ts';
import type { SettingsStore } from './settings-store.ts';
import type { Trust } from './trust.ts';
import { MqWorker, type RequestBody, type RequestType } from './workers.ts';

interface OpenDocument {
  doc: QueueManagerDocument;
  /** Undefined once it stopped by itself: the connection is lost until the user reconnects (CON-063). */
  worker: MqWorker | undefined;
  /** How it was opened, for the recent connections and to reconnect. Without passwords. */
  origin: Pick<ConnectRequest, 'params' | 'filter'>;
  /** Which passwords it was opened with. */
  passwords: PasswordKinds;
  /** What to save once this becomes a recent connection. */
  toSave: SecretsToSave;
}

const NOT_CONNECTED = 'This queue manager is not connected';
const CANCELLED = fail('Cancelled');

const CONNECTION_FILES: Record<ConnectionFile, { title: string; filters: Electron.FileFilter[] }> = {
  keyRepository: { title: 'Key repository', filters: [{ name: 'Key repositories', extensions: ['kdb', 'p12', 'pfx'] }] },
  ccdt: { title: 'Client channel definition table', filters: [{ name: 'CCDT', extensions: ['json', 'tab'] }] },
  securityExit: { title: 'Security exit library', filters: [] },
};

/** In the settings folder, which only the user can write. */
function ownDataFolder(): string {
  const folder = join(app.getPath('userData'), 'mq-client');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  return folder;
}

export type Connections = ReturnType<typeof createConnections>;

export function createConnections(needs: {
  store: SettingsStore;
  secrets: SecretStore;
  trust: Trust;
  settings: AppSettings;
  appWindow: AppWindow;
  /** Script of the MQ worker. */
  workerEntry: string;
}) {
  const { store, secrets, trust, settings, appWindow, workerEntry } = needs;
  const documents = new Map<string, OpenDocument>();
  /** What Cancel can end now; with the document when it is to reconnect. */
  const connecting = new Set<{ connectionId: string | undefined; cancel: () => void }>();

  /** A step of connecting, or 'cancelled' at once when the user cancels it. `stop` ends the work itself. */
  async function unlessCancelled<T extends object>(connectionId: string | undefined, work: Promise<T>, stop?: () => void): Promise<T | 'cancelled'> {
    let cancel = (): void => undefined;
    const cancelled = new Promise<'cancelled'>((resolve) => {
      cancel = () => {
        stop?.();
        resolve('cancelled');
      };
    });
    const step = { connectionId, cancel };
    connecting.add(step);
    try {
      return await Promise.race([work, cancelled]);
    } finally {
      connecting.delete(step);
    }
  }

  async function mayUseCcdt(url: string): Promise<boolean> {
    if (trust.mayUseCcdt(url)) return true;
    const mainWindow = appWindow.current();
    if (!mainWindow) return false;
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      message: 'Use this CCDT?',
      detail: `${url}\n\nA CCDT decides where the app connects, and can make it load exit libraries. Use only one you trust.`,
      buttons: ['Use It', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
    });
    if (response !== 0) return false;
    trust.addCcdt(url);
    return true;
  }

  async function chooseConnectionFile(kind: ConnectionFile): Promise<Result<string | null>> {
    const mainWindow = appWindow.current();
    if (!mainWindow) return fail('No window');
    const { title, filters } = CONNECTION_FILES[kind];
    const { filePaths } = await dialog.showOpenDialog(mainWindow, { title, properties: ['openFile'], filters: [...filters, { name: 'All files', extensions: ['*'] }] });
    const path = filePaths[0];
    if (path === undefined) return { ok: true, value: null };
    if (kind === 'securityExit') trust.addExit(path);
    if (kind === 'ccdt') trust.addCcdt(path);
    return { ok: true, value: path };
  }

  /** The timeout is for connecting only: once the queue manager has answered, only its command server can be slow or stopped. */
  async function connectWorker(worker: MqWorker, params: ConnectRequest['params']): Promise<Result<QueueManagerInfo>> {
    const { connectTimeout, avoidPcf } = store.settings;
    const connected = await worker.request({ type: 'connect', params, avoidPcf }, connectTimeout * 1000, `The queue manager did not answer within ${connectTimeout} seconds`);
    if (!connected.ok) return connected;
    const ccsid = await worker.request({ type: 'readCcsid' });
    if (!ccsid.ok) return ccsid;
    return { ok: true, value: { ...connected.value, ...(ccsid.value === null ? {} : { ccsid: ccsid.value }) } };
  }

  /** The worker of a document stopped by itself (ARC-012). The document stays, for the user to reconnect or to close it. */
  function onLost(worker: MqWorker): void {
    for (const [connectionId, open] of documents) {
      if (open.worker !== worker) continue;
      open.worker = undefined;
      appWindow.send(Channels.connectionLost, connectionId);
    }
  }

  /** Gives a document that lost its connection a new one. */
  function repair(open: OpenDocument, worker: MqWorker, info: QueueManagerInfo): void {
    open.worker = worker;
    open.doc = { ...open.doc, info };
  }

  /** Starts a worker and connects it, for a new document or for one that lost its connection. `askedFrom`: the window when the user asked. */
  async function connect(askedFrom: BrowserWindow | undefined, params: ConnectRequest['params'], connectionId?: string): Promise<Result<{ worker: MqWorker; info: QueueManagerInfo }>> {
    if (params.kind === 'remote' && params.ccdtUrl === undefined && params.securityExit && !trust.mayLoadExit(params.securityExit.name)) {
      return fail('Choose the security exit library with the Browse button.');
    }
    if (params.kind === 'remote' && params.ccdtUrl !== undefined && !(await mayUseCcdt(params.ccdtUrl))) {
      return fail('The CCDT was not accepted.');
    }
    const location = settings.clientFor(params.kind);
    if (!location) {
      return fail(params.kind === 'local' ? 'No local IBM MQ installation was found' : 'IBM MQ client not found');
    }

    const dataFolder = mqDataFolder(location, process.platform, process.env, ownDataFolder);
    if (dataFolder !== undefined) console.info(`The MQ client cannot use the home folder; its data goes to ${dataFolder}`);
    const env = workerEnvironment(location, process.platform, process.env, dataFolder);
    const worker = new MqWorker(workerEntry, env, params.queueManager || 'default', () => onLost(worker));

    console.info(`Connecting ${describeConnection(params)} with the ${location.source} MQ client`); // no secrets (NFR-021)
    // The MQ client cannot be interrupted while it connects, so its worker ends.
    const result = await unlessCancelled(connectionId, connectWorker(worker, params), () => worker.kill());
    if (result === 'cancelled') return CANCELLED;
    if (!result.ok) {
      worker.kill();
      return result;
    }
    // On macOS the app outlives its window: without the page that asked, nobody could close this connection.
    if (!askedFrom || appWindow.current() !== askedFrom) {
      await worker.stop();
      return fail('The window was closed');
    }
    return { ok: true, value: { worker, info: result.value } };
  }

  async function openQueueManager(request: ConnectRequest): Promise<Result<QueueManagerDocument>> {
    const { filter, remember } = request;
    const askedFrom = appWindow.current();
    // The system can ask the user first, for example to unlock the keyring.
    const params = request.useSaved ? await unlessCancelled(undefined, withSavedPasswords(request.params, secrets)) : request.params;
    if (params === 'cancelled') return CANCELLED;
    const connected = await connect(askedFrom, params);
    if (!connected.ok) return connected;
    const { worker, info } = connected.value;
    const toSave = secretsToSave(params, remember);
    const origin = { params: withoutPassword(params), filter };
    const passwords = passwordsIn(params);
    if (request.target === 'queueManager') void settings.rememberConnection(origin, toSave);

    // CON-014: the same connection and filter activates the existing document.
    for (const open of documents.values()) {
      if (open.doc.info.uniqueId === info.uniqueId && filterId(open.doc.filter) === filterId(filter)) {
        // One that lost its connection gets this one: opening it again repairs its tabs too.
        if (open.worker) await worker.stop();
        else repair(open, worker, info);
        // For the queue that is opened next: what the user chose now counts.
        open.origin = { ...origin, filter: NO_FILTER };
        open.passwords = passwords;
        open.toSave = toSave;
        return { ok: true, value: open.doc };
      }
    }

    const connectionId = randomUUID();
    const doc: QueueManagerDocument = { connectionId, title: documentTitle(info.name, filter), info, filter };
    documents.set(connectionId, { doc, worker, origin: { ...origin, filter: NO_FILTER }, passwords, toSave });
    return { ok: true, value: doc };
  }

  /** CON-063: the document keeps its ID, so its tabs go on where they were. Only the user starts this. */
  async function reconnect({ connectionId, ...typed }: ReconnectRequest): Promise<Result<ReconnectReply>> {
    const open = documents.get(connectionId);
    if (!open) return fail(NOT_CONNECTED);
    if (open.worker) return { ok: true, value: { doc: open.doc } };
    const askedFrom = appWindow.current();
    const filled = await unlessCancelled(connectionId, forReconnect(open.origin.params, open.passwords, typed, secrets));
    if (filled === 'cancelled') return CANCELLED;
    const { params, missing } = filled;
    const remember = settings.remembersPasswords(open.origin.params);
    if (missing) return { ok: true, value: { ask: missing, remember } };

    const connected = await connect(askedFrom, params, connectionId);
    if (!connected.ok) {
      if (open.worker) return { ok: true, value: { doc: open.doc } }; // opened again meanwhile, from the Start page
      const { error } = connected;
      if (error.reasonCode !== MQRC.NOT_AUTHORIZED || !open.passwords.password) return connected;
      console.error(`Reconnecting failed: ${formatMqError(error)}`); // NFR-031: for the page it is a question, not an error
      // The password was changed, or mistyped. What else was typed is not kept either.
      const again = await unlessCancelled(connectionId, forReconnect(open.origin.params, open.passwords, {}, secrets));
      if (again === 'cancelled') return CANCELLED;
      const keyRepositoryPassword = again.missing?.keyRepositoryPassword ?? false;
      return { ok: true, value: { ask: { password: true, keyRepositoryPassword }, error, remember } };
    }
    const { worker, info } = connected.value;
    const refuse = async (message: string) => {
      await worker.stop();
      return fail(message);
    };
    if (documents.get(connectionId) !== open) return refuse('The tab was closed');
    // A CCDT or an address can lead elsewhere by now, and the lists of the tabs are of the first queue manager.
    if (info.uniqueId !== open.doc.info.uniqueId) return refuse(`This connection now leads to another queue manager, ${info.name}. Open it from the Start page`);
    if (open.worker) await worker.stop(); // as above
    else repair(open, worker, info);
    // In the background: the system can ask the user before it gives the old ones.
    void replacedSecrets(open.origin.params, typed, secrets).then((replaced) => {
      if (!replaced) return undefined;
      open.toSave = undefined; // it has the old ones
      return settings.savePasswords(open.origin.params, replaced);
    });
    return { ok: true, value: { doc: open.doc } };
  }

  /** Without an ID, for the Start page. */
  function cancelConnecting(connectionId?: string): Promise<Result<null>> {
    for (const step of connecting) if (step.connectionId === connectionId) step.cancel();
    return Promise.resolve(done);
  }

  async function listObjects(connectionId: string, kind: ObjectKind): Promise<Result<string[]>> {
    const filter = documents.get(connectionId)?.doc.filter;
    if (!filter) return fail(NOT_CONNECTED);
    return askWorker(connectionId, { type: 'list', kind, filter });
  }

  /** Passes a request on to the worker of a connection. */
  async function askWorker<T extends RequestType>(connectionId: string, body: RequestBody<T>): Promise<Result<WorkerValues[T]>> {
    const worker = documents.get(connectionId)?.worker;
    if (!worker) return fail(NOT_CONNECTED);
    return worker.request(body);
  }

  async function rememberQueue(connectionId: string, queue: string): Promise<Result<null>> {
    const open = documents.get(connectionId);
    if (open) await settings.rememberConnection(open.origin, open.toSave, queue);
    return done;
  }

  async function closeQueueManager(connectionId: string): Promise<Result<null>> {
    const open = documents.get(connectionId);
    documents.delete(connectionId);
    await cancelConnecting(connectionId);
    await open?.worker?.stop();
    return done;
  }

  /** CON-062: disconnects everything. */
  async function closeAll(): Promise<void> {
    const open = [...documents.values()];
    documents.clear();
    await Promise.all(open.map((d) => d.worker?.stop()));
  }

  return {
    chooseConnectionFile,
    open: openQueueManager,
    reconnect,
    cancelConnecting,
    listObjects,
    ask: askWorker,
    rememberQueue,
    close: closeQueueManager,
    closeAll,
    /** What the queue manager told about itself when it was connected; undefined when it is not open. */
    info: (connectionId: string): QueueManagerInfo | undefined => documents.get(connectionId)?.doc.info,
    any: () => [...documents.values()].some((d) => d.worker),
    /** An action is running that changes or copies something. */
    busy: () => [...documents.values()].some((d) => d.worker?.busy),
  };
}
