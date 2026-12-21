import { formatMqError, type MqError } from '@mqx/mq-core';
import type { ObjectKind } from '../shared/types.ts';

export function ErrorText({ error }: { error: MqError | undefined }) {
  if (!error) return null;
  return (
    <p className="error" role="alert">
      {formatMqError(error)}
    </p>
  );
}

export const OBJECT_KINDS: { kind: ObjectKind; label: string }[] = [
  { kind: 'queues', label: 'Queues' },
  { kind: 'channels', label: 'Channels' },
  { kind: 'listeners', label: 'Listeners' },
];
