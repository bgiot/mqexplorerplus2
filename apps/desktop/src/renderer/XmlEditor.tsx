import { xml } from '@codemirror/lang-xml';
import { HighlightStyle, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { linter } from '@codemirror/lint';
import { EditorState } from '@codemirror/state';
import { tags } from '@lezer/highlight';
import { ELEMENTS, readDefinition, type Problem } from '@mqx/parser';
import { basicSetup, EditorView } from 'codemirror';
import { useEffect, useEffectEvent, useImperativeHandle, useRef, type Ref } from 'react';

/** The colours are those of the app, so the editor follows the light and dark theme. */
const theme = EditorView.theme({
  '&': { height: '100%', fontSize: '12px', color: 'var(--text)', backgroundColor: 'var(--panel)' },
  '&.cm-focused': { outline: '1px solid var(--accent)' },
  '.cm-scroller': { fontFamily: 'ui-monospace, Menlo, Consolas, monospace' },
  '.cm-content': { caretColor: 'var(--text)' },
  '.cm-cursor': { borderLeftColor: 'var(--text)' },
  '.cm-gutters': { backgroundColor: 'var(--panel)', color: 'var(--muted)', borderRight: '1px solid var(--border)' },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'color-mix(in srgb, var(--accent) 8%, transparent)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': {
    backgroundColor: 'color-mix(in srgb, var(--accent) 35%, transparent)',
  },
  '.cm-selectionMatch': { backgroundColor: 'color-mix(in srgb, var(--accent) 18%, transparent)' },
  '&.cm-focused .cm-matchingBracket': { backgroundColor: 'color-mix(in srgb, var(--accent) 25%, transparent)' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--bg)', color: 'var(--muted)', border: '1px solid var(--border)' },
  '.cm-tooltip, .cm-panels': { backgroundColor: 'var(--panel)', color: 'var(--text)', border: '1px solid var(--border)' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--accent)', color: 'var(--on-accent)' },
  '.cm-textfield': { backgroundColor: 'var(--bg)', color: 'var(--text)', border: '1px solid var(--border)' },
  '.cm-button': { backgroundImage: 'none', backgroundColor: 'var(--bg)', color: 'var(--text)', border: '1px solid var(--border)' },
});

const colours = HighlightStyle.define([
  { tag: [tags.tagName, tags.angleBracket], color: 'var(--accent)' },
  { tag: tags.attributeName, color: 'var(--warn-text)' },
  { tag: tags.attributeValue, color: 'var(--ok-text)' },
  { tag: [tags.comment, tags.processingInstruction, tags.documentMeta], color: 'var(--muted)' },
  { tag: tags.invalid, color: 'var(--error)' },
]);

/** Completion of elements and attributes from the rules of the definition (PRS-030). */
const definitionXml = xml({
  elements: Object.entries(ELEMENTS).map(([name, { attributes, children }]) => ({ name, children, attributes: Object.keys(attributes), top: name === 'parser' })),
});

const marks = linter((view) => readDefinition(view.state.doc.toString()).problems.map(({ from, to, severity, message }) => ({ from, to, severity, message })), { delay: 300 });

export interface XmlEditorHandle {
  /** Replaces everything. It can be undone. */
  setText: (text: string) => void;
  select: (range: Pick<Problem, 'from' | 'to'>) => void;
}

/** Editor for parser definitions. It keeps its own text: `initialText` counts only when it appears. */
export function XmlEditor({ label, initialText, onChange, ref }: { label: string; initialText: string; onChange: (text: string) => void; ref: Ref<XmlEditorHandle> }) {
  const parent = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | undefined>(undefined);
  const changed = useEffectEvent((text: string) => onChange(text));
  const create = useEffectEvent(
    (element: HTMLElement) =>
      new EditorView({
        parent: element,
        state: EditorState.create({
          doc: initialText,
          extensions: [
            basicSetup,
            theme,
            syntaxHighlighting(colours),
            definitionXml,
            marks,
            indentUnit.of('   '),
            EditorState.tabSize.of(3),
            EditorView.contentAttributes.of({ 'aria-label': label }),
            EditorView.updateListener.of((u) => {
              if (u.docChanged) changed(u.state.doc.toString());
            }),
          ],
        }),
      }),
  );

  useEffect(() => {
    if (!parent.current) return;
    const editor = create(parent.current);
    view.current = editor;
    return () => editor.destroy();
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      setText: (text) => {
        const editor = view.current;
        editor?.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: text }, selection: { anchor: 0 }, scrollIntoView: true });
      },
      select: ({ from, to }) => {
        const editor = view.current;
        if (!editor) return;
        const end = editor.state.doc.length;
        editor.dispatch({ selection: { anchor: Math.min(from, end), head: Math.min(to, end) }, scrollIntoView: true });
        editor.focus();
      },
    }),
    [],
  );

  return <div className="xml-editor" ref={parent} />;
}
