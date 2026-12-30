/** Turns XML and JSON message text into trees (MSG-032, MSG-033). */
import type { TreeNode } from './Tree.tsx';

export function parseXml(text: string): TreeNode[] | undefined {
  const source = text.replace(/^\uFEFF/u, '').trim();
  if (!source.startsWith('<')) return undefined;
  // DOMParser loads nothing external and runs no scripts; the tree shows plain text only.
  const doc = new DOMParser().parseFromString(source, 'application/xml');
  if (doc.querySelector('parsererror')) return undefined;
  return Array.from(doc.childNodes).flatMap(xmlNode);
}

function xmlNode(node: Node): TreeNode[] {
  if (node instanceof Element) {
    const open = (
      <>
        <span className="tag">&lt;{node.nodeName}</span>
        {Array.from(node.attributes, (a) => (
          <span key={a.name}>
            {' '}
            <span className="key">{a.name}</span>=<span className="string">&quot;{a.value}&quot;</span>
          </span>
        ))}
      </>
    );
    const onlyChild = node.childNodes.length === 1 ? node.firstChild : undefined;
    if (node.childNodes.length === 0) return [{ label: <>{open}<span className="tag">/&gt;</span></> }];
    if (onlyChild?.nodeType === Node.TEXT_NODE) {
      return [{ label: <>{open}<span className="tag">&gt;</span>{onlyChild.nodeValue}<span className="tag">&lt;/{node.nodeName}&gt;</span></> }];
    }
    return [{ label: <>{open}<span className="tag">&gt;</span></>, children: () => Array.from(node.childNodes).flatMap(xmlNode) }];
  }
  const value = node.nodeValue ?? '';
  switch (node.nodeType) {
    case Node.COMMENT_NODE:
      return [{ label: <span className="comment">&lt;!--{value}--&gt;</span> }];
    case Node.CDATA_SECTION_NODE:
      return [{ label: `<![CDATA[${value}]]>` }];
    case Node.PROCESSING_INSTRUCTION_NODE:
      return [{ label: <span className="comment">&lt;?{node.nodeName} {value}?&gt;</span> }];
    case Node.DOCUMENT_TYPE_NODE:
      return [{ label: <span className="comment">&lt;!DOCTYPE {node.nodeName}&gt;</span> }];
    default:
      return value.trim() === '' ? [] : [{ label: value }];
  }
}

/** A number as it is in the text: as a number it could lose digits. */
class NumberText {
  constructor(readonly text: string) {}
}
/** TypeScript does not know the third argument yet. */
const keepNumbers = ((_key: string, value: unknown, { source }: { source: string }) => (typeof value === 'number' ? new NumberText(source) : value)) as (key: string, value: unknown) => unknown;

export function parseJson(text: string): TreeNode[] | undefined {
  try {
    return [jsonNode(undefined, JSON.parse(text.replace(/^\uFEFF/u, ''), keepNumbers))];
  } catch {
    return undefined;
  }
}

function jsonNode(name: string | undefined, value: unknown): TreeNode {
  const key = name === undefined ? null : <span className="key">{name}: </span>;
  if (value instanceof NumberText) return { label: <>{key}<span className="number">{value.text}</span></> };
  if (Array.isArray(value)) {
    return { label: <>{key}<span className="muted">[{value.length}]</span></>, children: () => value.map((v, i) => jsonNode(String(i), v)) };
  }
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value);
    return { label: <>{key}<span className="muted">{`{${entries.length}}`}</span></>, children: () => entries.map(([k, v]) => jsonNode(k, v)) };
  }
  const kind = value === null ? 'null' : typeof value;
  return { label: <>{key}<span className={kind}>{JSON.stringify(value)}</span></> };
}
