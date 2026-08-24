import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';

import { whatsapp } from '../../client/whatsapp-client.js';
import { mapChat } from '../../events/entity-mapper.js';
import { mapMessage } from '../../events/message-mapper.js';
import { describeStoredMedia, downloadMessageMedia } from '../../utils/media.js';
import { chatIdSchema, listChatsQuerySchema, listMessagesQuerySchema } from '../schemas.js';
import { envelope, errorResponseSchema, ok } from '../response.js';
import { chatSchema, messageSchema } from '../dto-schemas.js';

export const chatRoutes: FastifyPluginAsync = async (app) => {
  app.get('/chats', {
    schema: {
      tags: ['chats'],
      summary: 'List chats with last message and unread count',
      querystring: listChatsQuerySchema,
      response: {
        200: envelope(z.array(chatSchema)),
        401: errorResponseSchema,
        503: errorResponseSchema,
      },
    },
    handler: async (request) => {
      const { limit, type } = request.query as { limit: number; type: 'all' | 'private' | 'group' };

      const chats = (await whatsapp.getChats())
        .filter((chat) => (type === 'all' ? true : type === 'group' ? chat.isGroup : !chat.isGroup))
        .slice(0, limit)
        .map(mapChat);

      return ok(chats, { count: chats.length, limit, type });
    },
  });

  app.get('/chats/:chatId', {
    schema: {
      tags: ['chats'],
      summary: 'Fetch a single chat',
      params: z.object({ chatId: chatIdSchema }),
      response: { 200: envelope(chatSchema), 401: errorResponseSchema, 503: errorResponseSchema },
    },
    handler: async (request) => {
      const { chatId } = request.params as { chatId: string };
      return ok(mapChat(await whatsapp.getChatById(chatId)));
    },
  });

  app.get('/chats/:chatId/messages', {
    schema: {
      tags: ['chats'],
      summary: 'Fetch recent messages in a chat, newest first',
      description:
        'Media already on disk resolves with no WhatsApp round trip; anything not stored reports skippedReason "not_downloaded". ' +
        'Pass download=true to fetch it — slower, since it pulls bytes from WhatsApp.',
      params: z.object({ chatId: chatIdSchema }),
      querystring: listMessagesQuerySchema,
      response: {
        200: envelope(z.array(messageSchema)),
        401: errorResponseSchema,
        503: errorResponseSchema,
      },
    },
    handler: async (request) => {
      const { chatId } = request.params as { chatId: string };
      const { limit, before, download } = request.query as {
        limit: number;
        before?: number;
        download: boolean;
      };

      // whatsapp-web.js has no cursor API, so `before` is applied after the
      // fetch. Over-fetch a little so filtering still returns a full page.
      const raw = await whatsapp.fetchMessages(chatId, before ? Math.min(limit * 3, 200) : limit);

      const filtered = raw
        .filter((message) => (before ? message.timestamp < before : true))
        .sort((a, b) => b.timestamp - a.timestamp)
        .slice(0, limit);

      // Media is looked up on disk, not re-downloaded — rendering a page of
      // history must not pull megabytes from WhatsApp. `download=true` opts in
      // to fetching anything not already stored.
      const messages = await Promise.all(
        filtered.map(async (message) =>
          mapMessage(
            message,
            message.hasMedia
              ? download
                ? await downloadMessageMedia(message)
                : await describeStoredMedia(message.id._serialized)
              : null,
          ),
        ),
      );

      return ok(messages, { count: messages.length, limit, before: before ?? null, download });
    },
  });

  app.post('/chats/:chatId/seen', {
    schema: {
      tags: ['chats'],
      summary: 'Mark a chat as read',
      params: z.object({ chatId: chatIdSchema }),
      response: {
        200: envelope(z.object({ chatId: z.string(), seen: z.boolean() })),
        401: errorResponseSchema,
        503: errorResponseSchema,
      },
    },
    handler: async (request) => {
      const { chatId } = request.params as { chatId: string };
      await whatsapp.markSeen(chatId);
      return ok({ chatId, seen: true });
    },
  });

  app.post('/chats/:chatId/typing', {
    schema: {
      tags: ['chats'],
      summary: 'Send a typing or recording presence indicator',
      params: z.object({ chatId: chatIdSchema }),
      body: z.object({ state: z.enum(['typing', 'recording', 'clear']).default('typing') }).optional(),
      response: {
        200: envelope(z.object({ chatId: z.string(), state: z.string() })),
        401: errorResponseSchema,
        503: errorResponseSchema,
      },
    },
    handler: async (request) => {
      const { chatId } = request.params as { chatId: string };
      const { state = 'typing' } = (request.body ?? {}) as { state?: 'typing' | 'recording' | 'clear' };

      const chat = await whatsapp.getChatById(chatId);
      if (state === 'recording') await chat.sendStateRecording();
      else if (state === 'clear') await chat.clearState();
      else await chat.sendStateTyping();

      return ok({ chatId, state });
    },
  });
};
