/** Dialogs of the message list actions (spec 05 §5). The export stays open until the file is there. */
import type { MessageSummary, MqError } from '@mqx/mq-core';
import { useEffect, useRef, useState } from 'react';
import type { ChosenFile } from '../shared/types.ts';
import { ErrorText, OpenFolderButton } from './common.tsx';
import { Dialog, FileChoice, Lock, Progress, useFormCheck } from './form.tsx';
import { Check } from './ObjectTab.tsx';
import { QueuePicker } from './QueuePicker.tsx';

const CHUNK_SIZE = 100;

interface JobState {
  progress?: { done: number; total: number };
  error?: MqError;
}

/** Runs work over chunks of messages, one after the other, with progress and a way to stop between two chunks. */
function useChunks(messages: readonly MessageSummary[]) {
  const [state, setState] = useState<JobState>({});
  const stopped = useRef(false);
  useEffect(
    () => () => {
      stopped.current = true;
    },
    [],
  );
  return {
    ...state,
    fail: (error: MqError) => setState({ error }),
    stop: () => (stopped.current = true),
    run: async (step: (chunk: MessageSummary[]) => Promise<MqError | undefined>): Promise<'done' | 'stopped' | 'failed'> => {
      stopped.current = false;
      for (let done = 0; done < messages.length; done += CHUNK_SIZE) {
        if (stopped.current) {
          setState({});
          return 'stopped';
        }
        setState({ progress: { done, total: messages.length } });
        const error = await step(messages.slice(done, done + CHUNK_SIZE));
        if (error) {
          setState({ error });
          return 'failed';
        }
      }
      setState({});
      return 'done';
    },
  };
}

export function DeleteDialog(props: { queue: string; count: number; onClose: () => void; onDelete: () => void }) {
  return (
    <Dialog title="Delete messages" onClose={props.onClose} onSubmit={props.onDelete}>
      <p>
        You are going to delete {props.count} message(s) from {props.queue}. Are you sure?
      </p>
      <div className="dialog-buttons">
        <button type="button" autoFocus onClick={props.onClose}>
          No
        </button>
        <button type="submit" className="danger">
          Yes
        </button>
      </div>
    </Dialog>
  );
}

const countOf = (n: number) => `${n.toLocaleString()} message${n === 1 ? '' : 's'}`;

/** CSV export (MSG-045 to MSG-047): asks, then shows only the result. `selected` says whether these messages were selected, or are all those shown. */
export function ExportDialog(props: { connectionId: string; queue: string; title: string; messages: readonly MessageSummary[]; selected: boolean; onClose: () => void }) {
  const { connectionId, queue, messages } = props;
  const job = useChunks(messages);
  const [file, setFile] = useState<ChosenFile | undefined>();
  const [includeHex, setIncludeHex] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{ name: string; written: number; gone: number; fileId: string } | undefined>();
  const [cancelled, setCancelled] = useState(false);
  const check = useFormCheck(file !== undefined);
  const noFile = file === undefined && check.showMissing;

  async function choose() {
    setCancelled(false);
    const r = await window.mqx.chooseExportTarget(props.title);
    if (!r.ok) job.fail(r.error);
    else if (r.value) setFile(r.value);
  }

  async function run(target: ChosenFile) {
    const started = await window.mqx.startExport(target.fileId, includeHex);
    if (!started.ok) {
      job.fail(started.error);
      return;
    }
    const exportId = started.value;
    let gone = 0;
    const outcome = await job.run(async (chunk) => {
      const r = await window.mqx.exportMessages(exportId, connectionId, queue, chunk.map(({ preview: _, ...m }) => m));
      if (!r.ok) return r.error;
      gone += r.value.gone;
      return undefined;
    });
    const finished = await window.mqx.finishExport(exportId, outcome === 'done');
    if (!finished.ok) job.fail(finished.error);
    else if (outcome === 'done') setResult({ name: target.name, written: messages.length - gone, gone, fileId: exportId });
    else if (outcome === 'stopped') setCancelled(true);
  }

  function submit() {
    if (result) return props.onClose();
    if (running || !check.passes() || !file) return;
    setCancelled(false);
    setRunning(true);
    void run(file).finally(() => setRunning(false));
  }

  const count = messages.length;
  const which = props.selected
    ? count === 1
      ? 'The selected message will be exported.'
      : `The ${count.toLocaleString()} selected messages will be exported.`
    : `No message is selected: all messages in the list will be exported (${count.toLocaleString()}).`;
  return (
    <Dialog title="CSV export" busy={running} formRef={check.formRef} onClose={props.onClose} onSubmit={submit}>
      {result ? (
        <div className="done" role="status">
          <p>
            File '{result.name}' generated. It contains {countOf(result.written)}.
          </p>
          {result.gone > 0 && <p>{countOf(result.gone)} left out: no longer on the queue.</p>}
        </div>
      ) : (
        <>
          <Lock on={running}>
            <p>{which}</p>
            <fieldset>
              <legend>Destination file</legend>
              <FileChoice file={file} invalid={noFile} problem={noFile ? 'Choose the file to write' : undefined} onChoose={() => void choose()} />
            </fieldset>
            <Check label="Include hex data (one more column, with the bytes of each message)" checked={includeHex} onChange={setIncludeHex} />
          </Lock>
          {job.progress && <Progress title="Exporting messages…" {...job.progress} />}
          <ErrorText error={job.error} />
          {cancelled && <p role="status">The export was cancelled. No file was written.</p>}
        </>
      )}
      {result ? (
        <div key="result" className="dialog-buttons">
          <OpenFolderButton fileId={result.fileId} />
          <button type="submit" autoFocus>
            Close
          </button>
        </div>
      ) : (
        <div key="ask" className="dialog-buttons">
          <button type="button" onClick={() => (running ? job.stop() : props.onClose())}>
            Cancel
          </button>
          <button type="submit" disabled={running}>
            Export
          </button>
        </div>
      )}
    </Dialog>
  );
}

/** Where to move or copy the chosen messages (CON-024, MSG-041). */
export function ForwardDialog(props: {
  connectionId: string;
  queue: string;
  count: number;
  onForward: (destination: string, copy: boolean) => Promise<MqError | undefined>;
  onClose: () => void;
}) {
  const { queue, count } = props;
  const [copy, setCopy] = useState(false);
  return (
    <QueuePicker
      title="Forward messages"
      submit={copy ? 'Copy' : 'Move'}
      busyText="Checking…"
      connectionId={props.connectionId}
      exclude={queue}
      onChoose={(destination) => props.onForward(destination, copy)}
      onClose={props.onClose}
    >
      <div className="segmented" role="radiogroup" aria-label="How">
        <label>
          <input type="radio" checked={!copy} onChange={() => setCopy(false)} /> Move
        </label>
        <label>
          <input type="radio" checked={copy} onChange={() => setCopy(true)} /> Copy
        </label>
      </div>
      <p>
        {copy
          ? `${count} message(s) will be copied to another queue, and stay on ${queue} too.`
          : `${count} message(s) will be moved from ${queue} to another queue. If there is a problem, or you cancel, the messages not moved yet stay on ${queue}.`}
      </p>
    </QueuePicker>
  );
}
