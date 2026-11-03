import { z } from 'zod';

const boolStr = z.enum(['true', 'false']).transform((v) => v === 'true');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(0).max(65535).default(3001),
  DB_PATH: z.string().min(1).default('data/itsc.sqlite'),
  COOKIE_SECURE: boolStr.default(true),
  PUBLIC_BASE_URL: z.string().url().default('http://localhost:5173'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

export function loadConfig(env = process.env) {
  const picked = {};
  for (const key of Object.keys(schema.shape)) {
    if (env[key] !== undefined && env[key] !== '') picked[key] = env[key];
  }
  const parsed = schema.safeParse(picked);
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((i) => i.path.join('.')))].join(', ');
    throw new Error(`Invalid environment variable(s): ${names}`);
  }
  const e = parsed.data;
  if (e.NODE_ENV === 'production' && !e.PUBLIC_BASE_URL.startsWith('https://')) {
    throw new Error('Invalid environment variable(s): PUBLIC_BASE_URL must be https in production');
  }
  return {
    nodeEnv: e.NODE_ENV,
    port: e.PORT,
    dbPath: e.DB_PATH,
    cookieSecure: e.COOKIE_SECURE,
    publicBaseUrl: e.PUBLIC_BASE_URL,
    logLevel: e.LOG_LEVEL,
  };
}
