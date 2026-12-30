/** What usually helps when a connection fails. MQ reports several causes with the same, sometimes surprising, reason. */
import type { ConnectionParams, MqError } from './types.ts';

/** macOS asks no permission for these. */
const isThisComputer = (host: string) => /^(?:localhost|127\.[\d.]+|::1)$/iu.test(host.trim());

export function connectionHint(error: MqError, params: ConnectionParams | undefined, onMac: boolean): string | undefined {
  if (params?.kind !== 'remote') return undefined;
  const direct = params.ccdtUrl === undefined ? params : undefined;
  switch (error.reasonCode) {
    case 2035:
      return params.userId
        ? 'Check the user ID and password. If they are right, the channel may not let this user in.'
        : 'The queue manager may want a user ID and password: administrators usually need them, and on z/OS enter your RACF user ID.';
    case 2381:
      return 'Check the path and the password of the key repository. A .kdb file needs its stash file (.sth) next to it, or its password.';
    case 2393:
    case 2397:
      return params.tls
        ? 'The TLS handshake failed. Check that the cipher matches the channel, that the key repository trusts the queue manager, and the certificate label and peer name.'
        : 'This channel wants TLS: turn it on under TLS and advanced options.';
    case 2058:
      return direct ? undefined : 'Check that the CCDT can be read, and has a channel for this queue manager.';
    case 2538:
      // CON-072: MQ only sees that there is no way to the host.
      return onMac && !(direct && isThisComputer(direct.host))
        ? 'Check the host and port. If they are right, macOS may be blocking the app.\nIn System Settings > Privacy & Security > Local Network,\nturn on MQ Explorer Plus 2. Then connect again.'
        : undefined;
    case 2059:
      return direct?.securityExit ? 'Check the host and port. This also happens when the security exit cannot be loaded.' : undefined;
    default:
      return undefined;
  }
}
