/** The options of the Put dialog as typed, and what they mean (MSG-068, MSG-069). */
import { isPropertyValue, PROPERTY_NAME, type MessageProperty, type Persistence, type PutOptions, type PutType } from '@mqx/mq-core';

export type PropertyKind = 'text' | 'integer' | 'decimal' | 'boolean';
export interface PropertyForm {
  id: number;
  name: string;
  kind: PropertyKind;
  value: string;
}

export interface OptionsForm {
  persistence: Persistence;
  /** Seconds; blank = never. */
  expiry: string;
  type: PutType;
  replyToQueue: string;
  replyToQueueManager: string;
  /** Undefined until typed: the default depends on what is put. */
  format: string | undefined;
  properties: readonly PropertyForm[];
}

export const NO_OPTIONS: OptionsForm = {
  persistence: 'queue',
  expiry: '',
  type: 'datagram',
  replyToQueue: '',
  replyToQueueManager: '',
  format: undefined,
  properties: [],
};

/** What is wrong with a property, and in which of its fields. */
export interface PropertyProblem {
  field: 'name' | 'value';
  text: string;
}

export interface OptionProblems {
  expiry?: string;
  replyToQueue?: string;
  replyToQueueManager?: string;
  format?: string;
  /** By the id of the property. */
  properties: Map<number, PropertyProblem>;
}

/** The longest MQ allows, in tenths of a second. */
const MAX_EXPIRY = 999_999_999;
const QUEUE_NAME = /^[\w./%]{0,48}$/u;

function toProperty({ name, kind, value }: PropertyForm): MessageProperty {
  if (kind === 'text') return { name, type: 'string', value };
  const trimmed = value.trim();
  if (kind === 'boolean') return { name, type: 'boolean', value: trimmed === 'true' ? '1' : '0' };
  if (kind === 'decimal') return { name, type: 'r8', value: trimmed };
  return { name, type: isPropertyValue('i4', trimmed) ? 'i4' : 'i8', value: trimmed };
}

function propertyProblem(form: PropertyForm, all: readonly PropertyForm[]): PropertyProblem | undefined {
  if (form.name === '') return { field: 'name', text: 'Enter a name, or remove this property' };
  if (!PROPERTY_NAME.test(form.name)) return { field: 'name', text: 'A name has letters, digits and _, and does not start with a digit or JMS' };
  if (all.some((p) => p.id !== form.id && p.name === form.name)) return { field: 'name', text: 'This name is used twice' };
  const { type, value } = toProperty(form);
  if (isPropertyValue(type, value)) return undefined;
  const text = form.kind === 'integer' ? 'Enter a whole number' : form.kind === 'decimal' ? 'Enter a number, with a point for decimals' : 'This text has characters a property cannot have';
  return { field: 'value', text };
}

export function readOptions(form: OptionsForm): { options: Partial<PutOptions>; problems: OptionProblems; valid: boolean } {
  const problems: OptionProblems = { properties: new Map() };
  const expiry = form.expiry === '' ? undefined : Math.round(Number(form.expiry) * 10);
  if (expiry !== undefined && !(/^\d+(?:\.\d)?$/u.test(form.expiry) && expiry > 0 && expiry <= MAX_EXPIRY)) problems.expiry = 'Enter a number of seconds, or nothing for never';
  if (form.type === 'request' && form.replyToQueue === '') problems.replyToQueue = 'A request needs a reply-to queue';
  else if (!QUEUE_NAME.test(form.replyToQueue)) problems.replyToQueue = 'This is not a valid queue name';
  if (!QUEUE_NAME.test(form.replyToQueueManager)) problems.replyToQueueManager = 'This is not a valid queue manager name';
  else if (form.replyToQueueManager !== '' && form.replyToQueue === '') problems.replyToQueueManager = 'Enter the reply-to queue as well';
  if (form.format !== undefined && !/^[ -~]{0,8}$/u.test(form.format)) problems.format = 'At most 8 letters, digits or signs';
  for (const p of form.properties) {
    const problem = propertyProblem(p, form.properties);
    if (problem !== undefined) problems.properties.set(p.id, problem);
  }
  const { properties, ...others } = problems;
  return {
    options: {
      ...(form.persistence === 'queue' ? {} : { persistence: form.persistence }),
      ...(expiry === undefined ? {} : { expiry }),
      ...(form.type === 'datagram' ? {} : { type: form.type }),
      ...(form.replyToQueue === '' ? {} : { replyToQueue: form.replyToQueue }),
      ...(form.replyToQueueManager === '' ? {} : { replyToQueueManager: form.replyToQueueManager }),
      ...(form.format === undefined ? {} : { format: form.format.trimEnd() }),
      ...(form.properties.length === 0 ? {} : { properties: form.properties.map(toProperty) }),
    },
    problems,
    valid: properties.size === 0 && Object.keys(others).length === 0,
  };
}

/** What is not the default, for the closed section: nobody should put with an option they forgot. */
export function optionsInUse(form: OptionsForm): string[] {
  return [
    form.persistence !== 'queue' && 'persistence',
    form.expiry !== '' && 'expiry',
    form.type !== 'datagram' && form.type,
    (form.replyToQueue !== '' || form.replyToQueueManager !== '') && 'reply-to',
    form.format !== undefined && 'format',
    form.properties.length > 0 && `${form.properties.length} ${form.properties.length === 1 ? 'property' : 'properties'}`,
  ].filter((s) => s !== false);
}
