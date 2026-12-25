/** Dialogs of the message list actions (spec 05 §5). The export stays open until the file is there. */
import type { MessageSummary, MqError } from '@mqx/mq-core';
import { useEffect, useRef, useState } from 'react';
import { ErrorText, OpenFolderButton } from './common.tsx';
import { Dialog, Progress } from './form.tsx';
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
    /** True when every message was handled. */
    run: async (step: (chunk: MessageSummary[]) => Promise<MqError | undefined>): Promise<boolean> => {
      stopped.current = false;
      for (let done = 0; done < messages.length; done += CHUNK_SIZE) {
        if (stopped.current) {
          setState({});
          return false;
        }
        setState({ progress: { done, total: messages.length } });
        const error = await step(messages.slice(done, done + CHUNK_SIZE));
        if (error) {
          setState({ error });
          return false;
        }
      }
      setState({});
      return true;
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

/** CSV export (MSG-045 to MSG-047). `selected` says whether these messages were selected, or are all those shown. */
export function ExportDialog(props: { connectionId: string; queue: string; title: string; messages: readonly MessageSummary[]; selected: boolean; onClose: () => void }) {
  const { connectionId, queue, messages } = props;
  const job = useChunks(messages);
  const [includeHex, setIncludeHex] = useState(false);
  const [result, setResult] = useState<{ text: string; fileId: string } | undefined>();

  async function run() {
    setResult(undefined);
    const started = await window.mqx.startExport(props.title, includeHex);
    if (!started.ok) {
      job.fail(started.error);
      return;
    }
    if (!started.value) return; // cancelled in the file dialog
    const { exportId, name } = started.value;
    let gone = 0;
    const complete = await job.run(async (chunk) => {
      const r = await window.mqx.exportMessages(exportId, connectionId, queue, chunk.map(({ preview: _, ...m }) => m));
      if (!r.ok) return r.error;
      gone += r.value.gone;
      return undefined;
    });
    const finished = await window.mqx.finishExport(exportId, complete);
    if (!finished.ok) job.fail(finished.error);
    else if (complete) setResult({ text: `File '${name}' generated.${gone > 0 ? ` ${gone} messages were no longer on the queue.` : ''}`, fileId: exportId });
  }

  const busy = job.progress !== undefined;
  return (
    <Dialog title="CSV export" busy={busy} onClose={props.onClose} onSubmit={() => void run()}>
      <p>
        {props.selected ? `The ${messages.length} selected message(s)` : `No message is selected: all ${messages.length} message(s) in the list`} will be written to a CSV file.
      </p>
      <Check label="Include hex data" checked={includeHex} disabled={busy} onChange={setIncludeHex} />
      {job.progress && <Progress title="Exporting messages…" {...job.progress} />}
      <ErrorText error={job.error} />
      {result && (
        <div className="file-result">
          <p role="status">{result.text}</p>
          <OpenFolderButton fileId={result.fileId} />
        </div>
      )}
      <div className="dialog-buttons">
        <button type="button" onClick={() => (busy ? job.stop() : props.onClose())}>
          {result ? 'Close' : 'Cancel'}
        </button>
        <button type="submit" disabled={busy}>
          Choose file and export…
        </button>
      </div>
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
