import type { ReactNode } from 'react';
import { Field, TextField } from './form.tsx';
import { optionsInUse, type OptionProblems, type OptionsForm, type PropertyForm, type PropertyKind } from './put-options.ts';

const KINDS: [PropertyKind, string][] = [
  ['text', 'Text'],
  ['integer', 'Whole number'],
  ['decimal', 'Decimal'],
  ['boolean', 'True or false'],
];
const FORMATS = ['MQSTR', 'MQHRF2', 'MQCICS', 'MQIMS', 'MQADMIN', 'MQEVENT', 'MQPCF'];

function Select<T extends string>(props: { label: string; value: T; options: readonly (readonly [T, string])[]; disabled: boolean; onChange: (value: T) => void }) {
  return (
    <Field label={props.label}>
      {(id) => (
        <select id={id} disabled={props.disabled} value={props.value} onChange={(e) => props.onChange(e.target.value as T)}>
          {props.options.map(([value, text]) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

function PropertyRow(props: { index: number; property: PropertyForm; problem: string | undefined; disabled: boolean; onChange: (patch: Partial<PropertyForm>) => void; onRemove: () => void }) {
  const { property: p, index, problem, disabled, onChange } = props;
  const label = (what: string) => `${what} of property ${index + 1}`;
  return (
    <li>
      <div className="property">
        <input aria-label={label('Name')} placeholder="Name" value={p.name} maxLength={200} spellCheck={false} disabled={disabled} autoFocus onChange={(e) => onChange({ name: e.target.value.trim() })} />
        <select
          aria-label={label('Type')}
          value={p.kind}
          disabled={disabled}
          onChange={(e) => {
            const kind = e.target.value as PropertyKind;
            onChange({ kind, ...(kind === 'boolean' ? { value: 'true' } : p.kind === 'boolean' ? { value: '' } : {}) });
          }}
        >
          {KINDS.map(([value, text]) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </select>
        {p.kind === 'boolean' ? (
          <select aria-label={label('Value')} value={p.value} disabled={disabled} onChange={(e) => onChange({ value: e.target.value })}>
            <option>true</option>
            <option>false</option>
          </select>
        ) : (
          <input aria-label={label('Value')} placeholder="Value" value={p.value} spellCheck={false} disabled={disabled} onChange={(e) => onChange({ value: e.target.value })} />
        )}
        <button type="button" className="plain" aria-label={`Remove property ${index + 1}`} title="Remove" disabled={disabled} onClick={props.onRemove}>
          ×
        </button>
      </div>
      {problem !== undefined && (p.name !== '' || p.value !== '') && <span className="error">{problem}</span>}
    </li>
  );
}

/** More options of the Put dialog (MSG-068, MSG-069). */
export function PutOptionsFields(props: { form: OptionsForm; problems: OptionProblems; defaultFormat: string; disabled: boolean; onChange: (form: OptionsForm) => void }): ReactNode {
  const { form, problems, disabled } = props;
  const change = (patch: Partial<OptionsForm>) => props.onChange({ ...form, ...patch });
  const inUse = optionsInUse(form);
  return (
    <details className="advanced">
      <summary>
        More options {inUse.length > 0 && <span className="muted">{`(${inUse.join(', ')})`}</span>}
      </summary>
      <Select
        label="Persistent"
        disabled={disabled}
        value={form.persistence}
        options={[
          ['queue', 'As the queue says'],
          ['persistent', 'Yes'],
          ['notPersistent', 'No'],
        ]}
        onChange={(persistence) => change({ persistence })}
      />
      <TextField label="Expires after (seconds)" placeholder="Never" error={problems.expiry} inputMode="numeric" disabled={disabled} value={form.expiry} onChange={(v) => change({ expiry: v.trim() })} />
      <Select
        label="Message type"
        disabled={disabled}
        value={form.type}
        options={[
          ['datagram', 'Datagram'],
          ['request', 'Request'],
          ['reply', 'Reply'],
          ['report', 'Report'],
        ]}
        onChange={(type) => change({ type })}
      />
      <TextField label="Reply-to queue" error={problems.replyToQueue} disabled={disabled} value={form.replyToQueue} onChange={(v) => change({ replyToQueue: v.trim() })} />
      <TextField
        label="Reply-to queue manager"
        placeholder="This queue manager"
        error={problems.replyToQueueManager}
        disabled={disabled}
        value={form.replyToQueueManager}
        onChange={(v) => change({ replyToQueueManager: v.trim() })}
      />
      <Field label="Format" error={problems.format}>
        {(id, describedBy) => (
          <>
            <input
              id={id}
              list={`${id}-list`}
              placeholder="None"
              value={form.format ?? props.defaultFormat}
              spellCheck={false}
              disabled={disabled}
              aria-invalid={problems.format !== undefined}
              aria-describedby={describedBy}
              onChange={(e) => change({ format: e.target.value === props.defaultFormat ? undefined : e.target.value })}
            />
            <datalist id={`${id}-list`}>
              {FORMATS.map((f) => (
                <option key={f} value={f} />
              ))}
            </datalist>
          </>
        )}
      </Field>
      <fieldset>
        <legend>Message properties</legend>
        {form.properties.length > 0 && (
          <ul className="properties">
            {form.properties.map((p, i) => (
              <PropertyRow
                key={p.id}
                index={i}
                property={p}
                problem={problems.properties.get(p.id)}
                disabled={disabled}
                onChange={(patch) => change({ properties: form.properties.map((old) => (old.id === p.id ? { ...old, ...patch } : old)) })}
                onRemove={() => change({ properties: form.properties.filter((old) => old.id !== p.id) })}
              />
            ))}
          </ul>
        )}
        <div className="folder">
          <button type="button" disabled={disabled} onClick={() => change({ properties: [...form.properties, { id: Math.max(0, ...form.properties.map((p) => p.id)) + 1, name: '', kind: 'text', value: '' }] })}>
            Add property
          </button>
        </div>
      </fieldset>
    </details>
  );
}
