import { vi } from 'vitest';

import type { SentMessageDto, SessionStateDto } from '../../src/types/dto.js';

/**
 * Stand-in for the WhatsApp client. The API layer only ever touches these
 * methods, so tests can exercise every route without launching a browser.
 */
export function createFakeClient() {
  const state: SessionStateDto = {
    sessionId: 'default',
    status: 'ready',
    me: { id: '5511999999999@c.us', pushname: 'Test', platform: 'android', phone: '5511999999999' },
    readyForSeconds: 42,
    lastError: null,
    qrAvailable: false,
    qrAttempts: 0,
    reconnectAttempts: 0,
  };

  let qr: string | null = null;

  return {
    mutableState: state,
    setQr(value: string | null) {
      qr = value;
      state.qrAvailable = value !== null;
    },
    state: {
      snapshot: () => ({ ...state }),
      get status() {
        return state.status;
      },
      get qr() {
        return qr;
      },
      get qrAttempts() {
        return state.qrAttempts;
      },
    },
    requireReady: vi.fn(() => ({}) as never),
    sendMessage: vi.fn(
      async (chatId: string): Promise<SentMessageDto> => ({
        id: `true_${chatId}_ABC123`,
        chatId,
        timestamp: 1_700_000_000,
        ack: 1,
        type: 'chat',
      }),
    ),
    getChats: vi.fn(async () => [] as unknown[]),
    getChatSummaries: vi.fn(async () => [] as unknown[]),
    getChatById: vi.fn(async () => ({}) as never),
    getContacts: vi.fn(async () => [] as unknown[]),
    fetchMessages: vi.fn(async () => [] as unknown[]),
    markSeen: vi.fn(async () => undefined),
    logout: vi.fn(async () => undefined),
    restart: vi.fn(async () => undefined),
    shutdown: vi.fn(async () => undefined),
    start: vi.fn(async () => undefined),
    onClientCreated: vi.fn(),
  };
}

export type FakeClient = ReturnType<typeof createFakeClient>;
