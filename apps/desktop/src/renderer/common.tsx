import { errorDetails, formatMqError, type MqError } from '@mqx/mq-core';
import { useState } from 'react';
import type { ObjectKind } from '../shared/types.ts';

export function ErrorText({ error }: { error: MqError | undefined }) {
  if (!error) return null;
  // Other errors say all they know already.
  const more = error.reasonCode !== undefined || Object.keys(error.details).length > 0;
  return (
    <div className="error-text">
      <p className="error" role="alert">
        {formatMqError(error)}
      </p>
      {more && <CopyButton label="Copy details" text={() => errorDetails(error)} />}
    </div>
  );
}

/** Copies a text, and says so next to the button. */
export function CopyButton({ label, text }: { label: string; text: () => string }) {
  const [copied, setCopied] = useState<string | undefined>();

  async function copy() {
    try {
      await navigator.clipboard.writeText(text());
      setCopied('Copied');
    } catch {
      setCopied('Copying failed');
    }
  }

  return (
    <>
      <button type="button" className="plain" onClick={() => void copy()}>
        {label}
      </button>
      <span className="muted copied" role="status">
        {copied}
      </span>
    </>
  );
}

/** Shows a file that was just written in its folder (UI-035). */
export function OpenFolderButton({ fileId }: { fileId: string }) {
  const [error, setError] = useState<MqError | undefined>();
  return (
    <>
      <ErrorText error={error} />
      <button type="button" className="plain" onClick={() => void window.mqx.showFile(fileId).then((r) => setError(r.ok ? undefined : r.error))}>
        Open folder
      </button>
    </>
  );
}

export const OBJECT_KINDS: { kind: ObjectKind; label: string }[] = [
  { kind: 'queues', label: 'Queues' },
  { kind: 'channels', label: 'Channels' },
  { kind: 'listeners', label: 'Listeners' },
];
