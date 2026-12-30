/** A document that lost its connection (CON-063): the bar that says so, and the question for a password that is not saved. */
import { errorDetails, formatMqError, type MqError } from '@mqx/mq-core';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { PasswordKinds, PasswordQuestion, QueueManagerDocument } from '../shared/types.ts';
import { CopyButton, ErrorText } from './common.tsx';
import { Dialog, Field, useFormCheck } from './form.tsx';
import { Icon } from './Icon.tsx';

/** How reconnecting goes: the same for all tabs of a connection. */
export interface Reconnecting {
  connecting: boolean;
  /** Why the last attempt failed. */
  error?: MqError | undefined;
}

export interface LostConnection extends Reconnecting {
  onReconnect: () => void;
  onCancel: () => void;
}

export function LostBanner({ name, lost: { connecting, error, onReconnect, onCancel } }: { name: string; lost: LostConnection }) {
  return (
    <div className="banner warn lost" role="alert" aria-busy={connecting}>
      <Icon name="unplugged" />
      <span className="text">
        {connecting ? `Connecting to ${name}…` : `The connection to ${name} was lost.`}
        {!connecting && error && ` ${formatMqError(error)}`}
      </span>
      {!connecting && error?.reasonCode !== undefined && <CopyButton label="Copy details" text={() => errorDetails(error)} />}
      <button type="button" className="plain" onClick={connecting ? onCancel : onReconnect}>
        {connecting ? 'Cancel' : error ? 'Try again' : 'Reconnect'}
      </button>
    </div>
  );
}

/** Runs `readAgain` when a lost connection works again: what the list shows may have changed meanwhile. */
export function useReconnected(lost: boolean, readAgain: () => void): void {
  const before = useRef(lost);
  const onReconnected = useEffectEvent(readAgain);
  useEffect(() => {
    if (before.current && !lost) onReconnected();
    before.current = lost;
  }, [lost]);
}

export type TypedPasswords = Partial<Record<keyof PasswordKinds, string>>;

/** What `ReconnectRequestSchema` takes. */
const LONGEST = 1024;

/** Asks only for the passwords. Mount it to open it. */
export function ReconnectDialog(props: { doc: QueueManagerDocument; question: PasswordQuestion; onSubmit: (typed: TypedPasswords) => void; onClose: () => void }) {
  const { doc, question } = props;
  const { ask } = question;
  const [password, setPassword] = useState('');
  const [keyPassword, setKeyPassword] = useState('');
  const check = useFormCheck((!ask.password || password !== '') && (!ask.keyRepositoryPassword || keyPassword !== ''));
  const field = (label: string, value: string, change: (value: string) => void, first: boolean) => {
    const problem = check.showMissing && value === '' ? 'Enter the password' : undefined;
    return (
      <Field label={label} error={problem}>
        {(id, describedBy) => (
          <input id={id} type="password" value={value} maxLength={LONGEST} autoComplete="off" autoFocus={first} aria-invalid={problem !== undefined} aria-describedby={describedBy} onChange={(e) => change(e.target.value)} />
        )}
      </Field>
    );
  };
  return (
    <Dialog
      title={`Reconnect to ${doc.info.name}`}
      formRef={check.formRef}
      onClose={props.onClose}
      onSubmit={() => {
        if (check.passes()) props.onSubmit({ ...(ask.password ? { password } : {}), ...(ask.keyRepositoryPassword ? { keyRepositoryPassword: keyPassword } : {}) });
      }}
    >
      <p className="muted">{doc.info.connectionInfo}</p>
      {ask.password && field('Password', password, setPassword, true)}
      {ask.keyRepositoryPassword && field('Key repository password', keyPassword, setKeyPassword, !ask.password)}
      {question.remember && <p className="muted">When it works, it replaces the saved password.</p>}
      <ErrorText error={question.error} />
      <div className="dialog-buttons">
        <button type="button" onClick={props.onClose}>
          Cancel
        </button>
        <button type="submit">Reconnect</button>
      </div>
    </Dialog>
  );
}
