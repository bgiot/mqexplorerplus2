import { describe, expect, it } from 'vitest';
import { NO_OPTIONS, optionsInUse, readOptions, type OptionsForm, type PropertyForm } from './put-options.ts';

const form = (patch: Partial<OptionsForm>): OptionsForm => ({ ...NO_OPTIONS, ...patch });
const property = (id: number, name: string, kind: PropertyForm['kind'], value: string): PropertyForm => ({ id, name, kind, value });

describe('options of the Put dialog (MSG-068, MSG-069)', () => {
  it('sends nothing for what was not changed', () => {
    expect(readOptions(NO_OPTIONS)).toEqual({ options: {}, problems: { properties: new Map() }, valid: true });
    expect(optionsInUse(NO_OPTIONS)).toEqual([]);
  });

  it('reads every option', () => {
    const all = form({
      persistence: 'persistent',
      expiry: '1.5',
      type: 'request',
      replyToQueue: 'REPLY.Q',
      replyToQueueManager: 'QM2',
      format: '',
      properties: [property(1, 'a', 'text', ' x '), property(2, 'b', 'integer', '7'), property(3, 'c', 'integer', '3000000000'), property(4, 'd', 'decimal', '-1.5e3'), property(5, 'e', 'boolean', 'true')],
    });
    expect(readOptions(all)).toMatchObject({
      valid: true,
      options: {
        persistence: 'persistent',
        expiry: 15,
        type: 'request',
        replyToQueue: 'REPLY.Q',
        replyToQueueManager: 'QM2',
        format: '',
        properties: [
          { name: 'a', type: 'string', value: ' x ' },
          { name: 'b', type: 'i4', value: '7' },
          { name: 'c', type: 'i8', value: '3000000000' },
          { name: 'd', type: 'r8', value: '-1.5e3' },
          { name: 'e', type: 'boolean', value: '1' },
        ],
      },
    });
    expect(optionsInUse(all)).toEqual(['persistence', 'expiry', 'request', 'reply-to', 'format', '5 properties']);
  });

  it.each([
    ['expiry', { expiry: '0' }],
    ['expiry', { expiry: '1.55' }],
    ['expiry', { expiry: '100000000' }],
    ['replyToQueue', { type: 'request' }],
    ['replyToQueue', { replyToQueue: 'not valid' }],
    ['replyToQueueManager', { replyToQueueManager: 'QM2' }],
    ['format', { format: 'TOO.LONG.' }],
  ] as const)('refuses a wrong %s: %o', (field, patch) => {
    const { problems, valid } = readOptions(form(patch));
    expect(valid).toBe(false);
    expect(problems[field]).toBeDefined();
  });

  it('names each wrong property', () => {
    const properties = [
      property(1, 'same', 'text', ''),
      property(2, 'same', 'text', ''),
      property(3, 'JMSType', 'text', ''),
      property(4, 'a b', 'text', ''),
      property(5, 'n', 'integer', '1.5'),
      property(6, 'big', 'integer', '9223372036854775808'),
      property(7, 'd', 'decimal', '1,5'),
      property(8, 'ok', 'integer', '-9223372036854775808'),
      property(9, 'nul', 'text', '\0'),
    ];
    const { problems, valid } = readOptions(form({ properties }));
    expect(valid).toBe(false);
    expect([...problems.properties].map(([id, p]) => [id, p.field])).toEqual([
      [1, 'name'],
      [2, 'name'],
      [3, 'name'],
      [4, 'name'],
      [5, 'value'],
      [6, 'value'],
      [7, 'value'],
      [9, 'value'],
    ]);
  });

  it('asks for the name of a blank property', () => {
    const { problems, valid } = readOptions(form({ properties: [property(1, '', 'text', '')] }));
    expect(valid).toBe(false);
    expect(problems.properties.get(1)).toEqual({ field: 'name', text: 'Enter a name, or remove this property' });
  });
});
