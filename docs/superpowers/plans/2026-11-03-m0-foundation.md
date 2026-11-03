# M0 Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** สร้างรากฐานของระบบ ได้แก่ monorepo, backend core, schema ฐานข้อมูลทั้งหมด, parser ของ payload Tasmota, auth + RBAC + users API, simulator, frontend หน้า login และ infra Docker ให้รันและทดสอบได้ครบด้วย `npm test`

**Architecture:** Modular monolith (spec §2.2) โดย backend เป็น Express 5 process เดียว แต่ละโมดูลอยู่ใน `backend/src/modules/<name>/` และสื่อสารผ่าน event bus ใน `backend/src/core/` ฐานข้อมูลเป็น SQLite (better-sqlite3, WAL) ที่สร้างผ่าน migration ที่มีเลขลำดับ frontend เป็น React/Vite แยก workspace ส่วน simulator ส่ง payload รูปแบบเดียวกับ Tasmota จริง

**Tech Stack:** Node.js 22 (ESM), npm workspaces, Express 5, better-sqlite3, zod, bcrypt, cookie-parser, express-rate-limit, pino, mqtt, aedes (broker ใน test), Vitest, Supertest, React 19, Vite, Tailwind 3, @testing-library/react

**Spec:** `docs/superpowers/specs/2026-11-03-itsc-temperature-monitoring-design.md`

## Global Constraints

- Node.js ≥ 22 ทุก package ใช้ `"type": "module"`
- repo root คือ `G:\ITSC\itsc-temperature` (คำสั่งทั้งหมดในแผนรันจาก root นี้)
- ข้อความบน UI เป็นภาษาไทย ส่วนชื่อโค้ด, API และ commit message เป็นภาษาอังกฤษ
- เกณฑ์อุณหภูมิอยู่ใน `settings` ที่เดียว (`temp_min`=18, `temp_max`=26) ห้าม hardcode 18/26 ในโค้ดอื่น
- รหัสผ่านใช้ bcrypt cost 12 และไม่มี credentials hardcode ในโค้ด
- Session cookie ชื่อ `sid` เป็นแบบ `HttpOnly; SameSite=Lax; Secure` (Secure ปิดได้เฉพาะเมื่อ `COOKIE_SECURE=false` สำหรับ dev) และหมดอายุ 12 ชั่วโมง
- ล็อกบัญชี 15 นาทีหลังใส่รหัสผิดติดกัน 5 ครั้ง
- ห้ามมี endpoint ที่แก้หรือลบ `readings_*`
- ทุก query ที่อ่าน `readings_raw` ต้องมีช่วงเวลาหรือ LIMIT
- เปลี่ยน schema ผ่านไฟล์ `backend/migrations/NNN_name.sql` เท่านั้น
- ทุก request body/query ต้องตรวจด้วย zod
- ไม่ใช้ `dangerouslySetInnerHTML`
- role มีสามค่า `admin` | `staff` | `viewer` (บน UI แสดงเป็น admin / เจ้าหน้าที่ / ผู้เข้าชม)
- ช่วงอุณหภูมิที่ parser รับคือ −10…60 °C
- commit ทุกครั้งที่จบ task และ test ทั้งหมดต้องผ่านก่อน commit

## Review Focus

1. Username ที่มีตัวพิมพ์ใหญ่หรือช่องว่างหัวท้าย (`" Admin "`) ต้อง login ได้เหมือน `admin` → ทดสอบใน Task 5
2. บัญชีที่ถูกล็อกแล้วใส่รหัส**ถูก** ต้องยังถูกปฏิเสธด้วยข้อความเดียวกับรหัสผิด (ไม่บอกว่ามี user นี้หรือไม่) → ทดสอบใน Task 5 และ 6
3. ชื่อภาษาไทยใน `display_name` และใน key ของ payload ต้องเก็บและคืนค่าได้ไม่เพี้ยน (UTF-8) → ทดสอบใน Task 4 และ 6
4. backend restart แล้ว session เดิมต้องยังใช้ได้ (session อยู่ใน DB) → ทดสอบใน Task 6
5. รันครั้งแรกโดยยังไม่มี user ระบบต้องไม่เปิดโล่ง: ทุก endpoint ที่ต้อง login ตอบ 401 และ server log บอกให้รัน `create-admin` → ทดสอบใน Task 7

---

## File Structure

