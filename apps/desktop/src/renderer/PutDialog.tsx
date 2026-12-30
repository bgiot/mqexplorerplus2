import { canEncode, encode, UnencodableTextError } from '@mqx/codepages';
import { MAX_CCSID, MQFMT_STRING } from '@mqx/mq-core';
import { useEffect, useId, useRef, useState } from 'react';
import type { MqError, PutFile, Result, Settings, TextFile } from '../shared/types.ts';
import { ErrorText } from './common.tsx';
import { Dialog, Field, Lock, Progress, TextField, toNumber, useFormCheck } from './form.tsx';
import { toHex } from './hex.ts';
import { Check } from './ObjectTab.tsx';
import { NO_OPTIONS, readOptions } from './put-options.ts';
import { PutOptionsFields } from './PutOptions.tsx';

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
export function PutDialog(props: { connectionId: string; queue: string; defaultCcsid: number | undefined; settings: Settings; onClose: (changed: boolean) => void }) {
  const { connectionId, queue } = props;
  const [mode, setMode] = useState<'single' | 'file' | 'whole'>('single');
  const [content, setContent] = useState('');
  const [file, setFile] = useState<TextFile | undefined>();
  const [whole, setWhole] = useState<PutFile | undefined>();
  const [asText, setAsText] = useState(true);
  const [more, setMore] = useState(NO_OPTIONS);
  const [skipBlank, setSkipBlank] = useState(true);
  const [priority, setPriority] = useState(props.settings.putPriority);
  const [ccsid, setCcsid] = useState(String(props.defaultCcsid ?? 1208)); // UTF-8 when the queue manager does not tell
  const [withCorrelId, setWithCorrelId] = useState(false);
  const [correlId, setCorrelId] = useState('');
  const [closeAfterPut, setCloseAfterPut] = useState(false);
  const [error, setError] = useState<MqError | undefined>();
  const [progress, setProgress] = useState<{ done: number; total: number } | undefined>();
  const [result, setResult] = useState<string | undefined>();
  const [changed, setChanged] = useState(false);
  const contentErrorId = useId();
  const stopped = useRef(false);
  useEffect(
    () => () => {
      stopped.current = true;
    },
    [],
  );

  const busy = progress !== undefined;
  const lines = file?.lines.filter((l) => !skipBlank || l.trim() !== '') ?? [];
  const texts = mode === 'file' ? lines : content === '' ? [] : [content];
  const total = mode === 'whole' ? (whole ? 1 : 0) : texts.length;
  const isText = mode !== 'whole' || asText;
  const ccsidNumber = toNumber(ccsid);
  const isCcsid = Number.isInteger(ccsidNumber) && ccsidNumber > 0 && ccsidNumber <= MAX_CCSID;
  const ccsidError = !isCcsid ? 'Enter a CCSID' : isText && !canEncode(ccsidNumber) ? 'Text cannot be written in this CCSID' : undefined;
  const correlIdError = withCorrelId && correlId !== '' && !/^[\da-f]{48}$/iu.test(correlId) ? 'Enter 48 hexadecimal digits' : undefined;
  const { options, problems, valid: optionsValid } = readOptions(more);
  const check = useFormCheck(total > 0 && !ccsidError && !correlIdError && optionsValid);
  const missing = mode === 'single' ? 'Enter the content of the message' : mode === 'file' && file ? 'This file has no lines to put' : 'Choose a file';
  const contentError = check.showMissing && total === 0 ? missing : undefined;

  function changeMode(next: typeof mode) {
    setMode(next);
    check.restart();
  }

  async function chooseFile() {
    const r = await window.mqx.chooseTextFile();
    setResult(undefined);
    setError(r.ok ? undefined : r.error);
    if (!r.ok) setFile(undefined);
    else if (r.value) setFile(r.value);
  }

  async function chooseWholeFile() {
    const r = await window.mqx.choosePutFile();
    setResult(undefined);
    setError(r.ok ? undefined : r.error);
    if (!r.ok) setWhole(undefined);
    else if (r.value) {
      setWhole(r.value);
      setAsText(r.value.isText);
    }
  }

  async function put() {
    if (busy) return;
    setResult(undefined);
    setError(undefined);
    if (!check.passes()) return;
    const problem = mode === 'whole' ? undefined : findProblem(texts, ccsidNumber, mode === 'file');
    setError(problem === undefined ? undefined : { message: problem, details: {} });
    if (problem !== undefined) return;

    const id = withCorrelId ? (correlId === '' ? newCorrelId() : correlId.toLowerCase()) : undefined;
    if (id !== undefined) setCorrelId(id.toUpperCase());
    const common = { queue, priority, ccsid: ccsidNumber, ...(id === undefined ? {} : { correlId: id }), ...options };
    const putNext = (from: number): Promise<Result<number>> => {
      if (mode === 'whole' && whole) return window.mqx.putFile(connectionId, whole.fileId, { ...common, asText });
      return window.mqx.putMessages(connectionId, { ...common, texts: texts.slice(from, from + CHUNK_SIZE) });
    };
    stopped.current = false;
    let done = 0;
    let failed: MqError | undefined;
    while (done < total && !stopped.current && !failed) {
      setProgress({ done, total });
      const r = await putNext(done);
      if (r.ok) done += r.value;
      else {
        failed = r.error;
        done += Number(r.error.details['Put'] ?? 0);
      }
    }
    setProgress(undefined);
    setError(failed);
    if (done > 0) setChanged(true);
    if (!failed && closeAfterPut && done === total) props.onClose(true);
    else if (done > 0 || !failed) setResult(`${plural(done)} put @${new Date().toLocaleTimeString(undefined, { hourCycle: 'h23' })}`);
  }

  return (
    <Dialog title={`Put message to ${queue}`} busy={busy} formRef={check.formRef} onClose={() => props.onClose(changed)} onSubmit={() => void put()}>
      <Lock on={busy}>
        <div className="segmented" role="radiogroup" aria-label="Source">
          <label>
            <input type="radio" checked={mode === 'single'} onChange={() => changeMode('single')} /> Single message
          </label>
          <label>
            <input type="radio" checked={mode === 'file'} onChange={() => changeMode('file')} /> From text file
          </label>
          <label>
            <input type="radio" checked={mode === 'whole'} onChange={() => changeMode('whole')} /> Whole file
          </label>
        </div>
        {mode === 'single' && (
          <textarea
            aria-label="Content"
            aria-invalid={contentError !== undefined}
            aria-describedby={contentErrorId}
            placeholder="Content of the message"
            rows={9}
            autoFocus
            value={content}
            onChange={(e) => setContent(e.target.value)}
          />
        )}
        {mode === 'file' && (
          <>
            <div className="folder">
              <button type="button" data-invalid={contentError !== undefined} aria-describedby={contentErrorId} onClick={() => void chooseFile()}>
                Choose file…
              </button>
              <span className="path">{file ? `${file.name}: ${file.lines.length.toLocaleString()} lines, ${plural(lines.length)} to put` : 'Each line becomes one message'}</span>
            </div>
            <Check label="Skip blank lines" checked={skipBlank} onChange={setSkipBlank} />
          </>
        )}
        {mode === 'whole' && (
          <>
            <div className="folder">
              <button type="button" data-invalid={contentError !== undefined} aria-describedby={contentErrorId} onClick={() => void chooseWholeFile()}>
                Choose file…
              </button>
              <span className="path">{whole ? `${whole.name}: ${whole.size.toLocaleString()} byte${whole.size === 1 ? '' : 's'}` : 'The file becomes one message'}</span>
            </div>
            <Check label="As text, written in the CCSID below" checked={asText} onChange={setAsText} />
            {!asText && <p className="muted">The bytes are put as they are.</p>}
          </>
        )}
        <span id={contentErrorId} className="error field-error">
          {contentError}
        </span>
        <Field label="Priority">
          {(id) => (
            <select id={id} value={priority} onChange={(e) => setPriority(Number(e.target.value))}>
              {PRIORITIES.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          )}
        </Field>
        <TextField label="CCSID" help={isText ? 'Character set the text is written in.' : 'Character set the file is in. It is only noted in the message.'} error={ccsidError} inputMode="numeric" value={ccsid} onChange={(v) => setCcsid(v.trim())} />
        <Check label="Set correlation ID" checked={withCorrelId} onChange={setWithCorrelId} />
        {withCorrelId && (
          <TextField label="Correlation ID" help="48 hexadecimal digits. Left empty, one is generated." error={correlIdError} value={correlId} onChange={(v) => setCorrelId(v.trim())} />
        )}
        <PutOptionsFields form={more} problems={problems} showMissing={check.showMissing} defaultFormat={isText ? MQFMT_STRING : ''} onChange={setMore} />
      </Lock>
      {progress && <Progress title="Putting messages…" {...progress} />}
      <ErrorText error={error} />
      <div className="dialog-buttons">
        <span className="muted" role="status">
          {result}
        </span>
        <Check label="Close after put" checked={closeAfterPut} disabled={busy} onChange={setCloseAfterPut} />
        {busy ? (
          <button type="button" onClick={() => (stopped.current = true)}>
            Cancel
          </button>
        ) : (
          <button type="button" onClick={() => props.onClose(changed)}>
            Close
          </button>
        )}
        <button type="submit" disabled={busy}>
          Put
        </button>
      </div>
    </Dialog>
  );
}
