import { rm } from 'node:fs/promises';
import path from 'node:path';

import qrcodeTerminal from 'qrcode-terminal';
import pkg from 'whatsapp-web.js';
import type { Chat, Client as WAClient, Contact, Message, MessageContent, MessageSendOptions } from 'whatsapp-web.js';

import { env } from '../config/env.js';
import { CHROME_NOT_FOUND_HINT, resolveChromePath } from '../config/puppeteer.js';
import { bus } from '../events/bus.js';
import { clientLogger } from '../logger.js';
import type { SentMessageDto, SessionStateDto } from '../types/dto.js';
import { PacedQueue, backoffDelay, sleep } from '../utils/backoff.js';
import { qrFingerprint } from '../utils/redact.js';
import { SessionState } from './state.js';

// whatsapp-web.js is CommonJS; named imports are only available off the default export.
const { Client, LocalAuth } = pkg;

export class WhatsAppNotReadyError extends Error {
  constructor(public readonly state: SessionStateDto) {
    super(`WhatsApp client is not ready (status: ${state.status})`);
    this.name = 'WhatsAppNotReadyError';
  }
}

/**
 * Owns the whatsapp-web.js client: boot, QR, auth, reconnect, teardown.
 *
 * Everything above this layer talks to `state.snapshot()` and the typed helpers
 * below — the raw `Client` and its Puppeteer page never leave this file.
 */
export class WhatsAppClient {
  readonly state = new SessionState(env.SESSION_ID);

  #client: WAClient | null = null;
  #sendQueue = new PacedQueue(env.SEND_MIN_INTERVAL_MS);
  #shuttingDown = false;
  #reconnectTimer: NodeJS.Timeout | null = null;

  /** Registered by src/events/handlers.ts before `start()` so no early event is lost. */
  #messageHooks: Array<(client: WAClient) => void> = [];

  onClientCreated(hook: (client: WAClient) => void): void {
    this.#messageHooks.push(hook);
  }

  get raw(): WAClient {
    if (!this.#client) throw new WhatsAppNotReadyError(this.state.snapshot());
    return this.#client;
  }

  /** Guard used by every route that touches WhatsApp. */
  requireReady(): WAClient {
    if (!this.#client || this.state.status !== 'ready') {
      throw new WhatsAppNotReadyError(this.state.snapshot());
    }
    return this.#client;
  }

  async start(): Promise<void> {
    if (this.#client) return;

    const executablePath = resolveChromePath();
    if (executablePath) {
      clientLogger.info({ executablePath }, 'using browser');
    } else {
      clientLogger.warn(CHROME_NOT_FOUND_HINT);
    }

    const client = new Client({
      authStrategy: new LocalAuth({
        clientId: env.SESSION_ID,
        dataPath: path.resolve(env.SESSION_PATH),
      }),
      puppeteer: {
        headless: env.HEADLESS,
        args: env.puppeteerArgs,
        ...(executablePath ? { executablePath } : {}),
      },
      ...(env.USER_AGENT ? { userAgent: env.USER_AGENT } : {}),
    });

    this.#client = client;
    this.#wireLifecycleEvents(client);
    for (const hook of this.#messageHooks) hook(client);

    this.state.setStatus('initializing');
    bus.publish('status', this.state.snapshot());
    clientLogger.info({ headless: env.HEADLESS }, 'launching WhatsApp Web client');

    try {
      await client.initialize();
    } catch (error) {
      const message = (error as Error).message;
      this.state.setError(message);
      this.state.setStatus('disconnected');
      clientLogger.error({ err: message }, 'client initialize failed');
      this.#scheduleReconnect();
    }
  }

  #wireLifecycleEvents(client: WAClient): void {
    client.on('qr', (qr: string) => {
      this.state.setQr(qr);

      // The QR *is* a login credential — only a fingerprint goes to the log sink.
      // The scannable code goes to stdout via qrcode-terminal, which is not the logger.
      clientLogger.info(
        { attempt: this.state.qrAttempts, qr: qrFingerprint(qr) },
        'QR code generated — scan it with WhatsApp > Linked devices',
      );
      qrcodeTerminal.generate(qr, { small: true });

      bus.publish('qr', { qr, attempt: this.state.qrAttempts });
      bus.publish('status', this.state.snapshot());

      if (this.state.qrAttempts >= env.MAX_QR_RETRIES) {
        clientLogger.warn({ attempts: this.state.qrAttempts }, 'max QR retries reached, restarting client');
        void this.restart();
      }
    });

    client.on('authenticated', () => {
      this.state.clearQr();
      this.state.setStatus('authenticated');
      clientLogger.info('authenticated');
      bus.publish('authenticated', this.state.snapshot());
      bus.publish('status', this.state.snapshot());
    });

    client.on('loading_screen', (percent: number, message: string) => {
      this.state.setStatus('loading');
      clientLogger.debug({ percent, message }, 'loading WhatsApp Web');
      bus.publish('status', this.state.snapshot());
    });

    client.on('auth_failure', (message: string) => {
      this.state.setError(message);
      this.state.setStatus('auth_failure');
      clientLogger.error({ reason: message }, 'authentication failed — stored session is likely invalid');
      bus.publish('auth_failure', this.state.snapshot());
      this.#scheduleReconnect();
    });

    client.on('ready', () => {
      const info = client.info;
      this.state.setMe({
        id: info?.wid?._serialized ?? '',
        pushname: info?.pushname ?? null,
        platform: info?.platform ?? null,
        phone: info?.wid?.user ?? null,
      });
      this.state.setStatus('ready');
      clientLogger.info({ me: info?.wid?._serialized, pushname: info?.pushname }, 'client ready');
      bus.publish('ready', this.state.snapshot());
      bus.publish('status', this.state.snapshot());
    });

    client.on('disconnected', (reason: string) => {
      this.state.setError(String(reason));
      this.state.setStatus('disconnected');
      clientLogger.warn({ reason }, 'client disconnected');
      bus.publish('disconnected', this.state.snapshot());
      this.#scheduleReconnect();
    });
  }

  /**
   * Reconnect with full-jitter exponential backoff. Tight retry loops against
   * WhatsApp Web are a ban signal, so the delay is never skipped.
   */
  #scheduleReconnect(): void {
    if (this.#shuttingDown || this.#reconnectTimer) return;

    const attempt = this.state.nextReconnectAttempt();
    const delay = backoffDelay(attempt, env.RECONNECT_BASE_DELAY_MS, env.RECONNECT_MAX_DELAY_MS);
    clientLogger.info({ attempt, delayMs: delay }, 'scheduling reconnect');

    this.#reconnectTimer = setTimeout(() => {
      this.#reconnectTimer = null;
      void this.restart().catch((error) => {
        clientLogger.error({ err: (error as Error).message }, 'reconnect failed');
        this.#scheduleReconnect();
      });
    }, delay);
  }