```
itsc-temperature/
├── package.json                    workspaces: backend, frontend, simulator
├── .gitignore  .editorconfig  .env.example  README.md
├── backend/
│   ├── package.json  vitest.config.js
│   ├── migrations/001_init.sql     schema ทั้งหมดตาม spec §4 + seed
│   ├── src/
│   │   ├── server.js               entry: config → db → app.listen
│   │   ├── app.js                  createApp({ db, config, logger })
│   │   ├── core/config.js          loadConfig(env) ด้วย zod
│   │   ├── core/logger.js          createLogger(config)
│   │   ├── core/eventBus.js        createEventBus()
│   │   ├── core/db.js              openDb(path), runMigrations(db, dir)
│   │   ├── core/http.js            validate(schema), errorHandler, requireOrigin
│   │   ├── modules/ingest/parseTasmota.js
│   │   ├── modules/auth/password.js  users.js  sessions.js  service.js  middleware.js  routes.js
│   │   ├── modules/users/routes.js
│   │   ├── modules/settings/repo.js  routes.js
│   │   ├── modules/audit/log.js
│   │   └── cli/createAdmin.js
│   └── test/                        *.test.js เรียงตามโมดูล + test/fixtures/
├── simulator/
│   ├── package.json
│   └── src/payload.js  scenarios.js  index.js   (+ test/)
├── frontend/
│   ├── package.json  vite.config.js  tailwind.config.js  postcss.config.js  index.html
│   └── src/main.jsx  App.jsx  api.js  auth/AuthContext.jsx  pages/LoginPage.jsx  pages/HomePage.jsx  (+ *.test.jsx)
├── infra/
│   ├── docker-compose.yml  backend.Dockerfile
│   ├── mosquitto/mosquitto.conf  mosquitto/acl.example
│   └── nginx/nginx.conf  nginx/gen-dev-cert.sh
└── docs/hardware/tasmota-setup.md
```

---

### Task 1: Monorepo scaffold + backend core (config, logger, event bus)

**Files:**
- Create: `package.json`, `.gitignore`, `.editorconfig`, `.env.example`, `README.md`
- Create: `backend/package.json`, `backend/vitest.config.js`
- Create: `backend/src/core/config.js`, `backend/src/core/logger.js`, `backend/src/core/eventBus.js`
- Test: `backend/test/core/config.test.js`, `backend/test/core/eventBus.test.js`

**Interfaces:**
- Produces:
  - `loadConfig(env: Record<string,string|undefined>): Config` ซึ่ง throw `Error` ที่ message ระบุชื่อตัวแปรที่ผิด
  - `Config = { nodeEnv: 'development'|'production'|'test', port: number, dbPath: string, cookieSecure: boolean, publicBaseUrl: string, logLevel: string }`
  - `createLogger(config): pino.Logger`
  - `createEventBus(): { emit(name: string, payload: object): void, on(name, handler): () => void }` โดย `on` คืนฟังก์ชัน unsubscribe และ handler ที่ throw ต้องไม่ทำให้ handler ตัวอื่นหยุด (log แล้วไปต่อ)

- [ ] **Step 1:** root `package.json` มี `"private": true`, `"workspaces": ["backend","frontend","simulator"]` และ scripts `test` (`npm test --workspaces --if-present`) และ `dev` (`concurrently -n api,web "npm run dev -w backend" "npm run dev -w frontend"` โดยติดตั้ง `concurrently` เป็น devDependency ที่ root) ส่วน `.gitignore` ครอบคลุม `node_modules/`, `data/`, `.env`, `dist/`, `*.sqlite*` และ `infra/nginx/certs/` repo นี้มี git อยู่แล้วหรือยังไม่มี: ถ้ายังไม่มีให้รัน `git init -b main`
- [ ] **Step 2:** `backend/package.json` ใส่ dependencies ตาม Tech Stack (ยกเว้นของ frontend) และ script `test: vitest run`, `dev: node --watch src/server.js`, `start: node src/server.js`, `create-admin: node src/cli/createAdmin.js` แล้วรัน `npm install`
- [ ] **Step 3: เขียน test ที่ fail**
  ```js
  // config.test.js
  test('defaults', () => {
    const c = loadConfig({});
    expect(c).toMatchObject({ nodeEnv: 'development', port: 3001, dbPath: 'data/itsc.sqlite', cookieSecure: true, logLevel: 'info' });
  });
  test('COOKIE_SECURE=false disables secure cookie', () => expect(loadConfig({ COOKIE_SECURE: 'false' }).cookieSecure).toBe(false));
  test('invalid PORT throws naming the variable', () => expect(() => loadConfig({ PORT: 'abc' })).toThrow(/PORT/));
  test('production requires https PUBLIC_BASE_URL', () =>
    expect(() => loadConfig({ NODE_ENV: 'production', PUBLIC_BASE_URL: 'http://x' })).toThrow(/PUBLIC_BASE_URL/));
  // eventBus.test.js
  test('delivers payload and unsubscribes', ...);       // on → emit → handler called with payload; unsubscribe → not called
  test('a throwing handler does not stop others', ...); // handler A throws, handler B still receives
  ```
- [ ] **Step 4:** รัน `npm test -w backend` ต้อง FAIL (ยังไม่มี module)
- [ ] **Step 5:** เขียน `config.js` (zod schema ของ env, default ของ `PUBLIC_BASE_URL` คือ `http://localhost:5173`), `logger.js` (pino, ใช้ `level` จาก config) และ `eventBus.js` (ครอบ `node:events` ด้วย try/catch ต่อ handler)
- [ ] **Step 6:** รัน `npm test -w backend` ต้อง PASS
- [ ] **Step 7:** `.env.example` ใส่ตัวแปรทั้งหมดของ Config พร้อมคำอธิบาย ส่วน `README.md` ใส่วิธีติดตั้งบน Windows (Node 22, `npm install`, `npm test`)
- [ ] **Step 8:** `git add -A && git commit -m "chore: scaffold monorepo and backend core"`

