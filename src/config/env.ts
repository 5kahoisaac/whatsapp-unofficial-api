import { randomBytes } from 'node:crypto';

import { z } from 'zod';

/**
 * The single place `process.env` is read. Everything else imports `env`.
 * Validation runs at import time so a misconfigured container fails fast at
 * boot rather than on the first request.
 */

/**
 * Normalise a secret read from the environment.
 *
 * Trim, strip one layer of surrounding quotes, then trim again — a quoted value
 * can hide inner padding, and a CRLF .env leaves a trailing \r. Any of those
 * makes the byte-length check in passwordMatches fail, which surfaces as the
 * correct password being rejected.
 */
const cleanSecret = (value: string): string =>
  value
    .trim()
    .replace(/^(['"])([\s\S]*)\1$/, '$2')
    .trim();

const csv = (value: string): string[] =>
  value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);

const booleanish = z
  .union([z.boolean(), z.string()])
  .transform((value) =>
    typeof value === 'boolean' ? value : ['1', 'true', 'yes', 'on'].includes(value.toLowerCase()),
  );

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().default('0.0.0.0'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

  API_KEY: z.string().min(16, 'API_KEY must be at least 16 characters'),
  CORS_ORIGIN: z.string().default('*'),

  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(60),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  SEND_MIN_INTERVAL_MS: z.coerce.number().int().min(0).default(1200),
  SEND_MAX_RECIPIENTS: z.coerce.number().int().positive().max(50).default(5),

  SESSION_ID: z.string().min(1).default('default'),
  SESSION_PATH: z.string().default('./.wwebjs_auth'),
  HEADLESS: booleanish.default(true),
  CHROME_EXECUTABLE_PATH: z.string().default(''),
  PUPPETEER_ARGS: z.string().default('--no-sandbox,--disable-setuid-sandbox,--disable-dev-shm-usage'),
  PROXY_SERVER: z.string().default(''),
  USER_AGENT: z.string().default(''),
  CLIENT_BOOT_TIMEOUT_SEC: z.coerce.number().int().positive().default(120),
  MAX_QR_RETRIES: z.coerce.number().int().positive().default(5),
  RECONNECT_BASE_DELAY_MS: z.coerce.number().int().positive().default(2_000),
  RECONNECT_MAX_DELAY_MS: z.coerce.number().int().positive().default(120_000),

  MEDIA_PATH: z.string().default('./media'),
  AUTO_DOWNLOAD_MEDIA: booleanish.default(true),
  MAX_MEDIA_SIZE: z.coerce.number().int().positive().default(16 * 1024 * 1024),
  MEDIA_RETENTION_HOURS: z.coerce.number().int().min(0).default(24),

  INBOUND_CHAT_FILTER: z.enum(['all', 'private', 'group']).default('all'),
  IGNORE_STATUS_BROADCAST: booleanish.default(true),
  MARK_SEEN_ON_RECEIVE: booleanish.default(false),

  // Dashboard. Empty DASHBOARD_PASSWORD disables the /app UI entirely.
  // Trimmed, and surrounding quotes stripped: a trailing \r from a CRLF .env or
  // a quoted value would otherwise make the correct password fail the
  // length check in passwordMatches, which reads as "password rejected".
  DASHBOARD_PASSWORD: z
    .string()
    .default('')
    .transform(cleanSecret),
  DASHBOARD_SESSION_HOURS: z.coerce.number().int().positive().max(720).default(12),
  // Signs dashboard session cookies. Generated per boot when unset, which logs
  // everyone out on restart — set it explicitly in production.
  DASHBOARD_COOKIE_SECRET: z
    .string()
    .default('')
    .transform(cleanSecret),

  // Webhooks. WEBHOOK_URL is operator-supplied, not caller-supplied, so no SSRF
  // guard applies here — pointing it at localhost is a normal deployment.
  WEBHOOK_URL: z.string().default(''),
  WEBHOOK_SECRET: z.string().default(''),
  WEBHOOK_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
  WEBHOOK_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  WEBHOOK_INCLUDE_OWN_MESSAGES: booleanish.default(false),

  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  LOG_PRETTY: booleanish.optional(),
});

export type Env = z.infer<typeof envSchema> & {
  isProduction: boolean;
  webhookEnabled: boolean;
  dashboardEnabled: boolean;
  dashboardCookieSecret: string;
  corsOrigins: string[] | true;
  puppeteerArgs: string[];
  logPretty: boolean;
};

function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);

  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }

  const value = parsed.data;
  const args = csv(value.PUPPETEER_ARGS);

  if (value.PROXY_SERVER) args.push(`--proxy-server=${value.PROXY_SERVER}`);

  return {
    ...value,
    isProduction: value.NODE_ENV === 'production',
    webhookEnabled: value.WEBHOOK_URL.length > 0,
    dashboardEnabled: value.DASHBOARD_PASSWORD.length > 0,
    dashboardCookieSecret: value.DASHBOARD_COOKIE_SECRET || randomBytes(32).toString('hex'),
    corsOrigins: value.CORS_ORIGIN === '*' ? true : csv(value.CORS_ORIGIN),
    puppeteerArgs: args,
    logPretty: value.LOG_PRETTY ?? value.NODE_ENV === 'development',
  };
}

export const env: Env = loadEnv();
export { envSchema, loadEnv };
