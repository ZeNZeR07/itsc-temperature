import { test, expect, vi } from 'vitest';
import { failureMessage, saveChanges } from './saveDraft.js';

const changes = [
  { key: 'ac:new-1', kind: 'ac', op: 'create', label: 'เพิ่มแอร์ AC-5', method: 'POST', url: '/api/rooms/1/ac-units', body: { code: 'AC-5', name: 'แอร์ 5', x_m: 1, y_m: 1 } },
  { key: 'sensor:1', kind: 'sensor', op: 'move', label: 'ย้ายเซนเซอร์ โต๊ะกลาง', method: 'PATCH', url: '/api/sensors/1', body: { x_m: 2, y_m: 2 } },
  { key: 'ac:2', kind: 'ac', op: 'disable', label: 'ปิดใช้งานแอร์ AC-2', method: 'DELETE', url: '/api/ac-units/2' },
];

test('sends every change in order and reports them all saved', async () => {
  const request = vi.fn(async () => ({}));
  const r = await saveChanges(changes, request);
  expect(request.mock.calls).toEqual([
    ['/api/rooms/1/ac-units', { method: 'POST', body: changes[0].body }],
    ['/api/sensors/1', { method: 'PATCH', body: { x_m: 2, y_m: 2 } }],
    ['/api/ac-units/2', { method: 'DELETE', body: undefined }],
  ]);
  expect(r).toEqual({ ok: true, saved: changes, failed: null, error: null, remaining: [] });
});

test('stops at the first failure and keeps the failed item and the rest unsaved', async () => {
  const err = Object.assign(new Error('api'), { body: { error: 'out_of_room' } });
  const request = vi.fn(async (url) => {
    if (url === '/api/sensors/1') throw err;
    return {};
  });
  const r = await saveChanges(changes, request);
  expect(request).toHaveBeenCalledTimes(2); // the DELETE after the failure is not sent
  expect(r.ok).toBe(false);
  expect(r.saved).toEqual([changes[0]]);
  expect(r.failed).toBe(changes[1]);
  expect(r.error).toBe(err);
  expect(r.remaining).toEqual([changes[1], changes[2]]);
});

test('the Thai failure message names the failed item, the reason and what is left', () => {
  const err = { body: { error: 'out_of_room' } };
  expect(failureMessage({ saved: [changes[0]], failed: changes[1], error: err, remaining: changes.slice(1) })).toBe(
    'บันทึกไม่สำเร็จที่รายการ “ย้ายเซนเซอร์ โต๊ะกลาง”: พิกัดอยู่นอกขอบเขตห้อง · บันทึกแล้ว 1 รายการ, ยังไม่บันทึก 2 รายการ (ยังอยู่ในฉบับร่าง)',
  );
});

test('a model upload change names its file token so the page can send the bytes with the alignment', async () => {
  const up = { key: 'model:1', kind: 'model', op: 'upload', label: 'อัปโหลดโมเดล 3D m.glb พร้อมตำแหน่ง', method: 'POST', url: '/api/rooms/1/model3d', fileId: 7, fileName: 'm.glb', body: { model3d_scale: 1 } };
  const request = vi.fn(async () => ({}));
  await saveChanges([up], request);
  expect(request.mock.calls).toEqual([['/api/rooms/1/model3d', { method: 'POST', body: { model3d_scale: 1 }, fileId: 7, fileName: 'm.glb' }]]);
});
