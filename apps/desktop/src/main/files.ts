/**
 * Files the user chooses in native dialogs: to put, to export to, dumps and parser definitions. Their paths stay here:
 * the page only knows ids and names, so it cannot make the app read, write or show another file.
 */
import { app, dialog, shell } from 'electron';
import { randomUUID } from 'node:crypto';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { csvHeader, CsvExports, csvRow, decodeTextFile, isSurelyText, splitLines } from '@mqx/engine';
import { keyOf, type MessageSummary } from '@mqx/mq-core';
import { formatDefinition, readDefinition } from '@mqx/parser';
import { MAX_MESSAGE_BYTES, MAX_PARSER_CHARS } from '../shared/schemas.ts';
import type { ChosenFile, DumpFile, DumpRequest, ExportProgress, ParserFile, PutFile, PutFileRequest, Result, TextFile } from '../shared/types.ts';
import type { Connections } from './connections.ts';
import type { AppWindow } from './main-window.ts';
import { fail, fileError } from './result.ts';
import type { SettingsStore } from './settings-store.ts';

/** The file ends up in memory, in the page as well. */
const MAX_TEXT_FILE_BYTES = 50 * 1024 * 1024;

const DUMP_FILTERS = [
  { name: 'Queue dump', extensions: ['qdump'] },
  { name: 'All files', extensions: ['*'] },
];

const PARSER_FILTERS = [
  { name: 'Message Parser Definition', extensions: ['mpd'] },
  { name: 'XML document', extensions: ['xml'] },
  { name: 'All files', extensions: ['*'] },
];

export type Files = ReturnType<typeof createFiles>;

