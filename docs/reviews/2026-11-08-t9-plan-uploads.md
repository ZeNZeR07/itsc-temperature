VERDICT: OK

Review of `2b5e201..d7ca817` (1 commit) against TASK t9-plan-uploads, spec §7 and CLAUDE.md. Reviewer: Opus.

## ขาด
- ไม่มี — ครบทั้ง 6 ข้อ (ลบรูปผัง+ยืนยัน, แปลง error เป็นไทยทั้ง client/server, แปลง .html→.glb ใน iframe sandbox="allow-scripts", ตั้ง offset จาก bounds, ช่องปรับตำแหน่งเป็นฉบับร่าง + undo/reset, ลบโมเดล, unit+E2E ไม่พึ่งเน็ต, user-guide + spec §7)
- RBAC: ปุ่มอยู่ใน block `tools.length > 0 && room` (admin เท่านั้น) + unit test staff/viewer + E2E viewer; server ใช้ `requireRole('admin')` เดิม; server sniff magic bytes `glTF` จึงรับ .html ไม่ได้

## ต้องแก้ (เล็ก ไม่บล็อก)
1. `frontend/src/pages/FloorplanPage.jsx:483` — ระหว่างอัปโหลดรูปผัง / .glb / ลบไฟล์ (`busy === ''`) ข้อความสถานะขึ้น "กำลังบันทึก..." ซึ่งชวนให้คิดว่ากำลังบันทึกฉบับร่าง — ใช้ "กำลังอัปโหลด…" / "กำลังลบ…" (ส่งข้อความผ่าน `setBusy(text)` แทน `''`)
2. `frontend/src/floorplan/RoomAssets.jsx:114` — อัปโหลดโมเดลใหม่ `dropModel` ทิ้งค่าปรับตำแหน่งที่ยังไม่บันทึกของโมเดลเดิมเงียบ ๆ — ถ้า draft มี entry `model:<id>` ให้ confirm ก่อน (หรือบอกใน notice)
3. `frontend/src/floorplan/RoomAssets.jsx:133` + `modelAlign.js:5` — offset คำนวณที่ scale 1 / หมุน 0 และไม่ยกโมเดลให้ min y = 0 (พื้น); โมเดลที่ origin ไม่อยู่ที่พื้นจะลอย/จม และหมุนรอบ origin ของโมเดล (ไม่ใช่มุมห้อง) ทำให้หมุนแล้วหลุดห้อง — อย่างน้อยเขียนใน user-guide ว่าหมุนแล้วต้องปรับเลื่อนใหม่; พิจารณาตั้ง `y` offset/ปุ่ม "จัดมุมให้อยู่ที่ 0,0 อีกครั้ง"
4. `frontend/src/floorplan/RoomAssets.jsx:133` — `onModelFresh` dispatch 2 ครั้ง (dropModel + setModel) = 2 ขั้นใน history; กด ย้อนกลับ ครั้งแรกเหมือนไม่มีอะไรเกิด (ไม่มี entry model ก่อนหน้า) — รวมเป็น action เดียว (`replaceModel`) + unit test
5. `frontend/src/floorplan/htmlToGlb.js:479` — ถ้า scene JSON มี texture ที่เป็น URL ภายนอก GLTFExporter อาจ fail เพราะ canvas tainted → ได้ข้อความ "ส่งออกเป็น .glb ไม่ได้" ซึ่งไม่บอกสาเหตุ — ยอมรับได้ แต่ควรมี test/ข้อความ "ไฟล์ใช้รูปจากภายนอก"

## Opus แก้แล้ว
- ไม่มี (ไม่มีส่วนที่ใช้งานไม่ได้ / ไม่มีช่องโหว่ RBAC/ความปลอดภัย; cookie `sameSite: lax` + iframe ไม่มี allow-same-origin จึงยิง API ด้วย session ไม่ได้)

Checks: lint ✓ · npm test ✓ (336 + 504 + 9 = 849) · build ✓ · E2E ✓ (32 passed, รวม 6 test ของ floorplan-assets — แปลงไฟล์ตัวอย่างจริงผ่าน, ไม่ใช้เน็ต)
