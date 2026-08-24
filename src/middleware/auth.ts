import { timingSafeEqual } from 'node:crypto';

import type { FastifyReply, FastifyRequest } from 'fastify';

import { env } from '../config/env.js';
import { hasDashboardSession } from './dashboard-auth.js';

const API_KEY_HEADER = 'x-api-key';

/** Constant-time compare so the key can't be recovered by timing the endpoint. */
function keyMatches(provided: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(env.API_KEY);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function extractKey(request: FastifyRequest): string | null {
  const header = request.headers[API_KEY_HEADER];
  if (typeof header === 'string' && header.length > 0) return header;

  const auth = request.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) return auth.slice(7);

  return null;
}

/**
 * API-key gate. Registered as an `onRequest` hook inside the authenticated
 * plugin scope, so unprotected routes must opt out by living outside it.
 */
export async function requireApiKey(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  // The dashboard authenticates with its own signed session cookie, so its XHRs
  // never need the API key embedded in page scripts.
  if (hasDashboardSession(request)) return;

  const provided = extractKey(request);

  if (!provided || !keyMatches(provided)) {
    request.log.warn({ path: request.url, ip: request.ip }, 'rejected unauthenticated request');
    await reply.code(401).send({
      success: false,
      data: null,
      error: 'Missing or invalid credentials. Send an x-api-key header, or sign in to the dashboard.',
    });
  }
}
