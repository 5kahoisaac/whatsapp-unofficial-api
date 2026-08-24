import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

import { env } from '../../config/env.js';
import {
  clearSessionCookie,
  hasDashboardSession,
  issueToken,
  passwordMatches,
  setSessionCookie,
} from '../../middleware/dashboard-auth.js';
import { envelope, errorResponseSchema, fail, ok } from '../response.js';

/**
 * The built SPA. Resolved by walking up from this module until a `web/dist`
 * turns up, because the depth differs between `tsx src/...` and `node dist/src/...`.
 * Falls back to the cwd, which is the project root under both npm and Docker.
 */
function locateWebDist(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));

  for (let depth = 0; depth < 6; depth += 1) {
    const candidate = path.join(dir, 'web', 'dist');
    if (existsSync(candidate)) return candidate;
    dir = path.dirname(dir);
  }

  return path.join(process.cwd(), 'web', 'dist');
}

const WEB_DIST = locateWebDist();

/**
 * Assets the login page itself needs.
 *
 * These must be reachable without a session, or an anonymous visitor gets a 401
 * JSON body where a stylesheet was expected and the page renders unstyled. They
 * are parsed from login.html at startup rather than hardcoded, because Vite
 * hashes the filenames on every build.
 *
 * Only login's assets open up. The dashboard bundle (index-*.js) stays gated,
 * and nothing here is sensitive anyway: auth is a cookie, so no key is ever
 * embedded in a bundle.
 */
function publicLoginAssets(): Set<string> {
  try {
    const html = readFileSync(path.join(WEB_DIST, 'login.html'), 'utf8');
    // Any local file the login page references — not just `assets/`, which
    // missed the favicon and left it returning a 401 JSON body.
    const matches = html.matchAll(/(?:src|href)="\/?(?:app\/)?([^":?#]+\.[a-z0-9]+)"/gi);
    return new Set([...matches].map((match) => match[1] as string));
  } catch {
    return new Set();
  }
}

const PUBLIC_ASSETS = publicLoginAssets();

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

async function sendAsset(reply: FastifyReply, filePath: string): Promise<FastifyReply> {
  const info = await stat(filePath);
  const ext = path.extname(filePath);

  return reply
    .header('content-type', CONTENT_TYPES[ext] ?? 'application/octet-stream')
    .header('content-length', info.size)
    // Hashed bundles are immutable; the shell must never be cached, or a login
    // redirect can be served from cache after signing in.
    .header('cache-control', ext === '.html' ? 'no-store' : 'public, max-age=31536000, immutable')
    .send(createReadStream(filePath));
}

/**
 * Serves the SPA under /app.
 *
 * The dashboard uses hash routing (`/app/#/chats?...`), so every route resolves
 * to the same shell and no server-side catch-all rewrite is needed. Assets are
 * gated by the session cookie: an unauthenticated request gets the login page,
 * never the dashboard bundle.
 */
export const dashboardRoutes: FastifyPluginAsync = async (app) => {
  const loginBodySchema = z.object({ password: z.string().min(1).max(512) });

  app.post('/app/login', {
    schema: {
      tags: ['dashboard'],
      summary: 'Exchange the master password for a dashboard session cookie',
      security: [],
      body: loginBodySchema,
      response: {
        200: envelope(z.object({ authenticated: z.literal(true) })),
        401: errorResponseSchema,
        503: errorResponseSchema,
      },
    },
    // Deliberately stricter than the global limit: this endpoint guards a
    // single shared password, so it is the natural brute-force target.
    config: { rateLimit: { max: 10, timeWindow: 60_000 } },
    handler: async (request, reply) => {
      if (!env.dashboardEnabled) {
        return reply.code(503).send(fail('Dashboard is disabled. Set DASHBOARD_PASSWORD to enable it.'));
      }

      const { password } = request.body as { password: string };

      if (!passwordMatches(password)) {
        // Lengths only — never the values. A length mismatch usually means
        // stray whitespace or quotes in DASHBOARD_PASSWORD, not a typo.
        request.log.warn(
          {
            ip: request.ip,
            submittedLength: password.length,
            configuredLength: env.DASHBOARD_PASSWORD.length,
            hint:
              password.length === env.DASHBOARD_PASSWORD.length
                ? 'same length — the characters differ'
                : 'length differs — check DASHBOARD_PASSWORD in .env for quotes or trailing whitespace',
          },
          'failed dashboard login',
        );
        return reply.code(401).send(fail('Incorrect password'));
      }

      setSessionCookie(reply, issueToken());
      return ok({ authenticated: true as const });
    },
  });

  app.post('/app/logout', {
    schema: {
      tags: ['dashboard'],
      summary: 'Clear the dashboard session cookie',
      security: [],
      response: { 200: envelope(z.object({ authenticated: z.literal(false) })) },
    },
    handler: async (_request, reply) => {
      clearSessionCookie(reply);
      return ok({ authenticated: false as const });
    },
  });

  app.get('/app/session', {
    schema: {
      tags: ['dashboard'],
      summary: 'Whether the caller holds a valid dashboard session',
      security: [],
      response: {
        200: envelope(z.object({ authenticated: z.boolean(), dashboardEnabled: z.boolean() })),
      },
    },
    handler: async (request) =>
      ok({ authenticated: hasDashboardSession(request), dashboardEnabled: env.dashboardEnabled }),
  });

  // The SPA shell and its assets.
  app.get('/app', {
    schema: { hide: true },
    handler: async (request, reply) => serveShell(request, reply),
  });

  app.get('/app/*', {
    schema: { hide: true },
    handler: async (request, reply) => {
      const requested = (request.params as { '*': string })['*'];

      // Static asset request (has an extension) — serve it, still gated.
      if (requested && path.extname(requested)) {
        const isPublic = PUBLIC_ASSETS.has(requested);
        if (!isPublic && !hasDashboardSession(request)) {
          return reply.code(401).send(fail('Not signed in'));
        }

        const resolved = path.resolve(WEB_DIST, requested);
        if (resolved !== WEB_DIST && !resolved.startsWith(WEB_DIST + path.sep)) {
          return reply.code(400).send(fail('Invalid asset path'));
        }

        try {
          return await sendAsset(reply, resolved);
        } catch {
          return reply.code(404).send(fail('Asset not found'));
        }
      }

      return serveShell(request, reply);
    },
  });

  async function serveShell(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    if (!env.dashboardEnabled) {
      return reply
        .code(503)
        .type('text/html; charset=utf-8')
        .send('<!doctype html><meta charset="utf-8"><p>Dashboard disabled. Set DASHBOARD_PASSWORD.</p>');
    }

    // Unauthenticated callers get the login page, never the dashboard bundle.
    const file = hasDashboardSession(request) ? 'index.html' : 'login.html';
    const filePath = path.join(WEB_DIST, file);

    try {
      await access(filePath);
    } catch {
      return reply
        .code(503)
        .type('text/html; charset=utf-8')
        .send('<!doctype html><meta charset="utf-8"><p>Dashboard not built. Run <code>npm run build:web</code>.</p>');
    }

    return sendAsset(reply, filePath);
  }
};
