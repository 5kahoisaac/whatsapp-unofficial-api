/**
 * Gateway API client.
 *
 * Auth rides on the httpOnly dashboard cookie — no API key is ever embedded in
 * page scripts, so a compromised bundle cannot leak one. A 401 means the
 * session lapsed; we reload, and the server hands back the login page.
 */
export interface ApiEnvelope<T> {
  success: boolean;
  data: T | null;
  error: string | null;
  meta?: Record<string, unknown>;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: 'same-origin',
    headers: { ...(init?.body ? { 'content-type': 'application/json' } : {}), ...init?.headers },
  });

  if (response.status === 401) {
    globalThis.location.reload();
    throw new ApiError('Session expired', 401);
  }

  const body = (await response.json().catch(() => null)) as ApiEnvelope<T> | null;

  if (!response.ok || !body?.success) {
    throw new ApiError(body?.error ?? `Request failed (${response.status})`, response.status);
  }

  return body.data as T;
}

export interface Me {
  id: string;
  pushname: string | null;
  platform: string | null;
  phone: string | null;
}

export interface SessionState {
  sessionId: string;
  status: string;
  me: Me | null;
  readyForSeconds: number | null;
  lastError: string | null;
  qrAvailable: boolean;
  qrAttempts: number;
  reconnectAttempts: number;
}

export interface Media {
  url: string | null;
  mimetype: string | null;
  filename: string | null;
  size: number | null;
  skippedReason: string | null;
}

export interface Message {
  id: string;
  chatId: string;
  from: string | null;
  author: string | null;
  fromMe: boolean;
  isGroup: boolean;
  type: string;
  timestamp: number;
  body: string | null;
  caption: string | null;
  hasMedia: boolean;
  media: Media | null;
  ack: number | null;
}

export interface Chat {
  hasActivity?: boolean;
  id: string;
  name: string | null;
  isGroup: boolean;
  unreadCount: number;
  timestamp: number | null;
  lastMessage: { body: string | null; type: string; timestamp: number; fromMe: boolean } | null;
  participantCount: number | null;
}

export interface Contact {
  id: string;
  number: string | null;
  name: string | null;
  pushname: string | null;
  isMyContact: boolean;
  isBlocked: boolean;
  isGroup: boolean;
}

export interface Page<T> {
  data: T;
  total: number;
  hasMore: boolean;
}

/** Like `request`, but keeps the pagination metadata the list pages need. */
async function requestWithMeta<T>(path: string): Promise<Page<T>> {
  const response = await fetch(path, { credentials: 'same-origin' });

  if (response.status === 401) {
    globalThis.location.reload();
    throw new ApiError('Session expired', 401);
  }

  const body = (await response.json().catch(() => null)) as
    | (ApiEnvelope<T> & { meta?: { total?: number; hasMore?: boolean } })
    | null;

  if (!response.ok || !body?.success) {
    throw new ApiError(body?.error ?? `Request failed (${response.status})`, response.status);
  }

  return {
    data: body.data as T,
    total: body.meta?.total ?? (Array.isArray(body.data) ? body.data.length : 0),
    hasMore: Boolean(body.meta?.hasMore),
  };
}

export interface GatewayConfig {
  sessionId: string;
  webhook: {
    enabled: boolean;
    url: string;
    signed: boolean;
    timeoutMs: number;
    maxAttempts: number;
    includeOwnMessages: boolean;
  };
  limits: {
    rateLimitMax: number;
    rateLimitWindowMs: number;
    sendMinIntervalMs: number;
    sendMaxRecipients: number;
    maxMediaSize: number;
  };
  media: { autoDownload: boolean; retentionHours: number };
}

export interface SelfTestResult {
  name: string;
  ok: boolean;
  detail: string;
  durationMs: number;
}

export interface WebhookTestResult {
  delivered: boolean;
  status: number | null;
  durationMs: number;
  error: string | null;
  signed: boolean;
}

/** Raw call used by the API console, so failures are shown rather than thrown. */
export async function rawCall(
  method: string,
  path: string,
  body?: string,
): Promise<{ status: number; durationMs: number; body: string }> {
  const startedAt = Date.now();

  const response = await fetch(path, {
    method,
    credentials: 'same-origin',
    ...(body ? { headers: { 'content-type': 'application/json' }, body } : {}),
  });

  const text = await response.text();
  let pretty = text;
  try {
    pretty = JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    // Not JSON (media bytes, HTML) — show it as-is.
  }

  return { status: response.status, durationMs: Date.now() - startedAt, body: pretty };
}

export const api = {
  session: () => request<SessionState>('/session'),
  qr: () => request<{ dataUrl: string }>('/session/qr?format=dataurl'),
  logout: () => request<unknown>('/session/logout', { method: 'POST' }),
  restart: () => request<unknown>('/session/restart', { method: 'POST' }),

  chats: (type: 'all' | 'private' | 'group' = 'all', offset = 0, limit = 100) =>
    requestWithMeta<Chat[]>(`/chats?limit=${limit}&offset=${offset}&type=${type}`),
  messages: (chatId: string, offset = 0, limit = 50) =>
    requestWithMeta<Message[]>(
      `/chats/${encodeURIComponent(chatId)}/messages?limit=${limit}&offset=${offset}`,
    ),
  markSeen: (chatId: string) =>
    request<unknown>(`/chats/${encodeURIComponent(chatId)}/seen`, { method: 'POST' }),

  contacts: (offset = 0, limit = 300, onlyMyContacts = false) =>
    requestWithMeta<Contact[]>(
      `/contacts?limit=${limit}&offset=${offset}&onlyMyContacts=${onlyMyContacts}`,
    ),

  sendText: (chatId: string, content: string) =>
    request<unknown>('/messages/send', {
      method: 'POST',
      body: JSON.stringify({ chatId, content }),
    }),

  sendMedia: (
    chatId: string,
    file: { type: string; base64: string; mimetype: string; filename: string; caption?: string },
    sendAudioAsVoice = false,
  ) =>
    request<unknown>('/messages/send', {
      method: 'POST',
      body: JSON.stringify({
        chatId,
        content: { ...file },
        options: sendAudioAsVoice ? { sendAudioAsVoice: true } : {},
      }),
    }),

  /** Fetch one message, optionally pulling its media if not already stored. */
  message: (messageId: string, download = false) =>
    request<Message>(`/messages/${encodeURIComponent(messageId)}?download=${download}`),

  config: () => request<GatewayConfig>('/diagnostics/config'),
  selfTest: () => request<SelfTestResult[]>('/diagnostics/self-test'),
  webhookTest: () => request<WebhookTestResult>('/diagnostics/webhook-test', { method: 'POST' }),

  dashboardLogout: () => fetch('/app/logout', { method: 'POST', credentials: 'same-origin' }),
};

/** Live event stream. The cookie authenticates the handshake. */
export function connectEvents(onEvent: (frame: { event: string; data: unknown }) => void): () => void {
  const url = `${globalThis.location.origin.replace(/^http/, 'ws')}/ws/events`;
  let socket: WebSocket | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let closed = false;

  const open = (): void => {
    socket = new WebSocket(url);
    socket.addEventListener('message', (event) => onEvent(JSON.parse(event.data)));
    socket.addEventListener('close', () => {
      // Reconnect unless the caller tore us down deliberately.
      if (!closed) retry = setTimeout(open, 3000);
    });
  };

  open();

  return () => {
    closed = true;
    if (retry) clearTimeout(retry);
    socket?.close();
  };
}
