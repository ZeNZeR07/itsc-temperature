import fs from 'node:fs';
import path from 'node:path';
import { stampName, zonedParts } from '../../core/time.js';

export function createBackupJob({ db, clock, dir, keep = 14, timezone = 'Asia/Bangkok', logger = console }) {
  let last = { file: null, at: null };
  let timer = null;
  let stopped = true;

  const api = {
    async runOnce() {
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `itsc-${stampName(clock.now(), timezone)}.sqlite`);
      await db.backup(file);
      const files = fs.readdirSync(dir).filter((f) => /^itsc-.*\.sqlite$/.test(f)).sort();
      for (const f of files.slice(0, Math.max(0, files.length - keep))) fs.rmSync(path.join(dir, f), { force: true });
      last = { file, at: clock.now() };
      return file;
    },
    last: () => ({ ...last }),
    start() {
      stopped = false;
      const schedule = () => {
        const now = clock.now();
        const p = zonedParts(now, timezone);
        const elapsedMs = ((p.hour * 60 + p.minute) * 60 + p.second) * 1000;
        const target = (2 * 60 + 30) * 60000;
        const delay = elapsedMs < target ? target - elapsedMs : 86400000 - elapsedMs + target;
        timer = clock.setTimeout(async () => {
          if (stopped) return;
          try { await api.runOnce(); } catch (err) { logger.error?.({ err }, 'backup failed'); }
          schedule();
        }, delay);
      };
      schedule();
    },
    stop() {
      stopped = true;
      if (timer !== null) clock.clearTimeout(timer);
      timer = null;
    },
  };
  return api;
}
