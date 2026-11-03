import { test, expect } from '@playwright/test';
import { storageStateFor } from '../support.js';

const TOOLBAR = 'เครื่องมือแก้ไขผัง';

test.describe('admin', () => {
  test.use({ storageState: storageStateFor('admin') });

  test('admin can toggle 2D/3D and 2D shows 4 AC pins and 3 sensor pins', async ({ page }) => {
    await page.goto('/floorplan');
    const btn2d = page.getByRole('button', { name: '2D', exact: true });
    const btn3d = page.getByRole('button', { name: '3D', exact: true });

    await expect(btn2d).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('ac-pin')).toHaveCount(4);
    await expect(page.getByTestId('sensor-pin')).toHaveCount(3);

    await btn3d.click();
    await expect(btn3d).toHaveAttribute('aria-pressed', 'true');
    await expect(btn2d).toHaveAttribute('aria-pressed', 'false');

    await btn2d.click();
    await expect(btn2d).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('ac-pin')).toHaveCount(4);
    await expect(page.getByTestId('sensor-pin')).toHaveCount(3);
  });

  test('3D view labels every AC unit (AC-1..AC-4), not just the later ones', async ({ page }) => {
    await page.goto('/floorplan');
    await page.getByRole('button', { name: '3D', exact: true }).click();
    await expect(page.locator('canvas')).toBeVisible();
    for (const code of ['AC-1', 'AC-2', 'AC-3', 'AC-4']) {
      await expect(page.getByText(new RegExp(`^${code}\\s`)), `${code} label`).toBeVisible();
    }
  });

  test('3D keeps the 2D orientation: AC-1 is drawn left of AC-4', async ({ page }) => {
    await page.goto('/floorplan');
    await page.getByRole('button', { name: '3D', exact: true }).click();
    const ac1 = page.getByText(/^AC-1\s/);
    const ac4 = page.getByText(/^AC-4\s/);
    await expect(ac1).toBeVisible();
    await expect(ac4).toBeVisible();
    const [b1, b4] = [await ac1.boundingBox(), await ac4.boundingBox()];
    expect(b1.x).toBeLessThan(b4.x);
  });

  test('admin places a sensor in 3D by clicking the floor; GET /api/sensors shows the new coordinates', async ({ page }) => {
    const list = async () => (await (await page.request.get('/api/sensors')).json()).sensors;
    const before = (await list()).find((s) => s.name === 'เซนเซอร์ 1');
    expect(before).toMatchObject({ x_m: 6 });

    await page.goto('/floorplan');
    await page.getByRole('button', { name: '3D', exact: true }).click();
    const canvas = page.locator('canvas');
    await expect(canvas).toBeVisible();
    await expect(page.getByRole('toolbar', { name: TOOLBAR })).toBeVisible();

    await page.getByRole('button', { name: 'วางเซนเซอร์' }).click();
    await expect(page.getByText(/ขั้นที่ 1: เลือกเซนเซอร์/)).toBeVisible();
    await page.getByLabel('เซนเซอร์ที่จะวาง').selectOption(String(before.id));
    await expect(page.getByText('ขั้นที่ 2: คลิกบนพื้นห้องเพื่อวางเซนเซอร์ที่เลือก')).toBeVisible();

    // The oblique camera looks at the middle of the room: the canvas centre is over the floor near x = width/2.
    const box = await canvas.boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height * 0.55;
    await page.mouse.move(x - 20, y);
    await page.mouse.move(x, y);
    await expect(page.getByTestId('pointer-readout')).toBeVisible();
    await page.mouse.click(x, y);

    await expect(page.getByText(/^บันทึกตำแหน่ง เซนเซอร์ 1 แล้ว \(x \d+\.\d\d ม\., y \d+\.\d\d ม\.\)$/)).toBeVisible();
    await expect.poll(async () => (await list()).find((s) => s.id === before.id).x_m).not.toBe(6);
    const after = (await list()).find((s) => s.id === before.id);
    // centre of a 23.88 m room, well away from the old x = 6
    expect(after.x_m).toBeGreaterThan(9);
    expect(after.x_m).toBeLessThan(15);
    expect(after.y_m).toBeGreaterThanOrEqual(0);
    expect(after.y_m).toBeLessThanOrEqual(6.31);
    expect(after).toMatchObject({ room_id: 1, state: 'active' });

    // Esc leaves the tool
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'วางเซนเซอร์' })).toHaveAttribute('aria-pressed', 'false');
  });
});

test.describe('viewer', () => {
  test.use({ storageState: storageStateFor('viewer') });

  test('viewer sees no editing tools in 2D or 3D', async ({ page }) => {
    await page.goto('/floorplan');
    await expect(page.getByTestId('ac-pin')).toHaveCount(4);
    await expect(page.getByRole('toolbar', { name: TOOLBAR })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'วางเซนเซอร์' })).toHaveCount(0);

    await page.getByRole('button', { name: '3D', exact: true }).click();
    await expect(page.locator('canvas')).toBeVisible();
    await expect(page.getByText(/^AC-1\s/)).toBeVisible();
    await expect(page.getByRole('toolbar', { name: TOOLBAR })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'วางเซนเซอร์' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'เลื่อน' })).toHaveCount(0);
  });
});
