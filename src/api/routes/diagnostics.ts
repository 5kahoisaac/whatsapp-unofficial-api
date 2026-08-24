import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';

import { whatsapp } from '../../client/whatsapp-client.js';
import { env } from '../../config/env.js';
import { probeWebhook } from '../../events/webhook.js';
import type { MessageDto } from '../../types/dto.js';
import { envelope, errorResponseSchema, fail, ok } from '../response.js';

/** A synthetic inbound message, shaped exactly like a real delivery. */
function sampleMessage(): MessageDto {
  return {
    id: `test_${Date.now()}`,
    sessionId: env.SESSION_ID,
    chatId: '5511999999999@c.us',
    from: '5511999999999@c.us',
    to: null,
    author: null,
    fromMe: false,
    isGroup: false,
    type: 'chat',
    timestamp: Math.floor(Date.now() / 1000),
    body: 'Test webhook from the gateway dashboard.',
    caption: null,
    hasMedia: false,
    media: null,
    isForwarded: false,
    forwardingScore: 0,
    isStatus: false,
    isEphemeral: false,
    mentionedIds: [],
    quoted: null,
    location: null,
    vcards: [],
    ack: 1,
    links: [],
  };
}

export const diagnosticsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/diagnostics/config', {
    schema: {
      tags: ['diagnostics'],
      summary: 'Non-secret runtime configuration, for the dashboard',
      response: {
        200: envelope(
          z.object({
            sessionId: z.string(),
            webhook: z.object({
              enabled: z.boolean(),
              url: z.string(),
              signed: z.boolean(),
              timeoutMs: z.number(),
              maxAttempts: z.number(),
              includeOwnMessages: z.boolean(),
            }),
            limits: z.object({
              rateLimitMax: z.number(),
              rateLimitWindowMs: z.number(),
              sendMinIntervalMs: z.number(),
              sendMaxRecipients: z.number(),
              maxMediaSize: z.number(),
            }),
            media: z.object({
              autoDownload: z.boolean(),
              retentionHours: z.number(),
            }),
          }),
        ),
        401: errorResponseSchema,
      },
    },
    handler: async () =>
      ok({
        sessionId: env.SESSION_ID,
        webhook: {
          enabled: env.webhookEnabled,
          // The URL can carry a token in its path — show only the origin.
          url: env.webhookEnabled ? safeOrigin(env.WEBHOOK_URL) : '',
          signed: env.WEBHOOK_SECRET.length > 0,
          timeoutMs: env.WEBHOOK_TIMEOUT_MS,
          maxAttempts: env.WEBHOOK_MAX_ATTEMPTS,
          includeOwnMessages: env.WEBHOOK_INCLUDE_OWN_MESSAGES,
        },
        limits: {
          rateLimitMax: env.RATE_LIMIT_MAX,
          rateLimitWindowMs: env.RATE_LIMIT_WINDOW_MS,
          sendMinIntervalMs: env.SEND_MIN_INTERVAL_MS,
          sendMaxRecipients: env.SEND_MAX_RECIPIENTS,
          maxMediaSize: env.MAX_MEDIA_SIZE,
        },
        media: { autoDownload: env.AUTO_DOWNLOAD_MEDIA, retentionHours: env.MEDIA_RETENTION_HOURS },
      }),
  });

  app.post('/diagnostics/webhook-test', {
    schema: {
      tags: ['diagnostics'],
      summary: 'Deliver one synthetic message.received event to WEBHOOK_URL',
      description:
        'Single attempt, no retries. The payload is shaped exactly like a real delivery and carries ' +
        'x-webhook-test: true so a receiver can ignore it.',
      response: {
        200: envelope(
          z.object({
            delivered: z.boolean(),
            status: z.number().nullable(),
            durationMs: z.number(),
            error: z.string().nullable(),
            signed: z.boolean(),
          }),
        ),
        401: errorResponseSchema,
        503: errorResponseSchema,
      },
    },
    handler: async (_request, reply) => {
      if (!env.webhookEnabled) {
        return reply.code(503).send(fail('No webhook configured. Set WEBHOOK_URL in .env.'));
      }
      return ok(await probeWebhook(sampleMessage()));
    },
  });

  app.get('/diagnostics/self-test', {
    schema: {
      tags: ['diagnostics'],
      summary: 'Exercise each read endpoint and report which ones work',
      description: 'Read-only. Sends nothing to WhatsApp — safe to run any time.',
      response: {
        200: envelope(
          z.array(
            z.object({
              name: z.string(),
              ok: z.boolean(),
              detail: z.string(),
              durationMs: z.number(),
            }),
          ),
        ),
        401: errorResponseSchema,
      },
    },
    handler: async () => {
      const checks: { name: string; run: () => Promise<string> }[] = [
        {
          name: 'session',
          run: async () => `status ${whatsapp.state.snapshot().status}`,
        },
        {
          name: 'chats',
          run: async () => `${(await whatsapp.getChatSummaries()).length} chats`,
        },
        {
          name: 'contacts',
          run: async () => `${(await whatsapp.getContacts()).length} contacts`,
        },
        {
          name: 'messages',
          run: async () => {
            const [first] = await whatsapp.getChatSummaries();
            if (!first) return 'no chats to sample';
            return `${(await whatsapp.fetchMessages(first.id, 5)).length} messages sampled`;
          },
        },
      ];

      const results = [];
      for (const check of checks) {
        const startedAt = Date.now();
        try {
          results.push({
            name: check.name,
            ok: true,
            detail: await check.run(),
            durationMs: Date.now() - startedAt,
          });
        } catch (error) {
          results.push({
            name: check.name,
            ok: false,
            detail: (error as Error).message,
            durationMs: Date.now() - startedAt,
          });
        }
      }
      return ok(results);
    },
  });

  /** Origin only — a webhook URL can carry a secret in its path or query. */
  function safeOrigin(url: string): string {
    try {
      return new URL(url).origin;
    } catch {
      return '(invalid URL)';
    }
  }
};
