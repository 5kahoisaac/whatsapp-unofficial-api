import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

import type { FastifyReply, FastifyRequest } from 'fastify';

import { env } from '../config/env.js';

export const DASHBOARD_COOKIE = 'wa_dashboard';

/**
 * Dashboard session tokens.
 *
 * Format: `<issuedAt>.<expiresAt>.<nonce>.<hmac>` — stateless, so a restart with
 * a fixed DASHBOARD_COOKIE_SECRET keeps people logged in, and there is no
 * session store to grow unbounded. The nonce makes two tokens issued in the
 * same millisecond distinct.
 */
function sign(payload: string): string {
  return createHmac('sha256', env.dashboardCookieSecret).update(payload).digest('hex');
}

export function issueToken(now = Date.now()): string {
  const expiresAt = now + env.DASHBOARD_SESSION_HOURS * 3_600_000;
  const payload = `${now}.${expiresAt}.${randomBytes(8).toString('hex')}`;
  return `${payload}.${sign(payload)}`;
}

export function verifyToken(token: string | undefined, now = Date.now()): boolean {
  if (!token) return false;

  const parts = token.split('.');
  if (parts.length !== 4) return false;

  const [, expiresAt, , signature] = parts;
  if (!expiresAt || !signature) return false;

  const expected = Buffer.from(sign(parts.slice(0, 3).join('.')));
  const provided = Buffer.from(signature);
  if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) return false;

  return Number(expiresAt) > now;
}

/** Constant-time password check, so the master password can't be timed out of the endpoint. */
export function passwordMatches(provided: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(env.DASHBOARD_PASSWORD);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Read the session cookie without pulling in a cookie plugin. */
export function readSessionCookie(request: FastifyRequest): string | undefined {
  const header = request.headers.cookie;
  if (!header) return undefined;

  for (const part of header.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === DASHBOARD_COOKIE) return decodeURIComponent(rest.join('='));
  }
  return undefined;
}

export function setSessionCookie(reply: FastifyReply, token: string): void {
  const maxAge = env.DASHBOARD_SESSION_HOURS * 3_600;
  reply.header(
    'set-cookie',
    // httpOnly so page scripts can't read it; SameSite=Strict blocks CSRF from
    // other origins; Secure only in production, so http://localhost still works.
    `${DASHBOARD_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}` +
      (env.isProduction ? '; Secure' : ''),
  );
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.header('set-cookie', `${DASHBOARD_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
}

export function hasDashboardSession(request: FastifyRequest): boolean {
  return env.dashboardEnabled && verifyToken(readSessionCookie(request));
}
