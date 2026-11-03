export function createSettingsRepo(db) {
  const getStmt = db.prepare('SELECT value FROM settings WHERE key = ?');
  const allStmt = db.prepare('SELECT key, value FROM settings');
  const setStmt = db.prepare(
    'INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  );

  function get(key) {
    const row = getStmt.get(key);
    return row ? JSON.parse(row.value) : undefined;
  }

  return {
    get,
    getAll() {
      const out = {};
      for (const r of allStmt.all()) out[r.key] = JSON.parse(r.value);
      return out;
    },
    set(key, value) {
      setStmt.run(key, JSON.stringify(value));
    },
    getPublic() {
      return { temp_min: get('temp_min'), temp_max: get('temp_max') };
    },
  };
}
