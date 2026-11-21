const MINUTE = 60000;

export function createAggregator({ db, bus, clock }) {
  const agg = db.prepare(`
    INSERT OR REPLACE INTO readings_1m(ts_min, sensor_id, avg, min, max, avg_humidity, samples, avg_raw)
    SELECT @tsMin, sensor_id, AVG(temp), MIN(temp), MAX(temp), AVG(humidity), COUNT(*), AVG(temp_raw)
    FROM readings_raw WHERE ts >= @tsMin AND ts < @tsMin + ${MINUTE} GROUP BY sensor_id`);
  let timer = null;
  let stopped = true;

  function closeMinute(tsMin) {
    agg.run({ tsMin });
    bus.emit('minute.closed', { tsMin });
  }

  function schedule() {
    const now = clock.now();
    let at = Math.floor(now / MINUTE) * MINUTE + 5000;
    if (at <= now) at += MINUTE;
    timer = clock.setTimeout(() => {
      if (stopped) return;
      closeMinute(Math.floor(clock.now() / MINUTE) * MINUTE - MINUTE);
      schedule();
    }, at - now);
  }

  return {
    start() {
      stopped = false;
      schedule();
    },
    stop() {
      stopped = true;
      if (timer !== null) clock.clearTimeout(timer);
      timer = null;
    },
    closeMinute,
  };
}
