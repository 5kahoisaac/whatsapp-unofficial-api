/**
 * Minimal shapes for the parts of whatsapp-web.js's injected page helpers that
 * the chat-list fallback touches. This describes someone else's minified
 * runtime, so every field is optional and every read is guarded.
 */
export interface RawChatModel {
  id?: { _serialized?: string };
  name?: string | null;
  formattedTitle?: string | null;
  isGroup?: boolean;
  isReadOnly?: boolean;
  isMuted?: boolean;
  archive?: boolean;
  archived?: boolean;
  pin?: boolean;
  pinned?: boolean;
  unreadCount?: number;
  t?: number;
  timestamp?: number;
  groupMetadata?: { participants?: unknown[]; subject?: string | null };
  contact?: { name?: string | null; pushname?: string | null; formattedName?: string | null };
  lastReceivedKey?: unknown;
  /** The chat's message collection; `getLast()` is the preview line's source. */
  msgs?: { getLast?: () => RawMessageModel | null | undefined };
}

/** `window.WWebJS`, injected by whatsapp-web.js. */
export interface WWebJSHelpers {
  getChats?: () => Promise<unknown[]>;
  getChatModel: (...args: unknown[]) => Promise<unknown>;
}

/** Just the slice of Puppeteer's Page we use. */
export interface PuppeteerPage {
  evaluate<T>(fn: () => T | Promise<T>): Promise<T>;
  /** Puppeteer also accepts raw source, which no transpiler has touched. */
  evaluate<T>(script: string): Promise<T>;
}

/** What WhatsApp's download manager hands back. */
export interface RawDownloadedMedia {
  data: string;
  mimetype: string | null;
  filename: string | null;
  filesize: number | null;
}

/** Just the fields the chat-list preview reads off a message model. */
export interface RawMessageModel {
  id?: { _serialized?: string; fromMe?: boolean };
  body?: string | null;
  caption?: string | null;
  type?: string;
  t?: number;
  ack?: number;
  author?: { _serialized?: string } | string | null;
}
