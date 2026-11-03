# Persona round 2026-11-04 — what the main chat fixed

Source: `docs/reviews/2026-11-04-personas-summary.md` (copy of `G:\ITSC\_runs\personas\SUMMARY.md`, 6 Haiku personas on preview 5273).

## Fixed (commit "fix: persona round")
- **S1** offline sensors looked normal: offline card shows “ค่าล่าสุดก่อนออฟไลน์ (ไม่ใช่ค่าปัจจุบัน)” and greys/strikes the number; avg KPI says “ไม่มีเซนเซอร์ออนไลน์”; 24 h pie warns “ข้อมูลไม่ครบ — มีเซนเซอร์ออฟไลน์”
- **S2** uploaded 2D plan returned 500 when the data dir is under a dot-folder (preview `.pv/data`): `sendFile(..., { dotfiles: 'allow' })` + real 404/500 mapping; test with a `.pv` data dir
- **S3** “เหตุการณ์ที่เปิดอยู่” 5 vs list 4: card renamed “เหตุการณ์ที่ยังไม่ปิด” and links to `/incidents?state=active&roomId=…`; API `state=active` = open + technician_requested; incidents page gets that option and honours `roomId`
- **S7** system page showed a gateway “ออนไลน์” 34 min after its last message (no LWT when the broker dies): status now marks it offline + `stale` after the `gateway_offline` threshold
- **M3** unknown address → “ไม่พบหน้านี้” + กลับหน้าภาพรวม (was a blank page)
- **M4** viewers no longer told to press buttons they don’t have
- **S4 / M5** were preview seed data (fake `~1.8 °C` AC value with a confidence, 27.4 °C temp incident with no matching readings): preview seed AC value fixed to a realistic estimate; real AC incidents already carry the estimated temperature

## Not done here — needs a decision or a bigger change
- **S6** หัวหน้าศูนย์ (viewer) cannot export PDF and has no weekly summary — policy: let viewers export, or add a “7 วัน” summary card? (ask the user)
- **S5** AC incidents have no graph (show nearby sensors’ graph + repair time)
- **M1 / M2** mobile floor plan readability, tap-an-AC detail panel, per-AC incident stats
- **M6** history filters/quick ranges
- Preview environment: the broker on 1883 had died, so personas could not see live `~` values — re-run the AC display checks with live data
