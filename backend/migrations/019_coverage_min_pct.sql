-- 019_coverage_min_pct: minimum data coverage (% of the period) before a "% in range" figure is shown big.
-- Below it the dashboard / 7-day card / PDF report print "ข้อมูลไม่พอ (ครบ N%)" instead. Edited on the rules page (admin).
INSERT OR IGNORE INTO settings(key, value) VALUES ('coverage_min_pct', '50');
