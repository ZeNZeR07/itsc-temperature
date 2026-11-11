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

## Sonnet แก้แล้ว
| รายการ | สิ่งที่เปลี่ยน |
|---|---|
| ขาด 1 (3D ป้ายซ้อน desktop) | `Plan3D.jsx` — ซ่อน/ย่อป้ายซ้อนทุกขนาดจอ (ไม่ใช่แค่ compact): ป้ายเต็ม → ป้ายสั้น (`AC-T1`, ค่าเซนเซอร์อย่างเดียว) → ซ่อน; AC มาก่อนเซนเซอร์ · เทสใน `Plan3D.test.jsx` |
| ขาด 2 / ต้องแก้ 3 (2D ป้ายทับกล่อง/หมุด) | `labelLayout.js` `layoutLabels(items, font, width, obstacles)` + `Plan2D.jsx` ใส่กล่องแอร์ วงกลมเซนเซอร์ และรหัสแอร์ติดผนังเป็นสิ่งกีดขวาง (ยกเว้นหมุดของป้ายนั้นเอง); ป้ายแอร์ย้ายไปเหนือกล่องได้ · เทส labelLayout + Plan2D |
| ต้องแก้ 1 (แถบสถานะตัดบนมือถือ) | `FloorplanPage.jsx` แถบเดียว `h-28 justify-start sm:h-11 sm:justify-center`, ซ่อน ESC_HINT บนมือถือ · เทส `FloorplanPage.edit.test.jsx` |
| ต้องแก้ 2 (`!compact`) | ดูขาด 1 |
| ต้องแก้ 4 (แอร์ไม่มีค่า → "ไม่มีข้อมูล") | `acLabel.js` ไม่มีค่าประมาณ = "~ ข้อมูลไม่พอ" เสมอ (ผัง 2D/3D + การ์ด); แก้เทส Plan2D/Plan3D/pinCards |
| ต้องแก้ 5 (`window.confirm` ตอนเปลี่ยนห้อง) | `switchRoom` ใช้ `confirm()` ConfirmDialog พร้อมรายการเปลี่ยนแปลง ("เปลี่ยนห้องโดยไม่บันทึก" / "กลับไปแก้ต่อ") · เทส draft.test |
| ต้องแก้ 6 (ชื่อ input) | aria-label เป็น "เลือกโมเดล 3D" ตรงกับป้ายบนจอ; แก้ unit/E2E ที่อ้างถึง |
| ต้องแก้ 7 (LF→CRLF) | คืน LF ให้ 16 ไฟล์ที่ commit 981b5c2 เปลี่ยนเป็น CRLF (ไฟล์ที่เดิมเป็น CRLF คงเดิม) + `.gitattributes` `* text=auto eol=lf` |
| UI 1 (เหตุผลซ้ำทุกการ์ด) | `PinCardList.jsx` เหตุผลเดียวกันหลายการ์ด → เขียนครั้งเดียวเหนือรายการ (`pin-cards-reason`) · เทส |
| UI 2 (ช่องว่าง ~60px desktop) | รวมบรรทัดผลลัพธ์เข้าแถบสถานะเดียว (desktop 44px บรรทัดเดียว: คำแนะนำ + ข้อความผลลัพธ์ + พิกัด) → 3D เริ่มสูงขึ้น ~80px |
| UI 3 (dialog "1 รายการ" ซ้ำ) | หัวเรื่อง "บันทึก N รายการลงระบบ?" ตัดบรรทัดข้อความออก; อัปเดต E2E ให้ตรง regex |

Checks: lint ✔ · test ✔ (643 + 848 + 25) · build frontend ✔ · E2E 90/90 ✔ · shots 6/6 `G:\ITSC\_runs\shots\g3-floorplan\*.png` (ภาพเก่าของ reviewer อยู่ `before/`; สคริปต์ `g3-floorplan-fix.spec.js`)
ที่ยังไม่ทำ: ในห้องที่ป้าย AC ซ้อนกันจริง (AC-T2/T3 บนตำแหน่งเดียวกันใน 3D) ป้ายที่สองและสามถูกซ่อน (เหลือรายการค่าในการ์ดแอร์บนมือถือ/แผงรายละเอียด) — เป็นพฤติกรรมที่ตั้งใจ

## ตรวจซ้ำ (Opus)
ตรวจ bf0e574 ทีละข้อ (ขาด 1–2, ต้องแก้ 1–7, UI 1–3) + ภาพใหม่ `G:\ITSC\_runs\shots\g3-floorplan\recheck\` (admin/staff × 1280×800/390×844, ภาพก่อนแก้รอบนี้อยู่ `recheck\before-fix\`): ป้าย 3D desktop ไม่ซ้อนแล้ว (`admin-d-04`), 2D ป้ายไม่ทับกล่อง/หมุด (`admin-d-03`), แถบสถานะมือถืออ่านได้ครบ (`admin-m-11`), dialog เปลี่ยนห้อง/บันทึกเป็น ConfirmDialog พร้อมรายการ (`13b`, `14`), ไม่มี native dialog, LF ✔
Opus แก้เอง (5b9b12e "fix(g3-floorplan): final"):
1. `PinPanel.jsx` แผงแก้แอร์ที่เลือก ยังแสดง "ไม่มีข้อมูล" ตอนไม่มีค่าประมาณ (ต่างจากผัง/การ์ด/แผงรายละเอียด) → ใช้ `acEstimateText` = "~ ข้อมูลไม่พอ" + เทส (`admin-d-05-room2-ac-panel`)
2. `Plan2D.jsx` ป้ายใต้กล่องแอร์: วรรณยุกต์ "ไม่" ทับขอบกล่อง → เลื่อนลงให้พ้นขอบ (+เส้นตอนเลือก) และวรรณยุกต์ ทั้งใต้แอร์และใต้หมุดเซนเซอร์ + เทส (`zoom-room2-after.png`)
3. `FloorplanPage.assets.test.jsx` เทส beforeunload พังเป็นครั้งคราวตอนเครื่องโหลดหนัก (ยิงก่อน effect ติดตั้ง guard) → `waitFor`
หมายเหตุ (ไม่บล็อก ของเดิม): ป้าย 3D มือถือย่อชื่อเซนเซอร์ 6 ตัวอักษร ตัดคำไทยกลางคำ ("เซนเซอ ออฟไลน์")
Checks: lint ✔ · test ✔ (643 + 850 + 25, frontend ซ้ำ 2 รอบ) · build ✔ · E2E 90/90 ✔ · shots 6/6
FINAL: OK
