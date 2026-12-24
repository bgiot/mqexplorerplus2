import { describe, expect, it } from 'vitest';
import { secretKey } from '../shared/recent.ts';
import type { ConnectRequest } from '../shared/types.ts';
import { secretsToSave, withoutPassword, withSavedPasswords } from './passwords.ts';

const local: ConnectRequest['params'] = { kind: 'local', queueManager: 'QM1' };
const tls = { cipherSpec: 'ANY_TLS12', keyRepository: '/keys.kdb' };
const remote = { kind: 'remote' as const, queueManager: 'QM1', host: 'h', port: 1414, channel: 'C', userId: 'me', tls };
const saved = { password: 'saved', keyRepositoryPassword: 'savedKey' };
const storeFor = (params: ConnectRequest['params']) => ({ has: (key: string) => key === secretKey(params), get: () => saved });

describe('withoutPassword', () => {
  it('removes both passwords and keeps the rest', () => {
    expect(withoutPassword({ ...remote, password: 'p', tls: { ...tls, keyRepositoryPassword: 'k' } })).toEqual(remote);
    expect(withoutPassword(local)).toEqual(local);
  });
});

describe('withSavedPasswords', () => {
  it('fills in what is empty and keeps what was typed', () => {
    const secrets = storeFor(remote);
    expect(withSavedPasswords(remote, secrets)).toEqual({ ...remote, password: 'saved', tls: { ...tls, keyRepositoryPassword: 'savedKey' } });
    expect(withSavedPasswords({ ...remote, password: 'typed' }, secrets)).toMatchObject({ password: 'typed' });
  });

  it('gives nothing to another user, address or a local connection', () => {
    const secrets = storeFor(remote);
    for (const params of [{ ...remote, userId: 'other' }, { ...remote, host: 'elsewhere' }, local]) expect(withSavedPasswords(params, secrets)).toEqual(params);
  });
});

describe('secretsToSave', () => {
  it('leaves, forgets or saves as asked (CON-034)', () => {
    const params = { ...remote, password: 'p', tls: { ...tls, keyRepositoryPassword: 'k' } };
    expect(secretsToSave(params, undefined)).toBeUndefined();
    expect(secretsToSave(params, false)).toEqual({});
    expect(secretsToSave(params, true)).toEqual({ password: 'p', keyRepositoryPassword: 'k' });
    expect(secretsToSave(local, true)).toEqual({});
  });
});
