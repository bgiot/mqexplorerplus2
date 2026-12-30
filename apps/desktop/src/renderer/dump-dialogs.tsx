/** The Create Dump and Load Dump dialogs (spec 06 §2, §3). The work itself runs in the document. */
import { formatMqError, MAX_CCSID, MAX_TRANSACTION_SIZE, readId, type LoadContext, type MqError, type UnloadFilter } from '@mqx/mq-core';
import { useEffect, useRef, useState } from 'react';
import { ebcdicCcsid } from '../shared/settings.ts';
import type { DumpFile, LoadOptions, Settings, UnloadOptions } from '../shared/types.ts';
import { ErrorText } from './common.tsx';
import { checkDump, dumpFileName, type DumpCheck } from './dump.ts';
import { Dialog, Field, FileChoice, Lock, TextField, toNumber, useFormCheck } from './form.tsx';
import { Check } from './ObjectTab.tsx';

const DEFAULT_TRANSACTION_SIZE = 100;

const wholeNumber = (text: string, min: number, max: number): string | undefined => {
  const n = toNumber(text);
  return Number.isInteger(n) && n >= min && n <= max ? undefined : `Enter a whole number from ${min} to ${max}`;
};

/** Transactions, with their size while they are used. */
function useTransaction(initially: boolean) {
  const [used, setUsed] = useState(initially);
  const [size, setSize] = useState(String(DEFAULT_TRANSACTION_SIZE));
  const problem = used ? wholeNumber(size, 1, MAX_TRANSACTION_SIZE) : undefined;
  return {
    problem,
    options: used ? { transactionSize: toNumber(size) } : {},
    fields: (
      <>
        <Check label="Use transactions" checked={used} onChange={setUsed} />
        {used && <TextField label="Messages per transaction" error={problem} inputMode="numeric" value={size} onChange={(v) => setSize(v.trim())} />}
      </>
    ),
  };
}

function Buttons({ disabled = false, danger = false, onClose }: { disabled?: boolean; danger?: boolean; onClose: () => void }) {
  return (
    <div className="dialog-buttons">
      <button type="button" onClick={onClose}>
        Cancel
      </button>
      <button type="submit" className={danger ? 'danger' : undefined} disabled={disabled}>
        OK
      </button>
    </div>
  );
}

const CONVERSION_HELP = `Translates the message data to another code page in the file, for example from EBCDIC to UTF-8 (CCSID 1208).
The messages on the queue do not change. Messages that cannot be converted, such as binary data, are written as they are.
Leave it off to keep the exact bytes, for example for a backup.`;
const ID_HELP = 'Enter up to 48 hexadecimal digits, in pairs';

