/** Building blocks shared by the dialogs and forms. */
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import type { ChosenFile } from '../shared/types.ts';
import { useReportWork } from './tab-work.ts';

/** Value of a number field while typing; an empty or odd text becomes NaN, which validation rejects. */
export const toNumber = (text: string): number => (text.trim() === '' ? Number.NaN : Number(text));

/** True while a dialog is open: keys and menu commands for the page behind it must wait (EXP-011). */
export const isDialogOpen = (): boolean => document.querySelector('dialog[open]') !== null;

export interface FormCheck {
  formRef: RefObject<HTMLFormElement | null>;
  /** Mark also the fields that are still empty: the user chose the button of the form too early. */
  showMissing: boolean;
  /** For the button: false when something is missing or wrong. The first such field then gets the focus. */
  passes: () => boolean;
  /** No marks again, for a form that now asks for something else. */
  restart: () => void;
}

/** The button of a form stays enabled; choosing it shows what is missing or wrong (UI-040). */
export function useFormCheck(valid: boolean): FormCheck {
  const formRef = useRef<HTMLFormElement>(null);
  const [refused, setRefused] = useState(0); // times the button was chosen too early
  if (valid && refused > 0) setRefused(0); // all corrected: what is added next is not wrong yet
  useEffect(() => {
    if (refused === 0) return;
    const first = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid="true"]');
    const section = first?.closest('details');
    if (section) section.open = true;
    first?.focus();
  }, [refused]);
  return {
    formRef,
    showMissing: refused > 0,
    passes: () => {
      if (!valid) setRefused((n) => n + 1);
      return valid;
    },
    restart: () => setRefused(0),
  };
}

/** Modal dialog with a form. Mount it to open it. Escape closes it, except while `busy`. */
export function Dialog(props: { title: string; busy?: boolean; formRef?: RefObject<HTMLFormElement | null>; onClose: () => void; onSubmit: () => void; children: ReactNode }) {
  const { busy = false, formRef } = props;
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);

  // Closing before the element goes gives the focus back to where it was.
  useLayoutEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);

  // Of two Escapes, Chromium lets `onCancel` refuse only the first. On the window: a disabled button has lost the focus to the page.
  useEffect(() => {
    if (!busy) return;
    const refuse = (e: KeyboardEvent) => {
      if (e.key === 'Escape') e.preventDefault();
    };
    window.addEventListener('keydown', refuse, true);
    return () => window.removeEventListener('keydown', refuse, true);
  }, [busy]);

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
      // Closed by the browser after all. It is open again when React only mounted it a second time, as in development.
      onClose={(e) => !e.currentTarget.open && props.onClose()}
    >
      <form
        ref={formRef}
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

/** Its fields and buttons wait while something runs that uses them (UI-031). Then the focus goes back to where it was. */
export function Lock({ on, children }: { on: boolean; children: ReactNode }) {
  const fields = useRef<HTMLFieldSetElement>(null);
  const before = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (on) {
      before.current = document.activeElement;
      return;
    }
    const el = before.current;
    before.current = null;
    if (el instanceof HTMLElement && fields.current?.contains(el) && document.activeElement === document.body) el.focus();
  }, [on]);
  return (
    <fieldset ref={fields} className="lock" disabled={on}>
      {children}
    </fieldset>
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

/** A label above its input, as in the connection form. The error stays out of the name of the input. */
export function Entry(props: { label: string; className?: string; error: string | undefined; children: (aria: { 'aria-invalid': boolean; 'aria-describedby': string }) => ReactNode }) {
  const errorId = useId();
  return (
    <div className={props.className === undefined ? 'entry' : `entry ${props.className}`}>
      <label>
        {props.label}
        {props.children({ 'aria-invalid': props.error !== undefined, 'aria-describedby': errorId })}
      </label>
      <span id={errorId} className="error field-error">
        {props.error}
      </span>
    </div>
  );
}

/** The button for a file, with the name of the chosen one. `invalid` marks the button; `problem` says why, unless the dialog does so itself. */
export function FileChoice({ file, invalid, problem, onChoose }: { file: ChosenFile | undefined; invalid: boolean; problem?: string | undefined; onChoose: () => void }) {
  const errorId = useId();
  return (
    <>
      <div className="folder">
        <button type="button" data-invalid={invalid} aria-describedby={errorId} onClick={onChoose}>
          Choose file…
        </button>
        <span className="path">{file?.name ?? 'No file chosen'}</span>
      </div>
      <span id={errorId} className="error field-error">
        {problem}
      </span>
    </>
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
