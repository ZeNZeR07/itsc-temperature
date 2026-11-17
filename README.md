# ITSC Temperature Monitoring

Real-time temperature monitoring and alerting for the ITSC Corner service centre.
Design: `docs/superpowers/specs/2026-11-03-itsc-temperature-monitoring-design.md`.
End-user guide (Thai): `docs/user-guide.md`.
Run and usage guide incl. the simulator control panel (Thai): `docs/run-guide.md`.

## Install (Windows)

1. Install Node.js 22 or newer.
2. `npm install`
3. `copy .env.example .env` and adjust (set `COOKIE_SECURE=false` for local http dev).
4. `npm test` runs the tests of every workspace.

## Develop

1. Create the first admin (prompts for the password, or set `ADMIN_PASSWORD`):
   `npm run create-admin -w backend -- --username admin`
2. `npm run dev:all` starts everything needed locally: a dev MQTT broker (1883), backend (3001), frontend (5173) and a simulator publishing 3 sensors every 10 s. Open <http://localhost:5173>.
3. Bind the simulated sensors in the UI: Manage > Devices (see `docs/user-guide.md` section 6.1).
4. Other scenarios: `node simulator/src/index.js --url mqtt://127.0.0.1:1883 --scenario ac_fault --interval 10` (an AC fault that raises one sensor's temperature and opens a `temp_out_of_range` incident).
   A gateway that keeps dropping and reconnecting (to check the flap protection): `node simulator/src/index.js --url mqtt://127.0.0.1:1883 --gateway flappy --flap-ms 1000` (LWT Offline/Online every second).

`npm run dev` alone starts only backend + frontend (use it with a real broker).

## End-to-end tests (Playwright)

```
npx playwright install chromium     # once
npm run e2e                         # or: npx playwright test  (from e2e/)
```

`e2e/global-setup.js` builds the frontend, creates a fresh database in `e2e/.tmp/` with the accounts `e2e_admin` / `e2e_staff` / `e2e_viewer`, binds three simulator sensors to room 1, seeds one open incident, then starts a dev broker (1884), the backend on port 3999 (`NODE_ENV=production`, `COOKIE_SECURE=false`, `PUBLIC_BASE_URL=http://localhost:3999`) and the simulator (`--interval 2`). Set `E2E_SKIP_BUILD=1` to reuse an existing `frontend/dist`, `E2E_VERBOSE=1` to see child process output.

## Deploy

Docker Compose stack: `mosquitto` + `backend` (serves the built frontend) + `nginx` (TLS).

1. Copy `.env.example` to `.env`, set `PUBLIC_BASE_URL` to the public **https** URL and keep `COOKIE_SECURE=true` (compose sets `NODE_ENV`, `PORT`, `DB_PATH`, `DATA_DIR` and `MQTT_URL=mqtt://mosquitto:1883` itself). Put the `backend` MQTT user in `MQTT_USERNAME` / `MQTT_PASSWORD` and the bot token in `TELEGRAM_BOT_TOKEN`.
2. MQTT users: `mosquitto_passwd -c infra/mosquitto/passwd backend` (then add one user per gateway, named after its Tasmota `Topic`), and copy `infra/mosquitto/acl.example` to `infra/mosquitto/acl`. The ACL uses `pattern write tele/%u/#`, so adding a gateway needs only a new user, no ACL edit.
3. TLS: put the ITSC certificate at `infra/nginx/certs/fullchain.pem` and `privkey.pem`. For testing run `sh infra/nginx/gen-dev-cert.sh` (self-signed).
4. `docker compose -f infra/docker-compose.yml up -d --build`
5. Create the first admin: `docker compose -f infra/docker-compose.yml exec -e ADMIN_PASSWORD=... backend node backend/src/cli/createAdmin.js --username admin`

Port 1883 is bound to loopback by default; set `MQTT_PUBLIC_BIND=0.0.0.0` (and optionally `MQTT_PUBLIC_PORT`) so ESP32 gateways can connect. Gateway setup: `docs/hardware/tasmota-setup.md`.
