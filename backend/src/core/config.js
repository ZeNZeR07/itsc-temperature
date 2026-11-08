import { z } from 'zod';

const boolStr = z.enum(['true', 'false']).transform((v) => v === 'true');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(0).max(65535).default(3001),
  DB_PATH: z.string().min(1).default('data/itsc.sqlite'),
  COOKIE_SECURE: boolStr.default(true),
  PUBLIC_BASE_URL: z.string().url().default('http://localhost:5173'),
  MQTT_URL: z.string().min(1).default('mqtt://127.0.0.1:1883'),
  MQTT_USERNAME: z.string().optional(),
  MQTT_PASSWORD: z.string().optional(),
  DATA_DIR: z.string().min(1).default('data'),
  // base URL a gateway uses to download its firmware update (Tasmota OTA over plain http), e.g. http://10.1.2.3:3001; default PUBLIC_BASE_URL
  FIRMWARE_PUBLIC_URL: z.string().url().optional(),
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TZ_BUSINESS: z.string().min(1).default('Asia/Bangkok'),
  MQTT_ENABLED: boolStr.default(true),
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
  const isLocalHttp = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(e.PUBLIC_BASE_URL);
  if (e.NODE_ENV === 'production' && !e.PUBLIC_BASE_URL.startsWith('https://') && !isLocalHttp) {
    throw new Error('Invalid environment variable(s): PUBLIC_BASE_URL must be https in production');
  }
  return {
    nodeEnv: e.NODE_ENV,
    port: e.PORT,
    dbPath: e.DB_PATH,
    cookieSecure: e.COOKIE_SECURE,
    publicBaseUrl: e.PUBLIC_BASE_URL,
    logLevel: e.LOG_LEVEL,
    mqttUrl: e.MQTT_URL,
    mqttUsername: e.MQTT_USERNAME,
    mqttPassword: e.MQTT_PASSWORD,
    dataDir: e.DATA_DIR,
    firmwarePublicUrl: (e.FIRMWARE_PUBLIC_URL ?? e.PUBLIC_BASE_URL).replace(/\/+$/, ''),
    telegramBotToken: e.TELEGRAM_BOT_TOKEN,
    timezone: e.TZ_BUSINESS,
    mqttEnabled: e.MQTT_ENABLED,
  };
}
