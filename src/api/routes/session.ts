import type { FastifyPluginAsync } from 'fastify';
import QRCode from 'qrcode';

import { whatsapp } from '../../client/whatsapp-client.js';
import { qrQuerySchema } from '../schemas.js';
import { envelope, errorResponseSchema, fail, ok } from '../response.js';
import { sessionStateSchema, sessionStatusSchema } from '../dto-schemas.js';
import { z } from 'zod';

export const sessionRoutes: FastifyPluginAsync = async (app) => {
  app.get('/session', {
    schema: {
      tags: ['session'],
      summary: 'Current session state',
      response: { 200: envelope(sessionStateSchema), 401: errorResponseSchema },
    },
    handler: async () => ok(whatsapp.state.snapshot()),
  });

  /**
   * Returns the pending QR. `text` gives the raw payload, `png` a scannable
   * image, `dataurl` an inline-embeddable string. Authenticated: the QR grants
   * access to the linked account.
   */
  app.get('/session/qr', {
    schema: {
      tags: ['session'],
      summary: 'Pending login QR code (text, png or dataurl)',
      description: 'The QR grants access to the linked account, so this endpoint is authenticated. Returns 409 when the session is already authenticated.',
      querystring: qrQuerySchema,
      response: {
        200: z.union([
          envelope(z.object({ qr: z.string(), attempt: z.number() })),
          envelope(z.object({ dataUrl: z.string() })),
        ]),
        401: errorResponseSchema,
        409: errorResponseSchema,
      },
    },
    handler: async (request, reply) => {
      const { format } = request.query as { format: 'text' | 'png' | 'dataurl' };
      const qr = whatsapp.state.qr;

      if (!qr) {
        return reply
          .code(409)
          .send(fail(`No QR pending (status: ${whatsapp.state.status}). The session may already be authenticated.`));
      }

      if (format === 'png') {
        const png = await QRCode.toBuffer(qr, { type: 'png', width: 512, margin: 2 });
        return reply.header('content-type', 'image/png').header('cache-control', 'no-store').send(png);
      }

      if (format === 'dataurl') {
        return ok({ dataUrl: await QRCode.toDataURL(qr, { width: 512, margin: 2 }) });
      }

      return ok({ qr, attempt: whatsapp.state.qrAttempts });
    },
  });

  app.post('/session/logout', {
    schema: {
      tags: ['session'],
      summary: 'Destroy the session — the next start shows a fresh QR',
      response: {
        200: envelope(z.object({ status: sessionStatusSchema })),
        401: errorResponseSchema,
      },
    },
    handler: async () => {
      await whatsapp.logout();
      return ok({ status: whatsapp.state.status });
    },
  });

  app.post('/session/restart', {
    schema: {
      tags: ['session'],
      summary: 'Restart the browser, keeping stored credentials',
      response: {
        200: envelope(z.object({ status: z.string() })),
        401: errorResponseSchema,
      },
    },
    handler: async () => {
      void whatsapp.restart();
      return ok({ status: 'restarting' });
    },
  });
};
