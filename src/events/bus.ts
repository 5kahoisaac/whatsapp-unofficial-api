import { EventEmitter } from 'node:events';

import { env } from '../config/env.js';
import type { GatewayEvent } from '../types/dto.js';

/**
 * In-process fan-out between the WhatsApp client and every WebSocket subscriber.
 * Deliberately simple: swapping this for Redis pub/sub later only changes this file.
 */
class GatewayBus extends EventEmitter {
  /** Last QR frame, replayed to clients that connect mid-login. */
  #lastQr: GatewayEvent | null = null;

  constructor() {
    super();
    this.setMaxListeners(0);
  }

  publish<T>(event: GatewayEvent<T>['event'], data: T): void {
    const frame: GatewayEvent<T> = {
      event,
      sessionId: env.SESSION_ID,
      at: new Date().toISOString(),
      data,
    };
    if (event === 'qr') this.#lastQr = frame as GatewayEvent;
    if (event === 'ready' || event === 'authenticated') this.#lastQr = null;
    this.emit('gateway', frame);
  }

  get lastQr(): GatewayEvent | null {
    return this.#lastQr;
  }

  subscribe(listener: (frame: GatewayEvent) => void): () => void {
    this.on('gateway', listener);
    return () => this.off('gateway', listener);
  }
}

export const bus = new GatewayBus();
