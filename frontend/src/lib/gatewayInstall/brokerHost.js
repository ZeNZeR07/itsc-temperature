import { validateMqttHost } from '../../../../shared/tasmota.js';

export const BROKER_PLACEHOLDER = 'เช่น 192.168.137.1 (IP ของเครื่อง server ในเครือข่ายเดียวกับบอร์ด)';

// What the broker field starts with on the install page: the address saved from the last install, else the host name this page was
// opened with - but only when a board could use it (not localhost / 127.x / ::1 / .local). Otherwise empty: the admin must type it.
export function defaultBrokerHost({ saved, hostname }) {
  for (const candidate of [saved, hostname]) {
    const host = String(candidate ?? '').trim();
    if (host && validateMqttHost(host) === null) return host;
  }
  return '';
}
