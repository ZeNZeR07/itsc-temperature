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

  test('3D AC labels show only an estimate (~ °C / ~ ข้อมูลไม่พอ / ไม่มีข้อมูล), never a % figure', async ({ page }) => {
    await page.goto('/floorplan');
    await page.getByRole('button', { name: '3D', exact: true }).click();
    for (const code of ['AC-1', 'AC-2', 'AC-3', 'AC-4']) {
      const label = page.getByText(new RegExp(`^${code}\\s`));
      await expect(label).toBeVisible();
      const text = await label.innerText();
      // the e2e DB may have no fresh readings yet, so 'ไม่มีข้อมูล' is also valid; a bare temperature or % is not
      expect(text, `${code}: ${text}`).toMatch(new RegExp(`^${code}\\s+(~|ไม่มีข้อมูล)`));
      expect(text, `${code}: ${text}`).not.toMatch(/%/);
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

  test('admin places an AC in 2D and a sensor in 3D, undoes one change, saves; the server has only the AC', async ({ page }) => {
    const api = async (url) => (await page.request.get(url)).json();
    const acsBefore = (await api('/api/rooms/1/ac-units')).acUnits;
    const sensorBefore = (await api('/api/sensors')).sensors.find((s) => s.name === 'เซนเซอร์ 2');
    const dialogs = [];
    page.on('dialog', (d) => {
      dialogs.push(d.message());
      d.accept();
    });

    await page.goto('/floorplan');
    await expect(page.getByTestId('ac-pin')).toHaveCount(acsBefore.length);
    const save = page.getByRole('button', { name: 'บันทึก', exact: true });
    await expect(save).toBeDisabled();

    // 1) 2D: วางแอร์ -> click the plan -> the inline form suggests the next free code -> Enter
    await page.getByRole('button', { name: 'วางแอร์' }).click();
    const plan = page.getByRole('img', { name: /^ผังห้อง/ });
    const pb = await plan.boundingBox();
    await page.mouse.move(pb.x + pb.width * 0.4, pb.y + pb.height * 0.25);
    await page.mouse.click(pb.x + pb.width * 0.4, pb.y + pb.height * 0.25);
    const form = page.getByRole('form', { name: 'เพิ่มแอร์ใหม่' });
    await expect(form.getByLabel('รหัสแอร์')).toHaveValue(`AC-${acsBefore.length + 1}`);
    await expect(form.getByLabel('ชื่อแอร์')).toHaveValue(`แอร์ ${acsBefore.length + 1}`);
    await form.getByLabel('ชื่อแอร์').fill('แอร์ทดสอบ');
    await form.getByLabel('ชื่อแอร์').press('Enter');
    await expect(form).toHaveCount(0);
    await expect(page.getByTestId('ac-pin')).toHaveCount(acsBefore.length + 1);
    await expect(page.locator('[data-testid="ac-pin"][data-draft="true"]')).toHaveCount(1);
    await expect(page.getByText('มีการเปลี่ยนแปลง 1 รายการที่ยังไม่บันทึก')).toBeVisible();

    // 2) 3D: วางเซนเซอร์ -> pick a sensor -> click the floor
    await page.getByRole('button', { name: '3D', exact: true }).click();
    const canvas = page.locator('canvas');
    await expect(canvas).toBeVisible();
    // the draft AC is shown in 3D too, marked as not saved yet
    await expect(page.getByTestId('ac-label-3d').filter({ hasText: `AC-${acsBefore.length + 1}` })).toContainText('ยังไม่บันทึก');
    await page.getByRole('button', { name: 'วางเซนเซอร์' }).click();
    await page.getByLabel('เซนเซอร์ที่จะวาง').selectOption(String(sensorBefore.id));
    const box = await canvas.boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height * 0.55;
    await page.mouse.move(x - 20, y);
    await page.mouse.move(x, y);
    await expect(page.getByTestId('pointer-readout')).toBeVisible();
    await page.mouse.click(x, y);
    await expect(page.getByText('มีการเปลี่ยนแปลง 2 รายการที่ยังไม่บันทึก')).toBeVisible();

    // nothing has reached the server yet
    expect((await api('/api/rooms/1/ac-units')).acUnits).toHaveLength(acsBefore.length);

    // 3) ย้อนกลับ once: the sensor placement is undone, the AC stays
    await page.getByRole('button', { name: 'ย้อนกลับ' }).click();
    await expect(page.getByText('มีการเปลี่ยนแปลง 1 รายการที่ยังไม่บันทึก')).toBeVisible();

    // 4) บันทึก -> confirm with summary -> toast
    await save.click();
    await expect(page.getByTestId('toast')).toContainText('บันทึกการเปลี่ยนแปลงแล้ว: เพิ่มแอร์ 1');
    expect(dialogs.at(-1)).toContain('เพิ่มแอร์ 1');
    expect(dialogs.at(-1)).not.toContain('เซนเซอร์');
    await expect(save).toBeDisabled();

    const acsAfter = (await api('/api/rooms/1/ac-units')).acUnits;
    expect(acsAfter).toHaveLength(acsBefore.length + 1);
    const added = acsAfter.find((a) => !acsBefore.some((b) => b.id === a.id));
    expect(added).toMatchObject({ code: `AC-${acsBefore.length + 1}`, name: 'แอร์ทดสอบ' });
    expect(added.x_m).toBeGreaterThan(23.88 * 0.4 - 0.3);
    expect(added.x_m).toBeLessThan(23.88 * 0.4 + 0.3);
    const sensorAfter = (await api('/api/sensors')).sensors.find((s) => s.id === sensorBefore.id);
    expect(sensorAfter).toMatchObject({ x_m: sensorBefore.x_m, y_m: sensorBefore.y_m });

    // tidy up so the other specs still see the four seeded ACs
    expect((await page.request.delete(`/api/ac-units/${added.id}`)).status()).toBe(204);
  });

  test('3D: clicking an AC opens its panel; exact x typed there is saved', async ({ page }) => {
    page.on('dialog', (d) => d.accept());
    await page.goto('/floorplan');
    await page.getByRole('button', { name: '3D', exact: true }).click();
    await expect(page.locator('canvas')).toBeVisible();
    // the AC-1 label sits just under its cassette; click right above the label onto the unit
    const label = page.getByText(/^AC-1\s/);
    await expect(label).toBeVisible();
    const lb = await label.boundingBox();
    const panel = page.getByRole('complementary', { name: 'รายละเอียดที่เลือก' });
    for (const dy of [-12, -20, -6, -28]) {
      await page.mouse.click(lb.x + lb.width / 2, lb.y + dy);
      if (await panel.count()) break;
    }
    await expect(panel).toContainText('แอร์ AC-1');
    const xInput = panel.getByLabel('x (ม.)');
    await xInput.fill('3.5');
    await xInput.press('Enter');
    await expect(page.getByText('มีการเปลี่ยนแปลง 1 รายการที่ยังไม่บันทึก')).toBeVisible();
    await page.getByRole('button', { name: 'บันทึก', exact: true }).click();
    await expect(page.getByTestId('toast')).toContainText('ย้ายแอร์ 1');
    const ac1 = (await (await page.request.get('/api/rooms/1/ac-units')).json()).acUnits.find((a) => a.code === 'AC-1');
    expect(ac1.x_m).toBe(3.5);
    // put it back
    await page.request.patch(`/api/ac-units/${ac1.id}`, { data: { x_m: 2.985 } });
  });

  test('browser Back with unsaved changes asks first; no keeps the draft, yes leaves without saving', async ({ page }) => {
    const answers = [false, true];
    const dialogs = [];
    page.on('dialog', (d) => {
      dialogs.push(d.message());
      return answers.shift() ? d.accept() : d.dismiss();
    });
    await page.goto('/history');
    await page.getByRole('navigation', { name: 'เมนูหลัก' }).getByRole('link', { name: 'ผังห้อง' }).click();
    await expect(page).toHaveURL(/\/floorplan$/);
    await page.getByTestId('ac-pin').first().click();
    const panel = page.getByRole('complementary', { name: 'รายละเอียดที่เลือก' });
    await panel.getByLabel('x (ม.)').fill('4.5');
    await panel.getByLabel('x (ม.)').press('Enter');
    await expect(page.getByText('มีการเปลี่ยนแปลง 1 รายการที่ยังไม่บันทึก')).toBeVisible();

    await page.evaluate(() => window.history.back());
    await expect.poll(() => dialogs.length).toBe(1);
    expect(dialogs[0]).toContain('ยังไม่บันทึก');
    await expect(page).toHaveURL(/\/floorplan$/);
    await expect(page.getByText('มีการเปลี่ยนแปลง 1 รายการที่ยังไม่บันทึก')).toBeVisible();

    await page.evaluate(() => window.history.back());
    await expect(page).toHaveURL(/\/history$/);
    expect(dialogs).toHaveLength(2);
    const ac1 = (await (await page.request.get('/api/rooms/1/ac-units')).json()).acUnits.find((a) => a.code === 'AC-1');
    expect(ac1.x_m).toBe(2.985);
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

test.describe('viewer AC detail', () => {
  test.use({ storageState: storageStateFor('viewer') });

  test('viewer taps an AC and sees the read-only detail with 7 / 30 day incident counts', async ({ page }) => {
    await page.goto('/floorplan');
    await page.getByTestId('ac-pin').first().click();
    const panel = page.getByRole('complementary', { name: 'รายละเอียดแอร์' });
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId('ac-count-7d')).toBeVisible();
    await expect(panel.getByTestId('ac-count-30d')).toBeVisible();
    await expect(panel.getByTestId('ac-detail-estimate')).toHaveText(/^(~\d+\.\d °C|~ ข้อมูลไม่พอ)$/);
    await expect(panel.locator('input')).toHaveCount(0);
    await page.getByRole('button', { name: 'ปิดรายละเอียด' }).click();
    await expect(panel).toHaveCount(0);
  });
});
