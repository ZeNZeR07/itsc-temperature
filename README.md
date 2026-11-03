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
