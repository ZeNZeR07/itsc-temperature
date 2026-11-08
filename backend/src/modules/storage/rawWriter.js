export function createRawWriter({ db, bus, clock, logger, flushMs = 1000, maxBatch = 100, maxBuffer = 10000 }) {
  const insert = db.prepare(
    'INSERT INTO readings_raw(ts, sensor_id, temp_raw, temp, humidity, battery, rssi) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  let buffer = [];
  let timer = null;
  let unsub = null;

  function flush() {
    if (!buffer.length) return;
    const batch = buffer;
    buffer = [];
    try {
      db.transaction(() => {
        for (const r of batch) insert.run(r.ts, r.sensorId, r.temp_raw, r.temp, r.humidity ?? null, r.battery ?? null, r.rssi ?? null);
      })();
    } catch (err) {
      if (err?.code === 'SQLITE_CONSTRAINT_FOREIGNKEY') {
        // a sensor row was hard-deleted while its reading was still buffered: drop only those rows, never loop on them
        const keep = [];
        for (const r of batch) {
          try { insert.run(r.ts, r.sensorId, r.temp_raw, r.temp, r.humidity ?? null, r.battery ?? null, r.rssi ?? null); } catch (e) {
            if (e?.code !== 'SQLITE_CONSTRAINT_FOREIGNKEY') keep.push(r);
          }
        }
        logger.warn({ dropped: batch.length - keep.length }, 'dropped buffered readings of a deleted sensor');
        if (keep.length) { buffer = keep.concat(buffer); trim(); }
        return;
      }
      logger.error({ err }, 'raw write failed; will retry');
      buffer = batch.concat(buffer);
      trim();
    }
  }

  function trim() {
    if (buffer.length > maxBuffer) {
      const dropped = buffer.length - maxBuffer;
      buffer = buffer.slice(dropped);
      logger.error({ dropped }, 'raw buffer overflow, oldest rows dropped');
      bus.emit('storage.overflow', { dropped });
    }
  }

  return {
    start() {
      unsub = bus.on('reading.corrected', (r) => {
        buffer.push(r);
        trim();
        if (buffer.length >= maxBatch) flush();
      });
      timer = clock.setInterval(flush, flushMs);
    },
    async stop() {
      unsub?.();
      if (timer !== null) clock.clearInterval(timer);
      timer = null;
      flush();
    },
    pending: () => buffer.length,
  };
}
