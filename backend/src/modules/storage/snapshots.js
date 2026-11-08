import fs from 'node:fs';
import path from 'node:path';
import { stampName } from '../../core/time.js';

const WINDOW_MS = 300000;
const HEADER = 'ts_iso,sensor_id,sensor_name,temp,humidity,battery';

function cell(v) {
  if (v === null || v === undefined) return '';
  let s = String(v);
  if (/^[=+\-@\t]/.test(s) && typeof v !== 'number') s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function createSnapshotWriter({ db, settings, clock, dir, timezone = 'Asia/Bangkok' }) {
  const latest = db.prepare(`
    SELECT r.ts, r.sensor_id, s.name, r.temp, r.humidity, r.battery
    FROM readings_raw r JOIN sensors s ON s.id = r.sensor_id AND s.deleted_at IS NULL
    WHERE r.ts = (SELECT MAX(ts) FROM readings_raw WHERE sensor_id = r.sensor_id AND ts >= ?) AND r.ts >= ?
    GROUP BY r.sensor_id ORDER BY r.sensor_id`);
  let timer = null;

  function prune() {
    const max = settings.get('snapshot_max_files') ?? 2000;
    const files = fs.readdirSync(dir).filter((f) => /^snapshot-.*\.csv$/.test(f)).sort();
    for (const f of files.slice(0, Math.max(0, files.length - max))) fs.rmSync(path.join(dir, f), { force: true });
  }

  const api = {
    writeOnce() {
      fs.mkdirSync(dir, { recursive: true });
      const now = clock.now();
      const rows = latest.all(now - WINDOW_MS, now - WINDOW_MS);
      const lines = [HEADER, ...rows.map((r) => [new Date(r.ts).toISOString(), r.sensor_id, r.name, r.temp, r.humidity, r.battery].map(cell).join(','))];
      const file = path.join(dir, `snapshot-${stampName(now, timezone)}.csv`);
      fs.writeFileSync(file, `﻿${lines.join('\r\n')}\r\n`, 'utf8');
      prune();
      return file;
    },
    start() {
      const sec = settings.get('snapshot_interval_s') ?? 300;
      timer = clock.setInterval(() => {
        try { api.writeOnce(); } catch (err) { console.error('snapshot failed', err); }
      }, sec * 1000);
    },
    stop() {
      if (timer !== null) clock.clearInterval(timer);
      timer = null;
    },
    count() {
      return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.csv')).length : 0;
    },
  };
  return api;
}
