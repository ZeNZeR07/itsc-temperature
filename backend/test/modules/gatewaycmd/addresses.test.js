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
    { address: '192.168.137.1', interface: 'Mobile Hotspot', virtual: false },
    { address: '10.42.0.217', interface: 'Ethernet', virtual: false },
  ]);
});

test('Node 18.0-18.3 style numeric family (4) is understood too', () => {
  expect(listServerAddresses({ eth0: [{ address: '10.0.0.5', family: 4, internal: false }] })).toEqual([{ address: '10.0.0.5', interface: 'eth0', virtual: false }]);
});

test('g2 fix: the real machine list — hotspot, Wi-Fi, Ethernet first; Tailscale + Hyper-V switch last and flagged virtual', () => {
  const list = listServerAddresses({
    Tailscale: [v4('100.78.0.44')],
    'Wi-Fi 2': [v4('192.168.2.109')],
    'vEthernet (Default Switch)': [v4('172.18.176.1')],
    'Local Area Connection* 10': [v4('192.168.137.1')],
    Ethernet: [v4('10.42.0.217')],
    'VirtualBox Host-Only Network': [v4('192.168.56.1')],
  });
  expect(list.map((a) => a.address)).toEqual(['192.168.137.1', '192.168.2.109', '10.42.0.217', '100.78.0.44', '172.18.176.1', '192.168.56.1']);
  expect(list[0]).toMatchObject({ interface: 'Mobile Hotspot', virtual: false });
  expect(list.map((a) => a.virtual)).toEqual([false, false, false, true, true, true]);
});

test('g2 fix: a 100.64.0.0/10 address is virtual even on an unfamiliar interface name; 100.63.x is not', () => {
  const list = listServerAddresses({ ppp0: [v4('100.100.1.1')], eth1: [v4('100.63.1.1')] });
  expect(list).toEqual([
    { address: '100.63.1.1', interface: 'eth1', virtual: false },
    { address: '100.100.1.1', interface: 'ppp0', virtual: true },
  ]);
});
