// Which floor-plan editing tools a user gets, and the step hint shown for each one.
// Only admins edit (spec §8). 2D and 3D offer the same tools; every change goes into the draft and is only
// written to the server with "บันทึก".

const ALL_TOOLS = {
  'place-ac': 'วางแอร์',
  'place-sensor': 'วางเซนเซอร์',
  move: 'เลื่อน',
};
const BY_MODE = {
  '2d': ['place-ac', 'place-sensor', 'move'],
  '3d': ['place-ac', 'place-sensor', 'move'],
};

export const canEdit = (role) => role === 'admin';

export function toolsFor(role, mode) {
  if (!canEdit(role)) return [];
  return (BY_MODE[mode] ?? []).map((id) => [id, ALL_TOOLS[id]]);
}

export const ESC_HINT = 'กด Esc หรือปุ่ม ยกเลิก เพื่อออกจากเครื่องมือ';

export function toolHint(tool, mode, { hasPick = false } = {}) {
  const surface = mode === '3d' ? 'พื้นห้อง' : 'ผัง';
  if (tool === 'place-sensor') {
    return hasPick ? `ขั้นที่ 2: คลิกบน${surface}เพื่อวางเซนเซอร์ที่เลือก` : 'ขั้นที่ 1: เลือกเซนเซอร์จากรายการ “เซนเซอร์ที่จะวาง”';
  }
  if (tool === 'place-ac') {
    return mode === '3d'
      ? 'คลิกบนพื้นห้องใต้ตำแหน่งแอร์ตัวใหม่ แล้วกรอกรหัสและชื่อ'
      : 'คลิกบนผังตรงตำแหน่งแอร์ตัวใหม่ แล้วกรอกรหัสและชื่อ';
  }
  if (tool === 'move') {
    return mode === '3d'
      ? 'ลากแอร์หรือเซนเซอร์ไปยังตำแหน่งใหม่ (ลากพื้นที่ว่างเพื่อหมุนมุมกล้อง) · คลิกที่หมุดเพื่อแก้ตัวเลข'
      : 'ลากแอร์หรือเซนเซอร์ไปยังตำแหน่งใหม่ · คลิกที่หมุดเพื่อแก้ตัวเลข';
  }
  return null;
}
