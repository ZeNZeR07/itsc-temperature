import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const BASE_URL = 'http://localhost:3999';
export const STATE_DIR = path.join(HERE, '.tmp', 'state');

// Fixed test-only credentials (the e2e database is recreated on every run).
export const ACCOUNTS = {
  admin: { username: 'e2e_admin', password: process.env.E2E_ADMIN_PASSWORD ?? 'e2e-admin-pass-1', role: 'admin' },
  staff: { username: 'e2e_staff', password: process.env.E2E_STAFF_PASSWORD ?? 'e2e-staff-pass-1', role: 'staff' },
  viewer: { username: 'e2e_viewer', password: process.env.E2E_VIEWER_PASSWORD ?? 'e2e-viewer-pass-1', role: 'viewer' },
};

export const storageStateFor = (role) => path.join(STATE_DIR, `${role}.json`);
export const seededIncidentId = () => JSON.parse(fs.readFileSync(path.join(HERE, '.tmp', 'seed.json'), 'utf8')).incidentId;

const THAI_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];

// Picks a date in the app's Thai date picker (field label -> month + B.E. year selectors -> day button). ymd = 'YYYY-MM-DD' (C.E.).
export async function pickThaiDate(page, label, ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  await page.getByLabel(label, { exact: true }).click();
  const dlg = page.getByRole('dialog', { name: 'เลือกวันที่' });
  await dlg.getByLabel('ปี พ.ศ.', { exact: true }).selectOption(String(y + 543));
  await dlg.getByLabel('เดือน', { exact: true }).selectOption(String(m));
  await dlg.getByRole('button', { name: `${d} ${THAI_MONTHS[m - 1]} ${y + 543}`, exact: true }).click();
}
