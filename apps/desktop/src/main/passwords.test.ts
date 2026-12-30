import { describe, expect, it } from 'vitest';
import { secretKey } from '../shared/recent.ts';
import type { ConnectRequest } from '../shared/types.ts';
import { forReconnect, passwordsIn, replacedSecrets, secretsToSave, withoutPassword, withSavedPasswords } from './passwords.ts';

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

describe('passwordsIn', () => {
  it('tells which passwords there are, not what they are', () => {
    expect(passwordsIn({ ...remote, password: 'p' })).toEqual({ password: true, keyRepositoryPassword: false });
    expect(passwordsIn({ ...remote, tls: { ...tls, keyRepositoryPassword: 'k' } })).toEqual({ password: false, keyRepositoryPassword: true });
    expect(passwordsIn(local)).toEqual({ password: false, keyRepositoryPassword: false });
  });
});

describe('forReconnect (CON-063)', () => {
  const both = { password: true, keyRepositoryPassword: true };
  const nothing = { has: () => false, get: () => ({}) };

  it('takes the saved passwords, and what was typed before those', () => {
    expect(forReconnect(remote, both, {}, storeFor(remote))).toEqual({ params: { ...remote, password: 'saved', tls: { ...tls, keyRepositoryPassword: 'savedKey' } }, missing: undefined });
    expect(forReconnect(remote, both, { password: 'typed' }, storeFor(remote))).toMatchObject({ params: { password: 'typed', tls: { keyRepositoryPassword: 'savedKey' } }, missing: undefined });
  });

  it('asks only for what the connection had and is not known', () => {
    expect(forReconnect(remote, both, {}, nothing).missing).toEqual(both);
    expect(forReconnect(remote, both, { password: 'typed' }, nothing).missing).toEqual({ password: false, keyRepositoryPassword: true });
    expect(forReconnect(remote, { password: true, keyRepositoryPassword: false }, {}, nothing).missing).toEqual({ password: true, keyRepositoryPassword: false });
    expect(forReconnect(remote, { password: false, keyRepositoryPassword: false }, {}, nothing).missing).toBeUndefined();
  });

  it('needs nothing for a local connection', () => {
    expect(forReconnect(local, passwordsIn(local), {}, nothing)).toEqual({ params: local, missing: undefined });
  });
});

describe('replacedSecrets (CON-063)', () => {
  it('replaces only what was typed', () => {
    expect(replacedSecrets(remote, { password: 'new' }, storeFor(remote))).toEqual({ password: 'new', keyRepositoryPassword: 'savedKey' });
    expect(replacedSecrets(remote, { password: 'new', keyRepositoryPassword: 'newKey' }, storeFor(remote))).toEqual({ password: 'new', keyRepositoryPassword: 'newKey' });
  });

  it('saves nothing when nothing was typed, or nothing is saved for this connection', () => {
    expect(replacedSecrets(remote, {}, storeFor(remote))).toBeUndefined();
    expect(replacedSecrets(remote, { password: 'new' }, storeFor({ ...remote, userId: 'other' }))).toBeUndefined();
    expect(replacedSecrets(local, { password: 'new' }, storeFor(remote))).toBeUndefined();
  });
});