---

### Task 2: Database + migration 001 (schema ทั้งหมด + seed)

**Files:**
- Create: `backend/src/core/db.js`, `backend/migrations/001_init.sql`
- Test: `backend/test/core/db.test.js`

**Interfaces:**
- Produces:
  - `openDb(path: string): Database` สร้างโฟลเดอร์ให้ถ้ายังไม่มี เปิด `journal_mode=WAL` และ `foreign_keys=ON` (`':memory:'` ใช้ได้)
  - `runMigrations(db, dir = <backend>/migrations): string[]` คืนชื่อไฟล์ที่เพิ่งรัน รันแต่ละไฟล์ใน transaction และบันทึกลง `schema_migrations(name TEXT PRIMARY KEY, applied_at INTEGER)`
  - ตารางและคอลัมน์ตาม spec §4.1–4.4 ทุกตาราง ใช้ชื่อตาม spec ตรงตัว และเพิ่มตารางนี้สำหรับคิว Telegram (spec §5.5):
    - `notification_queue(id INTEGER PK, incident_id INTEGER, text TEXT NOT NULL, created_at INTEGER NOT NULL, attempts INTEGER DEFAULT 0, next_attempt_at INTEGER NOT NULL, sent_at INTEGER)`
  - เวลาทุกคอลัมน์เป็น epoch milliseconds แบบ INTEGER
  - `users.role` มี `CHECK(role IN ('admin','staff','viewer'))`
  - `sensors.state` มี `CHECK(state IN ('unassigned','active','disabled'))`
  - `incidents.state` มี `CHECK(state IN ('open','technician_requested','auto_resolved','resolved'))`

- [ ] **Step 1: เขียน test ที่ fail**
  ```js
  test('fresh db has every spec table', () => {
    const db = openDb(':memory:'); runMigrations(db);
    const names = db.prepare("select name from sqlite_master where type='table'").all().map(r => r.name);
    for (const t of ['rooms','ac_units','gateways','sensors','readings_raw','readings_1m','ac_estimates_1m',
      'alert_rules','incidents','incident_events','calibration_sessions','calibration_points',
      'users','sessions','audit_log','settings','notification_queue','schema_migrations']) expect(names).toContain(t);
  });
  test('re-running migrations is a no-op', () => { /* second runMigrations returns [] */ });
  test('seeds settings', () => {
    // settings values are JSON: temp_min=18, temp_max=26, snapshot_interval_s=300, snapshot_max_files=2000, telegram_chat_id=null
  });
  test('seeds Co-Working room and 4 AC units', () => {
    // rooms: name 'ITSC Corner Co-Working', width_m 23.88, depth_m 6.31, height_m 3.2
    // ac_units x_m: [2.985, 8.955, 14.925, 20.895], all y_m 3.155, codes 'AC-1'..'AC-4'
  });
  test('seeds alert_rules for all 7 rule keys with spec defaults', () => {
    // keys: temp_out_of_range, sensor_offline, gateway_offline, low_battery, ac_zone_hotter, ac_baseline_dev, ac_slow_cooldown
    // all enabled=1, repeat_max=0, repeat_interval_min=30
    // params example: ac_zone_hotter = {"delta_c":1.5,"duration_min":30,"clear_delta_c":1.0,"clear_min":10,"min_confidence":0.3}
  });
  test('role check constraint rejects unknown role', () => { /* insert role 'root' throws */ });
  ```
- [ ] **Step 2:** รัน `npm test -w backend -- db` ต้อง FAIL
- [ ] **Step 3:** เขียน `db.js` และ `001_init.sql` โดยมี index ตาม spec §4.2 และ params ของ seed `alert_rules` ตาม spec §5.3 ดังนี้
  - `temp_out_of_range {"consecutive_min":3}`
  - `sensor_offline {"after_s":180}`
  - `gateway_offline {"after_s":180}`
  - `low_battery {"below_pct":20,"clear_pct":25}`
  - `ac_baseline_dev {"delta_c":2.0,"duration_min":30,"baseline_days":7,"window_min":15,"min_days":3,"clear_delta_c":1.0,"clear_min":10,"min_confidence":0.3}`
  - `ac_slow_cooldown {"after_open_min":60,"min_confidence":0.3}`
  - ห้อง Co-Working มี `open_time '08:00'`, `close_time '20:00'`, `open_days '1,2,3,4,5'` (เป็นค่าชั่วคราว ตามคำถามเปิดข้อ 2 ใน spec §13)
- [ ] **Step 4:** รัน `npm test -w backend` ต้อง PASS
- [ ] **Step 5:** `git add -A && git commit -m "feat(db): add migration runner and initial schema"`

---

### Task 3: Settings repo + audit log

**Files:**
- Create: `backend/src/modules/settings/repo.js`, `backend/src/modules/audit/log.js`
- Test: `backend/test/modules/settings.test.js`, `backend/test/modules/audit.test.js`

