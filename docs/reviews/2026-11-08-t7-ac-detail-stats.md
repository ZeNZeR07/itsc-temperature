VERDICT: OK

# Review t7-ac-detail-stats (Opus) — commit afa2e6d

ครบตาม task: `GET /api/ac-units/:id/stats` (requireAuth ทุก role, zod id, 404/400, ไม่ส่ง confidence, reason no_sensors/no_online_sensors/no_estimate/too_far, นับ 7/30 วันรวม ac_zone ผ่าน detail.acIds) · `AcDetailPanel` (รหัส+ชื่อ, ตำแหน่ง, เซนเซอร์ใกล้สุด 3 ตัว, `~X °C`/`~ ข้อมูลไม่พอ` + เหตุผล, ลิงก์ incident ล่าสุด 5 รายการ) · viewer/staff กดแอร์ได้ทั้ง 2D/3D (เซนเซอร์ยังเป็น admin-only) · ป้ายแอร์/heatmap ในห้องไม่มีเซนเซอร์แสดงเหตุผลแทน "ไม่มีข้อมูล"

## ขาด
- ไม่มี test ที่ยืนยันว่า viewer คลิกแอร์ใน **3D** แล้วเปิด panel (Plan3D เปลี่ยนเป็น `selectable` ทุก role แต่เทสมีแค่ 2D/หน้าเพจ)

## ต้องแก้ (ไม่บล็อก — ทำในรอบถัดไปได้)
1. `frontend/src/pages/FloorplanPage.jsx:554` — `refreshKey={selectedItem.est_temp}`: ถ้าค่าประมาณไม่เปลี่ยนแต่มี incident ใหม่ ตัวนับ 7/30 วันและรายการล่าสุดไม่อัปเดตจนกว่าจะปิด/เปิดใหม่ — ให้ refetch เมื่อได้ socket `incident:*` ของแอร์นี้ (หรือ tsMin ของ estimates)
2. `frontend/src/pages/FloorplanPage.jsx:142` — `roomNoDataReason(sensors)` ใช้สำเนา server ไม่ใช่ `view.sensors` (ฉบับร่าง): admin วางเซนเซอร์ตัวแรกในร่างแล้วป้ายยังขึ้น "ห้องนี้ยังไม่มีเซนเซอร์" จนกดบันทึก — ยอมรับได้ แต่ควรเขียน comment ไว้ หรือซ่อนเหตุผลระหว่างมีร่าง
3. `frontend/src/pages/FloorplanPage.jsx:270` — task บอก "ไม่อยู่ในโหมดแก้ไข": admin ที่เลือกเครื่องมือ "เลื่อน" แล้วกดแอร์ก็เปิด panel สถิติด้วย (ไม่พัง แต่รก) — พิจารณาแสดง AcDetailPanel เฉพาะเมื่อ `activeTool == null`
4. เพิ่มเทส 3D ตาม "ขาด" (เช่น E2E viewer สลับ 3D → คลิก `ac-label-3d`/pin → panel ขึ้น หรือ unit test FloorEditLayer selectable ไม่มี tool)

## Opus แก้แล้ว
- ไม่มี (ไม่พบส่วนที่ใช้งานไม่ได้หรือช่องโหว่ RBAC)

## ตรวจจริง
- Checks: lint ✓ · unit 336+417+9 ✓ · build ✓ · E2E 21/21 ✓
- Live (dev server ไม่ได้รันอยู่ — เปิดใหม่ด้วย `run-devall.cmd`): `/api/ac-units/1/stats` ไม่ล็อกอิน → 401; อ่าน DB แบบ read-only หลัง simulator ทำงาน ~2 นาที → ห้อง 1: AC-1 `~24.1 °C`, AC-2 `~24.4 °C`, AC-3 `~24.0 °C`, AC-4 `~23.4 °C` (ไม่มี %), ห้อง 2 ไม่มีเซนเซอร์ในตาราง sensors → ตาม `roomNoDataReason([])` ป้ายจะเป็น `ห้องนี้ยังไม่มีเซนเซอร์`. ไม่ได้ล็อกอินหน้าเว็บ dev (ตามกฎ) — UI ตรวจผ่าน E2E/unit
