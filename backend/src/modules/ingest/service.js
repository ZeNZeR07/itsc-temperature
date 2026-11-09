import mqtt from 'mqtt';
import { parseSensorMessage, parseLwt } from './parseTasmota.js';
import { createDeduper } from './dedupe.js';

const round2 = (v) => Math.round(v * 100) / 100;

export function createIngestService({ config, devices, bus, clock, logger, audit = null, mqttConnect = mqtt.connect, dedupeWindowMs }) {
  let client = null;
  const stats = { connected: false, lastMessageAt: null, received: 0, rejected: 0, invalid: 0, duplicates: 0 };
  const deduper = createDeduper(dedupeWindowMs === undefined ? {} : { windowMs: dedupeWindowMs });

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
      // a deleted sensor that is heard again comes back as a discovered one (repo.ensureSensor), like a first discovery
      const wasDeleted = devices.getSensorByMac(r.mac)?.deleted_at != null;
      const sensor = devices.ensureSensor({ mac: r.mac, gatewayId: gateway.id, label: r.label });
      if (wasDeleted) audit?.write({ userId: null, action: 'devices.sensor.rediscover', detail: { id: sensor.id, mac: r.mac, gatewayId: gateway.id } });
      stats.received++;
      // switched off by an admin: the value is ignored
      if (sensor.state === 'disabled' || sensor.deleted_at != null) {
        deduper.forget(sensor.id);
        continue;
      }
      // every gateway that hears the sensor is remembered (RSSI, which one is closest) even when its value is a duplicate
      devices.noteHeard({ sensorId: sensor.id, gatewayId: gateway.id, rssi: r.rssi, ts: r.ts });
      // the same measurement heard by two gateways (or repeated by Tasmota) is stored once
      if (!deduper.check({ sensorId: sensor.id, ts: r.ts, temp_raw: r.temp_raw, humidity: r.humidity }).accept) {
        stats.duplicates++;
        continue;
      }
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
    let touched;
    try {
      touched = devices.touchGateway(lwt.gateway);
    } catch {
      stats.invalid++;
      logger.warn({ topic }, 'invalid gateway topic');
      return;
    }
    const gw = devices.setGatewayOnline(lwt.gateway, lwt.online);
    bus.emit('gateway.status', { gatewayId: gw.id, topic: lwt.gateway, online: lwt.online });
  }

  // Tasmota's reply to a command we sent (cmnd/<gateway>/<Command>): stat/<gateway>/<RESULT|STATUS0|...>. Not telemetry, so it does not
  // count as a message from the gateway; the remote settings service (gatewaycmd) listens to the event.
  function handleStat(topic, text) {
    const m = /^stat\/([A-Za-z0-9_-]{1,64})\/([A-Za-z0-9]+)$/.exec(topic);
    if (m) bus.emit('gateway.stat', { topic: m[1], suffix: m[2], text });
  }

  function onMessage(topic, buf) {
    try {
      const text = buf.toString('utf8');
      if (topic.startsWith('stat/')) return handleStat(topic, text);
      stats.lastMessageAt = clock.now();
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
          client.subscribe(['tele/+/SENSOR', 'tele/+/LWT', 'stat/+/+'], (err) => {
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
    isConnected: () => stats.connected,
    // Publishes a command (cmnd/<gateway>/<Command>) with QoS 1; rejects when the broker is not connected.
    publish(topic, payload) {
      if (!client || !stats.connected) return Promise.reject(new Error('mqtt_not_connected'));
      return new Promise((resolve, reject) => {
        client.publish(topic, String(payload), { qos: 1 }, (err) => (err ? reject(err) : resolve()));
      });
    },
  };
}
