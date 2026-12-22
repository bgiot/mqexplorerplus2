/** All, None and Invert, just before the actions on the selection as in v1 (EXP-002, MSG-010). */
export function SelectionButtons(props: { selected: number; total: number; onSelectAll: (all: boolean) => void; onInvert: () => void }) {
  const { selected, total } = props;
  return (
    <span className="joined" role="group" aria-label="Selection">
      <button type="button" disabled={selected === total} onClick={() => props.onSelectAll(true)} title="Select all rows shown">
        All
      </button>
      <button type="button" disabled={selected === 0} onClick={() => props.onSelectAll(false)} title="Select nothing">
        None
      </button>
      <button type="button" disabled={total === 0} onClick={props.onInvert} title="Select what is not selected, and the other way round">
        Invert
      </button>
    </span>
  );
}
