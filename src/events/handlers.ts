import type { Client as WAClient, Message } from 'whatsapp-web.js';

import { env } from '../config/env.js';
import { eventLogger } from '../logger.js';
import type { MediaDto } from '../types/dto.js';
import { downloadMessageMedia } from '../utils/media.js';
import { serializedId } from '../utils/wa-id.js';
import { bus } from './bus.js';
import { dispatchMessageWebhook } from './webhook.js';
import { describeMessage, mapMessage, passesInboundFilter, toLogEntry } from './message-mapper.js';

/**
 * Registers every inbound WhatsApp listener.
 *
 * Handlers must never throw: an unhandled rejection inside a whatsapp-web.js
 * listener takes the whole process down, and a malformed message is not a
 * reason to drop the session.
 */
export function registerMessageHandlers(client: WAClient): void {
  const handle = (kind: 'message' | 'message_create') => async (message: Message) => {
    try {
      // `message_create` fires for our own outbound messages too; `message` does not.
      if (kind === 'message_create' && !message.fromMe) return;

      const media: MediaDto | null = message.hasMedia ? await downloadMessageMedia(message) : null;
      const dto = await mapMessage(message, media);

      if (!passesInboundFilter(dto)) {
        eventLogger.debug({ messageId: dto.id, chatId: dto.chatId }, 'message filtered out');
        return;
      }

      // Resolve display names for the log line only. Both are served from
      // whatsapp-web.js's in-memory store, so this costs no extra round trip.
      let senderName: string | null = null;
      let chatName: string | null = null;
      try {
        senderName = (await message.getContact()).pushname || null;
        if (dto.isGroup) chatName = (await message.getChat()).name || null;
      } catch {
        // Names are cosmetic — never let a lookup failure drop the message.
      }

      eventLogger.info(
        { ...toLogEntry(dto), senderName, chatName },
        describeMessage(dto, senderName, chatName),
      );
      bus.publish(kind, dto);

      // Fire-and-forget: a slow endpoint must not stall message handling.
      if (kind === 'message') dispatchMessageWebhook(dto);

      if (env.MARK_SEEN_ON_RECEIVE && kind === 'message' && !dto.fromMe) {
        const chat = await message.getChat();
        await chat.sendSeen();
      }
    } catch (error) {
      eventLogger.error({ err: (error as Error).message, kind }, 'failed to handle message event');
    }
  };

  client.on('message', handle('message'));
  client.on('message_create', handle('message_create'));

  client.on('message_ack', (message: Message, ack: number) => {
    try {
      eventLogger.debug({ messageId: serializedId(message.id), ack }, 'ack update');
      bus.publish('message_ack', {
        messageId: serializedId(message.id),
        chatId: message.fromMe ? message.to : message.from,
        ack,
      });
    } catch (error) {
      eventLogger.error({ err: (error as Error).message }, 'failed to handle ack');
    }
  });

  client.on('message_revoke_everyone', (_after: Message, before?: Message | null) => {
    try {
      eventLogger.info({ messageId: serializedId(before?.id) || null }, 'message revoked for everyone');
      bus.publish('message_revoked', {
        scope: 'everyone',
        messageId: serializedId(before?.id) || null,
        chatId: before?.from ?? null,
      });
    } catch (error) {
      eventLogger.error({ err: (error as Error).message }, 'failed to handle revoke');
    }
  });

  client.on('message_revoke_me', (message: Message) => {
    try {
      eventLogger.info({ messageId: serializedId(message.id) }, 'message revoked for me');
      bus.publish('message_revoked', {
        scope: 'me',
        messageId: serializedId(message.id),
        chatId: message.from ?? null,
      });
    } catch (error) {
      eventLogger.error({ err: (error as Error).message }, 'failed to handle revoke');
    }
  });

  client.on('media_uploaded', (message: Message) => {
    eventLogger.debug({ messageId: serializedId(message.id) }, 'media uploaded');
  });
}
