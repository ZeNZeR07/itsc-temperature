import { parseArgs } from 'node:util';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import { loadConfig } from '../core/config.js';
import { openDb, runMigrations } from '../core/db.js';
import { createUsersRepo } from '../modules/auth/users.js';
import { createAuditLog } from '../modules/audit/log.js';

const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;

function hiddenPrompt(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => {
      if (s.includes(question)) process.stdout.write(s);
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

export async function createAdminCli(argv, env = process.env, io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const prompt = io.prompt ?? ((q, opts) => (opts?.hidden ? hiddenPrompt(q) : Promise.reject(new Error('not supported'))));

  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: { username: { type: 'string' }, 'display-name': { type: 'string' } },
      strict: true,
    }));
  } catch (err) {
    stdout.write(`${err.message}\nUsage: create-admin --username <u> [--display-name <n>]\n`);
    return 1;
  }

  const username = values.username?.trim().toLowerCase();
  if (!username || !USERNAME_RE.test(username)) {
    stdout.write('--username is required (3-32 chars of a-z 0-9 . _ -)\n');
    return 1;
  }

  const password = env.ADMIN_PASSWORD ?? (await prompt('Password (min 10 chars): ', { hidden: true }));
  if (typeof password !== 'string' || password.length < 10) {
    stdout.write('Password must be at least 10 characters.\n');
    return 1;
  }
  if (Buffer.byteLength(password, 'utf8') > 72) {
    stdout.write('Password must be at most 72 bytes.\n');
    return 1;
  }

  const config = loadConfig(env);
  const db = openDb(config.dbPath);
  try {
    runMigrations(db);
    const users = createUsersRepo(db);
    if (users.findByUsername(username)) {
      stdout.write(`User "${username}" already exists.\n`);
      return 2;
    }
    const user = await users.create({
      username,
      displayName: values['display-name']?.trim() || username,
      password,
      role: 'admin',
    });
    createAuditLog(db).write({ userId: null, ip: null, action: 'cli.create_admin', detail: { id: user.id, username } });
    stdout.write(`Created admin "${username}".\n`);
    return 0;
  } finally {
    db.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await createAdminCli(process.argv.slice(2));
}
