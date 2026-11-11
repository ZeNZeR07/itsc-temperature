import { test, expect } from 'vitest';
import { listServerAddresses } from '../../../src/modules/gatewaycmd/addresses.js';

const v4 = (address, internal = false) => ({ address, family: 'IPv4', internal });

test('keeps external IPv4 addresses with the interface name; drops loopback, IPv6 and link-local (169.254.x.x)', () => {
  const list = listServerAddresses({
    Loopback: [v4('127.0.0.1', true), { address: '::1', family: 'IPv6', internal: true }],
    'Local Area Connection* 3': [v4('192.168.137.1'), { address: 'fe80::1', family: 'IPv6', internal: false }],
    Ethernet: [v4('10.42.0.217')],
    'vEthernet (Default Switch)': [v4('169.254.10.2')],
    Broken: undefined,
  });
  expect(list).toEqual([
    { address: '192.168.137.1', interface: 'Local Area Connection* 3' },
    { address: '10.42.0.217', interface: 'Ethernet' },
  ]);
});

test('Node 18.0-18.3 style numeric family (4) is understood too', () => {
  expect(listServerAddresses({ eth0: [{ address: '10.0.0.5', family: 4, internal: false }] })).toEqual([{ address: '10.0.0.5', interface: 'eth0' }]);
});
