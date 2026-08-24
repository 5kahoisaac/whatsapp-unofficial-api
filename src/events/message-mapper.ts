import type { Message } from 'whatsapp-web.js';

import { env } from '../config/env.js';
import type { MediaDto, MessageDto, QuotedMessageDto } from '../types/dto.js';
import { truncateForLog } from '../utils/redact.js';
import { serializedId } from '../utils/wa-id.js';

const STATUS_BROADCAST_JID = 'status@broadcast';

function isGroupJid(jid: string | null | undefined): boolean {
  return typeof jid === 'string' && jid.endsWith('@g.us');
}

async function mapQuoted(message: Message): Promise<QuotedMessageDto | null> {
  if (!message.hasQuotedMsg) return null;
  try {
    const quoted = await message.getQuotedMessage();
    return {
      id: serializedId(quoted.id),
      from: quoted.from ?? null,
      type: quoted.type,
      body: quoted.body || null,
    };
  } catch {
    // The quoted message may no longer exist locally — not worth failing the map.
    return null;
  }
}

/**
 * whatsapp-web.js `Message` → public `MessageDto`.
 *
 * Two things worth knowing:
 *  - For media messages, `message.body` holds the *caption*, not text. We surface
 *    both fields so callers never have to know that.
 *  - `media` is passed in rather than downloaded here, so mapping stays pure and
 *    fast; the handler decides whether a download is wanted.
 */
export async function mapMessage(message: Message, media: MediaDto | null): Promise<MessageDto> {
  const chatId = message.fromMe ? (message.to ?? message.from) : message.from;
  const isGroup = isGroupJid(chatId);
  const hasCaption = message.hasMedia && Boolean(message.body);

  return {
    id: serializedId(message.id),
    sessionId: env.SESSION_ID,
    chatId: chatId ?? '',
    from: message.from ?? null,
    to: message.to ?? null,
    author: isGroup ? (message.author ?? null) : null,
    fromMe: Boolean(message.fromMe),
    isGroup,
    type: message.type ?? 'unknown',
    timestamp: Number.isFinite(message.timestamp) ? message.timestamp : 0,
    body: message.hasMedia ? null : message.body || null,
    caption: hasCaption ? message.body : null,
    hasMedia: Boolean(message.hasMedia),
    media,
    isForwarded: Boolean(message.isForwarded),
    forwardingScore: Number.isFinite(message.forwardingScore) ? message.forwardingScore : 0,
    isStatus: Boolean(message.isStatus ?? chatId === STATUS_BROADCAST_JID),
    isEphemeral: Boolean(message.isEphemeral),
    mentionedIds: (message.mentionedIds ?? []).map(String),
    quoted: await mapQuoted(message),
    location: message.location
      ? {
          latitude: Number(message.location.latitude) || null,
          longitude: Number(message.location.longitude) || null,
          description: message.location.description ?? null,
        }
      : null,
    vcards: message.vCards ?? [],
    ack: Number.isFinite(message.ack) ? message.ack : null,
    links: (message.links ?? []).map((link) => link.link),
  };
}

/** Should this message be surfaced, given INBOUND_CHAT_FILTER / IGNORE_STATUS_BROADCAST? */
export function passesInboundFilter(dto: MessageDto): boolean {
  if (env.IGNORE_STATUS_BROADCAST && (dto.isStatus || dto.chatId === STATUS_BROADCAST_JID)) return false;
  if (env.INBOUND_CHAT_FILTER === 'private' && dto.isGroup) return false;
  if (env.INBOUND_CHAT_FILTER === 'group' && !dto.isGroup) return false;
  return true;
}

const PREVIEW_MAX = 120;

/** Short human-readable stand-in for a message's content, by type. */
function describeContent(dto: MessageDto): string {
  const text = dto.body ?? dto.caption;
  if (text) return truncateForLog(text, PREVIEW_MAX) ?? '';

  switch (dto.type) {
    case 'image':
    case 'video':
    case 'sticker':
    case 'audio':
    case 'ptt':
      return `[${dto.type}]`;
    case 'document':
      return `[document${dto.media?.filename ? ` ${dto.media.filename}` : ''}]`;
    case 'location':
      return `[location ${dto.location?.latitude ?? '?'},${dto.location?.longitude ?? '?'}]`;
    case 'vcard':
    case 'multi_vcard':
      return `[contact card]`;
    default:
      return `[${dto.type}]`;
  }
}

/**
 * One-line summary for the log message itself, e.g.
 *   `msg from Alice (5511999999999@c.us): hey there`
 *   `msg in Team Chat / Bob: [image]`
 *
 * The structured fields still carry everything; this is the line a human reads.
 */
export function describeMessage(dto: MessageDto, senderName?: string | null, chatName?: string | null): string {
  const who = senderName ?? dto.author ?? dto.from ?? 'unknown';
  const direction = dto.fromMe ? 'sent to' : 'from';

  const where = dto.isGroup
    ? `${chatName ?? dto.chatId} / ${who}`
    : `${who}${senderName ? ` (${dto.chatId})` : ''}`;

  return `msg ${direction} ${where}: ${describeContent(dto)}`;
}

/**
 * A log-safe projection. Bodies are truncated and media is reduced to metadata,
 * so no base64 payload can reach a log sink through this path.
 */
export function toLogEntry(dto: MessageDto): Record<string, unknown> {
  return {
    messageId: dto.id,
    chatId: dto.chatId,
    from: dto.from,
    author: dto.author,
    fromMe: dto.fromMe,
    isGroup: dto.isGroup,
    type: dto.type,
    timestamp: dto.timestamp,
    body: truncateForLog(dto.body),
    caption: truncateForLog(dto.caption),
    hasMedia: dto.hasMedia,
    mimetype: dto.media?.mimetype ?? null,
    filename: dto.media?.filename ?? null,
    mediaSize: dto.media?.size ?? null,
    mediaPath: dto.media?.url ?? null,
    mediaSkipped: dto.media?.skippedReason ?? null,
    isForwarded: dto.isForwarded,
    isStatus: dto.isStatus,
    isEphemeral: dto.isEphemeral,
    mentionedIds: dto.mentionedIds,
    quotedMessageId: dto.quoted?.id ?? null,
    ack: dto.ack,
  };
}
