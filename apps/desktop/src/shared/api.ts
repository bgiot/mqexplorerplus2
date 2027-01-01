import type { BodyCriterion, ChannelChange, EmptyProgress, ListenerChange, QueueChange } from '@mqx/mq-core';
import type {
  ConnectionFile,
  V1Import,
  AppStatus,
  BrowseChunk,
  BrowseRequest,
  ConnectRequest,
  ChosenFile,
  DumpFile,
  DumpProgress,
  DumpRequest,
  ExportProgress,
  MenuCommand,
  MessageBody,
  MessageKey,
  MessageProperties,
  MessageSummary,
  ObjectKind,
  ObjectRows,
  ParserFile,
  PutFile,
  PutFileRequest,
  PutRequest,
  QueueManagerDocument,
  AppProgress,
  ReadAgain,
  ReconnectReply,
  ReconnectRequest,
  ReleasePart,
  Result,
  Settings,
  SettingsState,
  TextFile,
} from './types.ts';

/** The only API the renderer sees: `window.mqx` (narrow, one function per use case). */
export interface MqxApi {
  getStatus(): Promise<AppStatus>;
  openQueueManager(request: ConnectRequest): Promise<Result<QueueManagerDocument>>;
  /** After onConnectionLost: a new MQ worker for the same document (CON-063). */
  reconnect(request: ReconnectRequest): Promise<Result<ReconnectReply>>;
  /** Stops connecting at once (CON-010): `openQueueManager` then fails, or `reconnect` for a connection that was lost. */
  cancelConnecting(connectionId?: string): Promise<Result<null>>;
  /** Native file dialog; null when cancelled. An exit library outside the MQ folders can only be used when chosen here. */
  chooseConnectionFile(kind: ConnectionFile): Promise<Result<string | null>>;
  listObjects(connectionId: string, kind: ObjectKind): Promise<Result<string[]>>;
  /** Details of up to MAX_DESCRIBE_NAMES objects, one row per name in the same order (EXP-001). */
  describeObjects<K extends ObjectKind>(connectionId: string, kind: K, names: string[]): Promise<Result<ObjectRows[K][]>>;
  /** Starts reading a queue without removing messages; the page then pulls chunks, so it sets the pace and can stop. */
  startBrowse(connectionId: string, request: BrowseRequest): Promise<Result<number>>;
  browseNext(connectionId: string, browseId: number, max: number): Promise<Result<BrowseChunk>>;
  stopBrowse(connectionId: string, browseId: number): Promise<Result<null>>;
  /** Null when the message is no longer on the queue. */
  readMessage(connectionId: string, queue: string, key: MessageKey, maxBytes: number): Promise<Result<MessageBody | null>>;
  /** MQMD and message properties (MSG-036). */
  readProperties(connectionId: string, queue: string, key: MessageKey): Promise<Result<MessageProperties | null>>;
  /** Names of all queues, whatever the filter of the document: to pick one (CON-022, CON-024). */
  findQueues(connectionId: string): Promise<Result<string[]>>;
  /** Adds a queue that was opened by name to the recent connections (CON-030). */
  rememberQueue(connectionId: string, queue: string): Promise<Result<null>>;

  // At most MAX_KEYS messages per call.
  /** Whether the body of each of the first messages matches; null when it is gone. May answer for fewer messages. */
  matchBodies(connectionId: string, queue: string, keys: MessageKey[], criterion: BodyCriterion): Promise<Result<(boolean | null)[]>>;
  /** On failure `details.Put` tells how many messages are on the queue already. */
  putMessages(connectionId: string, request: PutRequest): Promise<Result<number>>;
  /** Puts a file from choosePutFile as one message (MSG-067). */
  putFile(connectionId: string, fileId: string, request: PutFileRequest): Promise<Result<number>>;
  deleteMessages(connectionId: string, queue: string, keys: MessageKey[]): Promise<Result<number>>;
  /** Moves or copies the messages of this call in one unit of work: all of them, or none. */
  forwardMessages(connectionId: string, queue: string, keys: MessageKey[], destination: string, copy: boolean): Promise<Result<number>>;

