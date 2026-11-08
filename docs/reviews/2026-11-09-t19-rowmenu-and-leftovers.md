VERDICT: NEEDS_FIXES

Review of `54e2595..f0991d0` (1 commit) against TASK t19-rowmenu-and-leftovers, spec and CLAUDE.md. Reviewer: Opus.

## ขาด
- spec §7 (`docs/superpowers/specs/2026-11-03-itsc-temperature-monitoring-design.md:246`) ยังพูดถึงแค่ `model3d_scale/_rotation_y/_offset_x/_offset_z` — เพิ่ม `model3d_offset_y` (ยก/ลด), การวาง min y บนพื้น, ปุ่ม "จัดให้อยู่มุม 0,0 อีกครั้ง", confirm ก่อนอัปโหลดทับ, ข้อความรูปจากภายนอก
- ข้อ 2 "offset เป็นไทย" ทำแค่แท็บข้อมูลเซนเซอร์ — หน้าเดียวกันยังมี `offset` อังกฤษ: `SensorDetailPage.jsx:250` (หัวคอลัมน์ประวัติสอบเทียบ) และ `:188` (คำอธิบายแท็บข้อมูลดิบ) → ใช้ "ค่าชดเชย (offset)" ครั้งแรก / "ค่าชดเชย" ที่เหลือ

## ต้องแก้
1. `frontend/src/pages/admin/SensorLifecycle.jsx:15` — DELETE_HELP เปลี่ยนเป็น "ลบเซนเซอร์, เปลี่ยนตัวใหม่ หรือใส่ MAC ผิด — …" ซ้ำกับหัวข้อ "ลบเซนเซอร์" และอ่านไม่เป็นประโยค (task สั่งแค่เปลี่ยนหัวข้อ, คำอธิบายให้คงไว้) → คืนเป็น "ใช้เมื่อทิ้งไปแล้ว เปลี่ยนตัวใหม่ หรือใส่ MAC ผิด — เอาออกจากศูนย์ ผัง และทุกรายการ" (+ อัปเดต test ที่อ้าง DELETE_HELP)
2. `frontend/src/pages/FloorplanPage.jsx:485` — `hasUnsavedModel` เป็นจริงทันทีหลังอัปโหลด (ค่าเลื่อนอัตโนมัติเป็นฉบับร่าง) → อัปโหลดซ้ำทันทีจะถาม "โมเดลเดิมมีการปรับตำแหน่งที่ยังไม่บันทึก" ทั้งที่ผู้ใช้ไม่ได้ปรับอะไร — ถามเฉพาะเมื่อ entry ต่างจากค่าที่ระบบตั้งให้ หรือปรับข้อความเป็น "ตำแหน่งโมเดลเดิมยังไม่บันทึก — …"
3. `docs/user-guide.md:194-195` — บรรทัดใหม่ "หลังอัปโหลดโมเดลใหม่ ระบบวางมุมโมเดลที่ 0,0 …" ซ้ำกับบรรทัดเดิมถัดไป "หลังอัปโหลด ระบบตั้งค่าเลื่อนให้มุมซ้าย-บน…" → รวมเป็นย่อหน้าเดียว
4. commit แปลง CRLF→LF ทั้งไฟล์ (`repo.js`, `routes.js`, `FloorplanPage.jsx`, `Plan3D.jsx`, `SensorDetailPage.jsx`, `user-guide.md`, `db.test.js`, `floorplan.test.js`, e2e 2 ไฟล์) → diff 3,700 บรรทัดสำหรับเนื้อหาจริง ~860 บรรทัด, blame หาย — ครั้งหน้าอย่าเปลี่ยน line ending ของไฟล์ที่แก้ (หรือเพิ่ม `.gitattributes` เป็น commit แยก)

## UI (ภาพหน้าจอ)
หน้าที่ตรวจ (admin+staff, 1280 และ 390, `G:\ITSC\_runs\shots\t19-rowmenu-and-leftovers`): dashboard, floorplan 2D/3D (+อัปโหลด, หมุน 90° + จัดมุมใหม่), /admin/sensors, /admin/rooms, /admin/rooms/1 (แอร์+เซนเซอร์), sensor detail 1 และ 2, gateway list+detail, users, history; เมนู ⋯ แถวแรก/สุดท้ายทุกตาราง + แถวสุดท้ายชิดขอบจอ (`rv-*-flip-*.png`): เปิดขึ้นบนเมื่อที่ไม่พอ, ไม่มี scrollbar ในตาราง (scrollHeight == clientHeight ทุกหน้า), หัวตารางไม่หาย, เมนูอยู่ในจอครบ, hover ชัด — ผ่าน
1. `admin-sensor-detail-1280.png` / `admin-sensor-detail-danger-390.png` — กรอบแดง "ลบเซนเซอร์" คำอธิบายขึ้นต้นด้วย "ลบเซนเซอร์," ซ้ำหัวข้อ และไม่บอกว่ากู้คืนไม่ได้ (กรอบ "ลบศูนย์" ใน `admin-centre-danger-1280.png` บอก "ลบแล้วกู้คืนไม่ได้") → แก้ตามข้อ 1 และเติม "ลบแล้วกู้คืนไม่ได้" ให้เหมือนกัน

