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
