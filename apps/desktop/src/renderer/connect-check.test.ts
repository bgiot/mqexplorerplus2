import { describe, expect, it } from 'vitest';
import { ConnectRequestSchema } from '../shared/schemas.ts';
import { checkConnection, type ConnectFields } from './connect-check.ts';

const advanced = { tls: false, cipherSpec: 'ANY_TLS12_OR_HIGHER', keyRepository: '', ccdt: false, ccdtUrl: '', exit: false, exitName: '' };
const remote: ConnectFields = { mode: 'remote', target: 'queueManager', queueManager: 'QM1', host: 'h', port: '1414', channel: 'C', filterMode: 'prefix', names: [], advanced };
const check = (patch: Partial<ConnectFields>, more: Partial<ConnectFields['advanced']> = {}) => {
  const { missing, wrong, valid } = checkConnection({ ...remote, ...patch, advanced: { ...advanced, ...more } });
  return { missing: Object.keys(missing), wrong: Object.keys(wrong), valid };
};

describe('check of the connection form (UI-040)', () => {
  it('accepts a complete form', () => {
    expect(check({})).toEqual({ missing: [], wrong: [], valid: true });
    expect(check({}, { tls: true, keyRepository: 'k.p12', exit: true, exitName: 'e(F)' }).valid).toBe(true);
    expect(check({ filterMode: 'static', names: ['Q'] }).valid).toBe(true);
  });

  it('names every field to fill in', () => {
    const blank = { queueManager: '', host: ' ', port: '', channel: '', filterMode: 'static' } as const;
    expect(check(blank, { tls: true, cipherSpec: '', exit: true })).toEqual({
      missing: ['queueManager', 'host', 'port', 'channel', 'cipherSpec', 'exitName', 'keyRepository', 'names'],
      wrong: [],
      valid: false,
    });
  });

  it.each(['0', '65536', '1.5', 'abc'])('refuses port %s', (port) => expect(check({ port })).toEqual({ missing: [], wrong: ['port'], valid: false }));

  it('needs no address, cipher or exit with a CCDT', () => {
    const blank = { host: '', port: 'x', channel: '' };
    expect(check(blank, { ccdt: true, tls: true, cipherSpec: '', exit: true })).toEqual({ missing: ['ccdtUrl', 'keyRepository'], wrong: [], valid: false });
    expect(check(blank, { ccdt: true, ccdtUrl: 'file.json' }).valid).toBe(true);
  });

  it('takes the same lengths as the main process, and says which field is too long', () => {
    const accepted = (more: object, filter: object = { kind: 'prefix', prefix: '' }) =>
      ConnectRequestSchema.safeParse({ params: { kind: 'remote', queueManager: 'QM1', ...('ccdtUrl' in more ? {} : { host: 'h', port: 1414, channel: 'C' }), ...more }, filter, target: 'queueManager' }).success;
    for (const [length, fits] of [[256, true], [257, false]] as const) {
      const keyRepository = 'k'.repeat(length);
      expect(check({}, { tls: true, keyRepository }).wrong).toEqual(fits ? [] : ['keyRepository']);
      expect(accepted({ tls: { cipherSpec: 'X', keyRepository } })).toBe(fits);
    }
    for (const [length, fits] of [[128, true], [129, false]] as const) {
      const exitName = 'e'.repeat(length);
      expect(check({}, { exit: true, exitName }).wrong).toEqual(fits ? [] : ['exitName']);
      expect(accepted({ securityExit: { name: exitName } })).toBe(fits);
    }
    for (const [length, fits] of [[2048, true], [2049, false]] as const) {
      const ccdtUrl = 'u'.repeat(length);
      expect(check({}, { ccdt: true, ccdtUrl }).wrong).toEqual(fits ? [] : ['ccdtUrl']);
      expect(accepted({ ccdtUrl })).toBe(fits);
    }
    const lists: [string[], boolean][] = [[['Q'.repeat(48)], true], [['A', 'Q'.repeat(49)], false], [Array.from({ length: 10_000 }, () => 'Q'), true], [Array.from({ length: 10_001 }, () => 'Q'), false]];
    for (const [names, fits] of lists) {
      expect(check({ filterMode: 'static', names }).wrong).toEqual(fits ? [] : ['names']);
      expect(accepted({}, { kind: 'static', names })).toBe(fits);
    }
    // A field that is not used does not count.
    expect(check({}, { exitName: 'e'.repeat(129), keyRepository: 'k'.repeat(257) }).valid).toBe(true);
  });

  it('needs nothing for a local connection, and no list of names for one queue', () => {
    expect(check({ mode: 'local', queueManager: '', host: '', port: '', channel: '' }, { tls: true }).valid).toBe(true);
    expect(check({ mode: 'local', filterMode: 'static' }).missing).toEqual(['names']);
    expect(check({ mode: 'local', filterMode: 'static', target: 'queue' }).valid).toBe(true);
  });
});
