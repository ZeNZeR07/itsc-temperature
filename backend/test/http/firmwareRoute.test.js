import { test, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { createFirmwareStore } from '../../src/modules/gatewayfw/store.js';
import { createFirmwareRoutes } from '../../src/modules/gatewaycmd/routes.js';

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

// Real-world setup: DATA_DIR is relative ("data") and may sit under a dot-folder (preview: .pv/data).
test('GET /api/firmware/:name serves a pinned file from a RELATIVE dir under a dot-folder (was 500)', async () => {
  const root = fs.mkdtempSync(path.join(process.cwd(), '.tmp-fwroute-')); // same drive as cwd → a real relative path
  try {
    const dir = path.join(root, '.pv', 'data', 'firmware');
    fs.mkdirSync(dir, { recursive: true });
    const body = Buffer.from('factory-image-bytes');
    fs.writeFileSync(path.join(dir, 'f.factory.bin'), body);
    const pinned = { version: '1', files: { factory: { name: 'f.factory.bin', size: body.length, sha256: sha(body), url: 'x' }, ota: { name: 'f.bin', size: 1, sha256: '0'.repeat(64), url: 'y' } } };
    const store = createFirmwareStore({ dir: path.relative(process.cwd(), dir), pinned });
    const app = express();
    app.use('/api', createFirmwareRoutes({ firmware: store }));
    const res = await request(app).get('/api/firmware/f.factory.bin').buffer(true).parse((r, cb) => { const c = []; r.on('data', (d) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); });
    expect(res.status).toBe(200);
    expect(Buffer.compare(res.body, body)).toBe(0);
    expect((await request(app).get('/api/firmware/nope.bin')).status).toBe(404);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
