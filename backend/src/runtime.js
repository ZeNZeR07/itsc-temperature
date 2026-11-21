import path from 'node:path';
import { createDevicesRepo } from './modules/devices/repo.js';
import { createSettingsRepo } from './modules/settings/repo.js';
import { createRawWriter } from './modules/storage/rawWriter.js';
import { createAggregator } from './modules/storage/aggregator.js';
import { createRetention } from './modules/storage/retention.js';
import { createSnapshotWriter } from './modules/storage/snapshots.js';
import { createBackupJob } from './modules/storage/backup.js';
import { createIngestService } from './modules/ingest/service.js';
import { createIncidentsService } from './modules/incidents/service.js';
import { createRulesEngine } from './modules/rules/engine.js';
import { createNotifier } from './modules/notifier/index.js';
import { createEstimator } from './modules/analysis/estimator.js';
import { createAuditLog } from './modules/audit/log.js';
import { createGatewayCommands } from './modules/gatewaycmd/service.js';

// Wires every background service. Later tasks add rules, incidents, notifier and estimator here.
export async function startRuntime({ db, config, logger, bus, clock }) {
  const settings = createSettingsRepo(db);
  const devices = createDevicesRepo(db, { clock });
  const rawWriter = createRawWriter({ db, bus, clock, logger });
  const aggregator = createAggregator({ db, bus, clock });
  const retention = createRetention({ db, clock });
  const snapshots = createSnapshotWriter({
    db, settings, clock, dir: path.join(config.dataDir, 'snapshots'), timezone: config.timezone,
  });
  const backup = createBackupJob({
    db, clock, dir: path.join(config.dataDir, 'backups'), timezone: config.timezone, logger,
  });
  const incidents = createIncidentsService({ db, bus, clock, timezone: config.timezone });
  const rules = createRulesEngine({ db, bus, clock, settings, devices, timezone: config.timezone });
  const notifier = createNotifier({ db, bus, clock, settings, config, logger, incidents });
  const estimator = createEstimator({ db, bus, devices, settings });
  const ingest = config.mqttEnabled ? createIngestService({ config, devices, bus, clock, logger, audit: createAuditLog(db) }) : null;

  // remote gateway settings (cmnd/<gateway>/... over the ingest's MQTT connection); without MQTT every action answers 503
  const audit = createAuditLog(db);
  const gatewayCmd = createGatewayCommands({
    bus, devices, clock,
    publish: ingest ? (topic, payload) => ingest.publish(topic, payload) : null,
    onMqttPasswordApplied: (g) => audit.write({ userId: null, ip: null, action: 'devices.gateway.remote.mqtt_password_applied', detail: { id: g.id, topic: g.topic } }),
  });

  const services = { settings, devices, rawWriter, aggregator, retention, snapshots, backup, incidents, rules, notifier, estimator, ingest, gatewayCmd };
  const started = [];
  // Order: storage first, then consumers (incidents before rules so no signal is missed,
  // notifier before incidents so no notify is missed), ingest last.
  for (const s of [rawWriter, aggregator, retention, snapshots, backup, notifier, incidents, rules, estimator, gatewayCmd, ingest]) {
    if (!s) continue;
    await s.start();
    started.push(s);
  }

  return {
    services,
    async stop() {
      // Reverse order: stop input first, then flush storage.
      for (const s of started.reverse()) {
        try { await s.stop?.(); } catch (err) { logger.error({ err }, 'service stop failed'); }
      }
    },
  };
}
