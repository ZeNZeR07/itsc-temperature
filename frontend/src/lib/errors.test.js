import { describe, test, expect } from 'vitest';
import { errorMessage } from './errors.js';

const err = (error) => ({ body: { error } });

describe('errorMessage', () => {
  test('AC kind errors have Thai messages', () => {
    expect(errorMessage(err('ac_wall_required'))).toBe('แอร์ติดผนังต้องอยู่ชิดผนังห้อง');
    expect(errorMessage(err('invalid_mount_height'))).toBe('ความสูงจากพื้นต้องอยู่ระหว่าง 0.3 ม. ถึงความสูงห้อง');
    expect(errorMessage(err('invalid_facing'))).toBe('ทิศทางลมของแอร์ติดผนังต้องหันเข้าห้อง');
  });
  test('unknown code falls back to the generic message', () => {
    expect(errorMessage(err('zzz'))).toBe('เกิดข้อผิดพลาด กรุณาลองใหม่อีกครั้ง');
  });
});
