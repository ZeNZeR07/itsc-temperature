import os from 'node:os';

// Interfaces a board can never reach: virtual switches / VPNs / containers. They are listed last, not hidden (a server running
// only on such a network may really need one).
const VIRTUAL_NAME = /vethernet|tailscale|zerotier|virtualbox|vmware|vbox|hyper-v|docker|wsl|loopback|bluetooth|teredo|isatap/i;

function isCgnat(address) {
  const [a, b] = address.split('.').map(Number);
  return a === 100 && b >= 64 && b <= 127; // 100.64.0.0/10 — Tailscale and carrier-grade NAT
}

// Windows "Mobile Hotspot" always hands out 192.168.137.x and names the adapter "Local Area Connection* N" (not "Mobile Hotspot").
const isHotspot = (address) => address.startsWith('192.168.137.');

// Lower sorts first: hotspot, then Wi-Fi, then Ethernet / anything else, then virtual ones.
function rank({ address, interface: name }, virtual) {
  if (virtual) return 4;
  if (isHotspot(address)) return 0;
  if (/wi-?fi|wlan|wireless/i.test(name)) return 1;
  if (/ethernet|^eth|^en\d/i.test(name)) return 2;
  return 3;
}

// This server's IPv4 addresses that a gateway on the same network could use as the MQTT broker address: external only (no loopback),
// no link-local (169.254.x.x, never routed). Best candidates first. `ifaces` is os.networkInterfaces() (a parameter for the tests).
export function listServerAddresses(ifaces = os.networkInterfaces()) {
  const out = [];
  for (const [name, list] of Object.entries(ifaces ?? {})) {
    for (const a of list ?? []) {
      const v4 = a.family === 'IPv4' || a.family === 4;
      if (!v4 || a.internal || a.address.startsWith('169.254.')) continue;
      const virtual = (VIRTUAL_NAME.test(name) || isCgnat(a.address)) && !isHotspot(a.address);
      out.push({ address: a.address, interface: isHotspot(a.address) ? 'Mobile Hotspot' : name, virtual });
    }
  }
  return out
    .map((e, i) => ({ e, i, r: rank(e, e.virtual) }))
    .sort((x, y) => x.r - y.r || x.i - y.i)
    .map(({ e }) => e);
}
