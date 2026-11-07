// An AC estimate is "enough" to show as a number when at least one AC rule would use it (confidence >= its
// min_confidence). Below that the UI shows "~ ข้อมูลไม่พอ": the AC is too far from every sensor.
const AC_RULES = ['ac_zone_hotter', 'ac_baseline_dev', 'ac_slow_cooldown'];
const DEFAULT_MIN_CONFIDENCE = 0.3;

export function createMinConfidence(db) {
  const ruleParams = db.prepare(`SELECT params FROM alert_rules WHERE rule_key IN (${AC_RULES.map(() => '?').join(',')})`);
  return function minConfidence() {
    const values = ruleParams.all(...AC_RULES)
      .map((r) => { try { return JSON.parse(r.params).min_confidence; } catch { return undefined; } })
      .filter((v) => Number.isFinite(v));
    return values.length ? Math.min(...values) : DEFAULT_MIN_CONFIDENCE;
  };
}
