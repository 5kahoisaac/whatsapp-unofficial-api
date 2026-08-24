import type { Chat, Contact, GroupChat } from 'whatsapp-web.js';

import type { ChatDto, ContactDto } from '../types/dto.js';

export function mapChat(chat: Chat): ChatDto {
  const group = chat.isGroup ? (chat as GroupChat) : null;

  return {
    id: chat.id._serialized,
    name: chat.name || null,
    isGroup: chat.isGroup,
    isReadOnly: chat.isReadOnly,
    isMuted: chat.isMuted,
    isArchived: chat.archived ?? false,
    isPinned: chat.pinned ?? false,
    unreadCount: chat.unreadCount ?? 0,
    timestamp: chat.timestamp ?? null,
    lastMessage: chat.lastMessage
      ? {
          id: chat.lastMessage.id._serialized,
          body: chat.lastMessage.body || null,
          type: chat.lastMessage.type,
          timestamp: chat.lastMessage.timestamp,
          fromMe: chat.lastMessage.fromMe,
        }
      : null,
    participantCount: group?.participants?.length ?? null,
  };
}

export function mapContact(contact: Contact): ContactDto {
  return {
    id: contact.id._serialized,
    number: contact.number || null,
    name: contact.name || null,
    pushname: contact.pushname || null,
    shortName: contact.shortName || null,
    isMe: contact.isMe,
    isUser: contact.isUser,
    isGroup: contact.isGroup,
    isMyContact: contact.isMyContact,
    isBlocked: contact.isBlocked,
  };
}
