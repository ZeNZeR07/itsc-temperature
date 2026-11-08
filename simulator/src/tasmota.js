// A tiny stand-in for the command side of Tasmota (what the web "Gateway settings" page talks to): answers cmnd/<topic>/<Command>
// with the same reply shapes as the real firmware (stat/<topic>/RESULT, stat/<topic>/STATUS0). Only what the web page uses.
// The simulator does NOT really change its publishing rate on TelePeriod or reconnect with a new MqttPassword.
const TELE = { min: 10, max: 3600 };

export function createTasmotaEmulator({ topic, now = Date.now, startedAt = Date.now(), version = '16.0.0(tasmota32-bluetooth)' }) {
  const s = { telePeriod: 60, ssid1: 'SIM-WIFI', ssid2: '', otaUrl: '', restart: false };
  const result = (obj) => [{ suffix: 'RESULT', payload: JSON.stringify(obj) }];

  function status0() {
    return {
      Status: { Topic: topic, FriendlyName: [topic] },
      StatusFWR: { Version: version },
      StatusLOG: { TelePeriod: s.telePeriod, SSId: [s.ssid1, s.ssid2] },
      StatusNET: { Hostname: `${topic}-sim`, IPAddress: '192.168.50.23' },
      StatusMQT: { MqttHost: '127.0.0.1', MqttPort: 1883 },
      StatusSTS: {
        UptimeSec: Math.round((now() - startedAt) / 1000),
        Wifi: { AP: 1, SSId: s.ssid1, RSSI: 78, Signal: -61 },
      },
    };
  }

  // One command; returns the replies to publish under stat/<topic>/.
  function handle(command, payload = '') {
    const name = String(command);
    const value = String(payload).trim();
    switch (name.toLowerCase()) {
      case 'status':
        return value === '0' || value === '' ? [{ suffix: 'STATUS0', payload: JSON.stringify(status0()) }] : result({ Command: 'Unknown' });
      case 'teleperiod': {
        const n = Number(value);
        if (value !== '' && Number.isInteger(n) && n >= TELE.min && n <= TELE.max) s.telePeriod = n;
        return result({ TelePeriod: s.telePeriod });
      }
      case 'restart':
        s.restart = true;
        return result({ Restart: 'Restarting' });
      case 'otaurl':
        s.otaUrl = value;
        return result({ OtaUrl: value });
      case 'upgrade':
        return result({ Upgrade: `Version ${version.split('(')[0]} from ${s.otaUrl || 'default'}` });
      case 'ssid1':
        s.ssid1 = value;
        return result({ SSId1: value });
      case 'ssid2':
        s.ssid2 = value;
        return result({ SSId2: value });
      case 'password1': case 'password2':
        return result({ [name]: '****' });
      case 'mqttpassword':
        return result({ MqttPassword: '****' });
      case 'backlog': {
        // like Tasmota: every command runs, the first one's result is what the caller sees first
        let first = null;
        for (const part of value.split(';')) {
          const m = /^\s*(\S+)\s*(.*)$/.exec(part);
          if (!m) continue;
          const r = handle(m[1], m[2]);
          first ??= r;
        }
        return first ?? result({ Command: 'Unknown' });
      }
      default:
        return result({ Command: name });
    }
  }

  return {
    handle,
    // true once after a Restart command (the simulator then bounces its LWT)
    restartRequested() {
      const r = s.restart;
      s.restart = false;
      return r;
    },
  };
}
