import type { Message, SessionState } from './api';

/**
 * Shared live-event store.
 *
 * One WebSocket for the whole app. Pages read the reactive fields below rather
 * than polling, and incoming messages are merged into the visible state instead
 * of triggering a full refetch — a refetch per message would hammer WhatsApp
 * Web, which is exactly the traffic pattern that gets an account flagged.
 */
export type ConnectionState = 'connecting' | 'open' | 'closed';

interface Frame {
  event: string;
  data: unknown;
}

class EventStore {
  connection = $state<ConnectionState>('connecting');
  session = $state<SessionState | null>(null);
  /** When `session` last changed, so a stale frame never beats a fresh poll. */
  sessionAt = $state(0);

  /** Newest inbound/outbound message, whatever chat it belongs to. */
  lastMessage = $state<Message | null>(null);
  /** Bumped on every message, so effects can depend on "something arrived". */
  messageTick = $state(0);
  /** Delivery-ack updates, keyed by message id. */
  acks = $state<Record<string, number>>({});

  #socket: WebSocket | null = null;
  #retry: ReturnType<typeof setTimeout> | null = null;
  #closed = false;
  #backoffMs = 1_000;

  connect(): void {
    if (this.#socket) return;
    this.#closed = false;
    this.#open();
  }

  #open(): void {
    this.connection = this.#socket ? 'connecting' : 'connecting';
    const url = `${globalThis.location.origin.replace(/^http/, 'ws')}/ws/events`;
    const socket = new WebSocket(url);
    this.#socket = socket;

    socket.addEventListener('open', () => {
      this.connection = 'open';
      this.#backoffMs = 1_000;
    });

    socket.addEventListener('message', (event) => {
      try {
        this.#handle(JSON.parse(event.data) as Frame);
      } catch {
        // A malformed frame must not tear down the stream.
      }
    });

    socket.addEventListener('close', () => {
      this.connection = 'closed';
      this.#socket = null;
      if (this.#closed) return;

      // Capped exponential backoff, so a restarting gateway isn't hammered.
      this.#retry = setTimeout(() => this.#open(), this.#backoffMs);
      this.#backoffMs = Math.min(this.#backoffMs * 2, 30_000);
    });

    socket.addEventListener('error', () => socket.close());
  }

  #handle(frame: Frame): void {
    switch (frame.event) {
      case 'status':
      case 'ready':
      case 'authenticated':
      case 'disconnected':
        this.session = frame.data as SessionState;
        this.sessionAt = Date.now();
        break;

      case 'message':
      case 'message_create':
        this.lastMessage = frame.data as Message;
        this.messageTick += 1;
        break;

      case 'message_ack': {
        const ack = frame.data as { messageId: string; ack: number };
        this.acks = { ...this.acks, [ack.messageId]: ack.ack };
        break;
      }
    }
  }

  disconnect(): void {
    this.#closed = true;
    if (this.#retry) clearTimeout(this.#retry);
    this.#socket?.close();
    this.#socket = null;
  }
}

export const events = new EventStore();
