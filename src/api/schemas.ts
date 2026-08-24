import { z } from 'zod';

import { env } from '../config/env.js';

/** WhatsApp JIDs: `<number>@c.us` for contacts, `<id>@g.us` for groups. */
export const chatIdSchema = z
  .string()
  .regex(/^[0-9]+(-[0-9]+)?@(c\.us|g\.us|lid)$/, 'chatId must look like 5511999999999@c.us or 1234567890-123@g.us');

const mediaSourceSchema = z
  .object({
    type: z.enum(['image', 'video', 'audio', 'document', 'sticker']),
    url: z.url().optional(),
    base64: z.string().min(1).optional(),
    path: z.string().min(1).optional(),
    caption: z.string().max(4096).optional(),
    filename: z.string().max(255).optional(),
    mimetype: z.string().max(255).optional(),
  })
  .refine(
    (value) => [value.url, value.base64, value.path].filter(Boolean).length === 1,
    'Provide exactly one of url, base64 or path',
  );

export const sendOptionsSchema = z
  .object({
    quotedMessageId: z.string().optional(),
    mentions: z.array(chatIdSchema).max(64).optional(),
    linkPreview: z.boolean().optional(),
    sendAudioAsVoice: z.boolean().optional(),
    sendMediaAsDocument: z.boolean().optional(),
    sendMediaAsSticker: z.boolean().optional(),
  })
  .default({});

export const sendMessageBodySchema = z
  .object({
    /** A single chat, or several — capped by SEND_MAX_RECIPIENTS to limit ban risk. */
    chatId: chatIdSchema.optional(),
    chatIds: z.array(chatIdSchema).min(1).max(env.SEND_MAX_RECIPIENTS).optional(),
    content: z.union([z.string().min(1).max(65536), mediaSourceSchema]),
    options: sendOptionsSchema.optional(),
  })
  .refine(
    (value) => Boolean(value.chatId) !== Boolean(value.chatIds),
    'Provide either chatId or chatIds, not both',
  );

export type SendMessageBody = z.infer<typeof sendMessageBodySchema>;
export type MediaSource = z.infer<typeof mediaSourceSchema>;

const booleanQuery = z
  .union([z.boolean(), z.string()])
  .transform((v) => (typeof v === 'boolean' ? v : v === 'true'));

export const listMessagesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  /** Unix seconds. Only messages strictly older than this are returned. */
  before: z.coerce.number().int().positive().optional(),
  /** Fetch media that isn't already on disk. Off by default — it is slow. */
  download: booleanQuery.default(false),
  /** Skip this many of the newest messages, for scrolling back through history. */
  offset: z.coerce.number().int().min(0).default(0),
});

export const messageQuerySchema = z.object({ download: booleanQuery.default(false) });

export const listChatsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).default(0),
  type: z.enum(['all', 'private', 'group']).default('all'),
  /**
   * WhatsApp keeps a Chat model for every contact, most with no conversation.
   * Only chats with real activity are returned unless this is set.
   */
  includeEmpty: z
    .union([z.boolean(), z.string()])
    .transform((v) => (typeof v === 'boolean' ? v : v === 'true'))
    .default(false),
});

export const listContactsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(2000).default(500),
  offset: z.coerce.number().int().min(0).default(0),
  onlyMyContacts: z
    .union([z.boolean(), z.string()])
    .transform((v) => (typeof v === 'boolean' ? v : v === 'true'))
    .default(false),
});

export const qrQuerySchema = z.object({
  format: z.enum(['text', 'png', 'dataurl']).default('text'),
});
