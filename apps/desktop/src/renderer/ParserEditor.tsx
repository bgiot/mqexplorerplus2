import { parseMessage, readDefinition } from '@mqx/parser';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { MqError } from '../shared/types.ts';
import { ErrorText } from './common.tsx';
import { ParserResult, Problems } from './ParserResult.tsx';
import { XmlEditor, type XmlEditorHandle } from './XmlEditor.tsx';

/** Title of an editor without a file. */
export const NEW_PARSER = 'Parser Editor';
/** PRS-030 */
const SAMPLE = '<parser>\n   <parts/>\n   <message>\n      <field label="sample" length="15" />\n   </message>\n</parser>\n';
/** Pause in the typing before the message is parsed again (PRS-033). */
const PARSE_DELAY = 300;

export interface EditorState {
  /** Name of the file, once there is one. */
  name: string | undefined;
  changed: boolean;
}

/** CodeMirror counts every line break as one character, so the definition is compared and shown with \n only. */
const withPlainBreaks = (text: string) => text.replaceAll(/\r\n?/gu, '\n');

/** Parser editor document (spec 07 §4). */
export function ParserEditor({ visible, onState }: { visible: boolean; onState: (state: EditorState) => void }) {
  const [definition, setDefinition] = useState(SAMPLE);
  const [sample, setSample] = useState('');
  /** What the result shows: it follows the texts after a short pause. */
  const [parsed, setParsed] = useState({ definition: SAMPLE, sample: '' });
  const [error, setError] = useState<MqError | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const editor = useRef<XmlEditorHandle>(null);
  const saved = useRef<{ name: string | undefined; text: string }>({ name: undefined, text: SAMPLE });

  useEffect(() => {
    const timer = setTimeout(() => setParsed({ definition, sample }), PARSE_DELAY);
    return () => clearTimeout(timer);
  }, [definition, sample]);
  const read = useMemo(() => readDefinition(parsed.definition), [parsed.definition]);
  const result = useMemo(() => (read.definition && parsed.sample !== '' ? parseMessage(read.definition, parsed.sample) : undefined), [read, parsed.sample]);

  const report = (text: string) => onState({ name: saved.current.name, changed: text !== saved.current.text });
  const edit = (text: string) => {
    setDefinition(text);
    setNotice(undefined);
    setError(undefined);
    report(text);
  };

  async function load() {
    const r = await window.mqx.chooseParser();
    setError(r.ok ? undefined : r.error);
    if (!r.ok || !r.value) return;
    const text = withPlainBreaks(r.value.text);
    saved.current = { name: r.value.name, text };
    editor.current?.setText(text);
    edit(text);
    setParsed({ definition: text, sample });
  }

  async function save() {
    const text = definition;
    setNotice(undefined);
    const r = await window.mqx.saveParser(saved.current.name ?? 'parser.mpd', text);
    setError(r.ok ? undefined : r.error);
    if (!r.ok || r.value === null) return;
    saved.current = { name: r.value, text };
    setNotice(`Saved as ${r.value}`);
    report(text);
  }

  return (
    <section className="parser-editor" hidden={!visible}>
      <div className="parser-sample">
        <label htmlFor="parser-sample">Message sample</label>
        <textarea id="parser-sample" value={sample} placeholder="Type or paste the text of a message" onChange={(e) => setSample(e.target.value)} />
      </div>
      <div className="toolbar">
        <button onClick={() => void load()}>Load…</button>
        <button onClick={() => void save()}>Save…</button>
        <button onClick={() => setParsed({ definition, sample })} disabled={sample === ''} title="The result also follows your changes by itself">
          Parse
        </button>
        <span className="muted" role="status">
          {notice}
        </span>
      </div>
      <ErrorText error={error} />
      <div className="parser-columns">
        <div>
          <h3>Parsing definition</h3>
          <XmlEditor ref={editor} label="Parsing definition" initialText={SAMPLE} onChange={edit} />
          <Problems problems={read.problems} onOpen={(p) => editor.current?.select(p)} />
        </div>
        <div>
          <h3>Parsing result</h3>
          {result ? (
            <ParserResult result={result} />
          ) : (
            <p className="muted">{read.definition ? 'Enter a message sample to see how it is parsed.' : 'Correct the errors in the definition to see the result.'}</p>
          )}
        </div>
      </div>
    </section>
  );
}