export function CreateDumpDialog(props: {
  queueManager: string;
  queue: string;
  depth: number | undefined;
  selected: number;
  settings: Settings;
  onClose: () => void;
  onCreate: (file: DumpFile, options: UnloadOptions, which: { onlySelected: boolean; filter?: UnloadFilter | undefined }) => void;
}) {
  const { queue, selected, settings } = props;
  const [onlySelected, setOnlySelected] = useState(selected > 0);
  const [correlId, setCorrelId] = useState('');
  const [groupId, setGroupId] = useState('');
  const [leave, setLeave] = useState(true);
  const transaction = useTransaction(false);
  const [convert, setConvert] = useState(false);
  const [ccsid, setCcsid] = useState('');
  const [encoding, setEncoding] = useState('');
  const [header, setHeader] = useState(true);
  const [messageIndex, setMessageIndex] = useState(false);
  const [descriptor, setDescriptor] = useState(true);
  const [asciiFile, setAsciiFile] = useState(false);
  const [asciiColumn, setAsciiColumn] = useState(false);
  const [convertIds, setConvertIds] = useState(false);
  const [file, setFile] = useState<DumpFile | undefined>();
  const [error, setError] = useState<MqError | undefined>();

  const ccsidError = convert && ccsid !== '' ? wholeNumber(ccsid, 0, MAX_CCSID) : undefined;
  const encodingError = convert && encoding !== '' ? wholeNumber(encoding, 0, 2 ** 31 - 1) : undefined;
  const idError = (text: string) => (onlySelected || text.trim() === '' || readId(text) ? undefined : ID_HELP);
  const check = useFormCheck(file !== undefined && !idError(correlId) && !idError(groupId) && !ccsidError && !encodingError && (leave || !transaction.problem));
  const noFile = file === undefined && check.showMissing;

  async function choose() {
    const r = await window.mqx.chooseDumpTarget(dumpFileName(props.queueManager, queue, new Date()));
    setError(r.ok ? undefined : r.error);
    if (r.ok && r.value) setFile(r.value);
  }

  function create() {
    if (!check.passes() || !file) return;
    props.onCreate(
      file,
      {
        remove: !leave,
        ...(leave ? {} : transaction.options),
        // Left empty: MQCCSI_Q_MGR and MQENC_NATIVE.
        ...(convert ? { convert: { ccsid: ccsid === '' ? 0 : Number(ccsid), encoding: encoding === '' ? 546 : Number(encoding) } } : {}),
        header,
        messageIndex,
        descriptor,
        asciiFile,
        asciiColumn,
        ...(descriptor && convertIds ? { idCcsid: ebcdicCcsid(settings.ebcdicCodePage) } : {}),
      },
      { onlySelected, ...(onlySelected || !(correlId.trim() || groupId.trim()) ? {} : { filter: { correlId: readId(correlId), groupId: readId(groupId) } }) },
    );
  }

  return (
    <Dialog title="Create Dump" formRef={check.formRef} onClose={props.onClose} onSubmit={create}>
      <fieldset>
        <legend>Source</legend>
        <p>
          {queue} on {props.queueManager}, {props.depth ?? '?'} message(s)
        </p>
        <Check label={`Only selected messages (${selected})`} checked={onlySelected} disabled={selected === 0} onChange={setOnlySelected} />
        {!onlySelected && (
          <>
            <TextField label="Correlation ID" placeholder="Any" error={idError(correlId)} value={correlId} onChange={setCorrelId} />
            <TextField label="Group ID" placeholder="Any" error={idError(groupId)} value={groupId} onChange={setGroupId} />
          </>
        )}
      </fieldset>
      <fieldset>
        <legend>Destination file</legend>
        <FileChoice file={file} invalid={noFile} problem={noFile ? 'Choose the file to write' : undefined} onChoose={() => void choose()} />
      </fieldset>
      <fieldset>
        <legend>Read settings</legend>
        <Check label="Leave messages in the queue" checked={leave} onChange={setLeave} />
        {!leave && (
          <>
            <p className="warn-text">The messages will be removed from the queue: the file will be the only copy.</p>
            {transaction.fields}
          </>
        )}
        <Check label="Use conversion" title={CONVERSION_HELP} checked={convert} onChange={setConvert} />
        {convert && (
          <>
            <TextField label="CCSID" placeholder="Queue manager's" error={ccsidError} inputMode="numeric" value={ccsid} onChange={(v) => setCcsid(v.trim())} />
            <TextField label="Encoding" placeholder="546 (native)" error={encodingError} inputMode="numeric" value={encoding} onChange={(v) => setEncoding(v.trim())} />
          </>
        )}
      </fieldset>
      <fieldset className="columns">
        <legend>Write settings</legend>
        <Check label="Write file header" checked={header} onChange={setHeader} />
        <Check label="Write message index" checked={messageIndex} onChange={setMessageIndex} />
        <Check label="Write text as ASCII, not hex" checked={asciiFile} onChange={setAsciiFile} />
        <Check label="Add ASCII column to hex" checked={asciiColumn} onChange={setAsciiColumn} />
        <Check label="Write message descriptor" checked={descriptor} onChange={setDescriptor} />
        {descriptor && <Check label="Convert IDs from EBCDIC to ASCII" checked={convertIds} onChange={setConvertIds} />}
        {descriptor && convertIds && (
          <p className="warn-text wide">Only for IDs that are {settings.ebcdicCodePage} text. Other IDs are damaged, such as those the queue manager generates.</p>
        )}
        {!header && <p className="warn-text wide">IBM's dmpmqmsg refuses files without a header.</p>}
      </fieldset>
      <ErrorText error={error} />
      <Buttons danger={!leave} onClose={props.onClose} />
    </Dialog>
  );
}

const CONTEXTS: readonly (readonly [LoadContext, string])[] = [
  ['all', 'Set all context'],
  ['identity', 'Set identity context'],
  ['default', 'Default context'],
  ['none', 'No context'],
];

export function LoadDumpDialog(props: {
  connectionId: string;
  queueManager: string;
  queue: string;
  settings: Settings;
  onClose: () => void;
  onLoad: (file: DumpFile, options: LoadOptions) => void;
}) {
  const { connectionId, queue, settings } = props;
  const [file, setFile] = useState<DumpFile | undefined>();
  const [checked, setChecked] = useState<DumpCheck | undefined>();
  const [checking, setChecking] = useState<number | undefined>();
  const [context, setContext] = useState<LoadContext>('all');
  const transaction = useTransaction(true);
  const [convertIds, setConvertIds] = useState(false);
  const [error, setError] = useState<MqError | undefined>();
  const closed = useRef(false);
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
    };
  }, []);

  async function choose() {
    const r = await window.mqx.chooseDumpSource();
    setError(r.ok ? undefined : r.error);
    if (!r.ok || !r.value) return;
    setFile(r.value);
    setChecked(undefined);
    setChecking(0);
    setChecked(await checkDump(window.mqx, connectionId, r.value, setChecking, () => closed.current));
    setChecking(undefined);
  }

  const canLoad = checked?.valid === true && checked.messages > 0;
  const check = useFormCheck(canLoad && !transaction.problem);
  const fileProblem = file === undefined ? 'Choose the dump to load' : checked?.valid === true ? 'There are no messages to load' : undefined; // an invalid dump says so already
  return (
    <Dialog
      title="Load Dump"
      formRef={check.formRef}
      onClose={props.onClose}
      onSubmit={() => {
        if (checking === undefined && check.passes() && file) props.onLoad(file, { context, ...transaction.options, ...(convertIds ? { idCcsid: ebcdicCcsid(settings.ebcdicCodePage) } : {}) });
      }}
    >
      <Lock on={checking !== undefined}>
        <fieldset>
          <legend>Destination</legend>
          <p>
            {queue} on {props.queueManager}
          </p>
        </fieldset>
        <fieldset>
          <legend>Source file</legend>
          <FileChoice file={file} invalid={!canLoad && check.showMissing} problem={!canLoad && check.showMissing ? fileProblem : undefined} onChoose={() => void choose()} />
          <p role="status" className={checked?.valid === false ? 'error' : 'muted'}>
            {checking !== undefined && `Checking dump… ${checking || ''}`}
            {checked?.valid === true && `Dump file OK. It contains ${checked.messages} message(s).`}
            {checked?.valid === false && `Dump file Invalid! ${formatMqError(checked.error)}.`}
          </p>
        </fieldset>
        <fieldset>
          <legend>Write settings</legend>
          <Field label="Context">
            {(id) => (
              <select id={id} value={context} onChange={(e) => setContext(e.target.value as LoadContext)}>
                {CONTEXTS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {transaction.fields}
          <Check label={`Convert IDs from ASCII to EBCDIC (${settings.ebcdicCodePage})`} checked={convertIds} onChange={setConvertIds} />
          {convertIds && <p className="warn-text">Only for IDs that are ASCII text. Other IDs are damaged, such as those the queue manager generates.</p>}
        </fieldset>
      </Lock>
      <ErrorText error={error} />
      <Buttons disabled={checking !== undefined} onClose={props.onClose} />
    </Dialog>
  );
}
