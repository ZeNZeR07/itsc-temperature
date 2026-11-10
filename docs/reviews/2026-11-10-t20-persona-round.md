VERDICT: NEEDS_FIXES

# Review t20-persona-round (Opus) — aebe028..5b6b13c
งานเป็นรายงานล้วน (commit แอปมีแค่ `docs/reviews/2026-11-10-persona-round.md`) · SUMMARY.md ครบ: จัดกลุ่ม A/B/C, ทุกข้อมีบทบาท/หน้า/ภาพ/ไอเดียแก้/ขนาด, top 10 พร้อมเป็น list task, รวมหน้า t21/t22 · ภาพที่อ้างถึงมีอยู่จริงครบ 36/36 (เปิดดู 6 ภาพ) · preview-now = `aebe028`, migration 006–018 ลง `.pv\data` แล้ว
ทดสอบซ้ำ top 5 บน preview เอง (`G:\ITSC\_runs\shots\t20-persona-round\retest.mjs` + ภาพ `p*.png`): **P2 ✔** (ค่า broker = `localhost`) · **P3 ✔** (100.0% ข้อมูล 1%) · **P4 ✔** (เซนเซอร์ 6/7/8 ไม่เคยส่งข้อมูล มีเหตุการณ์ #21–23 เปิดอยู่; P9 เปิดซ้ำหลัง ซ่อมแล้ว ก็เห็นด้วย) · **P5 ✔** (PDF `sensor_offline`, `หายเอง`) · **P1 ✔ บางส่วน** (ไฟล์ขึ้น server ทันที path เปลี่ยนก่อนกดบันทึก)

## ขาด
1. step 1: ไม่ได้บอกว่า `run-preview.cmd` ต้องแก้หรือไม่ และ preview ไม่ได้รันแบบ hidden (`start /min` + หน้าต่าง cmd ของ vite)
2. ข้อจาก tech.md "ไม่มีการมอบหมาย/ปุ่ม รับงาน" ไม่ได้ขึ้นใน SUMMARY (อย่างน้อยใส่ใน C หรือหมายเหตุ "ไอเดียระยะยาว")

## ต้องแก้ (ใน SUMMARY.md — ไม่ใช่โค้ดแอป)
1. `_runs\run-preview.cmd:8` — `MQTT_URL=mqtt://127.0.0.1:1883` ชี้ broker **ตัวจริง** ของ dev; แยกได้เพราะรหัสผิดเท่านั้น (`pv-api.log`: "Bad username or password") — ตั้งเป็นค่าว่าง/พอร์ตอื่น และบันทึกไว้ใน SUMMARY ส่วนวิธี
2. P1 — คำอธิบายไม่แม่น: รีโหลดแล้วค่า "กลับเป็นค่าที่บันทึกไว้ก่อน" (เป็น 0 เฉพาะอัปโหลดครั้งแรก; อัปไฟล์เดิมซ้ำ draft ไม่เปลี่ยน ปุ่มบันทึกเทา) และหน้าแสดง "มีการเปลี่ยนแปลง 1 รายการ…" + มี `useUnsavedGuard.js` (beforeunload) อยู่แล้ว — ระบุแก่นปัญหาให้ชัด: `RoomAssets.jsx:119` POST ไฟล์ก่อนกดบันทึก ผิดกฎ CLAUDE.md §5 → แนะนำ option (ข)
3. P2 — เพิ่มเหตุผลความรุนแรง: Web Serial ใช้ได้แค่ HTTPS/localhost (`capabilities.js:8`) แอดมินจึงมักเปิดผ่าน localhost → ค่าเริ่มต้น `window.location.hostname` (`InstallPage.jsx:167`) = localhost เกือบทุกครั้ง; ไอเดียแก้ต้องให้ server ส่ง IP LAN (`os.networkInterfaces`) ใน `defaults.mqttHost` ไม่ใช่เอาจาก hostname ของเบราว์เซอร์
4. P3 — ระบุว่ามีหมายเหตุสีเหลือง "ข้อมูลไม่ครบ — ได้รับข้อมูลเพียง 1%" อยู่แล้ว (`WeekCard.jsx:25-30`); ปัญหาคือตัวเลขใหญ่ยังเด่น + PDF ไม่มีความครบถ้วนเลย (`pdf.js:46-47`)
5. P4 — ใส่สาเหตุ + ปรับขนาดเป็น S: `evaluators.js:25` `lastTs=null → Infinity` แจ้งทันที ไม่รอ `after_s` และไม่ใช้ `added_at` (t22) → ใช้ `max(lastTs, added_at)`
6. P5 — ใส่ตำแหน่ง `pdf.js:26` (`หายเอง`) และ `pdf.js:57` (`i.type` ดิบ)
7. หลักฐาน: ภาพใน `admin\` เลขนำหน้าซ้ำกันข้ามสคริปต์ (เช่น `01-*` 20+ ไฟล์) และ `log.txt` ถูกเขียนทับทุกสคริปต์ (เหลือแค่ telegram) → log dialog/HTTP ของ P1 หาย; รอบหน้าใส่ชื่อสคริปต์นำหน้าภาพ/log

## UI (ภาพหน้าจอ)
task ไม่แตะ frontend → ไม่ต้องทำ UI CHECK เต็มชุด; ตรวจบน preview แทน: /admin/gateways/install (`p2-install-broker.png`), /floorplan 3D (`p1-after-upload.png`), /incidents (`p4-incidents.png`), / week card (`p3-weekcard.png`, `p3-dashboard.png`) + ภาพ persona `03-reload-3d-aligned`, `01-3d-after-reload-unsaved`, `02-model3d-uploaded`, `06-gw-install-full`, `export-pdf-page1` — ตรงกับ SUMMARY (ไม่มีข้อใหม่นอกจากที่ระบุด้านบน)

## Opus แก้แล้ว
ไม่มี — ไม่มีโค้ดแอปเปลี่ยน ทุก check ผ่าน

Checks: lint ✔ · test ✔ (602 + 765 + 25 ใน 3 workspace) · build frontend ✔ · E2E 82/82 ✔
