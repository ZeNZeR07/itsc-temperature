// t9: floor-plan file handling — 2D plan upload/delete, clear Thai upload errors, 3D model from a three.js .html
// (converted in the browser) and the draft alignment fields. No internet needed: the two three@0.128.0 files the
// sample page loads from the CDN are served from e2e/fixtures/vendor.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { storageStateFor } from '../support.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.join(HERE, '..', 'fixtures');
const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function stubCdn(page) {
  const file = (name) => ({ status: 200, contentType: 'application/javascript', body: fs.readFileSync(path.join(FIX, 'vendor', name)) });
  await page.route('https://cdn.jsdelivr.net/npm/three@0.128.0/build/three.min.js', (r) => r.fulfill(file('three-0.128.0.min.js')));
  await page.route('https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/controls/OrbitControls.js', (r) => r.fulfill(file('OrbitControls-0.128.0.js')));
  await page.route('https://fonts.googleapis.com/**', (r) => r.abort());
}

const openSettings = (page, name) => page.locator('summary', { hasText: name }).click();
const saveWithConfirm = async (page) => {
  await page.getByRole('button', { name: 'บันทึก', exact: true }).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg).toContainText('บันทึกการเปลี่ยนแปลงลงระบบ?');
  await dlg.getByRole('button', { name: 'บันทึก', exact: true }).click();
  await expect(dlg).toHaveCount(0);
};

const room = async (page) => (await (await page.request.get('/api/rooms/1')).json()).room;

