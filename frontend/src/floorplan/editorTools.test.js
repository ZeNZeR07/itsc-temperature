import { test, expect, describe } from 'vitest';
import { toolsFor, canEdit, toolHint, ESC_HINT } from './editorTools.js';

describe('toolsFor', () => {
  test.each(['viewer', 'staff', undefined])('%s gets no editing tools in either mode', (role) => {
    expect(toolsFor(role, '2d')).toEqual([]);
    expect(toolsFor(role, '3d')).toEqual([]);
    expect(canEdit(role)).toBe(false);
  });

  test('admin gets the full toolbar in 2D', () => {
    expect(toolsFor('admin', '2d').map(([id]) => id)).toEqual(['place-ac', 'place-sensor', 'move']);
    expect(canEdit('admin')).toBe(true);
  });

  test('admin gets the same three tools in 3D: วางแอร์, วางเซนเซอร์, เลื่อน', () => {
    expect(toolsFor('admin', '3d')).toEqual([
      ['place-ac', 'วางแอร์'],
      ['place-sensor', 'วางเซนเซอร์'],
      ['move', 'เลื่อน'],
    ]);
  });
});

describe('toolHint', () => {
  test('place-sensor asks to pick a sensor first, then to click the floor', () => {
    expect(toolHint('place-sensor', '3d', { hasPick: false })).toBe('ขั้นที่ 1: เลือกเซนเซอร์จากรายการ “เซนเซอร์ที่จะวาง”');
    expect(toolHint('place-sensor', '3d', { hasPick: true })).toBe('ขั้นที่ 2: คลิกบนพื้นห้องเพื่อวางเซนเซอร์ที่เลือก');
    expect(toolHint('place-sensor', '2d', { hasPick: true })).toBe('ขั้นที่ 2: คลิกบนผังเพื่อวางเซนเซอร์ที่เลือก');
  });

  test('place-ac and move have their own steps per mode', () => {
    expect(toolHint('place-ac', '2d')).toBe('คลิกบนผังตรงตำแหน่งแอร์ตัวใหม่ แล้วกรอกรหัสและชื่อ');
    expect(toolHint('place-ac', '3d')).toBe('คลิกบนพื้นห้องใต้ตำแหน่งแอร์ตัวใหม่ แล้วกรอกรหัสและชื่อ');
    expect(toolHint('move', '2d')).toMatch(/ลากแอร์หรือเซนเซอร์/);
    expect(toolHint('move', '3d')).toMatch(/ลากแอร์หรือเซนเซอร์.*หมุนมุมกล้อง/);
  });

  test('hints never say a drag saves by itself (changes stay in the draft until บันทึก)', () => {
    for (const mode of ['2d', '3d']) {
      for (const tool of ['place-ac', 'place-sensor', 'move']) {
        expect(toolHint(tool, mode, { hasPick: true })).not.toMatch(/เพื่อบันทึก/);
      }
    }
  });

  test('no tool -> no hint; Esc hint is Thai', () => {
    expect(toolHint(null, '2d')).toBeNull();
    expect(ESC_HINT).toBe('กด Esc หรือปุ่ม ยกเลิก เพื่อออกจากเครื่องมือ');
  });
});
