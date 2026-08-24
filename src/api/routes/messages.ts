import type { FastifyPluginAsync } from 'fastify';
import type { MessageContent, MessageSendOptions } from 'whatsapp-web.js';

import { whatsapp } from '../../client/whatsapp-client.js';
import { mapMessage } from '../../events/message-mapper.js';
import { MediaSourceError, toMessageMedia } from '../../utils/media-source.js';
import { describeStoredMedia, downloadMessageMedia } from '../../utils/media.js';
import { messageQuerySchema, sendMessageBodySchema, type SendMessageBody } from '../schemas.js';
import { envelope, errorResponseSchema, fail, ok } from '../response.js';
import { messageSchema, sendResultSchema } from '../dto-schemas.js';
import { z } from 'zod';

function buildSendOptions(body: SendMessageBody): MessageSendOptions {
  const options = body.options ?? {};
  const isMedia = typeof body.content !== 'string';

  return {
    ...(options.quotedMessageId ? { quotedMessageId: options.quotedMessageId } : {}),
    ...(options.mentions ? { mentions: options.mentions } : {}),
    ...(options.linkPreview !== undefined ? { linkPreview: options.linkPreview } : {}),
    ...(options.sendAudioAsVoice !== undefined ? { sendAudioAsVoice: options.sendAudioAsVoice } : {}),
    ...(options.sendMediaAsDocument !== undefined
      ? { sendMediaAsDocument: options.sendMediaAsDocument }
      : {}),
    ...(options.sendMediaAsSticker !== undefined
      ? { sendMediaAsSticker: options.sendMediaAsSticker }
      : isMedia && body.content !== null && typeof body.content === 'object' && body.content.type === 'sticker'
        ? { sendMediaAsSticker: true }
        : {}),
    ...(isMedia && typeof body.content === 'object' && body.content.caption
      ? { caption: body.content.caption }
      : {}),
  };
}

export const messageRoutes: FastifyPluginAsync = async (app) => {
  app.post('/messages/send', {
    schema: {
      tags: ['messages'],
      summary: 'Send a text or media message to one or more chats',
      description:
        'Sends are serialised and paced (SEND_MIN_INTERVAL_MS) to reduce ban risk. Fan-out is capped by SEND_MAX_RECIPIENTS. ' +
        'Results are per-recipient: one failure does not hide the rest. Returns 502 only when every recipient failed.',
      body: sendMessageBodySchema,
      response: {
        200: envelope(sendResultSchema),
        400: errorResponseSchema,
        401: errorResponseSchema,
        502: envelope(sendResultSchema),
        503: errorResponseSchema,
      },
    },
    handler: async (request, reply) => {
      const body = request.body as SendMessageBody;
      const targets = body.chatIds ?? [body.chatId as string];

      let content: MessageContent;
      try {
        content = typeof body.content === 'string' ? body.content : await toMessageMedia(body.content);
      } catch (error) {
        if (error instanceof MediaSourceError) return reply.code(400).send(fail(error.message));
        throw error;
      }

      const options = buildSendOptions(body);

      // Sends are serialised and paced inside the client; a partial failure on
      // one recipient must not abort the rest, so results are per-target.
      const results = [];
      for (const chatId of targets) {
        try {
          results.push({ chatId, ok: true as const, message: await whatsapp.sendMessage(chatId, content, options) });
        } catch (error) {
          request.log.error({ chatId, err: (error as Error).message }, 'send failed');
          results.push({ chatId, ok: false as const, error: (error as Error).message });
        }
      }

      const failures = results.filter((result) => !result.ok).length;
      return reply
        .code(failures === results.length ? 502 : 200)
        .send(ok(results, { requested: results.length, failed: failures }));
    },
  });

  app.post('/messages/:messageId/react', {
    schema: {
      tags: ['messages'],
      summary: 'React to a message. Send an empty emoji to remove the reaction.',
      params: z.object({ messageId: z.string() }),
      body: z.object({ emoji: z.string().max(16).optional() }),
      response: {
        200: envelope(z.object({ messageId: z.string(), emoji: z.string().nullable() })),
        401: errorResponseSchema,
        404: errorResponseSchema,
      },
    },
    handler: async (request, reply) => {
      const { messageId } = request.params as { messageId: string };
      const { emoji } = (request.body ?? {}) as { emoji?: string };

      const client = whatsapp.requireReady();
      const message = await client.getMessageById(messageId);
      if (!message) return reply.code(404).send(fail(`No message with id ${messageId}`));

      await message.react(emoji ?? '');
      return ok({ messageId, emoji: emoji ?? null });
    },
  });

  app.get('/messages/:messageId', {
    schema: {
      tags: ['messages'],
      summary: 'Fetch a single message by id',
      description: 'Media already on disk resolves without a WhatsApp round trip. Pass download=true to fetch anything not yet stored.',
      params: z.object({ messageId: z.string() }),
      querystring: messageQuerySchema,
      response: {
        200: envelope(messageSchema),
        401: errorResponseSchema,
        404: errorResponseSchema,
      },
    },
    handler: async (request, reply) => {
      const { messageId } = request.params as { messageId: string };
      const client = whatsapp.requireReady();
      const message = await client.getMessageById(messageId);
      if (!message) return reply.code(404).send(fail(`No message with id ${messageId}`));

      const { download = false } = request.query as { download?: boolean };
      const media = message.hasMedia
        ? download
          ? await downloadMessageMedia(message)
          : await describeStoredMedia(messageId)
        : null;

      return ok(await mapMessage(message, media));
    },
  });
};