**Interfaces:**
- Consumes: `openDb`, `runMigrations` (Task 2)
- Produces:
  - `createSettingsRepo(db): { get(key): any, getAll(): Record<string,any>, set(key, value): void, getPublic(): { temp_min: number, temp_max: number } }` โดยเก็บค่าเป็น JSON
  - `createAuditLog(db): { write({ userId: number|null, ip: string|null, action: string, detail?: object }): void, list({ limit: number, before?: number }): AuditRow[] }` ซึ่ง `limit` สูงสุด 500

- [ ] **Step 1: เขียน test ที่ fail**
  - `getPublic()` ต้องได้ `{ temp_min: 18, temp_max: 26 }` บน db ที่ seed แล้ว
  - `set('temp_max', 27)` แล้ว `get('temp_max') === 27`
  - audit: write 3 แถวแล้ว `list({limit:2})` ได้ 2 แถว เรียงจากใหม่ไปเก่า และ `detail` parse กลับเป็น object
  - write 501 แถวแล้ว `list({ limit: 10000 })` ต้องได้ 500 แถว
- [ ] **Step 2:** รัน test ต้อง FAIL
- [ ] **Step 3:** เขียนทั้งสองไฟล์ด้วย prepared statements
- [ ] **Step 4:** รัน test ต้อง PASS
- [ ] **Step 5:** `git add -A && git commit -m "feat: add settings repo and audit log"`

---

### Task 4: Tasmota payload parser (contract ของข้อมูลเข้า)

**Files:**
- Create: `backend/src/modules/ingest/parseTasmota.js`
- Create: `backend/test/fixtures/tasmota-sensor.json` (payload ตัวอย่างจาก spec §3.1 + เซนเซอร์ที่สอง `MI_A4C138EA7953`)
- Test: `backend/test/modules/ingest/parseTasmota.test.js`

**Interfaces:**
- Produces:
  - `parseSensorMessage(topic: string, payloadText: string, receivedAt: number): { gateway: string, readings: Reading[], rejected: { key: string, reason: 'not_number'|'out_of_range'|'no_mac' }[] } | null` คืน `null` เมื่อ topic ไม่ตรง `tele/<gw>/SENSOR` หรือ JSON พัง
  - `Reading = { mac: string /* 12 hex ตัวเล็ก ไม่มี ':' */, gateway: string, ts: number, temp_raw: number, humidity: number|null, battery: number|null, rssi: number|null, label: string /* key เดิมของ payload ตัดให้เหลือ ≤ 64 ตัวอักษร */ }`
  - `parseLwt(topic: string, payloadText: string): { gateway: string, online: boolean } | null` ใช้กับ `tele/<gw>/LWT` ที่ payload เป็น `Online` หรือ `Offline`
  - `TEMP_MIN_VALID = -10`, `TEMP_MAX_VALID = 60`

- [ ] **Step 1: เขียน test ที่ fail**
  ```js
  test('parses fixture into two readings', () => {
    const r = parseSensorMessage('tele/tasmota_DC93AC/SENSOR', fixture, 1000);
    expect(r.gateway).toBe('tasmota_DC93AC');
    expect(r.readings[0]).toEqual({ mac: 'a4c1384167e1', gateway: 'tasmota_DC93AC', ts: 1000, temp_raw: 24.7,
      humidity: 55.1, battery: 88, rssi: -71, label: 'MI_A4C1384167E1' });
  });
  test('normalizes MAC with colons/uppercase', () => { /* "A4:C1:38:41:67:E1" → 'a4c1384167e1' */ });
  test('falls back to MAC from key when mac field missing', () => { /* key MI_A4C1384167E1, no mac → 'a4c1384167e1' */ });
  test('rejects non-numeric and out-of-range temps', () => {
    // Temperature "abc" → rejected not_number; 75 → out_of_range; -10 and 60 accepted
  });
  test('skips non-object keys like Time and TempUnit', ...);
  test('keeps Thai label intact and truncates to 64 chars', () => { /* key 'เซนเซอร์โต๊ะกลาง' with mac field preserved */ });
  test('entry without derivable MAC is rejected with reason no_mac, not thrown', ...);
  test('returns null for wrong topic or invalid JSON', ...);
  test('parseLwt', () => { /* Online → true, Offline → false, other → null */ });
  ```
- [ ] **Step 2:** รัน test ต้อง FAIL
- [ ] **Step 3:** เขียน parser เป็น pure function ไม่มี I/O โดยหา MAC ตามลำดับ `value.mac` → `value.MAC` → regex `/([0-9a-f]{12})$/i` บน key ถ้าไม่พบให้ reject ด้วย reason `'no_mac'`
- [ ] **Step 4:** รัน test ต้อง PASS
- [ ] **Step 5:** `git add -A && git commit -m "feat(ingest): add Tasmota payload parser"`

---

### Task 5: Auth services (password, users, sessions, login + lockout)

**Files:**
- Create: `backend/src/modules/auth/password.js`, `users.js`, `sessions.js`, `service.js`
- Test: `backend/test/modules/auth/*.test.js`

