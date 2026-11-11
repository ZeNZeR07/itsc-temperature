VERDICT: NEEDS_FIXES
# Review g3-floorplan (Opus) — a6f9e94..981b5c2
Part 1 ใช้ได้จริง: เลือกโมเดล = ฉบับร่างในเบราว์เซอร์ ไม่ POST จนกด บันทึก → POST เดียวส่งไฟล์ + alignment (zod ตรวจที่ server, RBAC admin, audit มี align) · ไม่บันทึกแล้ว reload = สภาพเดิม · บันทึกแล้ว reload = โมเดลอยู่ที่ offset อัตโนมัติ (ภาพ `admin-d-22/23/25`) · ConfirmDialog แทน window.confirm ครบ (บันทึก/ยกเลิกทั้งหมด/ลบรูป/ลบโมเดล — ไม่มี native dialog ใน E2E) · การ์ดแอร์มือถือแถวเดียว (P18) ✔

## ขาด
1. P26 "ไม่มีป้ายซ้อนกันใน 3D": ซ่อนป้ายซ้อนใน 3D ยังทำแค่บนมือถือ — desktop ป้ายยังทับกัน (`admin-d-04-room2-3d.png`, `staff-d-04-room2-3d.png`: AC-T1/AC-T2/AC-T3 กองกัน, ป้ายเซนเซอร์ 1 โดนทับเหลือ "เซน")
2. 2D: ป้ายยังทับรหัสแอร์และหมุด — `layoutLabels` เช็กแค่ป้ายกับป้าย (`admin-d-03-room2-2d-full.png`: "Aเซนเซอร์ออฟไลน์ 1 ออฟไลน์2" ทับ AC-T1/AC-T2; วงกลมเซนเซอร์ทับ "~ ข้อมูลไม่พอ" ของ AC-T1/T2; มือถือ `admin-m-03` เหมือนกัน)

## ต้องแก้
1. `frontend/src/pages/FloorplanPage.jsx:565` — แถบสถานะ `h-16 … justify-center overflow-hidden`: บนมือถือคำแนะนำ 3 บรรทัด + ตัวเลขพิกัดเกินความสูง → ถูกตัดทั้งบนและล่าง อ่านไม่ได้ (`admin-m-11-tool-hint.png`) — ให้สูงพอสำหรับ 3–4 บรรทัดบนมือถือ หรือย่อคำแนะนำ/ซ่อน ESC_HINT บนมือถือ, ใช้ `justify-start` ไม่ให้ตัดบรรทัดแรก + เทส
2. `frontend/src/floorplan/Plan3D.jsx:443` — `if (!compact …)` ทำให้ desktop ไม่ซ่อนป้ายซ้อน → เปิดใช้ทุกขนาดจอ (ป้ายแอร์ desktop ยาวกว่า อาจใช้ alt สั้นแบบ 2D) + เทส
3. `frontend/src/floorplan/Plan2D.jsx:179-198` — ใส่กล่องรหัสแอร์ (AC box) และวงกลมเซนเซอร์เป็นสิ่งกีดขวางใน `layoutLabels` ก่อนวางป้าย + เทส
4. `frontend/src/lib/format.js:19` / `acLabel.js` — แอร์ที่ยังไม่มีค่าประมาณ (est null, ไม่มี noDataReason) ยังแสดง "ไม่มีข้อมูล" บนผัง 2D/3D (`admin-d-01-2d.png`, `admin-d-25`) — กฎ CLAUDE.md: แอร์ข้อมูลไม่พอแสดง "~ ข้อมูลไม่พอ"; ใช้ป้ายสั้นเดียวกันทุกกรณีบนผัง
5. `frontend/src/pages/FloorplanPage.jsx:255` — เปลี่ยนห้องตอนมีฉบับร่างยังใช้ `window.confirm(LEAVE_CONFIRM)` → ใช้ `confirm()` (ConfirmDialog) พร้อมรายการเปลี่ยนแปลง ให้ตรง P14
6. `frontend/src/floorplan/RoomAssets.jsx:188` — ป้ายบนจอ "เลือกโมเดล 3D" แต่ aria-label "อัปโหลดโมเดล 3D" → ให้ชื่อตรงกัน (แก้ E2E ตาม)
7. commit 981b5c2 เปลี่ยน line ending LF→CRLF ทั้งไฟล์ ~15 ไฟล์ (เช่น Plan3D.jsx: diff 1006 บรรทัด แก้จริง 2) → คืน LF (+ `.gitattributes` `* text=auto eol=lf`) ให้ diff อ่านได้

## UI (ภาพหน้าจอ)
ตรวจ `/floorplan` 2D/3D (หน้าเดียวที่ใช้ Plan2D/Plan3D/PinCardList/RoomAssets) ห้องปกติ + ห้องแอร์ชิด/เซนเซอร์ออฟไลน์ + รูปผัง 600×400 · admin/staff × 1280×800/390×844 · แผงตั้งค่าเปิด/ปิด, เครื่องมือ+พิกัด, ฟอร์มแอร์, dialog บันทึก/ยกเลิก/ลบรูป/ลบโมเดล, แปลงโมเดล, หลังบันทึก/reload — `G:\ITSC\_runs\shots\g3-floorplan\{admin,staff}-{d,m}-*.png`
1. `admin-m-03-room2-2d-full.png`, `staff-m-04-*` — การ์ดแอร์ทุกใบซ้ำ "ไม่มีเซนเซอร์ใกล้เคียงที่ออนไลน์" (5 ใบ) → เขียนเหตุผลครั้งเดียวเหนือรายการการ์ด
2. `admin-d-22-model-picked.png`, `admin-d-25` — การ์ดแก้ผัง desktop ยังมีช่องว่างเปล่า ~60px (แถบสถานะ h-11 + บรรทัดข้อความ min-h แยกกัน) ทำให้ 3D เริ่มที่ y≈470 บนจอ 800 → รวมบรรทัดผลลัพธ์เข้าไปในแถบสถานะ (P29)
3. dialog บันทึก: ข้อความ "1 รายการ" ซ้ำกับรายการด้านล่าง (`admin-d-14`) → ตัดออก หรือใส่ไว้ในหัวเรื่อง "บันทึก 1 รายการลงระบบ?"

## Opus แก้แล้ว
ไม่มี — check ผ่านทั้งหมด ฟีเจอร์หลักทำงาน (ข้างบนเป็นงานของ Sonnet)

Checks: lint ✔ · test ✔ (643 + 842 + 25) · build frontend ✔ · E2E 90/90 ✔ · shots 6/6 (สคริปต์ `_runs\shots\g3-floorplan\g3-floorplan.spec.js`)
