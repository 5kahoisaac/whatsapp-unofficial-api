import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';

import type { FastifyPluginAsync } from 'fastify';

import { resolveMediaPath } from '../../utils/media.js';
import { errorResponseSchema, fail } from '../response.js';
import { z } from 'zod';

const CONTENT_TYPE_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.pdf': 'application/pdf',
};

/**
 * Downloaded media is served only from inside this authenticated scope, and
 * only from within MEDIA_PATH — `resolveMediaPath` rejects anything that
 * escapes the directory.
 */
export const mediaRoutes: FastifyPluginAsync = async (app) => {
  app.get('/media/:name', {
    schema: {
      tags: ['media'],
      summary: 'Download stored media for a received message',
      description:
        'Returns the raw bytes. Served only from MEDIA_PATH — a name that escapes the directory is rejected. ' +
        'Files are swept after MEDIA_RETENTION_HOURS.',
      params: z.object({ name: z.string().describe('Filename from a message DTO media.url') }),
      response: {
        200: z.any().describe('Raw media bytes'),
        400: errorResponseSchema,
        401: errorResponseSchema,
        404: errorResponseSchema,
      },
    },
    handler: async (request, reply) => {
      const { name } = request.params as { name: string };

      const resolved = resolveMediaPath(name);
      if (!resolved) return reply.code(400).send(fail('Invalid media name'));

      try {
        const info = await stat(resolved);
        if (!info.isFile()) return reply.code(404).send(fail('Media not found'));

        return reply
          .header('content-type', CONTENT_TYPE_BY_EXT[path.extname(resolved)] ?? 'application/octet-stream')
          .header('content-length', info.size)
          .header('cache-control', 'private, no-store')
          .send(createReadStream(resolved));
      } catch {
        return reply.code(404).send(fail('Media not found or already swept'));
      }
    },
  });
};