**Interfaces:**
- Consumes: db (Task 2), audit log (Task 3)
- Produces:
  - `hashPassword(plain: string, rounds = 12): Promise<string>` และ `verifyPassword(plain, hash): Promise<boolean>`
  - `createUsersRepo(db, { rounds = 12 } = {})` มีเมธอด:
    - `findByUsername(u)` (normalize ด้วย `trim().toLowerCase()`)
    - `findById(id)`
    - `create({ username, displayName, password, role })` คืน `PublicUser`
    - `update(id, { displayName?, role?, active?, password? })` คืน `PublicUser`
    - `list()` คืน `PublicUser[]`
    - `count()` คืน `number`
  - `PublicUser = { id, username, displayName, role, active }` ห้ามมี `password_hash`
  - `createSessionsRepo(db, { ttlMs = 12*3600*1000 })` มีเมธอด:
    - `create(userId)` คืน `{ id, expiresAt }` โดย id คือ `crypto.randomBytes(32).toString('base64url')`
    - `get(id)` คืน `{ userId, expiresAt } | null` และถ้าหมดอายุให้คืน null พร้อมลบแถวนั้น
    - `destroy(id)`
    - `destroyAllForUser(userId)`
  - `createAuthService({ users, sessions, audit, now = Date.now })` มีเมธอด:
    - `login(username, password, ip)` คืน `{ ok: true, sessionId, user: PublicUser } | { ok: false, error: 'invalid_credentials' }`
    - `logout(sessionId)`
  - ค่าคงที่: `MAX_FAILED = 5`, `LOCK_MS = 15*60*1000`

- [ ] **Step 1: เขียน test ที่ fail** (ใน test ใช้ `rounds: 4` เพื่อให้รันเร็ว)
  - hash แล้ว verify ได้ true และรหัสผิดได้ false
  - `create` แล้ว `list()` ต้องไม่มี key `password_hash` หรือ `passwordHash`
  - username ซ้ำ (`'Admin'` กับ `'admin'`) ต้อง throw
  - `login(' Admin ', pw)` สำเร็จ **(Review Focus 1)**
  - รหัสผิด 5 ครั้งแล้วรหัสถูกครั้งที่ 6 ต้องได้ `{ ok:false, error:'invalid_credentials' }` และหลัง `now` + 15 นาทีต้อง login ได้ **(Review Focus 2)**
  - username ที่ไม่มีอยู่ต้องได้ error เดียวกันทุกตัวอักษร
  - user ที่ `active=0` login ไม่ได้
  - login สำเร็จต้องรีเซ็ต `failed_logins` เป็น 0
  - ทั้งสำเร็จและล้มเหลวต้องเขียน audit (`auth.login_success` / `auth.login_failed`) **ครั้งเดียว**ต่อการเรียก
  - session หมดอายุแล้ว `get` ต้องคืน null
- [ ] **Step 2:** รัน test ต้อง FAIL
- [ ] **Step 3:** เขียนทั้งสี่ไฟล์ และใน `login` เมื่อไม่พบ user ให้เรียก `verifyPassword` กับ dummy hash ด้วยเพื่อให้เวลาตอบใกล้เคียงกัน
- [ ] **Step 4:** รัน test ต้อง PASS
- [ ] **Step 5:** `git add -A && git commit -m "feat(auth): add password, users, sessions and login service"`

---

### Task 6: HTTP app (auth routes, RBAC, users API, settings, health)

**Files:**
- Create: `backend/src/app.js`, `backend/src/core/http.js`, `backend/src/modules/auth/middleware.js`, `backend/src/modules/auth/routes.js`, `backend/src/modules/users/routes.js`, `backend/src/modules/settings/routes.js`
- Test: `backend/test/http/*.test.js` (supertest + db `:memory:`)

**Interfaces:**
- Consumes: Task 1–5
- Produces:
  - `createApp({ db, config, logger, bcryptRounds = 12 }): express.Application` สร้าง repos/services ภายใน และ serve `frontend/dist` เป็น static พร้อม SPA fallback เมื่อ `config.nodeEnv === 'production'` และโฟลเดอร์นั้นมีอยู่
  - `validate({ body?, query?, params? }: zod schemas)` เป็น middleware ที่ตอบ 400 `{ error: 'validation_error', issues }`
  - `requireAuth` แนบ `req.user: PublicUser` หรือตอบ 401 `{ error: 'unauthenticated' }`
  - `requireRole(...roles)` ตอบ 403 `{ error: 'forbidden' }`
  - `requireOrigin(publicBaseUrl)` ใช้กับ POST/PATCH/PUT/DELETE ถ้ามี header `Origin` และไม่ตรงกับ origin ของ `publicBaseUrl` ให้ตอบ 403
  - Routes:

  | Method | Path | สิทธิ์ | Body / Response |
  |---|---|---|---|
  | POST | `/api/auth/login` | public, rate limit 10 ครั้ง/นาที/IP | `{username,password}` → 200 `{user}` + Set-Cookie `sid` หรือ 401 `{error:'invalid_credentials'}` |
  | POST | `/api/auth/logout` | auth | 204 + ล้าง cookie |
  | GET | `/api/auth/me` | auth | `{user}` |
  | GET | `/api/settings/public` | public | `{temp_min,temp_max}` |
  | GET | `/api/users` | admin | `{users: PublicUser[]}` |
  | POST | `/api/users` | admin | `{username(3–32, [a-z0-9._-]), displayName(1–100), password(≥10), role}` → 201 `{user}` |
  | PATCH | `/api/users/:id` | admin | `{displayName?,role?,active?,password?}` → `{user}` โดย admin ห้ามลดสิทธิ์หรือปิดบัญชีตัวเอง (400 `cannot_modify_self`) และเมื่อเปลี่ยนรหัสหรือปิดบัญชีให้เรียก `destroyAllForUser` |
  | GET | `/api/health` | public | `{status:'ok', db:true, uptimeS}` |

  - การเปลี่ยนแปลงผู้ใช้ทุกครั้งเขียน audit `users.create` / `users.update` โดยไม่ใส่รหัสผ่านลงใน detail
  - error ที่ไม่คาดคิดตอบ 500 `{ error: 'internal_error' }` โดยไม่ส่ง stack ออกไป

