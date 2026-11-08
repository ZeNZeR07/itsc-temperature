VERDICT: NEEDS_FIXES

Review of 8cef079 (t14 gateway web setup) vs task/spec/CLAUDE.md — Opus, 2026-11-09. Pinned Tasmota 16.0.0 files re-downloaded: size + SHA-256 match `gatewayfw/store.js`. RBAC (staff/viewer 403, no remote menu) OK; firmware route serves only the 2 pinned names. **Real flashing, Web Serial setup and OTA were NOT tested on hardware — the user must check with a real ESP32 + pvvx sensor.**

## ขาด
- "flash failed" has no Thai error: failures stay inside the esp-web-tools dialog (English) and the page only shows a static "แฟลชไม่สำเร็จ?" tip list. Listen to the button's `state-changed` events (or use the `flash()` API) and show a Thai message plus the step that failed.

## ต้องแก้
1. `backend/src/modules/gatewaycmd/service.js:28-35,151-158` — the switch to the new MQTT password uses only in-memory `awaitingReconnect`. It is lost when the backend restarts (dev `--watch` restarts often) and never set when the reply is `no_reply`. The pending password then never becomes the current one, and **"ยกเลิกการเปลี่ยนรหัส" locks out a gateway that already uses the new password**. Fix: make the switch at broker auth time (the authenticator reports that the pending hash matched → `promoteGatewayMqttPending`), or persist the state in the DB. Refuse to cancel once the new password has been used. Add tests for the restart and no_reply cases.
2. `backend/src/modules/devices/repo.js:39` (`credList` = COALESCE(pending, current)) — with Mosquitto, running export-mqtt during the wait puts only the NEW hash in the file, so the old password stops working. This contradicts the dialog and notice ("ทั้งรหัสเดิมและรหัสใหม่ใช้งานได้", "ยกเลิกได้ รหัสเดิมไม่หาย"). Make the UI text and docs say this honestly for Mosquitto, and say what to do to roll back (cancel + export again).
3. `gatewaycmd/service.js:22-29` — a Backlog makes Tasmota send one RESULT per command. The waiter resolves on the first one, and the rest can resolve the NEXT queued command (for example TelePeriod right after a WiFi change → false `rejected`). Match the reply by its JSON key (= command name), not just by the `RESULT` suffix. Add a test.
4. `backend/test/core/db.test.js` — the whole file was rewritten for line endings (416 lines in the diff, 8 real). Restore the original line endings.

## UI (ภาพหน้าจอ) — `G:\ITSC\_runs\shots\t14-gateway-web-setup\`
Pages checked (1280 + 390, admin + staff): gateways list (before/after), install (install/usb/validation/running/failed), gateway detail (empty/status/edit/wifi/mqtt dialogs/pending), system, audit, sensors, sensor detail, rules, staff forbidden pages.
1. `staff-install-forbidden-*.png`, `staff-detail-forbidden-*.png` — staff gets "ไม่มีสิทธิ์… หน้านี้สำหรับเจ้าหน้าที่และผู้ดูแลระบบ", which contradicts itself. For admin-only pages say "หน้านี้สำหรับผู้ดูแลระบบเท่านั้น" (`AppLayout.jsx:132`).
2. `admin-gateways-list-*.png` vs `admin-gateway-detail-*.png` — the MQTT-password actions overlap and are named differently: list rows "สร้างรหัสผ่าน MQTT" / "สร้างรหัสผ่านใหม่" (2 labels, different widths) vs detail "เปลี่ยน", which needs a long explanatory hint. Use one label per action (for example list: "สร้างรหัสผ่าน MQTT" moved into ⋯; detail: "ส่งรหัสใหม่ให้ gateway"), and drop the long hint. "ตั้งชื่อ" is also on both pages: keep it on the detail page only.
3. `admin-gateways-list-*.png` — "ติดตั้ง gateway" and "เพิ่ม gateway" sit side by side with no clear difference. Rename the second to make that clear (for example "เพิ่มแบบตั้งค่าเอง") or move it into the install page.
4. Firmware is shown raw as "16.0.0(tasmota32-bluetooth)" (list, detail) but as "Tasmota 16.0.0" elsewhere on the same page. Format it one way everywhere (for example "Tasmota 16.0.0").
5. `admin-sensor-detail-1280.png`, `admin-system-1280.png`, audit `TargetLink.jsx:22` — gateway names still link to the list `/admin/gateways`, not to the new `/admin/gateways/:id` (admin). Link to the detail page.
6. `admin-install-*.png` — "ดูขั้นตอนใน `docs/gateway-install.md` หัวข้อ 1/2–3" points web users to a repo file they cannot open. Write the short steps on the page or link to a page they can open.
7. `admin-audit-1280.png` — the install-defaults entry shows "wifiSsid2: ·" (empty value) with raw keys. Hide empty fields.

