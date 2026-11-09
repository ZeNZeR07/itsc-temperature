// One order for every sensor list (admin table, centre page, discovered list, pickers, plan lists): the order the sensors
// were added to the system. `added_at` (epoch ms) is set when an admin adds a sensor, when a discovered one is added, and again
// when a deleted one comes back, so a re-added sensor goes to the END. A missing added_at (old rows, raw inserts) counts as 0;
// ties fall back to the id so the order is always stable.
export function compareSensors(a, b) {
  const ta = a?.added_at ?? a?.addedAt ?? 0;
  const tb = b?.added_at ?? b?.addedAt ?? 0;
  if (ta !== tb) return ta - tb;
  return (a?.id ?? a?.sensorId ?? 0) - (b?.id ?? b?.sensorId ?? 0);
}

export const sortSensors = (list) => [...(list ?? [])].sort(compareSensors);