- [ ] **Step 1: เขียน test ที่ fail**
  - login สำเร็จแล้ว cookie ต้องมี `HttpOnly`, `SameSite=Lax`, `Secure` และ `Max-Age=43200` ส่วนเมื่อ `cookieSecure:false` ต้องไม่มี `Secure`
  - `/api/auth/me` ที่ไม่มี cookie ต้องได้ 401
  - viewer เรียก `GET /api/users` ต้องได้ 403 ส่วน admin ได้ 200 และไม่มี hash ใน response
  - `POST /api/users` ที่ role `'root'` ต้องได้ 400 `validation_error`
  - สร้าง user ที่ `displayName: 'นพคุณ ชมภูไชยเกิด'` แล้ว GET ต้องได้ชื่อตรงทุกตัวอักษร **(Review Focus 3)**
  - admin PATCH ตัวเองเป็น viewer ต้องได้ 400 `cannot_modify_self`
  - เปลี่ยนรหัสผ่าน user แล้ว cookie เดิมของ user นั้นต้องได้ 401
  - POST ที่มี `Origin: https://evil.example` ต้องได้ 403
  - login ผิด 11 ครั้งภายใน 1 นาทีจาก IP เดียว ครั้งที่ 11 ต้องได้ 429
  - **(Review Focus 4)** login ด้วย app instance A แล้วสร้าง app instance B จาก `db` เดียวกัน ใช้ cookie เดิมเรียก `/api/auth/me` บน B ต้องได้ 200
  - บัญชีที่ถูกล็อกต้องได้ 401 body `{error:'invalid_credentials'}` เหมือนรหัสผิด **(Review Focus 2)**
  - `GET /api/settings/public` ต้องได้ `{temp_min:18,temp_max:26}`
- [ ] **Step 2:** รัน test ต้อง FAIL
- [ ] **Step 3:** เขียนไฟล์ทั้งหมด (`app.set('trust proxy', 1)` เพราะอยู่หลัง Nginx และใช้ `express.json({ limit: '100kb' })`)
- [ ] **Step 4:** รัน `npm test -w backend` ต้อง PASS ทั้งหมด
- [ ] **Step 5:** `git add -A && git commit -m "feat(api): add auth, users, settings and health routes with RBAC"`

---

### Task 7: Server entry + create-admin CLI

**Files:**
- Create: `backend/src/server.js`, `backend/src/cli/createAdmin.js`
- Test: `backend/test/cli/createAdmin.test.js`, `backend/test/server.test.js`

**Interfaces:**
- Consumes: `loadConfig`, `openDb`, `runMigrations`, `createApp`, `createUsersRepo`
- Produces:
  - `startServer(env = process.env, { logger } = {}): Promise<{ close(): Promise<void>, port: number }>` ทำงานตามลำดับ: loadConfig → openDb → runMigrations → ถ้า `users.count() === 0` ให้ `logger.warn` ด้วยข้อความที่มีคำว่า `npm run create-admin` → listen
  - `createAdminCli(argv: string[], env, io = { stdout, prompt }): Promise<number>` คืน exit code ใช้แบบ `create-admin --username <u> [--display-name <n>]` และอ่านรหัสจาก env `ADMIN_PASSWORD` หรือ prompt แบบซ่อนตัวอักษร รหัสสั้นกว่า 10 ตัวให้คืน 1 ส่วน username ซ้ำให้คืน 2

- [ ] **Step 1: เขียน test ที่ fail**
  - CLI สร้าง admin จาก `ADMIN_PASSWORD` ได้แล้วคืน 0 และ `users.findByUsername` ต้องได้ role admin
  - รหัส `'short'` ต้องคืน 1
  - username ซ้ำต้องคืน 2
  - **(Review Focus 5)** `startServer({ DB_PATH: <tmp>, PORT: '0', COOKIE_SECURE:'false' }, { logger: spyLogger })` บน db ว่าง: logger ต้องได้ warn ที่มี `create-admin` และ `GET /api/auth/me` ต้องได้ 401 และ `GET /api/users` ต้องได้ 401
- [ ] **Step 2:** รัน test ต้อง FAIL
- [ ] **Step 3:** เขียน `server.js` (export `startServer` และรันเองเมื่อถูกเรียกเป็น main) กับ `createAdmin.js`
- [ ] **Step 4:** รัน test ต้อง PASS แล้วลองด้วยมือ: `npm run create-admin -w backend -- --username admin` → `npm start -w backend` → `curl http://localhost:3001/api/health` ต้องได้ `{"status":"ok",...}`
- [ ] **Step 5:** `git add -A && git commit -m "feat: add server entry and create-admin CLI"`

