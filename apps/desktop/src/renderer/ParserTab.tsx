import { parseMessage, readDefinition } from '@mqx/parser';
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import type { MqError, ParserFile, Result } from '../shared/types.ts';
import { ErrorText } from './common.tsx';
import { ParserResult, Problems } from './ParserResult.tsx';

export interface QueueParserState {
  file: ParserFile | undefined;
  error: MqError | undefined;
  /** Asks for a file, which is remembered for the queue. */
  choose: () => void;
  /** Reads the same file again, after it was edited. */
  reload: () => void;
}

/** The parser definition of a message list. The last one of the queue (PRS-022) is read when it is `wanted` first. */
export function useQueueParser(connectionId: string, queue: string, wanted: boolean): QueueParserState {
  const [file, setFile] = useState<ParserFile | undefined>();
  const [error, setError] = useState<MqError | undefined>();
  const asked = useRef(false);

  const show = async (request: Promise<Result<ParserFile | null>>) => {
    const r = await request;
    setError(r.ok ? undefined : r.error);
    if (r.ok && r.value) setFile(r.value);
  };
  const reload = () => void show(window.mqx.getQueueParser(connectionId, queue));

  const first = useEffectEvent(reload);
  useEffect(() => {
    if (!wanted || asked.current) return;
    asked.current = true;
    first();
  }, [wanted]);

  return { file, error, choose: () => void show(window.mqx.chooseParser({ connectionId, queue })), reload };
}

/** MSG-034, PRS-020: the highlighted message, split by the definition. */
export function ParserTab({ parser, text }: { parser: QueueParserState; text: string | undefined }) {
  const { file, error } = parser;
  const read = useMemo(() => (file ? readDefinition(file.text) : undefined), [file]);
  const result = useMemo(() => (read?.definition && text !== undefined ? parseMessage(read.definition, text) : undefined), [read, text]);
  return (
    <>
      <div className="toolbar">
        <button onClick={parser.choose}>Load definition…</button>
        <button onClick={parser.reload} disabled={!file} title="Read the file again after a change">
          Reload
        </button>
        <span className={file ? '' : 'muted'}>{file ? file.name : 'No parser definition is loaded. Tools → Parser Editor makes one.'}</span>
      </div>
      <ErrorText error={error} />
      {read && !read.definition && (
        <>
          <p className="error" role="alert">
            {file?.name} is not a valid parser definition.
          </p>
          <Problems problems={read.problems} />
        </>
      )}
      {result && <ParserResult result={result} />}
    </>
  );
}
