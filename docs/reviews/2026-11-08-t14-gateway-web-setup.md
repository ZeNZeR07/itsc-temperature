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
