import type { NetworkInterfaceInfo } from 'node:os';
import { describe, expect, it } from 'vitest';
import { neighbours } from './local-network.ts';

const address = (family: 'IPv4' | 'IPv6', text: string, internal = false) => ({ family, address: text, internal }) as NetworkInterfaceInfo;

describe('addresses to make macOS ask for the local network (CON-072)', () => {
  it('has a random neighbour on each interface with a link-local address', () => {
    let n = 0;
    const found = neighbours(
      {
        lo0: [address('IPv4', '127.0.0.1', true), address('IPv6', 'fe80::1', true)],
        en0: [address('IPv6', 'fe80::1c2b:3d4e:5f60:7182'), address('IPv4', '192.0.2.7')],
        en5: [address('IPv4', '192.0.2.8'), address('IPv6', '2001:db8::1')],
        utun3: [address('IPv6', 'fe80::9')],
        bridge100: [address('IPv4', '192.0.2.9'), address('IPv6', 'FE80::5')],
        en9: undefined,
      },
      () => `0:0:0:${++n}`,
    );
    expect(found).toEqual(['fe80::0:0:0:1%en0', 'fe80::0:0:0:2%bridge100']);
  });
});
