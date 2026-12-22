/** Dialogs of the message list actions (spec 05 §5). They stay open, and in front, until the work is done. */
import type { MessageKey, MessageSummary, MqError } from '@mqx/mq-core';
import { useEffect, useRef, useState } from 'react';
import { ErrorText } from './common.tsx';
import { Dialog, Progress } from './form.tsx';
import { Check } from './ObjectTab.tsx';

const CHUNK_SIZE = 100;
const keyOf = ({ msgId, correlId }: MessageSummary): MessageKey => ({ msgId, correlId });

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

/** `onClose` tells whether the queue may have changed. */
export function DeleteDialog(props: { connectionId: string; queue: string; messages: readonly MessageSummary[]; onClose: (changed: boolean) => void }) {
  const { connectionId, queue, messages } = props;
  const job = useChunks(messages);
  const [deleted, setDeleted] = useState<number | undefined>();

  async function remove() {
    let count = 0;
    const complete = await job.run(async (chunk) => {
      const r = await window.mqx.deleteMessages(connectionId, queue, chunk.map(keyOf));
      if (!r.ok) return r.error;
      count += r.value;
      return undefined;
    });
    if (complete) props.onClose(true);
    else setDeleted(count);
  }

  const busy = job.progress !== undefined;
  const ended = deleted !== undefined;
  return (
    <Dialog title="Delete messages" busy={busy} onClose={() => props.onClose(ended)} onSubmit={() => void remove()}>
      {ended ? (
        <p>Stopped. {deleted} messages were deleted.</p>
      ) : (
        <p>
          You are going to delete {messages.length} message(s) from {queue}. Are you sure?
        </p>
      )}
      {job.progress && <Progress title="Deleting messages…" {...job.progress} />}
      <ErrorText error={job.error} />
      <div className="dialog-buttons">
        <button type="button" autoFocus onClick={() => (busy ? job.stop() : props.onClose(ended))}>
          {busy ? 'Cancel' : ended ? 'Close' : 'No'}
        </button>
        {!ended && (
          <button type="submit" disabled={busy} className="danger">
            Yes
          </button>
        )}
      </div>
    </Dialog>
  );
}

/** CSV export (MSG-045 to MSG-047). `selected` says whether these messages were selected, or are all those shown. */
export function ExportDialog(props: { connectionId: string; queue: string; title: string; messages: readonly MessageSummary[]; selected: boolean; onClose: () => void }) {
  const { connectionId, queue, messages } = props;
  const job = useChunks(messages);
  const [includeHex, setIncludeHex] = useState(false);
  const [result, setResult] = useState<string | undefined>();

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
    else if (complete) setResult(`File '${name}' generated.${gone > 0 ? ` ${gone} messages were no longer on the queue.` : ''}`);
  }

  const busy = job.progress !== undefined;
  return (
    <Dialog title="CSV export" busy={busy} onClose={props.onClose} onSubmit={() => void run()}>
      <p>
        {props.selected ? `The ${messages.length} selected message(s)` : `No message is selected: all ${messages.length} message(s) in the list`} will be written to a CSV file.
      </p>
      <Check label="Include hex data" checked={includeHex} onChange={setIncludeHex} />
      {job.progress && <Progress title="Exporting messages…" {...job.progress} />}
      <ErrorText error={job.error} />
      {result && <p role="status">{result}</p>}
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
