import { canEncode, encode, UnencodableTextError } from '@mqx/codepages';
import { useEffect, useRef, useState } from 'react';
import type { MqError, Settings, TextFile } from '../shared/types.ts';
import { ErrorText } from './common.tsx';
import { Dialog, Field, Progress, TextField, toNumber } from './form.tsx';
import { toHex } from './hex.ts';
import { Check } from './ObjectTab.tsx';

const CHUNK_SIZE = 100;
const PRIORITIES = Array.from({ length: 10 }, (_, n) => n);
const plural = (n: number) => `${n.toLocaleString()} message${n === 1 ? '' : 's'}`;

/** 24 bytes: 16 random ones, the first 8 repeated (MSG-063, as v1). */
function newCorrelId(): string {
  const random = crypto.getRandomValues(new Uint8Array(16));
  return toHex(random) + toHex(random.subarray(0, 8));
}

/** The first text that cannot be written in this CCSID, so nothing is put when a later line would fail. */
function findProblem(texts: readonly string[], ccsid: number, isFile: boolean): string | undefined {
  for (const [i, text] of texts.entries()) {
    try {
      encode(text, ccsid);
    } catch (e) {
      if (!(e instanceof UnencodableTextError)) throw e;
      return `${isFile ? `Message ${i + 1}: ` : ''}CCSID ${ccsid} has no character for ${e.characters.join(' ')}`;
    }
  }
  return undefined;
}

/** Put message dialog (spec 05 §7). `onClose` tells whether messages were put. */
export function PutDialog(props: { connectionId: string; queue: string; defaultCcsid: number; settings: Settings; onClose: (changed: boolean) => void }) {
  const { connectionId, queue } = props;
  const [mode, setMode] = useState<'single' | 'file'>('single');
  const [content, setContent] = useState('');
  const [file, setFile] = useState<TextFile | undefined>();
  const [skipBlank, setSkipBlank] = useState(true);
  const [priority, setPriority] = useState(props.settings.putPriority);
  const [ccsid, setCcsid] = useState(String(props.defaultCcsid));
  const [withCorrelId, setWithCorrelId] = useState(false);
  const [correlId, setCorrelId] = useState('');
  const [closeAfterPut, setCloseAfterPut] = useState(false);
  const [error, setError] = useState<MqError | undefined>();
  const [progress, setProgress] = useState<{ done: number; total: number } | undefined>();
  const [result, setResult] = useState<string | undefined>();
  const [changed, setChanged] = useState(false);
  const stopped = useRef(false);
  useEffect(
    () => () => {
      stopped.current = true;
    },
    [],
  );

  const busy = progress !== undefined;
  const lines = file?.lines.filter((l) => !skipBlank || l.trim() !== '') ?? [];
  const texts = mode === 'single' ? (content === '' ? [] : [content]) : lines;
  const ccsidNumber = toNumber(ccsid);
  const ccsidError = Number.isInteger(ccsidNumber) && ccsidNumber > 0 && canEncode(ccsidNumber) ? undefined : 'Text cannot be written in this CCSID';
  const correlIdError = withCorrelId && correlId !== '' && !/^[\da-f]{48}$/iu.test(correlId) ? 'Enter 48 hexadecimal digits' : undefined;
  const valid = texts.length > 0 && !ccsidError && !correlIdError && !busy;

  async function chooseFile() {
    const r = await window.mqx.chooseTextFile();
    setResult(undefined);
    setError(r.ok ? undefined : r.error);
    if (!r.ok) setFile(undefined);
    else if (r.value) setFile(r.value);
  }

  async function put() {
    if (!valid) return;
    setResult(undefined);
    const problem = findProblem(texts, ccsidNumber, mode === 'file');
    setError(problem === undefined ? undefined : { message: problem, details: {} });
    if (problem !== undefined) return;

    const id = withCorrelId ? (correlId === '' ? newCorrelId() : correlId.toLowerCase()) : undefined;
    if (id !== undefined) setCorrelId(id.toUpperCase());
    stopped.current = false;
    let done = 0;
    let failed: MqError | undefined;
    while (done < texts.length && !stopped.current && !failed) {
      setProgress({ done, total: texts.length });
      const chunk = texts.slice(done, done + CHUNK_SIZE);
      const r = await window.mqx.putMessages(connectionId, { queue, texts: chunk, priority, ccsid: ccsidNumber, ...(id === undefined ? {} : { correlId: id }) });
      if (r.ok) done += r.value;
      else {
        failed = r.error;
        done += Number(r.error.details['Put'] ?? 0);
      }
    }
    setProgress(undefined);
    setError(failed);
    if (done > 0) setChanged(true);
    if (!failed && closeAfterPut && done === texts.length) props.onClose(true);
    else if (done > 0 || !failed) setResult(`${plural(done)} put @${new Date().toLocaleTimeString(undefined, { hourCycle: 'h23' })}`);
  }

  return (
    <Dialog title={`Put message to ${queue}`} busy={busy} onClose={() => props.onClose(changed)} onSubmit={() => void put()}>
      <div className="segmented" role="radiogroup" aria-label="Source">
        <label>
          <input type="radio" checked={mode === 'single'} disabled={busy} onChange={() => setMode('single')} /> Single message
        </label>
        <label>
          <input type="radio" checked={mode === 'file'} disabled={busy} onChange={() => setMode('file')} /> From text file
        </label>
      </div>
      {mode === 'single' ? (
        <textarea aria-label="Content" placeholder="Content of the message" rows={9} autoFocus disabled={busy} value={content} onChange={(e) => setContent(e.target.value)} />
      ) : (
        <>
          <div className="folder">
            <button type="button" disabled={busy} onClick={() => void chooseFile()}>
              Choose file…
            </button>
            <span className="path">{file ? `${file.name}: ${file.lines.length.toLocaleString()} lines, ${plural(lines.length)} to put` : 'Each line becomes one message'}</span>
          </div>
          <Check label="Skip blank lines" checked={skipBlank} onChange={setSkipBlank} />
        </>
      )}
      <Field label="Priority">
        {(id) => (
          <select id={id} disabled={busy} value={priority} onChange={(e) => setPriority(Number(e.target.value))}>
            {PRIORITIES.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        )}
      </Field>
      <TextField label="CCSID" help="Character set the text is written in." error={ccsidError} inputMode="numeric" disabled={busy} value={ccsid} onChange={(v) => setCcsid(v.trim())} />
      <Check label="Set correlation ID" checked={withCorrelId} onChange={setWithCorrelId} />
      {withCorrelId && (
        <TextField label="Correlation ID" help="48 hexadecimal digits. Left empty, one is generated." error={correlIdError} disabled={busy} value={correlId} onChange={(v) => setCorrelId(v.trim())} />
      )}
      {progress && <Progress title="Putting messages…" {...progress} />}
      <ErrorText error={error} />
      <div className="dialog-buttons">
        <span className="muted" role="status">
          {result}
        </span>
        <Check label="Close after put" checked={closeAfterPut} onChange={setCloseAfterPut} />
        {busy ? (
          <button type="button" onClick={() => (stopped.current = true)}>
            Cancel
          </button>
        ) : (
          <button type="button" onClick={() => props.onClose(changed)}>
            Close
          </button>
        )}
        <button type="submit" disabled={!valid}>
          Put
        </button>
      </div>
    </Dialog>
  );
}
