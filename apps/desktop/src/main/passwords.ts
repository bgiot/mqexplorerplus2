/** Passwords of a connection on their way between the page, the saved ones and the worker (CON-034). They never go back to the page. */
import { secretKey } from '../shared/recent.ts';
import type { ConnectRequest, PasswordKinds, ReconnectRequest } from '../shared/types.ts';
import type { Secrets, SecretStore } from './secrets.ts';

/** Undefined: leave what is saved as it is. Empty: forget it. */
export type SecretsToSave = Secrets | undefined;

export function withoutPassword(params: ConnectRequest['params']): ConnectRequest['params'] {
  if (params.kind === 'local') return params;
  const { password: _, ...rest } = params;
  if (!rest.tls) return rest;
  const { keyRepositoryPassword: _k, ...tls } = rest.tls;
  return { ...rest, tls };
}

/** Fills empty passwords in with the saved ones. */
export function withSavedPasswords(params: ConnectRequest['params'], secrets: Pick<SecretStore, 'has' | 'get'>): ConnectRequest['params'] {
  const key = secretKey(params);
  if (params.kind === 'local' || key === undefined || !secrets.has(key)) return params;
  const saved = secrets.get(key);
  return {
    ...params,
    ...(params.userId && !params.password ? { password: saved.password } : {}),
    ...(params.tls ? { tls: { ...params.tls, keyRepositoryPassword: params.tls.keyRepositoryPassword || saved.keyRepositoryPassword } } : {}),
  };
}

/** What to save once connected, as the user asked with `remember`. */
export function secretsToSave(params: ConnectRequest['params'], remember: boolean | undefined): SecretsToSave {
  if (remember === undefined) return undefined;
  if (!remember || params.kind === 'local') return {};
  return { password: params.password, keyRepositoryPassword: params.tls?.keyRepositoryPassword };
}

/** What a connection was opened with. The passwords themselves are not kept, so this tells what a new one needs (CON-063). */
export function passwordsIn(params: ConnectRequest['params']): PasswordKinds {
  if (params.kind === 'local') return { password: false, keyRepositoryPassword: false };
  return { password: Boolean(params.password), keyRepositoryPassword: Boolean(params.tls?.keyRepositoryPassword) };
}

/** To connect again: what the user typed, and for the rest what is saved. `missing` is what must still be typed. */
export function forReconnect(
  params: ConnectRequest['params'],
  needed: PasswordKinds,
  typed: Omit<ReconnectRequest, 'connectionId'>,
  secrets: Pick<SecretStore, 'has' | 'get'>,
): { params: ConnectRequest['params']; missing: PasswordKinds | undefined } {
  const filled = withSavedPasswords(
    params.kind === 'local'
      ? params
      : { ...params, password: typed.password, ...(params.tls ? { tls: { ...params.tls, keyRepositoryPassword: typed.keyRepositoryPassword } } : {}) },
    secrets,
  );
  const has = passwordsIn(filled);
  const missing = { password: needed.password && !has.password, keyRepositoryPassword: needed.keyRepositoryPassword && !has.keyRepositoryPassword };
  return { params: filled, missing: missing.password || missing.keyRepositoryPassword ? missing : undefined };
}

/** What was typed to reconnect takes the place of what is saved, once it worked. Undefined when nothing is saved for this connection. */
export function replacedSecrets(params: ConnectRequest['params'], typed: Omit<ReconnectRequest, 'connectionId'>, secrets: Pick<SecretStore, 'has' | 'get'>): SecretsToSave {
  const key = secretKey(params);
  if (key === undefined || !secrets.has(key) || (!typed.password && !typed.keyRepositoryPassword)) return undefined;
  const saved = secrets.get(key);
  return { password: typed.password || saved.password, keyRepositoryPassword: typed.keyRepositoryPassword || saved.keyRepositoryPassword };
}
