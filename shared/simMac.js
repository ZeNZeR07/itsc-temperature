// Simulated sensors (the dev simulator) use the locally administered MAC prefix 02:51:4d — bit 0x02 of the first byte is set,
// so no factory ever ships such a MAC and a simulated sensor can never be mistaken for (or collide with) a real one.
// Real Xiaomi LYWSD03 sensors are always a4:c1:38:…
export const SIM_MAC_PREFIX = '02514d';

// mac: 12 hex digits with or without ':' / '-' separators, any case. false for anything else.
export function isSimulatedMac(mac) {
  if (typeof mac !== 'string') return false;
  return mac.trim().toLowerCase().replace(/[:-]/g, '').startsWith(SIM_MAC_PREFIX);
}