  /** Tear down the browser and start a fresh client, keeping stored auth. */
  async restart(): Promise<void> {
    await this.#destroyClient();
    if (this.#shuttingDown) return;
    await sleep(500);
    await this.start();
  }

  async #destroyClient(): Promise<void> {
    const client = this.#client;
    this.#client = null;
    if (!client) return;
    try {
      await client.destroy();
    } catch (error) {
      clientLogger.warn({ err: (error as Error).message }, 'error while destroying client');
    }
  }

  /** Log out of WhatsApp and delete stored credentials — next start shows a fresh QR. */
  async logout(): Promise<void> {
    const client = this.#client;
    if (client) {
      try {
        await client.logout();
      } catch (error) {
        clientLogger.warn({ err: (error as Error).message }, 'logout call failed, forcing local wipe');
      }
    }
    await this.#destroyClient();
    await rm(path.resolve(env.SESSION_PATH), { recursive: true, force: true });
    this.state.setMe(null);
    this.state.clearQr();
    this.state.resetReconnectAttempts();
    this.state.setStatus('destroyed');
    clientLogger.info('session destroyed');
    bus.publish('status', this.state.snapshot());
  }

  /** Close the browser cleanly. LocalAuth flushes session state on destroy. */
  async shutdown(): Promise<void> {
    this.#shuttingDown = true;
    if (this.#reconnectTimer) {
      clearTimeout(this.#reconnectTimer);
      this.#reconnectTimer = null;
    }
    await this.#destroyClient();
    this.state.setStatus('destroyed');
    clientLogger.info('client shut down');
  }

  // ---- Operations used by the API layer -------------------------------------

  /** All outbound sends go through the paced queue. Never call `client.sendMessage` directly. */
  async sendMessage(
    chatId: string,
    content: MessageContent,
    options?: MessageSendOptions,
  ): Promise<SentMessageDto> {
    const client = this.requireReady();
    const sent = await this.#sendQueue.run(() => client.sendMessage(chatId, content, options));
    return {
      id: sent.id._serialized,
      chatId,
      timestamp: sent.timestamp,
      ack: sent.ack ?? null,
      type: sent.type,
    };
  }

  async getChats(): Promise<Chat[]> {
    return this.requireReady().getChats();
  }

  async getChatById(chatId: string): Promise<Chat> {
    return this.requireReady().getChatById(chatId);
  }

  async getContacts(): Promise<Contact[]> {
    return this.requireReady().getContacts();
  }

  async fetchMessages(chatId: string, limit: number): Promise<Message[]> {
    const chat = await this.getChatById(chatId);
    return chat.fetchMessages({ limit });
  }

  async markSeen(chatId: string): Promise<void> {
    const chat = await this.getChatById(chatId);
    await chat.sendSeen();
  }
}

export const whatsapp = new WhatsAppClient();
