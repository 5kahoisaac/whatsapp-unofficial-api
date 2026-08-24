import type { MeDto, SessionStateDto, SessionStatus } from '../types/dto.js';

/**
 * Session state lives in one mutable holder rather than being scattered across
 * the client wrapper. Every read goes through `snapshot()`, which is the shape
 * `/health` and the WebSocket `status` event both serve.
 */
export class SessionState {
  #status: SessionStatus = 'initializing';
  #me: MeDto | null = null;
  #readyAt: number | null = null;
  #lastError: string | null = null;
  #qr: string | null = null;
  #qrAttempts = 0;
  #reconnectAttempts = 0;

  constructor(private readonly sessionId: string) {}

  get status(): SessionStatus {
    return this.#status;
  }

  get qr(): string | null {
    return this.#qr;
  }

  get qrAttempts(): number {
    return this.#qrAttempts;
  }

  get reconnectAttempts(): number {
    return this.#reconnectAttempts;
  }

  setStatus(status: SessionStatus): void {
    this.#status = status;
    if (status === 'ready') {
      this.#readyAt = Date.now();
      this.#qr = null;
      this.#qrAttempts = 0;
      this.#reconnectAttempts = 0;
      this.#lastError = null;
    }
    if (status === 'disconnected' || status === 'auth_failure' || status === 'destroyed') {
      this.#readyAt = null;
    }
  }

  setQr(qr: string): void {
    this.#qr = qr;
    this.#qrAttempts += 1;
    this.#status = 'qr';
  }

  clearQr(): void {
    this.#qr = null;
    this.#qrAttempts = 0;
  }

  setMe(me: MeDto | null): void {
    this.#me = me;
  }

  setError(message: string | null): void {
    this.#lastError = message;
  }

  nextReconnectAttempt(): number {
    this.#reconnectAttempts += 1;
    return this.#reconnectAttempts;
  }

  resetReconnectAttempts(): void {
    this.#reconnectAttempts = 0;
  }

  snapshot(): SessionStateDto {
    return {
      sessionId: this.sessionId,
      status: this.#status,
      me: this.#me,
      readyForSeconds: this.#readyAt === null ? null : Math.floor((Date.now() - this.#readyAt) / 1000),
      lastError: this.#lastError,
      qrAvailable: this.#qr !== null,
      qrAttempts: this.#qrAttempts,
      reconnectAttempts: this.#reconnectAttempts,
    };
  }
}