  // One object per call, so the page can show progress, collect errors and stop (EXP-005).
  changeQueue(connectionId: string, name: string, change: QueueChange): Promise<Result<null>>;
  /** Deletes messages for a short while; call it again until the queue is empty. */
  emptyQueue(connectionId: string, name: string): Promise<Result<EmptyProgress>>;
  changeChannel(connectionId: string, name: string, change: ChannelChange): Promise<Result<null>>;
  changeListener(connectionId: string, name: string, change: ListenerChange): Promise<Result<null>>;

  /** Native file dialog; null when cancelled. */
  chooseTextFile(): Promise<Result<TextFile | null>>;
  choosePutFile(): Promise<Result<PutFile | null>>;
  /** Native save dialog for a CSV file; null when cancelled. */
  chooseExportTarget(suggestedName: string): Promise<Result<ChosenFile | null>>;
  /** Starts a CSV file and returns the id of the export. The file appears once finishExport saves it. */
  startExport(fileId: string, includeHex: boolean): Promise<Result<string>>;
  exportMessages(exportId: string, connectionId: string, queue: string, messages: Omit<MessageSummary, 'preview'>[]): Promise<Result<ExportProgress>>;
  finishExport(exportId: string, save: boolean): Promise<Result<null>>;

  /** Native dialogs for a dump file; null when cancelled. */
  chooseDumpTarget(suggestedName: string): Promise<Result<DumpFile | null>>;
  chooseDumpSource(): Promise<Result<DumpFile | null>>;
  /** Starts a dump job over a connection of its own; returns its id. The page then steps it until its `end`. */
  startDump(connectionId: string, request: DumpRequest): Promise<Result<string>>;
  stepDump(connectionId: string, jobId: string): Promise<Result<DumpProgress>>;
  /** Ends the job early: what was not committed is undone. */
  stopDump(connectionId: string, jobId: string): Promise<Result<DumpProgress>>;

  /** Shows a dump or CSV file that the app wrote in the file manager of the system (UI-035). */
  showFile(fileId: string): Promise<Result<null>>;

  /** Native dialog and content of a parser definition; null when cancelled. With a queue, it is remembered for it (PRS-022). */
  chooseParser(target?: { connectionId: string; queue: string }): Promise<Result<ParserFile | null>>;
  /** The definition last chosen for this queue, read again from its file; null when there is none. */
  getQueueParser(connectionId: string, queue: string): Promise<Result<ParserFile | null>>;
  /** Native save dialog. Only a valid definition is saved, indented (PRS-032). Returns the file name; null when cancelled. */
  saveParser(suggestedName: string, text: string): Promise<Result<string | null>>;

  closeQueueManager(connectionId: string): Promise<Result<null>>;
  getSettings(): Promise<SettingsState>;
  /** Saves and applies at once (SET-001); the new state also arrives through onSettingsChanged. */
  saveSettings(settings: Settings): Promise<Result<null>>;
  clearRecentConnections(): Promise<Result<null>>;
  /** Native folder dialog for a custom MQ client; null when cancelled. */
  chooseMqClientFolder(): Promise<Result<string | null>>;
  /** Tells whether closing the app would lose changes. */
  setUnsaved(unsaved: boolean): Promise<Result<null>>;
  /** Which of Refresh and Reload the visible document has, for the View menu. */
  setReadAgain(can: readonly ReadAgain[]): Promise<Result<null>>;
  /** Progress of long work, on the icon of the app in the Dock or the taskbar. */
  setProgress(progress: AppProgress): Promise<Result<null>>;
  /** Imports settings and recent connections of v1 (SET-020), from its usual place or a chosen file; null when cancelled. */
  importV1(choose: boolean): Promise<Result<V1Import | null>>;
  /** Do not offer it again. */
  declineV1(): Promise<Result<null>>;
  /** Looks for a new version at once; null when there is none (UI-080). */
  checkForUpdates(): Promise<Result<string | null>>;
  /** No line about this version any more. */
  skipVersion(version: string): Promise<Result<null>>;
  /** Opens a part of a release in the browser. */
  openRelease(version: string, part: ReleasePart): Promise<Result<null>>;
  onSettingsChanged(listener: (state: SettingsState) => void): () => void;
  onMenuCommand(listener: (command: MenuCommand) => void): () => void;
  /** Called when a connection's MQ worker stops unexpectedly (ARC-012). Returns an unsubscribe function. */
  onConnectionLost(listener: (connectionId: string) => void): () => void;
}
