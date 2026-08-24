import { pino, type Logger } from 'pino';

import { env } from './config/env.js';
import { REDACT_PATHS } from './utils/redact.js';

/**
 * Pretty single-line logs in dev, structured JSON in production.
 * Redaction is configured here and nowhere else — see utils/redact.ts.
 */
export const logger: Logger = pino({
  level: env.LOG_LEVEL,
  redact: { paths: REDACT_PATHS, censor: '[redacted]' },
  base: { service: 'whatsapp-gateway', sessionId: env.SESSION_ID },
  ...(env.logPretty
    ? {
        transport: {
          target: 'pino-pretty',
          options: { colorize: true, translateTime: 'HH:MM:ss.l', ignore: 'pid,hostname,service' },
        },
      }
    : {}),
});

export const clientLogger = logger.child({ component: 'wa-client' });
export const eventLogger = logger.child({ component: 'events' });
export const mediaLogger = logger.child({ component: 'media' });