---

### Task 8: Simulator

**Files:**
- Create: `simulator/package.json`, `simulator/src/payload.js`, `simulator/src/scenarios.js`, `simulator/src/index.js`
- Test: `simulator/test/payload.test.js`, `simulator/test/publish.integration.test.js`

**Interfaces:**
- Consumes: `parseSensorMessage` (Task 4) ผ่าน relative import `../../backend/src/modules/ingest/parseTasmota.js` ใน test เท่านั้น
- Produces:
  - `buildSensorPayload(sensors: { mac: string, label: string, temp: number, humidity: number, battery: number, rssi: number }[], time: Date): string` ซึ่งได้ JSON รูปแบบเดียวกับ fixture ของ Task 4 (`Time` แบบ local ISO ไม่มี Z, key = label, value มี `mac`, `Temperature`, `Humidity`, `Battery`, `RSSI`)
  - `SCENARIOS: Record<'normal'|'ac_fault'|'sensor_offline'|'low_battery', (tMin: number, base: SensorDef[]) => SensorState[]>` โดยแต่ละ scenario ทำงานดังนี้:
    - `normal`: 23–25 °C แกว่งแบบ sine
    - `ac_fault`: เซนเซอร์ index 2 เริ่มที่ 24 °C แล้วร้อนขึ้น 0.1 °C ต่อนาทีจนถึง 29 °C
    - `sensor_offline`: เซนเซอร์ index 1 ถูกตัดออกจาก payload หลังนาทีที่ 2
    - `low_battery`: battery ของ index 0 = 15
  - CLI `node simulator/src/index.js --url mqtt://localhost:1883 --gateway sim_gw --scenario ac_fault --interval 60 [--username --password]` publish `tele/<gw>/SENSOR` ทุก interval และ `tele/<gw>/LWT` = `Online` (retain) ตอนเริ่ม และตั้ง will เป็น `Offline`
  - เซนเซอร์เริ่มต้นมี 3 ตัว: `a4c1384167e1` (`MI_A4C1384167E1`), `a4c138ea7953` (`MI_A4C138EA7953`), `a4c138000003` (`MI_A4C138000003`)

- [ ] **Step 1: เขียน test ที่ fail**
  - `parseSensorMessage('tele/sim_gw/SENSOR', buildSensorPayload(...), t)` ต้องได้ readings ครบ 3 ตัวและค่าตรงกับที่ป้อน
  - `ac_fault` ที่ tMin=0 ต้องได้ index 2 = 24 และที่ tMin=60 ต้อง = 29 (ไม่เกิน)
  - `sensor_offline` ที่ tMin=3 ต้องเหลือ 2 ตัว
  - integration: สร้าง aedes broker บน port 0 แล้ว subscriber ต้องได้ทั้ง LWT `Online` และ SENSOR ที่ parse ได้ภายใน 2 วินาที (ใช้ `--interval 1`)
- [ ] **Step 2:** รัน `npm test -w simulator` ต้อง FAIL
- [ ] **Step 3:** เขียนทั้งสามไฟล์ (index.js รับ args ด้วย `node:util` `parseArgs` และ export `startSimulator(opts): Promise<{ stop(): Promise<void> }>` ให้ test เรียกได้)
- [ ] **Step 4:** รัน test ต้อง PASS
- [ ] **Step 5:** `git add -A && git commit -m "feat(simulator): add Tasmota-compatible sensor simulator"`

---

### Task 9: Frontend scaffold + หน้า login

**Files:**
- Create: `frontend/package.json`, `vite.config.js`, `tailwind.config.js`, `postcss.config.js`, `index.html`
- Create: `frontend/src/main.jsx`, `App.jsx`, `api.js`, `auth/AuthContext.jsx`, `pages/LoginPage.jsx`, `pages/HomePage.jsx`, `index.css`
- Test: `frontend/src/pages/LoginPage.test.jsx`, `frontend/src/App.test.jsx`

**Interfaces:**
- Consumes: routes ของ Task 6
- Produces:
  - `api.js` export `apiFetch(path, { method, body })` ซึ่งใช้ `credentials: 'include'` และ JSON โดยเมื่อได้ status ≥ 400 ให้ throw `ApiError` ที่มี `status` และ `body`
  - `AuthContext` ให้ `{ user, loading, login(username,password), logout() }` และเรียก `GET /api/auth/me` ตอนเริ่ม
  - Vite proxy `/api` และ `/socket.io` ไป `http://localhost:3001`
  - ไม่มี react-router ใน M0: `App` แสดง LoginPage เมื่อ `user == null` และ HomePage เมื่อ login แล้ว
