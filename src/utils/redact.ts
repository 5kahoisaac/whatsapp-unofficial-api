/**
 * Log redaction. WhatsApp payloads carry base64 media, session credentials and
 * QR strings — none of which may ever reach a log sink.
 *
 * Two layers:
 *  1. `REDACT_PATHS` — pino's own redaction, for known object shapes.
 *  2. `truncateForLog` — a hard cap for any string we deliberately log.
 */

export const REDACT_PATHS = [
  'req.headers["x-api-key"]',
  'req.headers.authorization',
  'req.headers.cookie',
  'data',
  '*.data',
  '*.*.data',
  'base64',
  '*.base64',
  'body.content.base64',
  'media.data',
  'message.body.data',
  'qr',
  '*.qr',
  'session',
  '*.session',
  'WABrowserId',
  'WASecretBundle',
  'WAToken1',
  'WAToken2',
];

const MAX_LOGGED_STRING = 512;

/** Cap a string before logging it, so a stray media body can't flood the sink. */
export function truncateForLog(value: string | null | undefined, max = MAX_LOGGED_STRING): string | undefined {
  if (value === null || value === undefined) return undefined;
  if (value.length <= max) return value;
  return `${value.slice(0, max)}…[+${value.length - max} chars]`;
}

/** QR payloads are login credentials. Only ever log a fingerprint. */
export function qrFingerprint(qr: string): string {
  return `${qr.slice(0, 6)}…(${qr.length} chars)`;
}
