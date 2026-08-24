import type { Chat, Contact, GroupChat } from 'whatsapp-web.js';

import type { ChatDto, ContactDto } from '../types/dto.js';

/**
 * whatsapp-web.js leaves fields undefined on some chats — archived ones and
 * read-only broadcasts especially. Every field is coerced to a definite value
 * here, because the DTO is a total type and the response schema rejects
 * undefined outright (which surfaces as a 500, not a missing field).
 */
export function mapChat(chat: Chat): ChatDto {
  const group = chat.isGroup ? (chat as GroupChat) : null;
  const last = chat.lastMessage;

  return {
    id: chat.id._serialized,
    name: chat.name || null,
    isGroup: Boolean(chat.isGroup),
    isReadOnly: Boolean(chat.isReadOnly),
    isMuted: Boolean(chat.isMuted),
    isArchived: Boolean(chat.archived),
    isPinned: Boolean(chat.pinned),
    unreadCount: Number.isFinite(chat.unreadCount) ? chat.unreadCount : 0,
    timestamp: Number.isFinite(chat.timestamp) ? chat.timestamp : null,
    lastMessage: last
      ? {
          id: last.id?._serialized ?? '',
          body: last.body || null,
          type: last.type ?? 'unknown',
          timestamp: Number.isFinite(last.timestamp) ? last.timestamp : 0,
          fromMe: Boolean(last.fromMe),
          ack: Number.isFinite(last.ack) ? last.ack : null,
          author: last.author ?? null,
        }
      : null,
    participantCount: group?.participants?.length ?? null,
    hasActivity: Boolean(last) || (Number.isFinite(chat.timestamp) && chat.timestamp > 0),
  };
}

export function mapContact(contact: Contact): ContactDto {
  return {
    id: contact.id._serialized,
    number: contact.number || null,
    name: contact.name || null,
    pushname: contact.pushname || null,
    shortName: contact.shortName || null,
    isMe: Boolean(contact.isMe),
    isUser: Boolean(contact.isUser),
    isGroup: Boolean(contact.isGroup),
    isMyContact: Boolean(contact.isMyContact),
    isBlocked: Boolean(contact.isBlocked),
  };
}
