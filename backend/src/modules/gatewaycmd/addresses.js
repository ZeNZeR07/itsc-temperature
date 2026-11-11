import os from 'node:os';

// This server's IPv4 addresses that a gateway on the same network could use as the MQTT broker address: external only (no loopback),
// no link-local (169.254.x.x, never routed). `ifaces` is os.networkInterfaces() (a parameter for the tests).
export function listServerAddresses(ifaces = os.networkInterfaces()) {
  const out = [];
  for (const [name, list] of Object.entries(ifaces ?? {})) {
    for (const a of list ?? []) {
      const v4 = a.family === 'IPv4' || a.family === 4;
      if (!v4 || a.internal || a.address.startsWith('169.254.')) continue;
      out.push({ address: a.address, interface: name });
    }
  }
  return out;
}
