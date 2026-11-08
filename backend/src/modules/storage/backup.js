import fs from 'node:fs';
import path from 'node:path';
import { stampName, zonedParts } from '../../core/time.js';

const BACKUP_RE = /^itsc-.*\.sqlite$/;
const STAMP_RE = /^itsc-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.sqlite$/;
const DAY_MS = 24 * 3600_000;

// Epoch ms of the file-name stamp (written in business time), or the file mtime when the name has no stamp.
function backupTime(dir, name, timezone, clock) {
  const m = STAMP_RE.exec(name);
  if (m) {
    const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
    const asUtc = Date.UTC(y, mo - 1, d, h, mi, s);
    // find the instant whose business-time stamp equals the name (Bangkok is fixed +7; other zones: iterate once)
    const p = zonedParts(asUtc, timezone);
    const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    return asUtc - (shown - asUtc);
  }
  try { return fs.statSync(path.join(dir, name)).mtimeMs; } catch { return clock.now(); }
}

export function createBackupJob({ db, clock, dir, keep = 14, timezone = 'Asia/Bangkok', logger = console, catchUpDelayMs = 30_000 }) {
  let lastRun = null; // { file, at } of a backup made by this process
  let error = null; // { at, message } of the last failed run, cleared by the next success
  let running = false;
  let timer = null;
  let catchUpTimer = null;
  let stopped = true;

  const listFiles = () => {
    try { return fs.readdirSync(dir).filter((f) => BACKUP_RE.test(f)).sort(); } catch { return []; }
  };

  const api = {
    // One backup at a time: the 02:30 schedule, the catch-up and the "Backup ตอนนี้" button all come through here.
    async runOnce() {
      if (running) throw new Error('backup_running');
      running = true;
      try {
        fs.mkdirSync(dir, { recursive: true });
        const file = path.join(dir, `itsc-${stampName(clock.now(), timezone)}.sqlite`);
        await db.backup(file);
        const files = listFiles();
        for (const f of files.slice(0, Math.max(0, files.length - keep))) fs.rmSync(path.join(dir, f), { force: true });
        lastRun = { file, at: clock.now() };
        error = null;
        return file;
      } catch (err) {
        error = { at: clock.now(), message: String(err?.message ?? err).slice(0, 200) };
        throw err;
      } finally {
        running = false;
      }
    },
    // "Backup ตอนนี้" button: one at a time.
    runNow: () => api.runOnce(),
    // After a restart nothing ran in this process, so look at the folder: the newest itsc-*.sqlite is the last backup.
    last() {
      const files = listFiles();
      let file = lastRun?.file ?? null;
      let at = lastRun?.at ?? null;
      if (files.length) {
        const newest = files[files.length - 1];
        const newestAt = backupTime(dir, newest, timezone, clock);
        if (at === null || newestAt > at) { file = path.join(dir, newest); at = newestAt; }
      }
      return { file, at, count: files.length, error: error ? { ...error } : null, running };
    },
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
          try { await api.runOnce(); } catch (err) { if (err.message !== 'backup_running') logger.error?.({ err }, 'backup failed'); }
          schedule();
        }, delay);
      };
      schedule();
      // The PC may have been off at 02:30: if the newest backup is older than 24 h (or there is none), back up soon after start.
      const { at } = api.last();
      if (at === null || clock.now() - at > DAY_MS) {
        catchUpTimer = clock.setTimeout(async () => {
          catchUpTimer = null;
          if (stopped) return;
          try { await api.runOnce(); } catch (err) { if (err.message !== 'backup_running') logger.error?.({ err }, 'catch-up backup failed'); }
        }, catchUpDelayMs);
      }
    },
    stop() {
      stopped = true;
      if (timer !== null) clock.clearTimeout(timer);
      if (catchUpTimer !== null) clock.clearTimeout(catchUpTimer);
      timer = null;
      catchUpTimer = null;
    },
  };
  return api;
}
