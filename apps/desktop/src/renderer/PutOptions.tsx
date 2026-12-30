import { useId, type ReactNode } from 'react';
import { Field, TextField } from './form.tsx';
import { optionsInUse, type OptionProblems, type OptionsForm, type PropertyForm, type PropertyKind, type PropertyProblem } from './put-options.ts';

const KINDS: [PropertyKind, string][] = [
  ['text', 'Text'],
  ['integer', 'Whole number'],
  ['decimal', 'Decimal'],
  ['boolean', 'True or false'],
];
const FORMATS = ['MQSTR', 'MQHRF2', 'MQCICS', 'MQIMS', 'MQADMIN', 'MQEVENT', 'MQPCF'];

function Select<T extends string>(props: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (value: T) => void }) {
  return (
    <Field label={props.label}>
      {(id) => (
        <select id={id} value={props.value} onChange={(e) => props.onChange(e.target.value as T)}>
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

function PropertyRow(props: { index: number; property: PropertyForm; problem: PropertyProblem | undefined; showMissing: boolean; onChange: (patch: Partial<PropertyForm>) => void; onRemove: () => void }) {
  const { property: p, index, onChange } = props;
  const errorId = useId();
  // A property that was just added is not wrong yet.
  const problem = p.name !== '' || p.value !== '' || props.showMissing ? props.problem : undefined;
  const invalid = (field: PropertyProblem['field']) => ({ 'aria-invalid': problem?.field === field, 'aria-describedby': errorId });
  const label = (what: string) => `${what} of property ${index + 1}`;
  return (
    <li>
      <div className="property">
        <input aria-label={label('Name')} {...invalid('name')} placeholder="Name" value={p.name} maxLength={200} spellCheck={false} autoFocus onChange={(e) => onChange({ name: e.target.value.trim() })} />
        <select
          aria-label={label('Type')}
          value={p.kind}
         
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
          <select aria-label={label('Value')} value={p.value} onChange={(e) => onChange({ value: e.target.value })}>
            <option>true</option>
            <option>false</option>
          </select>
        ) : (
          <input aria-label={label('Value')} {...invalid('value')} placeholder="Value" value={p.value} spellCheck={false} onChange={(e) => onChange({ value: e.target.value })} />
        )}
        <button type="button" className="plain" aria-label={`Remove property ${index + 1}`} title="Remove" onClick={props.onRemove}>
          ×
        </button>
      </div>
      <span id={errorId} className="error">
        {problem?.text}
      </span>
    </li>
  );
}

/** More options of the Put dialog (MSG-068, MSG-069). `showMissing` also marks a property that is still blank (UI-040). */
export function PutOptionsFields(props: { form: OptionsForm; problems: OptionProblems; showMissing: boolean; defaultFormat: string; onChange: (form: OptionsForm) => void }): ReactNode {
  const { form, problems } = props;
  const change = (patch: Partial<OptionsForm>) => props.onChange({ ...form, ...patch });
  const inUse = optionsInUse(form);
  return (
    <details className="advanced">
      <summary>
        More options {inUse.length > 0 && <span className="muted">{`(${inUse.join(', ')})`}</span>}
      </summary>
      <Select
        label="Persistent"
       
        value={form.persistence}
        options={[
          ['queue', 'As the queue says'],
          ['persistent', 'Yes'],
          ['notPersistent', 'No'],
        ]}
        onChange={(persistence) => change({ persistence })}
      />
      <TextField label="Expires after (seconds)" placeholder="Never" error={problems.expiry} inputMode="numeric" value={form.expiry} onChange={(v) => change({ expiry: v.trim() })} />
      <Select
        label="Message type"
       
        value={form.type}
        options={[
          ['datagram', 'Datagram'],
          ['request', 'Request'],
          ['reply', 'Reply'],
          ['report', 'Report'],
        ]}
        onChange={(type) => change({ type })}
      />
      <TextField label="Reply-to queue" error={problems.replyToQueue} value={form.replyToQueue} onChange={(v) => change({ replyToQueue: v.trim() })} />
      <TextField
        label="Reply-to queue manager"
        placeholder="This queue manager"
        error={problems.replyToQueueManager}
       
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
                showMissing={props.showMissing}
                onChange={(patch) => change({ properties: form.properties.map((old) => (old.id === p.id ? { ...old, ...patch } : old)) })}
                onRemove={() => change({ properties: form.properties.filter((old) => old.id !== p.id) })}
              />
            ))}
          </ul>
        )}
        <div className="folder">
          <button type="button" onClick={() => change({ properties: [...form.properties, { id: Math.max(0, ...form.properties.map((p) => p.id)) + 1, name: '', kind: 'text', value: '' }] })}>
            Add property
          </button>
        </div>
      </fieldset>
    </details>
  );
}
