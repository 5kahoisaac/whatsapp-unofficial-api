import { z } from 'zod';

/**
 * Zod mirrors of the DTOs in src/types/dto.ts, used as OpenAPI response schemas.
 *
 * These are also the serializer's contract: a field missing here is stripped
 * from the response. `tests/openapi.test.ts` asserts a fully-populated message
 * survives the round trip, so drift fails the suite rather than silently
 * dropping data.
 */

export const meSchema = z
  .object({
    id: z.string(),
    pushname: z.string().nullable(),
    platform: z.string().nullable(),
    phone: z.string().nullable(),
  })
  .describe('The linked WhatsApp account');

export const sessionStatusSchema = z.enum([
  'initializing',
  'qr',
  'authenticated',
  'loading',
  'ready',
  'disconnected',
  'auth_failure',
  'destroyed',
]);

export const sessionStateSchema = z.object({
  sessionId: z.string(),
  status: sessionStatusSchema,
  me: meSchema.nullable(),
  readyForSeconds: z.number().nullable().describe('Seconds since the client reached ready'),
  lastError: z.string().nullable(),
  qrAvailable: z.boolean(),
  qrAttempts: z.number(),
  reconnectAttempts: z.number(),
});

export const healthSchema = z.object({
  status: sessionStatusSchema,
  me: meSchema.nullable(),
  uptime: z.number().describe('Process uptime in seconds'),
  readyForSeconds: z.number().nullable(),
  qrAvailable: z.boolean(),
  lastError: z.string().nullable(),
  memoryMb: z.number(),
});

export const mediaSchema = z.object({
  url: z.string().nullable().describe('Authenticated download path, e.g. /media/<name>.jpg'),
  mimetype: z.string().nullable(),
  filename: z.string().nullable(),
  size: z.number().nullable().describe('Bytes'),
  skippedReason: z
    .string()
    .nullable()
    .describe('too_large | disabled | failed | not_downloaded when the bytes are absent'),
});

export const messageSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  chatId: z.string(),
  from: z.string().nullable(),
  to: z.string().nullable(),
  author: z.string().nullable().describe('Sender JID inside a group; null for 1:1 chats'),
  fromMe: z.boolean(),
  isGroup: z.boolean(),
  type: z.string().describe('chat | image | video | audio | ptt | document | sticker | location | vcard | poll_creation | reaction'),
  timestamp: z.number().describe('Unix seconds'),
  body: z.string().nullable().describe('Text content; null for media messages'),
  caption: z.string().nullable().describe('Media caption, when present'),
  hasMedia: z.boolean(),
  media: mediaSchema.nullable(),
  isForwarded: z.boolean(),
  forwardingScore: z.number(),
  isStatus: z.boolean(),
  isEphemeral: z.boolean(),
  mentionedIds: z.array(z.string()),
  quoted: z
    .object({
      id: z.string(),
      from: z.string().nullable(),
      type: z.string(),
      body: z.string().nullable(),
    })
    .nullable(),
  location: z
    .object({
      latitude: z.number().nullable(),
      longitude: z.number().nullable(),
      description: z.string().nullable(),
    })
    .nullable(),
  vcards: z.array(z.string()),
  ack: z.number().nullable().describe('-1 error, 0 pending, 1 server, 2 device, 3 read, 4 played'),
  links: z.array(z.string()),
});

export const chatSchema = z.object({
  id: z.string(),
  name: z.string().nullable(),
  isGroup: z.boolean(),
  isReadOnly: z.boolean(),
  isMuted: z.boolean(),
  isArchived: z.boolean(),
  isPinned: z.boolean(),
  unreadCount: z.number(),
  timestamp: z.number().nullable(),
  lastMessage: z
    .object({
      id: z.string(),
      body: z.string().nullable(),
      type: z.string(),
      timestamp: z.number(),
      fromMe: z.boolean(),
      ack: z.number().nullable(),
      author: z.string().nullable(),
    })
    .nullable(),
  participantCount: z.number().nullable(),
  hasActivity: z.boolean().describe('False for a contact with no conversation yet'),
});

export const contactSchema = z.object({
  id: z.string(),
  number: z.string().nullable(),
  name: z.string().nullable(),
  pushname: z.string().nullable(),
  shortName: z.string().nullable(),
  isMe: z.boolean(),
  isUser: z.boolean(),
  isGroup: z.boolean(),
  isMyContact: z.boolean(),
  isBlocked: z.boolean(),
});

export const sentMessageSchema = z.object({
  id: z.string(),
  chatId: z.string(),
  timestamp: z.number(),
  ack: z.number().nullable(),
  type: z.string(),
});

/** One entry per recipient — a partial failure reports per-chat, not all-or-nothing. */
export const sendResultSchema = z.array(
  z.union([
    z.object({ chatId: z.string(), ok: z.literal(true), message: sentMessageSchema }),
    z.object({ chatId: z.string(), ok: z.literal(false), error: z.string() }),
  ]),
);
