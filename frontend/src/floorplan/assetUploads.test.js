import { test, expect, describe, vi } from 'vitest';
import { checkModelFile, checkPlanFile, postRoomFile, uploadErrorMessage } from './assetUploads.js';

const MB = 1024 * 1024;
const file = (name, type, size) => ({ name, type, size });

describe('uploadErrorMessage', () => {
  test('2D plan: server codes become Thai text', () => {
    expect(uploadErrorMessage('plan2d', { body: { error: 'invalid_file_type' } })).toBe('รองรับเฉพาะไฟล์รูป PNG หรือ JPG');
    expect(uploadErrorMessage('plan2d', { body: { error: 'file_too_large' } })).toBe('ไฟล์ใหญ่เกิน 10 MB');
  });
  test('3D model: server codes become Thai text', () => {
    expect(uploadErrorMessage('model3d', { body: { error: 'invalid_file_type' } })).toBe('รองรับเฉพาะไฟล์ .html (three.js) หรือ .glb');
    expect(uploadErrorMessage('model3d', { body: { error: 'file_too_large' } })).toBe('โมเดลใหญ่เกิน 30 MB');
  });
  test('a bare 413 (e.g. from a proxy without JSON) is also "too large"', () => {
    expect(uploadErrorMessage('plan2d', { status: 413 })).toBe('ไฟล์ใหญ่เกิน 10 MB');
    expect(uploadErrorMessage('model3d', { status: 413 })).toBe('โมเดลใหญ่เกิน 30 MB');
  });
  test('other codes use the shared Thai messages; unknown errors get the generic one', () => {
    expect(uploadErrorMessage('plan2d', { body: { error: 'not_found' } })).toBe('ไม่พบข้อมูล');
    expect(uploadErrorMessage('plan2d', new Error('boom'))).toBe('เกิดข้อผิดพลาด กรุณาลองใหม่อีกครั้ง');
  });
  test('a converter error carries its own Thai message', () => {
    expect(uploadErrorMessage('model3d', Object.assign(new Error('x'), { thai: 'แปลงไฟล์ไม่สำเร็จ: ทดสอบ' }))).toBe('แปลงไฟล์ไม่สำเร็จ: ทดสอบ');
  });
});

describe('checkPlanFile (client side, before sending)', () => {
  test('accepts PNG and JPG up to 10 MB', () => {
    expect(checkPlanFile(file('a.png', 'image/png', 1000))).toBeNull();
    expect(checkPlanFile(file('a.JPG', 'image/jpeg', 10 * MB))).toBeNull();
  });
  test('rejects other types with the same text as the server', () => {
    expect(checkPlanFile(file('a.txt', 'text/plain', 10))).toBe('รองรับเฉพาะไฟล์รูป PNG หรือ JPG');
    expect(checkPlanFile(file('a.gif', 'image/gif', 10))).toBe('รองรับเฉพาะไฟล์รูป PNG หรือ JPG');
  });
  test('rejects files over 10 MB', () => {
    expect(checkPlanFile(file('a.png', 'image/png', 10 * MB + 1))).toBe('ไฟล์ใหญ่เกิน 10 MB');
  });
});

describe('checkModelFile', () => {
  test('accepts .glb, .html and .htm by extension', () => {
    expect(checkModelFile(file('m.glb', '', 100))).toBeNull();
    expect(checkModelFile(file('m.html', 'text/html', 100))).toBeNull();
    expect(checkModelFile(file('M.HTM', '', 100))).toBeNull();
  });
  test('rejects other types and files over 30 MB', () => {
    expect(checkModelFile(file('m.txt', 'text/plain', 10))).toBe('รองรับเฉพาะไฟล์ .html (three.js) หรือ .glb');
    expect(checkModelFile(file('m.glb', '', 30 * MB + 1))).toBe('โมเดลใหญ่เกิน 30 MB');
  });
});

describe('postRoomFile', () => {
  test('sends the alignment fields before the file in the same multipart body', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ room: {} }) }));
    vi.stubGlobal('fetch', fetchMock);
    await postRoomFile(1, 'model3d', new Blob(['glTF']), 'm.glb', { scale: 1.5, offset_x: 2 });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/rooms/1/model3d');
    expect([...init.body.keys()]).toEqual(['scale', 'offset_x', 'file']);
    expect(init.body.get('scale')).toBe('1.5');
    vi.unstubAllGlobals();
  });
});
