# ITSC Temperature Monitoring

Real-time temperature monitoring and alerting for the ITSC Corner service centre.
Design: `docs/superpowers/specs/2026-11-03-itsc-temperature-monitoring-design.md`.

## Install (Windows)

1. Install Node.js 22 or newer.
2. `npm install`
3. `copy .env.example .env` and adjust (set `COOKIE_SECURE=false` for local http dev).
4. `npm test` runs the tests of every workspace.

## Develop

- `npm run create-admin -w backend -- --username admin`
- `npm run dev` starts backend (3001) and frontend (5173).
- `node simulator/src/index.js --url mqtt://localhost:1883 --scenario normal` publishes Tasmota-style test data.

## Deploy

Docker Compose stack: `mosquitto` + `backend` (serves the built frontend) + `nginx` (TLS).

1. Copy `.env.example` to `.env`, set `PUBLIC_BASE_URL` to the public **https** URL and keep `COOKIE_SECURE=true` (compose sets `NODE_ENV`, `PORT` and `DB_PATH` itself).
2. MQTT users: `mosquitto_passwd -c infra/mosquitto/passwd backend` (then add one user per gateway), and copy `infra/mosquitto/acl.example` to `infra/mosquitto/acl` (one block per gateway).
3. TLS: put the ITSC certificate at `infra/nginx/certs/fullchain.pem` and `privkey.pem`. For testing run `sh infra/nginx/gen-dev-cert.sh` (self-signed).
4. `docker compose -f infra/docker-compose.yml up -d --build`
5. Create the first admin: `docker compose -f infra/docker-compose.yml exec -e ADMIN_PASSWORD=... backend node backend/src/cli/createAdmin.js --username admin`

Port 1883 is bound to loopback by default; set `MQTT_PUBLIC_BIND=0.0.0.0` (and optionally `MQTT_PUBLIC_PORT`) so ESP32 gateways can connect. Gateway setup: `docs/hardware/tasmota-setup.md`.
