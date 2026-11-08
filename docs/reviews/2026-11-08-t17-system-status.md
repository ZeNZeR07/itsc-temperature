VERDICT: NEEDS_FIXES

# Review t17-system-status (Opus, 2026-11-08)
Scope: there are **no commits after 554c792**. The implementer (Sonnet) hit the usage limit, so all t17 work is **uncommitted** in the working tree (16 modified files + 7 new ones). I reviewed that working tree.

## Missing
- **3c "ลบ gateway" is not implemented.** Missing: the endpoint, revoking MQTT credentials, closing open incidents, unlinking sensors, the "⋯" menu with a type-the-name confirm and "cannot be undone" text. The page still has "เลิกใช้ gateway", the "gateway ที่เลิกใช้แล้ว" list, the "กลับมาใช้" button, `POST /api/gateways/:id/restore`, auto-revive in `devices/repo.js:156-167` + `ingest/service.js:12,81`, and `useSystemStatus.js` still listens for `gateway:revived`.
- Docs not updated: `docs/user-guide.md:201-203` still say actions are in the Gateway card and describe เลิกใช้/กลับมาใช้. The spec is not updated. Audit labels `AuditPage.jsx:27-29` still say "เลิกใช้/นำกลับมาใช้".
- No E2E for deleting a gateway (a deleted gateway's MQTT login is refused, and its topic comes back as a new unknown gateway).

## Must fix
1. Line endings: 16 files were changed LF→CRLF (`git diff --stat` +2162/-1720, the real change is only +739/-297). Convert back to LF before committing.
2. `e2e/tests/zz-shots.spec.js` is a screenshot script with an absolute path `G:/ITSC/_runs` that adds 6 gateways to the shared E2E DB. Move it out of the repo (into `_runs`). Do not commit `AGENTS.md` (not part of this task).
3. `notifier/telegram.js:12-15`: `lastSentAt`/`lastError` live in memory only, the same class of bug as backup. After every restart the card says "ยังไม่เคยส่ง". Fall back to the newest `sent_at` in the queue table.
4. `SystemPage.jsx` (parts → gateway level): a gateway that was added but never sent data (waiting for install) turns the card and banner red. Suggest: gateways with no `last_seen` count as warning ("รอติดตั้ง"), not error.
5. `storage/backup.js` `runOnce`: the 02:30 schedule and the catch-up run do not check `running`, so they can run at the same time as "Backup ตอนนี้". Skip/wait when `running`.
6. `SystemPage.jsx` GatewayCard: delete the `retired` line ("เลิกใช้แล้ว n ตัว") along with retire.
7. The "snapshot writes BOM csv…" test in `storage.test.js` timed out at 5 s in the full `npm test` run (passes when run alone). Give it a timeout or make it faster.

## UI (screenshots in G:\ITSC\_runs\shots\t17-system-status)
Pages checked: /admin/system, /admin/gateways (+⋯ menu), /admin/sensors, /admin/sensors/:id, /admin/rooms/1, /admin/audit; admin and staff; 1280 and 390.
1. `admin-desktop-system.png`: the Gateway card list is cut off mid-row ("ได้ยินเซนเซอร์ 0 ตัว" is half hidden) with no scroll cue. Add a fade/shadow at the bottom or align the max-h to whole rows.
2. `admin-desktop-gateways(-menu).png` and mobile: still shows "เลิกใช้ gateway" + the "gateway ที่เลิกใช้แล้ว"/"กลับมาใช้" list. Change to "ลบ gateway" per 3c and remove that list.
3. `admin-desktop-gateways.png`: the "รหัสผ่าน MQTT" column repeats the header in every row ("ตั้งรหัสผ่าน MQTT แล้ว"/"ยังไม่ตั้งรหัสผ่าน MQTT"). Use a short badge "ตั้งแล้ว"/"ยังไม่ตั้ง" so it matches the "ยังไม่ตั้งรหัส" badge in the card.
4. `admin-desktop-sensor-detail.png`: "Gateway ที่ได้ยินเซนเซอร์นี้" shows the topic, not the display name (`gwLabel`), and does not link to /admin/gateways. That is inconsistent with the new page.
5. OK: the 3×2 grid order is correct, equal height, the banner links highlight, the phone shows 5 + "ดูทั้งหมด (7)", staff have no buttons, viewer has no access.

## Opus fixed
Nothing (the 4 checks pass; no RBAC hole in the new code: POST /system/backup is admin-only + audited).

Checks (uncommitted working tree): lint ✓ · npm test ✓ 621+491+15 (1 flaky timeout, passes on rerun) · build ✓ · E2E 54/54 ✓

## Sonnet แก้แล้ว
ขาด
- **3c ลบ gateway** → migration `012_gateway_delete.sql` (`retired_at`→`deleted_at`, ล้าง credentials/ลิงก์เซนเซอร์/เปลี่ยน topic ของแถวที่เคยเลิกใช้); `DELETE /api/gateways/:id` (admin, audit `devices.gateway.delete`) ผ่าน `lifecycle.deleteGateway`: ลบ `gateway_credentials` (broker ปฏิเสธ login, ไม่อยู่ใน passwd export), ลบ `sensor_gateways`, `sensors.gateway_id=NULL`, ปิดเหตุการณ์ (note “ลบ gateway”), soft delete + เปลี่ยน topic เป็น `<topic>~deleted~<id>`. ถอด `/retire`, `/restore`, `retiredGateways`, auto-revive (`repo.touchGateway`, `ingest/service.js`), event `gateway.revived`; topic ที่ลบแล้วส่งข้อมูลมาอีก = gateway ใหม่ id ใหม่ (ทดสอบทั้ง SENSOR และ LWT). UI: “⋯” → “ลบ gateway” พิมพ์ชื่อยืนยัน + ข้อความ “เรียกคืนไม่ได้”; ลบรายการ “gateway ที่เลิกใช้แล้ว”/“กลับมาใช้”; `useSystemStatus` ฟัง `gateway:status` แทน `gateway:revived`
- **เอกสาร** → `docs/user-guide.md` (การ์ด Gateway, Backup, Telegram, หน้า Gateway, ลบ gateway) และ spec (§ตาราง gateways, §7.2, §7.3 ใหม่); audit labels: `devices.gateway.delete`/`retire` = “ลบ gateway”, `restore`/`revive` = “… (เดิม)” สำหรับประวัติเก่า
- **E2E ลบ gateway** → `gateway-mqtt.spec.js`: พิมพ์ชื่อยืนยัน → แถวหาย, broker ปฏิเสธรหัสผ่านเดิม, audit มีรายการ, sim_gw ไม่กระทบ (การ “topic กลับมาเป็น gateway ใหม่” ทดสอบที่ระดับ ingest เพราะ gateway ที่ถูกลบ login broker ไม่ได้อยู่แล้ว)

ต้องแก้
1. CRLF → แปลงไฟล์ที่ผมแตะกลับเป็น LF (ไฟล์ที่ repo เก็บเป็น CRLF คงไว้) diff เหลือเฉพาะส่วนที่เปลี่ยนจริง
2. `zz-shots.spec.js` ย้ายไป `G:\ITSC\_runs\` ไม่ commit; `AGENTS.md` ไม่ได้ commit (ยังเป็น untracked)
3. Telegram `lastSentAt` → `queue.lastSentAt()` (`MAX(sent_at)`) รวมกับค่าในหน่วยความจำ จำได้หลังรีสตาร์ท (เทส 2 ข้อ)
4. Gateway ที่ยังไม่เคยส่งข้อมูล → “รอติดตั้ง” (เหลือง/จุดเทา ไม่นับเป็น error ในแถบ); การ์ดแดงเมื่อไม่มี gateway / ไม่มีตัวไหนออนไลน์ / มีตัวที่เคยส่งแล้วออฟไลน์ (เทส 3 ข้อ)
5. `backup.runOnce` → ปฏิเสธเมื่อกำลังรัน (`backup_running`) ตาราง 02:30 และ catch-up ข้ามเงียบ ๆ ไม่นับเป็น error (เทส 2 ข้อ)
6. บรรทัด “เลิกใช้แล้ว n ตัว” ในการ์ด → ลบแล้ว
7. เทส “snapshot writes BOM csv…” → timeout 30 วินาที

UI (ภาพใน `G:\ITSC\_runs\shots\t17-system-status`, admin/staff × 1280/390 ของ system, gateways(+เมนู+dialog ลบ), sensors, sensor detail, centre, audit)
1. รายการในการ์ด Gateway ถูกตัดกลางแถว → เพิ่มแถบจาง (fade) ที่ขอบล่างเมื่อยังเลื่อนได้ (หายเมื่อเลื่อนสุด)
2. หน้า Gateway ไม่มี “เลิกใช้/กลับมาใช้” แล้ว (ดูข้อ 3c)
3. คอลัมน์รหัสผ่าน MQTT → ป้ายสั้น “ตั้งแล้ว” (เขียว) / “ยังไม่ตั้ง” (เหลือง); ปุ่มสร้างรหัสผ่านกว้างเท่ากันทุกแถว (desktop) ปุ่มไม่เหลื่อม
4. Sensor detail “Gateway ที่ได้ยินเซนเซอร์นี้” → ใช้ `gwLabel` และเป็นลิงก์ไป `/admin/gateways`
5. เพิ่มสถานะ “รอติดตั้ง” (badge ฟ้าในหน้า Gateway) ให้ตรงกับการ์ด

ตรวจแล้ว: lint ✓ · npm test ✓ 496 + 624 + 15 · build ✓ · E2E 50/50 ✓

## ตรวจซ้ำ (Opus)
- ข้อ “ขาด”/“ต้องแก้” 1–7 แก้ครบตามโค้ด (`a21cfde`): ลบ gateway (ถอนรหัส MQTT, ปิดเหตุการณ์, ตัดลิงก์เซนเซอร์, topic กลับมาเป็น gateway ใหม่), ไม่มี restore/auto-revive, Telegram จำเวลาส่งหลังรีสตาร์ท, “รอติดตั้ง” ไม่นับเป็น error, backup ไม่รันซ้อน, เอกสาร+audit labels อัปเดต
- UI (ภาพ `re-*` ใน `_runs\shots\t17-system-status`, admin/staff × 1280/390: system, gateways+เมนู+dialog ลบ, sensors, sensor detail, centre, rules, audit): grid 3×2 สูงเท่ากัน, การ์ด Gateway มี fade + “จัดการ gateway →”, แถบบนลิงก์ไปการ์ด, หน้า Gateway ป้าย “ตั้งแล้ว/ยังไม่ตั้ง”, ปุ่มเท่ากัน, “ลบ gateway” อยู่ใน ⋯ + พิมพ์ชื่อยืนยัน, staff ไม่มีปุ่ม, sensor detail ใช้ชื่อ gateway + ลิงก์ — ผ่าน
- Opus แก้: audit แสดง list ว่างเป็นช่องว่าง (“closedIncidents: ·”) → แสดง “—” (+test) commit “fix(t17-system-status): final”
- ข้อสังเกต (ไม่บล็อก): บน desktop เมื่อมี gateway รอติดตั้งหลายตัว ตัวที่ออนไลน์จะอยู่ท้ายรายการ (ต้องเลื่อนในการ์ด) ตามกติกา “ออฟไลน์ขึ้นก่อน”
- ตรวจ: lint ✓ · npm test ✓ 496+626+15 · build ✓ · E2E 50/50 ✓
FINAL: OK