- ข้อความบน UI (ใช้ตรงตามนี้):
  - หัวข้อ `เข้าสู่ระบบ ITSC`
  - หัวข้อรอง `Temperature Monitoring`
  - label `ชื่อผู้ใช้` และ `รหัสผ่าน`
  - ปุ่ม `เข้าสู่ระบบ`
  - ข้อความเมื่อ login ผิด `ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง`
  - ข้อความเมื่อโดน 429 `พยายามเข้าสู่ระบบบ่อยเกินไป กรุณารอสักครู่`
  - HomePage แสดง `สวัสดี, {displayName}` และ `สิทธิ์: {admin|เจ้าหน้าที่|ผู้เข้าชม}` พร้อมปุ่ม `ออกจากระบบ` และป้าย `จัดการผู้ใช้` ที่ render เฉพาะ admin (conditional render ห้ามซ่อนด้วย CSS)

- [ ] **Step 1:** ตั้งค่า Vite + React + Tailwind และ Vitest (jsdom, @testing-library/react, @testing-library/user-event)
- [ ] **Step 2: เขียน test ที่ fail**
  - mock fetch ให้ตอบ 401 แล้ว submit ต้องเห็น `ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง`
  - mock ตอบ 429 ต้องเห็นข้อความ rate limit
  - App ที่ `/api/auth/me` ตอบ viewer ต้องไม่มีข้อความ `จัดการผู้ใช้` ใน DOM ส่วน admin ต้องมี
- [ ] **Step 3:** รัน `npm test -w frontend` ต้อง FAIL
- [ ] **Step 4:** เขียน component ทั้งหมด (ฟอนต์ IBM Plex Sans Thai โหลดจาก Google Fonts ใน `index.html` และไม่มี `dangerouslySetInnerHTML`)
- [ ] **Step 5:** รัน `npm test -w frontend` ต้อง PASS และ `npm run build -w frontend` ต้องสำเร็จ
- [ ] **Step 6:** `git add -A && git commit -m "feat(frontend): add Vite app with login page"`

---

### Task 10: Infra (Docker, Mosquitto, Nginx) + คู่มือฮาร์ดแวร์

**Files:**
- Create: `infra/docker-compose.yml`, `infra/backend.Dockerfile`, `infra/mosquitto/mosquitto.conf`, `infra/mosquitto/acl.example`, `infra/nginx/nginx.conf`, `infra/nginx/gen-dev-cert.sh`
- Create: `docs/hardware/tasmota-setup.md`
- Modify: `README.md` (เพิ่มหัวข้อ Deploy)
- Test: `backend/test/infra.test.js`

**Interfaces:**
- Produces:
  - services: `mosquitto` (eclipse-mosquitto:2, ปิด anonymous, ใช้ password_file + acl_file, ไม่ expose 1883 ออกนอก host ยกเว้นตั้ง `MQTT_PUBLIC_PORT`), `backend` (build จาก `backend.Dockerfile` แบบ multi-stage ที่ build frontend แล้ว copy `dist`, `NODE_ENV=production`, volume `../data:/app/data`, ไม่ expose port), `nginx` (nginx:1.27-alpine, 80 → redirect 443, 443 TLS proxy ไป `backend:3001` รองรับ websocket upgrade ที่ `/socket.io/`, `client_max_body_size 30m` สำหรับไฟล์ .glb ตาม spec §7)
  - `acl.example`: user `backend` read `tele/#`, user ของ gateway write `tele/<gw>/#` เท่านั้น
  - `gen-dev-cert.sh` สร้าง self-signed cert ไว้ที่ `infra/nginx/certs/` (git ignore แล้ว)
  - `tasmota-setup.md` ครอบคลุม: firmware ESP32 ที่มี MI32, `TelePeriod 60`, ตั้ง MQTT host/user, bind key หรือ pvvx/ATC firmware สำหรับ LYWSD03MMC และวิธีตรวจ payload ด้วย `mosquitto_sub`

- [ ] **Step 1: เขียน test ที่ fail** (`infra.test.js` อ่านไฟล์ด้วย `yaml` package)
  - compose มี services ครบ 3 ตัว
  - `backend` ไม่มี `ports`
  - `mosquitto.conf` มี `allow_anonymous false`
  - `nginx.conf` มี `proxy_set_header Upgrade` และ `client_max_body_size 30m`
- [ ] **Step 2:** รัน test ต้อง FAIL
- [ ] **Step 3:** เขียนไฟล์ทั้งหมด
- [ ] **Step 4:** รัน `npm test` ที่ root ต้อง PASS ทุก workspace และถ้าเครื่องมี Docker ให้รัน `docker compose -f infra/docker-compose.yml config` ต้องไม่มี error (ถ้าไม่มี Docker ให้ระบุใน commit message ว่ายังไม่ได้ตรวจด้วย Docker)
- [ ] **Step 5:** `git add -A && git commit -m "feat(infra): add docker-compose, mosquitto, nginx and hardware guide"`

---

## เกณฑ์จบ M0
- `npm test` ที่ root ผ่านทุก workspace
- `npm run create-admin -w backend -- --username admin` แล้ว `npm run dev` (backend + frontend) ต้อง login ผ่านเว็บได้ และเห็นชื่อพร้อมสิทธิ์
- `node simulator/src/index.js --url <broker> --scenario normal` ต้อง publish payload ที่ parser อ่านได้
- `git log` มี commit แยกตาม task ครบ 10 commit