## Opus แก้แล้ว
- Nothing: all checks pass and no broken feature or RBAC hole was found.

Checks: lint ✓ · npm test ✓ (545 + 688 + 19) · build ✓ · e2e 67/67 ✓ · shots spec 4/4 ✓

## Sonnet แก้แล้ว
Commit `1dc1753`. ตรวจ: lint ✓ · npm test ✓ (554 + 705 + 19) · build ✓ · e2e 67/67 ✓ · shots spec 4/4 ✓ (ภาพใหม่ที่ `G:\ITSC\_runs\shots	14-gateway-web-setup\`, ของเก่าอยู่ใน `_before-fix\`). **การแฟลช / Web Serial / OTA จริงยังไม่ได้ทดสอบกับ ESP32 จริง — ผู้ใช้ต้องตรวจเอง** (flash() ของ esp-web-tools ทดสอบด้วย mock เท่านั้น)

**ขาด**
- flash failed ไม่มีข้อความไทย -> ไม่ใช้ `<esp-web-install-button>` แล้ว (มันไม่ส่ง event ออกมา: `state-changed` เป็นของ client ภายใน dialog) เปลี่ยนไปเรียก `flash()` ของ esp-web-tools (`dist/flash.js`) ผ่าน `lib/gatewayInstall/flashSession.js` (ทดสอบแล้ว: mock flash, ทุก error code, port busy, manifest โหลดไม่ได้) หน้าแสดงแถบความคืบหน้า, ข้อความไทยตามสาเหตุ (`flash_init_failed` / `flash_unsupported` / `flash_download_failed` / `flash_write_failed` / `flash_manifest_failed` / `port_busy` / `no_device`), “หยุดที่ขั้น: …”, รายละเอียดทางเทคนิค และปุ่ม “แฟลชอีกครั้ง” มีติ๊ก “ล้างหน่วยความจำก่อนแฟลช” (เริ่มต้นเปิด) เอาตัวติ๊ก “แฟลชเสร็จแล้ว” และรายการ “แฟลชไม่สำเร็จ?” ออก (ข้อความผิดพลาดบอกเองแล้ว)

**ต้องแก้**
1. สลับรหัส MQTT ใช้แค่หน่วยความจำ -> ย้ายเข้า DB (migration 014 `pending_exported_at`, `promoted_at`; ลบ `awaitingReconnect` ทิ้ง) broker ในตัว: `createMqttAuthenticator({ onPendingMatch })` + `dbAuth` เขียน DB ตอนล็อกอินด้วยรหัสใหม่ครั้งแรก (รหัสใหม่กลายเป็นรหัสเดียวทันที) backend แค่ audit `…mqtt_password_applied` ตอน LWT Online (`takeMqttPromoted`) Mosquitto: `export-mqtt` ทำเครื่องหมาย `pending_exported_at` แล้ว gateway Online หลังจากนั้น -> promote ยกเลิกหลังรหัสใหม่ถูกใช้แล้วคืน `cancelled:false` (ไม่ล็อก gateway ออก) `no_reply` ไม่ล้าง pending แล้ว (gateway อาจรับไปแล้ว) เทสต์ใหม่: restart (instance ใหม่บน DB เดิม), no_reply, broker promote แล้วยกเลิก, authenticator, dbAuth, export CLI, repo
2. ข้อความ Mosquitto ไม่ตรงความจริง -> กล่องยืนยัน, แถบ “กำลังรอ…”, `docs/gateway-install.md` A.6, user-guide, spec บอกตรง ๆ: broker ในตัวรับสองรหัส / Mosquitto หลัง export มีเฉพาะรหัสใหม่ (รหัสเดิมใช้ไม่ได้ทันที) วิธีย้อน = ยกเลิก + export-mqtt อีกครั้ง (หรือ ตั้งค่าใหม่ผ่าน USB) toast หลังยกเลิกบอกด้วยว่าถ้ายกเลิกไม่ได้แล้วเพราะรหัสใหม่ถูกใช้ไปแล้ว
3. Backlog ตอบหลาย RESULT แล้วไปจบคำสั่งถัดไป -> `gatewaycmd/service.js` จับคู่ RESULT ด้วย key ของ JSON (= ชื่อคำสั่ง, ไม่สนตัวพิมพ์; Backlog รอ key ของคำสั่งสุดท้าย; `{"Command":"Unknown"}` จบคำสั่งเป็น `rejected`) simulator ตอบทุกคำสั่งใน Backlog เหมือน Tasmota จริง เทสต์: Backlog 2 คำสั่งแล้ว TelePeriod ตามมา + คำตอบเก่ามาช้า
4. `db.test.js` เปลี่ยน line ending ทั้งไฟล์ -> คืน line ending เดิมจาก `HEAD~2` แล้วแก้เฉพาะบรรทัดที่ต้องมี 014 (diff เทียบก่อน t14 เหลือ 4 บรรทัด)

**UI (ภาพหน้าจอ)**
1. staff เจอข้อความขัดแย้ง -> `AppLayout.jsx`: หน้า admin-only (staff) = “หน้านี้สำหรับผู้ดูแลระบบเท่านั้น”, viewer = ข้อความเดิม (มีเทสต์)
2. ปุ่มรหัส MQTT ซ้ำซ้อน/ชื่อไม่ตรงกัน -> หน้า list: ปุ่ม “ตั้งค่า” (ไปหน้า gateway) + เมนู “⋯” มี “สร้างรหัสผ่าน MQTT” (ชื่อเดียวทุกแถว) กับ “ลบ gateway”; หน้า detail: ปุ่ม “ส่งรหัสใหม่ให้ gateway” ไม่มี hint ยาวแล้ว; “ตั้งชื่อ” อยู่ที่หน้า detail ที่เดียว (เอาออกจาก list)
3. “ติดตั้ง gateway” กับ “เพิ่ม gateway” แยกไม่ออก -> เปลี่ยนเป็น “เพิ่มแบบตั้งค่าเอง” (+ tooltip) แก้ข้อความ empty state / toast / docs
4. เฟิร์มแวร์แสดงสองแบบ -> `fwLabel()` ใน `lib/gateways.js` แสดง “Tasmota 16.0.0” ทุกที่ (list, detail)
5. ชื่อ gateway ลิงก์ไป list -> `gatewayPath()`: admin ไป `/admin/gateways/:id` (sensor detail, การ์ด Gateway ในหน้าสถานะระบบ, `TargetLink` ของเหตุการณ์) staff ยังไป list (เทสต์ครบ)
6. ชี้ไป `docs/gateway-install.md` ที่ผู้ใช้เปิดไม่ได้ -> เขียนขั้นตอนสั้น ๆ ลงหน้า: “ติดตั้งด้วยมือแทน” (เมื่อเบราว์เซอร์ไม่รองรับ) และส่วนเซนเซอร์ pvvx (Connect → Do Activation → Custom Firmware → format custom → Send Config → จด MAC) พร้อมลิงก์หน้าทางการ
7. audit แสดง `wifiSsid2: ·` -> `formatDetail` ซ่อนค่าว่าง (`''`/null) และใช้ชื่อไทย (Wi-Fi, Wi-Fi สำรอง, MQTT broker, พอร์ต MQTT)
- เพิ่มเอง: ข้อความ `no_device` เดิมพูดถึงปุ่ม “เลือกพอร์ต USB” (ผิดปุ่มในขั้นแฟลช) ปรับให้ใช้ได้ทั้งสองขั้น, ปุ่มสลับโหมดบนมือถือเต็มความกว้าง

**หมายเหตุ:** ระหว่างทำงานมีคนอื่นแก้ `frontend/src/pages/admin/SensorLifecycle.jsx` (ข้อความ `DELETE_HELP`) ในโฟลเดอร์นี้ ไม่ใช่งานของ task นี้ จึงไม่ได้ commit ไว้ให้เจ้าของงานนั้น


## ตรวจซ้ำ (Opus)
- ตรวจครบทุกข้อในรายงาน (ขาด 1, ต้องแก้ 1–4, UI 1–7) แก้จริงทั้งหมด: สถานะการเปลี่ยนรหัส MQTT เก็บใน DB (migration 014 / promote ตอน login) · ยกเลิกหลังใช้รหัสใหม่แล้วไม่ล็อก gateway · จับคู่ RESULT ด้วยชื่อคำสั่ง · line ending ของ db.test.js คืนแล้ว · ข้อความ Mosquitto ตรงความจริง · แฟลชพังมีข้อความไทย
- Opus แก้เอง (`fix(t14-gateway-web-setup): final`): (1) **บั๊ก** ตั้งค่าผ่าน USB พังหลังสร้าง gateway แล้ว (ไม่ได้เลือกพอร์ต / Wi-Fi ผิด) แล้วกดปุ่มอีกครั้งตามที่หน้าบอก → POST topic เดิมซ้ำ = `gateway_exists` ตอนนี้หน้าเลือก gateway ที่เพิ่งสร้างไว้ในฟอร์มให้เลย (มีเทสต์) (2) บันทึกการใช้งานของคำสั่งระยะไกลแสดง `seconds: 60 · ok: true` → “รอบส่งค่า (วินาที): 60 · ผล: สำเร็จ / สาเหตุ: gateway ไม่ตอบ” (มีเทสต์) (3) shots spec: ภาพ install-failed เดิมเป็นข้อความ “ยังไม่ได้เลือกอุปกรณ์” ไม่ใช่ Wi-Fi ผิด (init script ค้าง) แก้แล้ว + เพิ่มหน้า centre / incidents / staff sensors / staff sensor detail
- ภาพใหม่: `G:\ITSC\_runs\shots\t14-gateway-web-setup\recheck\` (1280 + 390, admin + staff) — ตรวจแล้ว: list/⋯ menu, detail + dialog, install ทุกสถานะ, system, audit, sensor detail, centre, incidents, staff forbidden (“สำหรับผู้ดูแลระบบเท่านั้น”)
- เล็กน้อย (ไม่บล็อก): รายละเอียดใน audit บนมือถือตัดกลางคำ (`break-all`, มีมาก่อน t14); key เดิมของงานอื่นยังเป็นภาษาอังกฤษ (closedIncidents, regenerated)
- Checks: lint ✓ · npm test ✓ (554 + 707 + 19) · build ✓ · e2e 67/67 ✓ · shots 4/4 ✓
- **การแฟลชจริง / Web Serial / OTA / pvvx ยังไม่ได้ทดสอบกับ ESP32 จริง — ผู้ใช้ต้องตรวจเองกับฮาร์ดแวร์**
FINAL: OK
