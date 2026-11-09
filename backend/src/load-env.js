// Preloaded by `npm run dev` / `npm start` (node --import ./src/load-env.js) and the dev broker/simulator: reads the repo-root .env (gitignored)
// and sets only the variables that are not already set, so values from the shell / run-devall.cmd still win.
// Not used by tests or E2E, which start server.js directly with their own env.
// (node --env-file together with --watch restarted the server in a loop on Windows, hence this small loader.)
import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';

// <repo>/backend/src/load-env.js -> <repo>/.env, whatever the cwd is (backend/ for the API, the repo root for the dev broker/simulator)
const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '.env');
if (fs.existsSync(file)) {
  const vars = parseEnv(fs.readFileSync(file, 'utf8'));
  for (const [k, v] of Object.entries(vars)) if (process.env[k] === undefined) process.env[k] = v;
}