export function createFiles({ store, connections, appWindow }: { store: SettingsStore; connections: Connections; appWindow: AppWindow }) {
  const csvExports = new CsvExports();

  async function chooseTextFile(): Promise<Result<TextFile | null>> {
    const mainWindow = appWindow.current();
    if (!mainWindow) return fail('No window');
    const { filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'Text file to put',
      properties: ['openFile'],
      filters: [
        { name: 'Text files', extensions: ['txt'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    const path = filePaths[0];
    if (path === undefined) return { ok: true, value: null };
    try {
      if ((await stat(path)).size > MAX_TEXT_FILE_BYTES) return fail('This file is larger than 50 MiB');
      return { ok: true, value: { name: basename(path), lines: splitLines(decodeTextFile(await readFile(path))) } };
    } catch (e) {
      console.error('Reading a text file failed', e instanceof Error ? e.message : e);
      return fail('We encountered an error reading the file!'); // MSG-062
    }
  }

  /** Files chosen to put as one message. The page only knows their ids. */
  const putFiles = new Map<string, string>();

  async function choosePutFile(): Promise<Result<PutFile | null>> {
    const mainWindow = appWindow.current();
    if (!mainWindow) return fail('No window');
    const { filePaths } = await dialog.showOpenDialog(mainWindow, { title: 'File to put as one message', properties: ['openFile'] });
    const path = filePaths[0];
    if (path === undefined) return { ok: true, value: null };
    try {
      const { size } = await stat(path);
      if (size > MAX_MESSAGE_BYTES) return fail('This file is larger than 100 MiB, the most a message can have');
      const isText = isSurelyText(await readFile(path));
      const fileId = randomUUID();
      putFiles.set(fileId, path);
      return { ok: true, value: { fileId, name: basename(path), size, isText } };
    } catch (e) {
      return fileError('We encountered an error reading the file!', e);
    }
  }

  /** CSV files the user chose to write. */
  const exportTargets = new Map<string, string>();

  async function chooseExportTarget(suggestedName: string): Promise<Result<ChosenFile | null>> {
    const mainWindow = appWindow.current();
    if (!mainWindow) return fail('No window');
    const { filePath } = await dialog.showSaveDialog(mainWindow, {
      title: 'CSV export',
      defaultPath: join(app.getPath('documents'), `${suggestedName.replaceAll(/[^\w.%-]/gu, '_')}.csv`),
      filters: [
        { name: 'CSV files', extensions: ['csv'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    if (!filePath) return { ok: true, value: null };
    const fileId = randomUUID();
    exportTargets.set(fileId, filePath);
    return { ok: true, value: { fileId, name: basename(filePath) } };
  }

  async function startExport(fileId: string, includeHex: boolean): Promise<Result<string>> {
    const path = exportTargets.get(fileId);
    if (path === undefined) return fail('Choose the file first');
    try {
      return { ok: true, value: (await csvExports.start(path, includeHex, csvHeader(includeHex))).exportId };
    } catch (e) {
      return fileError('The file could not be created', e);
    }
  }

  /** Dump files the user chose. The page only knows their ids, so it cannot make the app read or write another file. */
  const dumpFiles = new Map<string, { path: string; use: 'write' | 'read' }>();

  function rememberDumpFile(path: string | undefined, use: 'write' | 'read'): Result<DumpFile | null> {
    if (!path) return { ok: true, value: null };
    const fileId = randomUUID();
    dumpFiles.set(fileId, { path, use });
    return { ok: true, value: { fileId, name: basename(path) } };
  }

  async function chooseDumpTarget(suggestedName: string): Promise<Result<DumpFile | null>> {
    const mainWindow = appWindow.current();
    if (!mainWindow) return fail('No window');
    const { filePath } = await dialog.showSaveDialog(mainWindow, {
      title: 'Create Dump',
      defaultPath: join(app.getPath('documents'), `${suggestedName.replaceAll(/[^\w.%-]/gu, '_')}.qdump`),
      filters: DUMP_FILTERS,
    });
    return rememberDumpFile(filePath, 'write');
  }

  async function chooseDumpSource(): Promise<Result<DumpFile | null>> {
    const mainWindow = appWindow.current();
    if (!mainWindow) return fail('No window');
    const { filePaths } = await dialog.showOpenDialog(mainWindow, { title: 'Load Dump', properties: ['openFile'], filters: DUMP_FILTERS });
    return rememberDumpFile(filePaths[0], 'read');
  }

  async function startDump(connectionId: string, { fileId, ...request }: DumpRequest): Promise<Result<string>> {
    const file = dumpFiles.get(fileId);
    if (!file || file.use !== (request.type === 'unload' ? 'write' : 'read')) return fail('Choose the dump file first');
    const jobId = randomUUID();
    const started = await connections.ask(connectionId, { type: 'startDump', jobId, request: { ...request, path: file.path } });
    return started.ok ? { ok: true, value: jobId } : started;
  }

  async function readParser(path: string): Promise<Result<ParserFile>> {
    const name = basename(path);
    try {
      if ((await stat(path)).size > MAX_PARSER_CHARS) return fail(`${name} is too large for a parser definition`);
      return { ok: true, value: { name, text: decodeTextFile(await readFile(path)) } };
    } catch (e) {
      return fileError(`The parser definition ${name} could not be read`, e);
    }
  }

  async function chooseParser(target: { connectionId: string; queue: string } | undefined): Promise<Result<ParserFile | null>> {
    const mainWindow = appWindow.current();
    if (!mainWindow) return fail('No window');
    const queueManager = target && connections.info(target.connectionId);
    if (target && !queueManager) return fail('This queue manager is not connected');
    const { filePaths } = await dialog.showOpenDialog(mainWindow, { title: 'Load Parser Definition', properties: ['openFile'], filters: PARSER_FILTERS });
    const path = filePaths[0];
    if (path === undefined) return { ok: true, value: null };
    const file = await readParser(path);
    if (file.ok && target && queueManager) {
      try {
        store.rememberQueueParser({ queueManagerId: queueManager.uniqueId, queue: target.queue, path });
      } catch (e) {
        console.error('Remembering the parser definition failed', e instanceof Error ? e.message : e); // it can be used all the same
      }
    }
    return file;
  }

  async function getQueueParser(connectionId: string, queue: string): Promise<Result<ParserFile | null>> {
    const queueManager = connections.info(connectionId);
    if (!queueManager) return fail('This queue manager is not connected');
    const path = store.queueParser(queueManager.uniqueId, queue);
    return path === undefined ? { ok: true, value: null } : readParser(path);
  }

  async function saveParser(suggestedName: string, text: string): Promise<Result<string | null>> {
    const mainWindow = appWindow.current();
    if (!mainWindow) return fail('No window');
    if (!readDefinition(text).definition) return fail('This is not a valid parser definition: correct the errors first'); // PRS-032
    const { filePath } = await dialog.showSaveDialog(mainWindow, {
      title: 'Save Parser Definition',
      defaultPath: join(app.getPath('documents'), basename(suggestedName)),
      filters: PARSER_FILTERS,
    });
    if (!filePath) return { ok: true, value: null };
    try {
      await writeFile(filePath, formatDefinition(text), 'utf8');
      return { ok: true, value: basename(filePath) };
    } catch (e) {
      return fileError('The parser definition could not be saved', e);
    }
  }

  async function exportMessages(exportId: string, connectionId: string, queue: string, messages: MessageSummary[]): Promise<Result<ExportProgress>> {
    const includeHex = csvExports.includesHex(exportId);
    if (includeHex === undefined) return fail('This export has ended');
    let done = 0;
    let gone = 0;
    while (done < messages.length) {
      // The worker answers with as many bodies as fit in one answer.
      const keys = messages.slice(done).map(keyOf);
      const read = await connections.ask(connectionId, { type: 'readBodies', queue, keys });
      if (!read.ok) return read;
      try {
        for (const body of read.value) {
          const message = messages[done++];
          if (body && message) await csvExports.append(exportId, csvRow(message, body, includeHex));
          else gone++;
        }
      } catch (e) {
        return fileError('The file could not be written', e);
      }
    }
    return { ok: true, value: { written: done - gone, gone } };
  }

  /** CSV files that were saved, by the id of their export. */
  const exportedFiles = new Map<string, string>();

  /** UI-035. The page only knows ids, so it cannot make the app show another file. */
  async function showFile(fileId: string): Promise<Result<null>> {
    const dump = dumpFiles.get(fileId);
    const path = exportedFiles.get(fileId) ?? (dump?.use === 'write' ? dump.path : undefined);
    if (path === undefined) return fail('This file is not known');
    try {
      await stat(path);
    } catch (e) {
      return fileError(`${basename(path)} cannot be shown`, e);
    }
    shell.showItemInFolder(path);
    return { ok: true, value: null };
  }

  async function finishExport(exportId: string, save: boolean): Promise<Result<null>> {
    try {
      const path = await csvExports.finish(exportId, save);
      if (path !== undefined) exportedFiles.set(exportId, path);
      return { ok: true, value: null };
    } catch (e) {
      return fileError('The file could not be saved', e);
    }
  }

  function putFile(connectionId: string, fileId: string, request: PutFileRequest): Promise<Result<number>> {
    const path = putFiles.get(fileId);
    return path === undefined ? Promise.resolve(fail('Choose the file first')) : connections.ask(connectionId, { type: 'putFile', path, request });
  }

  /** The page that chose the files is gone. Done when no part of an unfinished export is left. */
  async function forget(): Promise<void> {
    putFiles.clear();
    dumpFiles.clear();
    exportTargets.clear();
    exportedFiles.clear();
    await csvExports.abandonAll();
  }

  return {
    chooseTextFile,
    choosePutFile,
    putFile,
    chooseExportTarget,
    startExport,
    exportMessages,
    finishExport,
    chooseDumpTarget,
    chooseDumpSource,
    startDump,
    chooseParser,
    getQueueParser,
    saveParser,
    showFile,
    forget,
  };
}