test.describe('admin', () => {
  test.use({ storageState: storageStateFor('admin') });

  test('upload a PNG as the 2D plan, then delete it (confirm) — the AC/sensor pins stay', async ({ page }) => {
    const browserDialogs = [];
    page.on('dialog', (d) => {
      browserDialogs.push(d.message());
      d.accept();
    });
    await page.goto('/floorplan');
    await expect(page.getByTestId('ac-pin')).toHaveCount(4);
    await expect(page.getByRole('button', { name: 'ลบรูปผัง' })).toHaveCount(0);
    await openSettings(page, 'ตั้งค่ารูปผัง'); // the file panel is folded

    await page.getByLabel('อัปโหลดรูปผัง').setInputFiles({ name: 'plan.png', mimeType: 'image/png', buffer: PNG_1X1 });
    await expect(page.getByText('อัปโหลดรูปผังแล้ว')).toBeVisible();
    expect((await room(page)).plan2d_path).toMatch(/\.png$/);

    await page.getByRole('button', { name: 'ลบรูปผัง' }).click();
    const dlg = page.getByRole('dialog');
    await expect(dlg).toContainText('ลบรูปผังนี้?');
    expect((await room(page)).plan2d_path).toMatch(/\.png$/); // still there while the dialog is open
    await dlg.getByRole('button', { name: 'ลบรูปผัง' }).click();
    await expect(page.getByText('ลบรูปผังแล้ว')).toBeVisible();
    expect(browserDialogs).toEqual([]); // the shared dialog, never window.confirm
    expect((await room(page)).plan2d_path).toBeNull();
    await expect(page.getByRole('button', { name: 'ลบรูปผัง' })).toHaveCount(0);
    await expect(page.getByTestId('ac-pin')).toHaveCount(4);
  });

  test('a .txt as the 2D plan gives a clear Thai error and nothing is stored', async ({ page }) => {
    await page.goto('/floorplan');
    await page.getByLabel('อัปโหลดรูปผัง').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
    await expect(page.getByRole('alert')).toHaveText('รองรับเฉพาะไฟล์รูป PNG หรือ JPG');
    expect((await room(page)).plan2d_path).toBeNull();

    // a file the browser calls a PNG but that is not one: the server answers invalid_file_type -> same Thai text
    await page.getByLabel('อัปโหลดรูปผัง').setInputFiles({ name: 'fake.png', mimeType: 'image/png', buffer: Buffer.from('not a png') });
    await expect(page.getByRole('alert')).toHaveText('รองรับเฉพาะไฟล์รูป PNG หรือ JPG');
    expect((await room(page)).plan2d_path).toBeNull();
  });

  test('a wrong file type as the 3D model gives a clear Thai error', async ({ page }) => {
    await page.goto('/floorplan');
    await page.getByRole('button', { name: '3D', exact: true }).click();
    await page.getByLabel('อัปโหลดโมเดล 3D').setInputFiles({ name: 'model.obj', mimeType: 'text/plain', buffer: Buffer.from('v 0 0 0') });
    await expect(page.getByRole('alert')).toHaveText('รองรับเฉพาะไฟล์ .html (three.js) หรือ .glb');
    // a .glb name with other content: it is only a draft until บันทึก, where the server's magic-byte check says no
    await page.getByLabel('อัปโหลดโมเดล 3D').setInputFiles({ name: 'fake.glb', mimeType: 'model/gltf-binary', buffer: Buffer.from('not a glb at all') });
    await expect(page.getByText('เลือกไฟล์โมเดลแล้ว — กด บันทึก เพื่อใช้โมเดลนี้')).toBeVisible();
    expect((await room(page)).model3d_path).toBeNull();
    await saveWithConfirm(page);
    await expect(page.getByRole('alert')).toContainText('รองรับเฉพาะไฟล์ .html (three.js) หรือ .glb');
    expect((await room(page)).model3d_path).toBeNull();
  });

  // g3-floorplan part 1: a model is a draft until บันทึก — the file and its alignment go up together
  test('3D model: pick the sample .html and do NOT save -> nothing is stored, a reload shows the old state; pick + save -> model at the auto offset', async ({ page }) => {
    test.setTimeout(180_000);
    await stubCdn(page);
    const uploads = [];
    page.on('request', (req) => {
      if (req.method() === 'POST' && req.url().endsWith('/api/rooms/1/model3d')) uploads.push(req.postDataBuffer());
    });

    await page.goto('/floorplan');
    await page.getByRole('button', { name: '3D', exact: true }).click();
    await expect(page.locator('canvas')).toBeVisible();
    // P29: the file / alignment panel is folded away so the 3D view starts higher
    const canvasTop = (await page.locator('canvas').boundingBox()).y;
    await expect(page.getByRole('group', { name: 'ปรับตำแหน่งโมเดล 3D' })).toHaveCount(0);

    await page.getByLabel('อัปโหลดโมเดล 3D').setInputFiles(path.join(FIX, 'itsc-corner-3d.html'));
    await expect(page.getByText('แปลงไฟล์แล้ว — กด บันทึก เพื่อใช้โมเดลนี้')).toBeVisible({ timeout: 90_000 });
    expect(uploads).toHaveLength(0);
    expect((await room(page)).model3d_path).toBeNull();
    await expect(page.getByText('มีการเปลี่ยนแปลง 1 รายการที่ยังไม่บันทึก')).toBeVisible();
    if (process.env.E2E_SHOT) await page.screenshot({ path: process.env.E2E_SHOT });

    // the draft model is shown from the browser's copy: the alignment fields are there and carry the auto offsets
    const group = page.getByRole('group', { name: 'ปรับตำแหน่งโมเดล 3D' });
    await expect(group.getByLabel('ขนาด')).toHaveValue('1');
    const offX = Number(await group.getByLabel('เลื่อน X (ม.)').inputValue());
    const offZ = Number(await group.getByLabel('เลื่อน Y (ม.)').inputValue());
    // the sample (frame included) is about 24.18 x 6.61 m and centred on 0, so the offsets are about half of that
    expect(offX).toBeGreaterThan(11.9);
    expect(offX).toBeLessThan(12.3);
    expect(offZ).toBeGreaterThan(3.1);
    expect(offZ).toBeLessThan(3.5);

    // reload WITHOUT saving: the browser warns, and afterwards the room is exactly as before (no misplaced model)
    page.once('dialog', (d) => d.accept());
    await page.reload();
    await page.getByRole('button', { name: '3D', exact: true }).click();
    await expect(page.locator('canvas')).toBeVisible();
    await expect(page.getByText('ไม่มีการเปลี่ยนแปลงที่ยังไม่บันทึก')).toBeVisible();
    await expect(page.getByRole('group', { name: 'ปรับตำแหน่งโมเดล 3D' })).toHaveCount(0);
    expect(uploads).toHaveLength(0);
    expect((await room(page)).model3d_path).toBeNull();

    // pick again, this time save: ONE multipart request carries the glTF binary and the alignment
    await page.getByLabel('อัปโหลดโมเดล 3D').setInputFiles(path.join(FIX, 'itsc-corner-3d.html'));
    await expect(page.getByText('แปลงไฟล์แล้ว — กด บันทึก เพื่อใช้โมเดลนี้')).toBeVisible({ timeout: 90_000 });
    await saveWithConfirm(page);
    await expect(page.getByTestId('toast')).toContainText('อัปโหลดโมเดล 3D 1');
    expect(uploads).toHaveLength(1);
    const body = uploads[0].toString('latin1');
    expect(body).toContain('filename="itsc-corner-3d.glb"');
    expect(body).toContain('name="offset_x"');
    expect(body).toContain('glTF');
    expect(body).not.toContain('<html');
    expect(body).not.toContain('<script');

    // a reload after saving: the model is at the auto offset (never at 0,0,0)
    await page.reload();
    const saved = await room(page);
    expect(saved.model3d_path).toMatch(/\.glb$/);
    expect(saved.model3d_scale).toBe(1);
    expect(saved.model3d_offset_x).toBeCloseTo(offX, 3);
    expect(saved.model3d_offset_z).toBeCloseTo(offZ, 3);
    expect(saved.model3d_offset_x).toBeGreaterThan(11.9);
    const stored = await page.request.get('/api/rooms/1/model3d');
    expect(stored.status()).toBe(200);
    expect(stored.headers()['content-type']).toBe('model/gltf-binary');
    expect((await stored.body()).subarray(0, 4).toString('latin1')).toBe('glTF');
    await page.getByRole('button', { name: '3D', exact: true }).click();
    await expect(page.locator('canvas')).toBeVisible();
    await expect(page.getByText(/^AC-1\s/)).toBeVisible();
    await expect(page.getByText('ไม่มีการเปลี่ยนแปลงที่ยังไม่บันทึก')).toBeVisible();
    void canvasTop;

    // alignment edits of a SAVED model are a draft like before; the height field exists and "align again" recomputes
    await openSettings(page, 'ตั้งค่าโมเดล');
    const group2 = page.getByRole('group', { name: 'ปรับตำแหน่งโมเดล 3D' });
    await group2.getByLabel('หมุน (องศา)').fill('0');
    await group2.getByLabel('ขนาด').fill('1.5');
    await saveWithConfirm(page);
    await expect(page.getByTestId('toast')).toContainText('ปรับตำแหน่งโมเดล 3D');
    expect(await room(page)).toMatchObject({ model3d_scale: 1.5, model3d_rotation_y: 0 });
    await expect(group2.getByLabel('ยก/ลดความสูง (ม.)')).toBeVisible();
    await group2.getByLabel('หมุน (องศา)').fill('90');
    await group2.getByRole('button', { name: 'จัดให้อยู่มุม 0,0 อีกครั้ง' }).click();
    await expect(page.getByText(/จัดโมเดลให้อยู่มุม 0,0 แล้ว/)).toBeVisible();
    await expect(group2.getByLabel('เลื่อน X (ม.)')).not.toHaveValue(String(offX));
    expect((await room(page)).model3d_rotation_y).toBe(0); // still a draft

    // delete (shared confirm dialog): back to the built-in / automatic scene
    await page.getByRole('button', { name: 'ยกเลิกการแก้ไขทั้งหมด' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'ยกเลิกการแก้ไข', exact: true }).click();
    await page.getByRole('button', { name: 'ลบโมเดล 3D' }).click();
    const dlg = page.getByRole('dialog');
    await expect(dlg).toContainText('ลบโมเดล 3D นี้?');
    expect((await room(page)).model3d_path).toMatch(/\.glb$/);
    await dlg.getByRole('button', { name: 'ลบโมเดล 3D' }).click();
    await expect(page.getByText('ลบโมเดล 3D แล้ว')).toBeVisible();
    expect((await room(page)).model3d_path).toBeNull();
    await expect(page.getByRole('group', { name: 'ปรับตำแหน่งโมเดล 3D' })).toHaveCount(0);
    await expect(page.locator('canvas')).toBeVisible();
  });

  test('an .html without a scene is rejected with the Thai explanation and nothing is stored', async ({ page }) => {
    test.setTimeout(60_000);
    await stubCdn(page);
    await page.goto('/floorplan');
    await page.getByRole('button', { name: '3D', exact: true }).click();
    await page.getByLabel('อัปโหลดโมเดล 3D').setInputFiles({ name: 'empty.html', mimeType: 'text/html', buffer: Buffer.from('<html><body><p>ไม่มี three.js</p></body></html>') });
    await expect(page.getByText('กำลังแปลงโมเดล 3D…')).toBeVisible();
    await expect(page.getByRole('alert')).toContainText('แปลงไฟล์ไม่สำเร็จ: ไม่พบฉาก 3D', { timeout: 30_000 });
    expect((await room(page)).model3d_path).toBeNull();
    await expect(page.locator('iframe')).toHaveCount(0);
  });
});

test.describe('viewer', () => {
  test.use({ storageState: storageStateFor('viewer') });

  test('has no upload or delete controls in 2D or 3D', async ({ page }) => {
    await page.goto('/floorplan');
    await expect(page.getByTestId('ac-pin')).toHaveCount(4);
    await expect(page.getByLabel('อัปโหลดรูปผัง')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'ลบรูปผัง' })).toHaveCount(0);
    await page.getByRole('button', { name: '3D', exact: true }).click();
    await expect(page.locator('canvas')).toBeVisible();
    await expect(page.getByLabel('อัปโหลดโมเดล 3D')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'ลบโมเดล 3D' })).toHaveCount(0);
  });
});
