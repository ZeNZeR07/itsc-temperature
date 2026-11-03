import path from 'node:path';
import { createDevicesRepo } from './modules/devices/repo.js';
import { createSettingsRepo } from './modules/settings/repo.js';
import { createRawWriter } from './modules/storage/rawWriter.js';
import { createAggregator } from './modules/storage/aggregator.js';
import { createRetention } from './modules/storage/retention.js';
import { createSnapshotWriter } from './modules/storage/snapshots.js';
import { createBackupJob } from './modules/storage/backup.js';
import { createIngestService } from './modules/ingest/service.js';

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
  const ingest = config.mqttEnabled ? createIngestService({ config, devices, bus, clock, logger }) : null;

  const services = { settings, devices, rawWriter, aggregator, retention, snapshots, backup, ingest };
  const started = [];
  // Start order: rawWriter -> aggregator -> retention -> snapshots -> backup -> ingest.
  for (const s of [rawWriter, aggregator, retention, snapshots, backup, ingest]) {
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