## Opus แก้แล้ว
- ไม่มี (ไม่มีส่วนที่ใช้งานไม่ได้: RowMenu portal/flip/ปิดเมื่อ scroll/Escape/คลิกนอก/คีย์ลูกศรทำงานจริงทั้ง 5 ตาราง; replaceModel = 1 undo; offset คำนวณตาม scale/หมุนถูกต้อง (ตรวจสูตร R_y·S·p + offset); RBAC เดิม `requireRole('admin')` + zod `model3d_offset_y` ±1000; ไม่มี "โซนอันตราย" เหลือใน UI)

Checks: lint ✓ · npm test ✓ (554 + 739 + 19 = 1312) · build ✓ · E2E ✓ (79 passed) · screenshot specs 8/8 ✓

## Sonnet แก้แล้ว
- ขาด/spec §7 → เพิ่ม `model3d_offset_y`, min y บนพื้น, ปุ่ม "จัดให้อยู่มุม 0,0 อีกครั้ง", confirm ก่อนอัปโหลดทับ, undo 1 ขั้น, ข้อความรูปจากภายนอก
- ขาด/offset อังกฤษ → `SensorDetailPage` หัวคอลัมน์ประวัติสอบเทียบ = "ค่าชดเชย", คำอธิบายแท็บข้อมูลดิบใช้ "ค่าชดเชย" ("ค่าชดเชย (offset)" อยู่ครั้งแรกที่แท็บข้อมูลเซนเซอร์)
- ข้อ 1 + UI 1 → `DELETE_HELP` = "ใช้เมื่อทิ้งไปแล้ว เปลี่ยนตัวใหม่ หรือใส่ MAC ผิด — เอาออกจากศูนย์ ผัง และทุกรายการ ลบแล้วกู้คืนไม่ได้" (ตรวจภาพ 1280/390 แล้ว)
- ข้อ 2 → `FloorplanPage.modelEdited()` เทียบ entry กับค่าที่ระบบวางให้หลังอัปโหลด (ref `autoModel`) ถามเฉพาะเมื่อผู้ใช้ปรับเอง + test "uploading twice in a row asks nothing"
- ข้อ 3 → user-guide รวมย่อหน้าซ้ำ, ข้อความค่าขนาดเป็น bullet
- ข้อ 4 → ไม่ได้เปลี่ยน line ending (ไฟล์ที่แก้เป็น LF อยู่แล้วใน HEAD); ประวัติเดิมแก้ไม่ได้ ไม่ได้เพิ่ม `.gitattributes`

Checks: lint ✓ · npm test ✓ (554 + 740 + 19) · build ✓ · E2E ✓ (79 passed) · ภาพ `G:\ITSC\_runs\shots\t19-rowmenu-and-leftovers` สร้างใหม่ 4/4

## ตรวจซ้ำ (Opus)
- ขาด/spec §7: เพิ่ม `model3d_offset_y`, min y บนพื้น, ปุ่มจัดมุมใหม่, confirm, 1 undo, ข้อความรูปภายนอก แล้ว ✓ · offset อังกฤษใน SensorDetailPage เหลือแค่ "ค่าชดเชย (offset)" ที่ป้ายแรก ✓
- ข้อ 1: `DELETE_HELP` กลับเป็นประโยคเดิม + "ลบแล้วกู้คืนไม่ได้" ตรงกับ "ลบศูนย์" (ภาพ `admin-sensor-detail-danger-1280/390.png`, `admin-centre-danger-390.png`) ✓
- ข้อ 2: `modelEdited()` เทียบกับค่าที่ระบบวางให้ (ref `autoModel`) + test อัปโหลดซ้ำไม่ถาม; ภาพ/ข้อความ confirm ขึ้นเฉพาะหลังหมุน 90° + จัดมุมใหม่ (`admin-replace-confirm-text-*.txt`) ✓
- ข้อ 3: user-guide รวมเป็นย่อหน้าเดียว ✓ · ข้อ 4: commit แก้รอบนี้ไม่เปลี่ยน line ending (diff 29+/7-) ✓ ประวัติเดิมยอมรับ
- เมนู ⋯ แถวแรก/สุดท้าย ทุกตาราง admin+staff 1280/390 (ภาพใหม่): แถวสุดท้ายเปิดขึ้นบน, ไม่มี scrollbar ในตาราง, หัวตารางอยู่ครบ, เมนูอยู่ในจอ ✓
- ไม่มี "โซนอันตราย" ใน UI ✓ (มีเฉพาะ test ที่ยืนยันว่าไม่มี)
- Checks: lint ✓ · npm test ✓ (554 + 740 + 19 = 1313) · build ✓ · E2E ✓ (79 passed) · screenshot spec t19 4/4 ✓
FINAL: OK
