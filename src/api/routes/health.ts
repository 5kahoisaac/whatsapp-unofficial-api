import type { FastifyPluginAsync } from 'fastify';

import { whatsapp } from '../../client/whatsapp-client.js';
import { envelope, ok } from '../response.js';
import { healthSchema } from '../dto-schemas.js';

/**
 * Unauthenticated on purpose so container orchestrators can probe it.
 * It exposes only session status, never message content or credentials.
 */
export const healthRoutes: FastifyPluginAsync = async (app) => {
  app.get('/health', {
    schema: {
      tags: ['session'],
      summary: 'Liveness and session status',
      description: 'Unauthenticated so orchestrators can probe it. Exposes session status only — never message content or credentials.',
      security: [],
      response: { 200: envelope(healthSchema) },
    },
    handler: async () => {
      const state = whatsapp.state.snapshot();
      return ok({
        status: state.status,
        me: state.me,
        uptime: Math.floor(process.uptime()),
        readyForSeconds: state.readyForSeconds,
        qrAvailable: state.qrAvailable,
        lastError: state.lastError,
        memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
      });
    },
  });
};
