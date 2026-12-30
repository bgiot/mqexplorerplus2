/**
 * Makes macOS ask at the start whether the app may reach the local network (CON-072). Otherwise it asks at the first
 * connection, and can refuse that one while its question is on the screen.
 */
import { randomBytes } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os';

/** Tunnels, such as a VPN, are not a local network. */
const TUNNEL = /^(?:utun|ipsec|ppp|gif|stf)\d/u;

/** Made-up neighbours: the link-local network of each interface, with a random host. */
export function neighbours(interfaces: NodeJS.Dict<NetworkInterfaceInfo[]>, randomHost: () => string): string[] {
  return Object.entries(interfaces).flatMap(([name, addresses]) =>
    !TUNNEL.test(name) && addresses?.some((a) => !a.internal && a.family === 'IPv6' && /^fe[89ab]/iu.test(a.address)) ? [`fe80::${randomHost()}%${name}`] : [],
  );
}

const randomHost = (): string => (randomBytes(8).toString('hex').match(/.{4}/gu) ?? []).join(':');

/**
 * macOS has no call to ask for this permission or to read it. Connecting a UDP socket sends nothing, but counts as
 * using the local network (Apple's technical note TN3179). macOS asks once, and remembers the answer.
 */
export function askForLocalNetwork(): void {
  for (const address of neighbours(networkInterfaces(), randomHost)) {
    const socket = createSocket('udp6');
    const done = () => socket.close();
    // Refused or not reachable: only the question counts. When it is needed, the hint at error 2538 helps.
    socket.once('error', done);
    socket.connect(9, address, () => {
      socket.off('error', done);
      done();
    });
  }
}
