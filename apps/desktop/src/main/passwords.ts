/** Passwords of a connection on their way between the page, the saved ones and the worker (CON-034). They never go back to the page. */
import { secretKey } from '../shared/recent.ts';
import type { ConnectRequest } from '../shared/types.ts';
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
