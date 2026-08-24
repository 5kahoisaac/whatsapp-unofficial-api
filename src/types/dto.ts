/**
 * Public-facing shapes. Nothing from whatsapp-web.js or Puppeteer crosses the
 * HTTP/WS boundary directly — every response is built from one of these.
 */

export type SessionStatus =
  | 'initializing'
  | 'qr'
  | 'authenticated'
  | 'loading'
  | 'ready'
  | 'disconnected'
  | 'auth_failure'
  | 'destroyed';

export interface MeDto {
  id: string;
  pushname: string | null;
  platform: string | null;
  phone: string | null;
}

export interface SessionStateDto {
  sessionId: string;
  status: SessionStatus;
  me: MeDto | null;
  /** Seconds since the client reached `ready`. Null while not ready. */
  readyForSeconds: number | null;
  lastError: string | null;
  qrAvailable: boolean;
  qrAttempts: number;
  reconnectAttempts: number;
}

export interface MediaDto {
  /** Authenticated download path, e.g. `/media/<messageId>.jpg`. Null if not downloaded. */
  url: string | null;
  mimetype: string | null;
  filename: string | null;
  /** Bytes, when known. */
  size: number | null;
  /** Set when download was skipped: `too_large`, `disabled`, or `failed`. */
  skippedReason: string | null;
}

export interface QuotedMessageDto {
  id: string;
  from: string | null;
  type: string;
  body: string | null;
}

export interface LocationDto {
  latitude: number | null;
  longitude: number | null;
  description: string | null;
}

export interface MessageDto {
  id: string;
  sessionId: string;
  chatId: string;
  from: string | null;
  to: string | null;
  /** Sender JID inside a group; null for 1:1 chats. */
  author: string | null;
  fromMe: boolean;
  isGroup: boolean;
  /** chat | image | video | audio | ptt | document | sticker | location | vcard | poll_creation | reaction | ... */
  type: string;
  timestamp: number;
  body: string | null;
  caption: string | null;
  hasMedia: boolean;
  media: MediaDto | null;
  isForwarded: boolean;
  forwardingScore: number;
  isStatus: boolean;
  isEphemeral: boolean;
  mentionedIds: string[];
  quoted: QuotedMessageDto | null;
  location: LocationDto | null;
  vcards: string[];
  /** Delivery ack: -1 error, 0 pending, 1 server, 2 device, 3 read, 4 played. */
  ack: number | null;
  links: string[];
}

export interface ChatDto {
  id: string;
  name: string | null;
  isGroup: boolean;
  isReadOnly: boolean;
  isMuted: boolean;
  isArchived: boolean;
  isPinned: boolean;
  unreadCount: number;
  timestamp: number | null;
  lastMessage:
    | (Pick<MessageDto, 'id' | 'body' | 'type' | 'timestamp' | 'fromMe' | 'ack'> & {
        /** Sender JID inside a group, for the "Name:" prefix. Null in 1:1 chats. */
        author: string | null;
      })
    | null;
  participantCount: number | null;
  /** False for a contact that has a Chat model but no conversation yet. */
  hasActivity: boolean;
}

export interface ContactDto {
  id: string;
  number: string | null;
  name: string | null;
  pushname: string | null;
  shortName: string | null;
  isMe: boolean;
  isUser: boolean;
  isGroup: boolean;
  isMyContact: boolean;
  isBlocked: boolean;
}

export interface SentMessageDto {
  id: string;
  chatId: string;
  timestamp: number;
  ack: number | null;
  type: string;
}

/** Envelope shared by every WebSocket frame. */
export interface GatewayEvent<T = unknown> {
  event:
    | 'qr'
    | 'status'
    | 'ready'
    | 'authenticated'
    | 'auth_failure'
    | 'disconnected'
    | 'message'
    | 'message_create'
    | 'message_ack'
    | 'message_revoked'
    | 'error';
  sessionId: string;
  at: string;
  data: T;
}
