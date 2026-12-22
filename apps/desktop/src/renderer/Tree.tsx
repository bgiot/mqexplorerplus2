import { useState, type ReactNode } from 'react';

export interface TreeNode {
  label: ReactNode;
  /** Built only when the node opens, so large documents stay cheap. */
  children?: () => TreeNode[];
}

const PAGE = 500;

/** Collapsible tree of the XML and JSON viewers. The first levels start open. */
export function Tree({ nodes, depth = 0 }: { nodes: TreeNode[]; depth?: number }) {
  const [shown, setShown] = useState(PAGE);
  return (
    <ul className="tree">
      {nodes.slice(0, shown).map((n, i) => (
        <li key={i}>{n.children ? <Branch node={n} children={n.children} depth={depth} /> : <span className="leaf">{n.label}</span>}</li>
      ))}
      {nodes.length > shown && (
        <li>
          <button className="link" onClick={() => setShown((s) => s + PAGE)}>
            {nodes.length - shown} more…
          </button>
        </li>
      )}
    </ul>
  );
}

function Branch({ node, children, depth }: { node: TreeNode; children: () => TreeNode[]; depth: number }) {
  const [open, setOpen] = useState(depth < 3);
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{node.label}</summary>
      {open && <Tree nodes={children()} depth={depth + 1} />}
    </details>
  );
}
