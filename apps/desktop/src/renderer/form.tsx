/** Building blocks shared by the dialogs and forms. */
import { useId, useLayoutEffect, useRef, type FormEvent, type ReactNode } from 'react';
import { useReportWork } from './tab-work.ts';

/** Value of a number field while typing; an empty or odd text becomes NaN, which validation rejects. */
export const toNumber = (text: string): number => (text.trim() === '' ? Number.NaN : Number(text));

/** True while a dialog is open: keys and menu commands for the page behind it must wait (EXP-011). */
export const isDialogOpen = (): boolean => document.querySelector('dialog[open]') !== null;

/** Modal dialog with a form. Mount it to open it. Escape closes it, except while `busy`. */
export function Dialog(props: { title: string; busy?: boolean; onClose: () => void; onSubmit: () => void; children: ReactNode }) {
  const { busy = false } = props;
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);

  // Closing before the element goes gives the focus back to where it was.
  useLayoutEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      className="modal"
      aria-labelledby={id}
      aria-busy={busy}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) props.onClose();
      }}
    >
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          e.stopPropagation();
          props.onSubmit();
        }}
      >
        <h2 id={id}>{props.title}</h2>
        {props.children}
      </form>
    </dialog>
  );
}

export function Field(props: { label: string; help?: string; error?: string | undefined; children: (id: string, describedBy: string) => ReactNode }) {
  const id = useId();
  const describedBy = `${id}-help`;
  return (
    <div className="field">
      <label htmlFor={id}>{props.label}</label>
      {props.children(id, describedBy)}
      <span id={describedBy} className={props.error ? 'error' : 'muted'}>
        {props.error ?? props.help}
      </span>
    </div>
  );
}

export function TextField(props: {
  label: string;
  help?: string;
  error?: string | undefined;
  value: string;
  inputMode?: 'numeric';
  disabled?: boolean;
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  return (
    <Field label={props.label} error={props.error} {...(props.help === undefined ? {} : { help: props.help })}>
      {(id, describedBy) => (
        <input
          id={id}
          value={props.value}
          inputMode={props.inputMode}
          disabled={props.disabled}
          placeholder={props.placeholder}
          aria-invalid={props.error !== undefined}
          aria-describedby={describedBy}
          onChange={(e) => props.onChange(e.target.value)}
        />
      )}
    </Field>
  );
}

export function Progress({ title, done, total }: { title: string; done: number; total: number }) {
  useReportWork({ done, total });
  return (
    <label className="progress">
      {title} {done} / {total}
      <progress max={total} value={done} />
    </label>
  );
}
