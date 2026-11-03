import { test, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const infra = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../infra');
const read = (p) => fs.readFileSync(path.join(infra, p), 'utf8');
const compose = () => YAML.parse(read('docker-compose.yml'));

test('compose has mosquitto, backend and nginx', () => {
  expect(Object.keys(compose().services).sort()).toEqual(['backend', 'mosquitto', 'nginx']);
});

test('backend does not publish any port and runs in production mode', () => {
  const be = compose().services.backend;
  expect(be.ports).toBeUndefined();
  const env = Array.isArray(be.environment) ? be.environment : Object.entries(be.environment).map(([k, v]) => `${k}=${v}`);
  expect(env).toContain('NODE_ENV=production');
  expect(be.volumes).toContain('../data:/app/data');
});

test('mosquitto 1883 is only published when MQTT_PUBLIC_PORT is set', () => {
  const m = compose().services.mosquitto;
  expect(m.image).toBe('eclipse-mosquitto:2');
  for (const p of m.ports ?? []) expect(String(p)).toContain('MQTT_PUBLIC_PORT');
});

test('mosquitto.conf disables anonymous and uses password + acl files', () => {
  const conf = read('mosquitto/mosquitto.conf');
  expect(conf).toMatch(/^allow_anonymous false$/m);
  expect(conf).toMatch(/^password_file /m);
  expect(conf).toMatch(/^acl_file /m);
});

test('acl.example restricts gateways to their own tele topics and backend to read', () => {
  const acl = read('mosquitto/acl.example');
  expect(acl).toMatch(/user backend\s+topic read tele\/#/);
  expect(acl).toContain('pattern write tele/%u/#');
  expect(acl).toContain('pattern read cmnd/%u/#');
  expect(acl).not.toContain('<gw>');
});

test('compose backend reaches mosquitto over the compose network and stores data in DATA_DIR', () => {
  const be = compose().services.backend;
  const env = Array.isArray(be.environment) ? be.environment : Object.entries(be.environment).map(([k, v]) => `${k}=${v}`);
  expect(env).toContain('MQTT_URL=mqtt://mosquitto:1883');
  expect(env).toContain('DATA_DIR=data');
});

test('nginx.conf proxies websockets, redirects http and allows 30m bodies', () => {
  const conf = read('nginx/nginx.conf');
  expect(conf).toContain('proxy_set_header Upgrade');
  expect(conf).toContain('client_max_body_size 30m');
  expect(conf).toContain('location /socket.io/');
  expect(conf).toMatch(/return 301 https:\/\//);
  expect(conf).toContain('proxy_pass http://backend:3001');
});

test('dockerfile is multi-stage and builds the frontend', () => {
  const df = fs.readFileSync(path.join(infra, 'backend.Dockerfile'), 'utf8');
  expect((df.match(/^FROM /gm) ?? []).length).toBeGreaterThanOrEqual(2);
  expect(df).toContain('npm run build -w frontend');
  expect(df).toContain('frontend/dist');
});

test('hardware guide mentions the key setup items', () => {
  const md = fs.readFileSync(path.resolve(infra, '../docs/hardware/tasmota-setup.md'), 'utf8');
  for (const s of ['TelePeriod 60', 'MI32', 'bind key', 'pvvx', 'mosquitto_sub']) expect(md).toContain(s);
});
