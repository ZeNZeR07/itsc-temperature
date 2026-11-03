import mqtt from 'mqtt';
import { parseSensorMessage, parseLwt } from './parseTasmota.js';

const round2 = (v) => Math.round(v * 100) / 100;

export function createIngestService({ config, devices, bus, clock, logger, mqttConnect = mqtt.connect }) {
  let client = null;
  const stats = { connected: false, lastMessageAt: null, received: 0, rejected: 0, invalid: 0 };

  function handleSensor(topic, text) {
    const now = clock.now();
    const parsed = parseSensorMessage(topic, text, now);
    if (!parsed) {
      stats.invalid++;
      logger.warn({ topic }, 'unparseable sensor message');
      return;
    }
    let gateway;
    try {
      gateway = devices.touchGateway(parsed.gateway);
    } catch (err) {
      stats.invalid++;
      logger.warn({ topic, err: err.message }, 'invalid gateway topic');
      return;
    }
    stats.rejected += parsed.rejected.length;
    for (const r of parsed.readings) {
      const sensor = devices.ensureSensor({ mac: r.mac, gatewayId: gateway.id, label: r.label });
      stats.received++;
      if (sensor.state === 'disabled') continue;
      bus.emit('reading.corrected', {
        sensorId: sensor.id,
        mac: r.mac,
        ts: r.ts,
        temp_raw: r.temp_raw,
        temp: round2(r.temp_raw + sensor.offset_c),
        humidity: r.humidity,
        battery: r.battery,
        rssi: r.rssi,
        sensorState: sensor.state,
      });
    }
  }

  function handleLwt(topic, text) {
    const lwt = parseLwt(topic, text);
    if (!lwt) {
      stats.invalid++;
      return;
    }
    try {
      devices.touchGateway(lwt.gateway);
    } catch {
      stats.invalid++;
      logger.warn({ topic }, 'invalid gateway topic');
      return;
    }
    const gw = devices.setGatewayOnline(lwt.gateway, lwt.online);
    bus.emit('gateway.status', { gatewayId: gw.id, topic: lwt.gateway, online: lwt.online });
  }

  function onMessage(topic, buf) {
    stats.lastMessageAt = clock.now();
    try {
      const text = buf.toString('utf8');
      if (topic.endsWith('/LWT')) handleLwt(topic, text);
      else handleSensor(topic, text);
    } catch (err) {
      logger.error({ err, topic }, 'ingest failed for message');
    }
  }

  function setConnected(connected) {
    if (stats.connected === connected) return;
    stats.connected = connected;
    bus.emit('mqtt.status', { connected });
  }

  return {
    start() {
      return new Promise((resolve) => {
        client = mqttConnect(config.mqttUrl, {
          username: config.mqttUsername,
          password: config.mqttPassword,
          reconnectPeriod: 2000,
        });
        let settled = false;
        const settle = () => { if (!settled) { settled = true; resolve(); } };
        client.on('connect', () => {
          setConnected(true);
          client.subscribe(['tele/+/SENSOR', 'tele/+/LWT'], (err) => {
            if (err) logger.error({ err }, 'subscribe failed');
            settle();
          });
        });
        client.on('close', () => setConnected(false));
        client.on('error', (err) => {
          logger.warn({ err: err.message }, 'mqtt error');
          settle(); // do not block startup when the broker is down; client keeps retrying
        });
        client.on('message', onMessage);
      });
    },
    async stop() {
      if (client) {
        await new Promise((resolve) => client.end(true, {}, resolve));
        client = null;
      }
      stats.connected = false;
    },
    status: () => ({ ...stats }),
  };
}
