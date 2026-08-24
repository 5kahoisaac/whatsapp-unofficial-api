import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyError } from 'fastify';
import { z } from 'zod';
import { serializerCompiler, validatorCompiler, jsonSchemaTransform } from 'fastify-type-provider-zod';

import { WhatsAppNotReadyError } from '../client/whatsapp-client.js';
import { env } from '../config/env.js';
import { logger } from '../logger.js';
import { requireApiKey } from '../middleware/auth.js';
import { chatRoutes } from './routes/chats.js';
import { dashboardRoutes } from './routes/dashboard.js';
import { diagnosticsRoutes } from './routes/diagnostics.js';
import { contactRoutes } from './routes/contacts.js';
import { healthRoutes } from './routes/health.js';
import { mediaRoutes } from './routes/media.js';
import { messageRoutes } from './routes/messages.js';
import { sessionRoutes } from './routes/session.js';
import { websocketRoutes } from './routes/ws.js';
import { messageSchema } from './dto-schemas.js';
import { publicErrorMessage, serializeError } from '../utils/serialize-error.js';
import { fail } from './response.js';

const MAX_BODY_BYTES = 32 * 1024 * 1024; // room for a base64 media payload

export async function buildServer() {
  const app = Fastify({
    loggerInstance: logger,
    bodyLimit: MAX_BODY_BYTES,
    trustProxy: true,
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(cors, { origin: env.corsOrigins, credentials: false });
  await app.register(rateLimit, {
    max: env.RATE_LIMIT_MAX,
    timeWindow: env.RATE_LIMIT_WINDOW_MS,
    // Per API key when present, per IP otherwise.
    keyGenerator: (request) => (request.headers['x-api-key'] as string | undefined) ?? request.ip,
  });
  await app.register(websocket);

  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'WhatsApp Web Gateway',
        version: '0.1.0',
        description:
          'Unofficial WhatsApp Web REST + WebSocket gateway. Violates WhatsApp Terms of Service; ' +
          'account bans are possible. Personal / low-volume / testing use only.',
      },
      components: {
        securitySchemes: {
          apiKey: { type: 'apiKey', name: 'x-api-key', in: 'header' },
        },
        // Registered so the webhook contract below can $ref it.
        schemas: {
          Message: z.toJSONSchema(messageSchema, { target: 'draft-2020-12' }) as Record<string, unknown>,
        },
      },
      security: [{ apiKey: [] }],
      tags: [
        { name: 'session', description: 'Login, QR, status' },
        { name: 'messages', description: 'Send and fetch messages' },
        { name: 'chats', description: 'Chats and history' },
        { name: 'contacts', description: 'Contact directory' },
        { name: 'media', description: 'Downloaded media' },
        { name: 'events', description: 'WebSocket stream and outbound webhooks' },
        { name: 'dashboard', description: 'SPA session auth for the /app UI' },
        { name: 'diagnostics', description: 'Config inspection, webhook and API self-tests' },
      ],
      // OpenAPI 3.1 documents outbound calls the server makes. This is the
      // webhook contract a receiver implements — it is not a route on this API.
      webhooks: {
        'message.received': {
          post: {
            tags: ['events'],
            summary: 'Delivered to WEBHOOK_URL when a message arrives',
            description:
              'Sent for every inbound message from someone else. Your own outbound messages are excluded unless ' +
              'WEBHOOK_INCLUDE_OWN_MESSAGES=true.\n\n' +
              'Verify `x-webhook-signature` against the RAW body before parsing — it is an HMAC-SHA256 of the exact ' +
              'bytes, keyed with WEBHOOK_SECRET. Without that check, anyone who learns your URL can forge messages.\n\n' +
              'Delivery is at-least-once with exponential backoff: retried on 5xx, 408 and 429; other 4xx are treated ' +
              'as permanent. Deduplicate on `x-webhook-delivery`. Reply 2xx promptly and do your work asynchronously — ' +
              'the gateway waits WEBHOOK_TIMEOUT_MS.',
            parameters: [
              {
                name: 'x-webhook-signature',
                in: 'header',
                required: false,
                schema: { type: 'string', example: 'sha256=9f86d081884c7d65...' },
                description: 'HMAC-SHA256 of the raw body. Present only when WEBHOOK_SECRET is set.',
              },
              {
                name: 'x-webhook-delivery',
                in: 'header',
                required: true,
                schema: { type: 'string' },
                description: 'The message id. Stable across retries — use it to deduplicate.',
              },
              {
                name: 'x-webhook-event',
                in: 'header',
                required: true,
                schema: { type: 'string', enum: ['message.received'] },
              },
            ],
            requestBody: {
              required: true,
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: ['event', 'sessionId', 'at', 'data'],
                    properties: {
                      event: { type: 'string', enum: ['message.received'] },
                      sessionId: { type: 'string' },
                      at: { type: 'string', format: 'date-time' },
                      data: { $ref: '#/components/schemas/Message' },
                    },
                  },
                },
              },
            },
            responses: {
              '2XX': { description: 'Accepted. The gateway will not retry.' },
              '4XX': { description: 'Permanent failure — not retried (except 408 and 429).' },
              '5XX': { description: 'Transient failure — retried with backoff up to WEBHOOK_MAX_ATTEMPTS.' },
            },
          },
        },
      },
    },
    transform: jsonSchemaTransform,
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error instanceof WhatsAppNotReadyError) {
      return reply.code(503).send(fail(error.message));
    }
    if (error.validation) {
      request.log.warn(
        { path: request.url, err: serializeError(error) },
        'request failed validation',
      );
      return reply.code(400).send(fail(error.message));
    }
    if (error.statusCode === 429) {
      return reply.code(429).send(fail('Rate limit exceeded. Slow down — high volume increases ban risk.'));
    }

    const serialized = serializeError(error);

    // A response-schema mismatch is a bug in a mapper, not a client error, and
    // it is otherwise indistinguishable from any other 500 — call it out.
    const isSerializationFault =
      serialized.code === 'FST_ERR_RESPONSE_SERIALIZATION' ||
      serialized.name === 'ResponseSerializationError';

    request.log.error(
      {
        path: request.url,
        method: request.method,
        err: serialized,
        ...(isSerializationFault
          ? { hint: 'A response field did not match its schema — check the mapper in src/events/' }
          : {}),
      },
      isSerializationFault ? 'response did not match its schema' : 'unhandled request error',
    );

    // Never leak internals: WhatsApp errors routinely embed page state.
    const status = error.statusCode && error.statusCode < 500 ? error.statusCode : 500;
    return reply
      .code(status)
      .send(fail(status < 500 ? publicErrorMessage(error) : 'Internal server error'));
  });

  app.setNotFoundHandler((request, reply) => reply.code(404).send(fail(`No route for ${request.method} ${request.url}`)));

  // Unauthenticated probe.
  await app.register(healthRoutes);

  // Dashboard: gates itself with a session cookie rather than the API key.
  await app.register(dashboardRoutes);

  // Everything else lives inside an authenticated scope.
  await app.register(async (scope) => {
    scope.addHook('onRequest', async (request) => {
      // WebSocket handshakes can't carry custom headers from a browser, so allow
      // ?apiKey= and normalise it before the shared guard runs.
      if (!request.headers['x-api-key']) {
        const fromQuery = (request.query as { apiKey?: string } | undefined)?.apiKey;
        if (fromQuery) request.headers['x-api-key'] = fromQuery;
      }
    });
    scope.addHook('onRequest', requireApiKey);

    await scope.register(sessionRoutes);
    await scope.register(messageRoutes);
    await scope.register(chatRoutes);
    await scope.register(contactRoutes);
    await scope.register(mediaRoutes);
    await scope.register(diagnosticsRoutes);
    await scope.register(websocketRoutes);
  });

  return app;
}

export type AppInstance = Awaited<ReturnType<typeof buildServer>>;
