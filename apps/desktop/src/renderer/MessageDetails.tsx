import { compileTextCriterion, type MessageSummary } from '@mqx/mq-core';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { MessageBody, MqError } from '../shared/types.ts';
import { ErrorText } from './common.tsx';
import { ParserTab, type QueueParserState } from './ParserTab.tsx';
import { HexView } from './HexView.tsx';
import { PropertiesView } from './PropertiesView.tsx';
import { parseJson, parseXml } from './structure.tsx';
import { Tree, type TreeNode } from './Tree.tsx';

/** MSG-035: larger bodies show their first part, with "Load all". */
const FIRST_BYTES = 1024 * 1024;
const ALL_BYTES = 104_857_600;
/** More text than this would freeze the page. Copy still takes everything loaded. */
const MAX_SHOWN_TEXT = 2 * 1024 * 1024;
const MAX_MATCHES = 1000;

type Viewer = 'raw' | 'hex' | 'xml' | 'json' | 'parser' | 'properties';
const VIEWERS: [Viewer, string][] = [
  ['raw', 'Raw'],
  ['hex', 'Hex'],
  ['xml', 'XML'],
  ['json', 'JSON'],
  ['parser', 'Parser'],
  ['properties', 'Properties'],
];

type Loaded = { status: 'loading' } | { status: 'gone' } | { status: 'error'; error: MqError } | { status: 'done'; body: MessageBody };

export interface DetailsProps {
  connectionId: string;
  queue: string;
  message: MessageSummary;
  viewer: Viewer;
  onViewer: (viewer: Viewer) => void;
  displayCcsid: number;
  /** Text criterion of the search, highlighted at first. */
  find: string;
  parser: QueueParserState;
}
export type { Viewer };

/** Details of one message (spec 05 §4). Give it a key per message: it loads the body once, when it appears. */
export function MessageDetails({ connectionId, queue, message, viewer, onViewer, displayCcsid, find, parser }: DetailsProps) {
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' });
  const [maxBytes, setMaxBytes] = useState(FIRST_BYTES);
  const { msgId, correlId } = message;

  useEffect(() => {
    let current = true;
    void window.mqx.readMessage(connectionId, queue, { msgId, correlId }, maxBytes).then((r) => {
      if (!current) return;
      if (!r.ok) setLoaded({ status: 'error', error: r.error });
      else setLoaded(r.value ? { status: 'done', body: r.value } : { status: 'gone' });
    });
    return () => {
      current = false;
    };
  }, [connectionId, queue, msgId, correlId, maxBytes]);

  const body = loaded.status === 'done' ? loaded.body : undefined;
  const partial = body !== undefined && body.data.length < body.length;

  return (
    <section className="details" aria-label={`Message ${message.index}`}>
      <div className="subtabs" role="tablist" aria-label="Viewers">
        {VIEWERS.map(([key, label]) => (
          <button key={key} role="tab" aria-selected={viewer === key} onClick={() => onViewer(key)}>
            {label}
          </button>
        ))}
        <span className="muted">
          Message {message.index} · {message.length.toLocaleString()} bytes
        </span>
      </div>
      {partial && viewer !== 'properties' && (
        <div className="banner warn">
          Only the first {body.data.length.toLocaleString()} of {body.length.toLocaleString()} bytes are loaded.{' '}
          <button className="link" onClick={() => setMaxBytes(ALL_BYTES)}>
            Load all
          </button>
        </div>
      )}
      {viewer === 'properties' && <PropertiesView connectionId={connectionId} queue={queue} msgId={msgId} correlId={correlId} displayCcsid={displayCcsid} />}
      {viewer !== 'properties' && loaded.status === 'loading' && <p className="muted">Loading…</p>}
      {viewer !== 'properties' && loaded.status === 'gone' && <p className="muted">This message is no longer on the queue.</p>}
      {viewer !== 'properties' && loaded.status === 'error' && <ErrorText error={loaded.error} />}
      {body && viewer === 'hex' && <HexView data={body.data} displayCcsid={displayCcsid} />}
      {body && viewer !== 'hex' && viewer !== 'properties' && body.text === undefined && (
        <p className="muted">This message has no text (format {message.format || 'none'}). See the Hex view.</p>
      )}
      {body?.text !== undefined && viewer === 'raw' && <RawView text={body.text} initialFind={find} />}
      {body?.text !== undefined && viewer === 'xml' && <Structure text={body.text} parse={parseXml} name="XML" />}
      {body?.text !== undefined && viewer === 'json' && <Structure text={body.text} parse={parseJson} name="JSON" />}
      {/* The file can be chosen whatever the message is. */}
      {viewer === 'parser' && <ParserTab parser={parser} text={body?.text} />}
    </section>
  );
}

function Structure({ text, parse, name }: { text: string; parse: (text: string) => TreeNode[] | undefined; name: string }) {
  const nodes = useMemo(() => parse(text), [text, parse]);
  if (!nodes) return <p className="muted">This text is not valid {name}.</p>;
  return (
    <div className="structure" tabIndex={0}>
      <Tree nodes={nodes} />
    </div>
  );
}

function RawView({ text, initialFind }: { text: string; initialFind: string }) {
  const [find, setFind] = useState(initialFind);
  const [copied, setCopied] = useState<string | undefined>();
  const shown = text.length > MAX_SHOWN_TEXT ? text.slice(0, MAX_SHOWN_TEXT) : text;
  const { content, matches, invalid } = useMemo(() => highlight(shown, find), [shown, find]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text.replaceAll('\0', ''));
      setCopied('Copied');
    } catch {
      setCopied('Copying failed');
    }
  }

  return (
    <>
      <div className="toolbar">
        <input type="search" aria-label="Find in text" placeholder="Find (regular expression)…" value={find} onChange={(e) => setFind(e.target.value)} />
        {invalid ? (
          <span className="error">Invalid regular expression</span>
        ) : (
          find && <span className="muted">{matches >= MAX_MATCHES ? `${MAX_MATCHES} or more` : matches} found</span>
        )}
        <button onClick={() => void copy()}>Copy raw data</button>
        <span className="muted" role="status">
          {copied}
        </span>
        {shown !== text && <span className="muted">Long text: the start is shown, copying takes all of it.</span>}
      </div>
      <pre className="raw" tabIndex={0}>
        {content}
      </pre>
    </>
  );
}

function highlight(text: string, find: string): { content: ReactNode; matches: number; invalid?: boolean } {
  let expression: RegExp | undefined;
  try {
    expression = compileTextCriterion(find);
  } catch {
    return { content: text, matches: 0, invalid: true };
  }
  if (!expression) return { content: text, matches: 0 };
  const parts: ReactNode[] = [];
  let end = 0;
  let matches = 0;
  for (const m of text.matchAll(new RegExp(expression.source, 'gi'))) {
    if (m[0] === '') continue;
    parts.push(text.slice(end, m.index), <mark key={m.index}>{m[0]}</mark>);
    end = m.index + m[0].length;
    if (++matches >= MAX_MATCHES) break;
  }
  parts.push(text.slice(end));
  return { content: parts, matches };
}
