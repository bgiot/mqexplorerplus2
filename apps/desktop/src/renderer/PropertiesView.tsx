import { useEffect, useState } from 'react';
import type { MessageKey, MessageProperties, Result } from '../shared/types.ts';
import { ErrorText } from './common.tsx';
import { idText } from './hex.ts';

const TYPES: Record<string, string> = {
  string: 'Text',
  i1: 'Whole number',
  i2: 'Whole number',
  i4: 'Whole number',
  i8: 'Whole number',
  int: 'Whole number',
  r4: 'Decimal',
  r8: 'Decimal',
  boolean: 'True or false',
  'bin.hex': 'Bytes',
  null: 'No value',
};

const shownValue = (type: string, value: string): string => (type === 'boolean' ? (value === '1' ? 'true' : value === '0' ? 'false' : value) : value);

/** Message properties and MQMD (MSG-036). They are read when the tab opens. */
export function PropertiesView({ connectionId, queue, msgId, correlId, token, displayCcsid }: MessageKey & { connectionId: string; queue: string; displayCcsid: number }) {
  const [answer, setAnswer] = useState<Result<MessageProperties | null> | undefined>();
  useEffect(() => {
    let current = true;
    void window.mqx.readProperties(connectionId, queue, { msgId, correlId, token }).then((r) => {
      if (current) setAnswer(r);
    });
    return () => {
      current = false;
    };
  }, [connectionId, queue, msgId, correlId, token]);

  if (!answer) return <p className="muted">Loading…</p>;
  if (!answer.ok) return <ErrorText error={answer.error} />;
  if (!answer.value) return <p className="muted">This message is no longer on the queue.</p>;
  const { properties, descriptor } = answer.value;
  return (
    <div className="message-properties" tabIndex={0}>
      <h3>Message properties</h3>
      {properties.length === 0 ? (
        <p className="muted">This message has no properties.</p>
      ) : (
        <table aria-label="Message properties">
          <thead>
            <tr>
              <th>Name</th>
              <th>Value</th>
              <th>Type</th>
            </tr>
          </thead>
          <tbody>
            {properties.map((p, i) => (
              <tr key={i}>
                <th scope="row">{p.name}</th>
                <td>{shownValue(p.type, p.value)}</td>
                <td className="muted">{TYPES[p.type] ?? p.type}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h3>Message descriptor (MQMD)</h3>
      <table aria-label="Message descriptor">
        <thead>
          <tr>
            <th>Field</th>
            <th>Value</th>
            <th>Meaning</th>
          </tr>
        </thead>
        <tbody>
          {descriptor.map(({ name, value, meaning, isId }) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              <td>{value}</td>
              <td className="muted">{isId ? idText(value, displayCcsid) || 'none' : meaning}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
