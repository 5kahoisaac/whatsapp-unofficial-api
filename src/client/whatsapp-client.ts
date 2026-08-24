import { rm } from 'node:fs/promises';
import path from 'node:path';

import qrcodeTerminal from 'qrcode-terminal';
import pkg from 'whatsapp-web.js';
import type { Chat, Client as WAClient, Contact, Message, MessageContent, MessageSendOptions } from 'whatsapp-web.js';

import { env } from '../config/env.js';
import { CHROME_NOT_FOUND_HINT, resolveChromePath } from '../config/puppeteer.js';
import { bus } from '../events/bus.js';
import { clientLogger } from '../logger.js';
import { mapChat } from '../events/entity-mapper.js';
import type { ChatDto, SentMessageDto, SessionStateDto } from '../types/dto.js';
import { PacedQueue, backoffDelay, sleep } from '../utils/backoff.js';
import { qrFingerprint } from '../utils/redact.js';
import { serializedId } from '../utils/wa-id.js';
import type { PuppeteerPage, RawChatModel, RawDownloadedMedia, WWebJSHelpers } from './page-types.js';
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
  #readyProbe: NodeJS.Timeout | null = null;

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
      this.#startReadyProbe(client);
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
      this.#stopReadyProbe();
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
   * Promote to `ready` when the page is actually usable.
   *
   * whatsapp-web.js does not always emit `ready` — on some accounts it stays
   * `authenticated` indefinitely while WhatsApp Web is perfectly operational.
   * Waiting on that event alone leaves every endpoint returning 503, so this
   * polls for the injected helpers and promotes once they answer.
   */
  #startReadyProbe(client: WAClient): void {
    if (this.#readyProbe) return;

    const startedAt = Date.now();
    const deadline = env.CLIENT_BOOT_TIMEOUT_SEC * 1000;

    this.#readyProbe = setInterval(() => {
      void (async () => {
        if (this.state.status === 'ready' || this.#shuttingDown) {
          this.#stopReadyProbe();
          return;
        }

        if (Date.now() - startedAt > deadline) {
          clientLogger.warn(
            { afterSec: Math.round((Date.now() - startedAt) / 1000) },
            'client never reached ready; giving up on the probe',
          );
          this.#stopReadyProbe();
          return;
        }

        try {
          const page = (client as unknown as { pupPage?: PuppeteerPage }).pupPage;
          if (!page) return;

          // Usable means the injected helpers answer — that is what every
          // endpoint actually depends on, `ready` event or not.
          const usable = await page.evaluate(() => {
            const helpers = (globalThis as unknown as { WWebJS?: WWebJSHelpers }).WWebJS;
            return Boolean(helpers?.getChats && helpers.getChatModel);
          });
          if (!usable) return;

          const info = client.info;
          if (info?.wid) {
            this.state.setMe({
              id: info.wid._serialized,
              pushname: info.pushname ?? null,
              platform: info.platform ?? null,
              phone: info.wid.user ?? null,
            });
          }

          this.state.setStatus('ready');
          this.#stopReadyProbe();
          clientLogger.info(
            { afterSec: Math.round((Date.now() - startedAt) / 1000), viaProbe: true },
            'client usable — promoting to ready without a ready event',
          );
          bus.publish('ready', this.state.snapshot());
          bus.publish('status', this.state.snapshot());
        } catch {
          // Page busy or navigating — try again on the next tick.
        }
      })();
    }, 3_000);
  }

  #stopReadyProbe(): void {
    if (this.#readyProbe) {
      clearInterval(this.#readyProbe);
      this.#readyProbe = null;
    }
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
    this.#stopReadyProbe();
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

    // Resolving the destination chat serialises its model, which throws on some
    // chats — the same fault that broke the chat list and history.
    const sent = await this.#sendQueue.run(() =>
      this.#withLenientChatModel(() => client.sendMessage(chatId, content, options)),
    );

    // WhatsApp can accept the message but hand back a model we cannot read:
    // the value crosses the page boundary through a structured clone, and a
    // field that will not clone yields undefined. The message is sent either
    // way, so report it rather than failing a delivered send.
    const id = serializedId(sent?.id);
    if (!id) {
      clientLogger.warn(
        { chatId },
        'message sent but WhatsApp returned an unreadable model — reporting it as delivered without an id',
      );
    }

    return {
      id: id ?? `sent:${chatId}:${Date.now()}`,
      chatId,
      timestamp: Number.isFinite(sent?.timestamp) ? sent.timestamp : Math.floor(Date.now() / 1000),
      ack: Number.isFinite(sent?.ack) ? sent.ack : null,
      type: sent?.type ?? 'chat',
    };
  }

  async getChats(): Promise<Chat[]> {
    return this.requireReady().getChats();
  }

  /**
   * Chat list that survives a single unserialisable chat.
   *
   * `client.getChats()` serialises every chat in one page evaluation, so one
   * malformed entry throws and the whole list is lost — observed as an opaque
   * `r` from WhatsApp's own minified bundle. The fallback reads the fields we
   * actually expose, per chat, and skips the ones that fail.
   */
  async getChatSummaries(): Promise<ChatDto[]> {
    const client = this.requireReady();

    try {
      return (await client.getChats()).map(mapChat);
    } catch (error) {
      clientLogger.warn(
        { err: (error as Error).message },
        'getChats failed, falling back to a per-chat read',
      );
    }

    const page = (client as unknown as { pupPage?: PuppeteerPage }).pupPage;
    if (!page) throw new Error('Browser page unavailable for the chat-list fallback');

    // whatsapp-web.js maps every chat through WWebJS.getChatModel under a
    // Promise.all, so a single unserialisable chat rejects the entire list —
    // observed as an opaque `r` from WhatsApp's own minified bundle. Wrapping
    // that helper lets each failure fall back to a minimal read instead of
    // losing the chat (dropping them is what cut a full list to a handful).
    //
    // Everything returned from the page must be a plain primitive: Puppeteer
    // structured-clones the result, and a live WhatsApp model (groupMetadata
    // especially) silently turns the whole result into undefined.
    const raw = await page.evaluate(async () => {
      const helpers = (globalThis as unknown as { WWebJS?: WWebJSHelpers }).WWebJS;
      if (!helpers?.getChats || !helpers.getChatModel) {
        throw new Error('WhatsApp Web helpers unavailable — whatsapp-web.js may be out of date');
      }

      // No named function may be declared in here: the TS loader rewrites named
      // functions through a `__name` helper that does not exist in the page, so
      // the call fails with "__name is not defined". Everything stays inline.
      const original = helpers.getChatModel;
      const salvaged: unknown[] = [];

      helpers.getChatModel = async (...args: unknown[]) => {
        try {
          return await original.apply(helpers, args);
        } catch {
          // Salvage rather than drop: the raw model still carries the fields we
          // expose, even when the library's full serialisation of it throws.
          if (args[0]) salvaged.push(args[0]);
          return null;
        }
      };

      let collected: unknown[] = [];
      try {
        collected = [...(((await helpers.getChats()) ?? []).filter(Boolean)), ...salvaged];
      } finally {
        helpers.getChatModel = original;
      }

      // Only primitives may cross back: Puppeteer structured-clones the result,
      // and one live WhatsApp model turns the whole thing into undefined.
      return {
        salvaged: salvaged.length,
        chats: collected.map((entry) => {
          const chat = entry as RawChatModel;
          return {
            id: chat?.id?._serialized ?? '',
            // Names come from several places depending on the chat: a group
            // carries its subject in groupMetadata, a saved contact has a name,
            // and an unsaved one only has the pushname it broadcasts.
            name:
              chat?.formattedTitle ||
              chat?.groupMetadata?.subject ||
              chat?.name ||
              chat?.contact?.name ||
              chat?.contact?.pushname ||
              chat?.contact?.formattedName ||
              null,
            // The flag is missing on salvaged models; the JID suffix is not.
            isGroup:
              Boolean(chat?.isGroup) || String(chat?.id?._serialized ?? '').endsWith('@g.us'),
            isReadOnly: Boolean(chat?.isReadOnly),
            isMuted: Boolean(chat?.isMuted),
            isArchived: Boolean(chat?.archive ?? chat?.archived),
            isPinned: Boolean(chat?.pin ?? chat?.pinned),
            unreadCount: Number(chat?.unreadCount) || 0,
            timestamp: Number(chat?.t ?? chat?.timestamp) || null,
            participantCount: chat?.groupMetadata?.participants?.length ?? null,
            // Preview line. Read inline and reduced to primitives — a live
            // message model will not survive the structured clone back.
            lastMessage: (() => {
              const last = chat?.msgs?.getLast?.();
              if (!last) return null;
              const author = last.author;
              return {
                id: last.id?._serialized ?? '',
                body: last.body || last.caption || null,
                type: last.type ?? 'chat',
                timestamp: Number(last.t) || 0,
                fromMe: Boolean(last.id?.fromMe),
                ack: Number.isFinite(last.ack) ? Number(last.ack) : null,
                author:
                  typeof author === 'string' ? author : (author?._serialized ?? null),
              };
            })(),
            // A contact with no conversation still exists as a Chat model.
            // `t` is only set once a message has moved, and lastReceivedKey
            // survives on salvaged models — either one means real activity.
            hasActivity: Boolean(chat?.lastReceivedKey) || Number(chat?.t ?? chat?.timestamp) > 0,
          };
        }),
      };
    });

    const summaries: ChatDto[] = (raw?.chats ?? []).map((chat) => ({
      hasActivity: chat.hasActivity,
      id: chat.id,
      name: chat.name,
      isGroup: chat.isGroup,
      isReadOnly: chat.isReadOnly,
      isMuted: chat.isMuted,
      isArchived: chat.isArchived,
      isPinned: chat.isPinned,
      unreadCount: chat.unreadCount,
      timestamp: chat.timestamp,
      lastMessage: chat.lastMessage,
      participantCount: chat.participantCount,
    }));

    if ((raw?.salvaged ?? 0) > 0) {
      clientLogger.warn(
        { salvaged: raw.salvaged, total: summaries.length },
        'some chats needed a minimal read — full serialisation failed for them',
      );
    }

    clientLogger.info({ count: summaries.length }, 'chat list recovered via fallback');
    return summaries;
  }

  async getChatById(chatId: string): Promise<Chat> {
    return this.requireReady().getChatById(chatId);
  }

  async getContacts(): Promise<Contact[]> {
    return this.requireReady().getContacts();
  }

  /**
   * Run an operation with WWebJS.getChatModel made non-throwing.
   *
   * Anything that resolves a chat — getChatById, fetchMessages, sendSeen —
   * serialises the chat model first, and that throws an opaque `r` on some
   * chats. Patching the helper for the duration lets those operations proceed
   * with a minimal model instead of failing outright. The original is always
   * restored, including on error.
   */
  async #withLenientChatModel<T>(run: () => Promise<T>): Promise<T> {
    const client = this.requireReady();
    const page = (client as unknown as { pupPage?: PuppeteerPage }).pupPage;
    if (!page) return run();

    // No named function may be declared inside evaluate: the TS loader rewrites
    // them through a `__name` helper that does not exist in the page.
    const patched = await page.evaluate(() => {
      const scope = globalThis as unknown as {
        WWebJS?: WWebJSHelpers;
        __waOriginalGetChatModel?: WWebJSHelpers['getChatModel'];
      };
      const helpers = scope.WWebJS;
      if (!helpers?.getChatModel || scope.__waOriginalGetChatModel) return false;

      const original = helpers.getChatModel;
      scope.__waOriginalGetChatModel = original;

      helpers.getChatModel = async (...args: unknown[]) => {
        try {
          return await original.apply(helpers, args);
        } catch {
          const source = args[0] as RawChatModel | undefined;
          if (!source) return null;
          // Enough of a model for callers that only need chat identity.
          return {
            id: source.id,
            name: source.formattedTitle ?? source.name ?? null,
            isGroup: Boolean(source.isGroup),
            isReadOnly: Boolean(source.isReadOnly),
            unreadCount: Number(source.unreadCount) || 0,
            t: Number(source.t ?? source.timestamp) || 0,
          };
        }
      };
      return true;
    });

    try {
      return await run();
    } finally {
      if (patched) {
        await page
          .evaluate(() => {
            const scope = globalThis as unknown as {
              WWebJS?: WWebJSHelpers;
              __waOriginalGetChatModel?: WWebJSHelpers['getChatModel'];
            };
            if (scope.WWebJS && scope.__waOriginalGetChatModel) {
              scope.WWebJS.getChatModel = scope.__waOriginalGetChatModel;
              delete scope.__waOriginalGetChatModel;
            }
            return true;
          })
          .catch(() => undefined);
      }
    }
  }

  /**
   * Pull older history into WhatsApp Web's in-memory store.
   *
   * WhatsApp keeps only the most recent messages loaded; everything older must
   * be paged in explicitly. The library's own loop over `loadEarlierMsgs` stops
   * on the first empty result, which leaves every chat capped at whatever was
   * already resident — around 15 messages — so scrolling back never had any
   * more history to show.
   *
   * Passed as source, not a function: the TS loader rewrites named functions
   * through a `__name` helper that does not exist in the page.
   */
  async #preloadHistory(chatId: string, target: number): Promise<number> {
    const client = this.requireReady();
    const page = (client as unknown as { pupPage?: PuppeteerPage }).pupPage;
    if (!page) return 0;

    const script = `(async () => {
      const chat = await globalThis.WWebJS.getChat(${JSON.stringify(chatId)}, { getAsModel: false });
      if (!chat || !chat.msgs) return 0;

      const loader = globalThis.require('WAWebChatLoadMessages');
      const count = function () {
        return chat.msgs.getModelsArray().filter(function (m) { return !m.isNotification; }).length;
      };

      let previous = -1;
      // Stop when the target is met, or when a pass adds nothing — some chats
      // genuinely have less history than asked for.
      for (let pass = 0; pass < 20 && count() < ${target}; pass += 1) {
        const before = count();
        if (before === previous) break;
        previous = before;

        try {
          await loader.loadEarlierMsgs({ chat });
        } catch (e) {
          break;
        }
      }

      return count();
    })()`;

    try {
      return await page.evaluate<number>(script);
    } catch (error) {
      clientLogger.warn({ chatId, err: (error as Error).message }, 'could not preload chat history');
      return 0;
    }
  }

  async fetchMessages(chatId: string, limit: number): Promise<Message[]> {
    return this.#withLenientChatModel(async () => {
      // Page older messages into the store first, or fetchMessages only ever
      // sees the handful WhatsApp keeps resident.
      const available = await this.#preloadHistory(chatId, limit);
      clientLogger.debug({ chatId, limit, available }, 'history preloaded');

      const chat = await this.getChatById(chatId);
      return chat.fetchMessages({ limit });
    });
  }

  /**
   * Download a message's media, addressed by a correctly serialized id.
   *
   * `Message.downloadMedia()` passes `this.id._serialized` into the page, and
   * that property does not exist in the current WhatsApp Web build — so the
   * library looks up `Msg.get(undefined)` and fails with an opaque `r` for
   * every attachment. This runs the same download against the real id.
   */
  async downloadMediaById(messageId: string): Promise<RawDownloadedMedia | null> {
    const client = this.requireReady();
    const page = (client as unknown as { pupPage?: PuppeteerPage }).pupPage;
    if (!page) throw new Error('Browser page unavailable for the media download');

    // Passed as source, not as a function: the TypeScript loader rewrites any
    // named function through a `__name` helper that does not exist in the page,
    // and the telemetry stub below needs methods. A string sidesteps all of it.
    const script = `(async () => {
      const req = globalThis.require;
      const collections = req('WAWebCollections');
      const msgId = ${JSON.stringify(messageId)};

      const found =
        collections.Msg.get(msgId) ||
        (await collections.Msg.getMessagesById([msgId]))?.messages?.[0];
      if (!found || !found.mediaData) return null;

      // REUPLOADING means WhatsApp is still re-fetching it; nothing to take yet.
      if (found.mediaData.mediaStage === 'REUPLOADING') return null;

      if (found.mediaData.mediaStage !== 'RESOLVED') {
        await found.downloadMedia({ downloadEvenIfExpensive: true, rmrReason: 1 });
      }

      const stage = found.mediaData.mediaStage || '';
      if (stage.indexOf('ERROR') !== -1 || stage === 'FETCHING') return null;

      // The download manager wants a telemetry sink; a chainable stub satisfies it.
      const qpl = {};
      qpl.addAnnotations = function () { return qpl; };
      qpl.addPoint = function () { return qpl; };

      const decrypted = await req('WAWebDownloadManager').downloadManager.downloadAndMaybeDecrypt({
        directPath: found.directPath,
        encFilehash: found.encFilehash,
        filehash: found.filehash,
        mediaKey: found.mediaKey,
        mediaKeyTimestamp: found.mediaKeyTimestamp,
        type: found.type,
        signal: new AbortController().signal,
        downloadQpl: qpl,
      });

      return {
        data: await globalThis.WWebJS.arrayBufferToBase64Async(decrypted),
        mimetype: found.mimetype || null,
        filename: found.filename || null,
        filesize: found.size || null,
      };
    })()`;

    return page.evaluate<RawDownloadedMedia | null>(script);
  }

  /** Profile picture URL for a contact or group, or null when unset/private. */
  async getProfilePicUrl(id: string): Promise<string | null> {
    const client = this.requireReady();
    try {
      return (await client.getProfilePicUrl(id)) ?? null;
    } catch {
      // No picture, or not visible to us — both are normal.
      return null;
    }
  }

  async markSeen(chatId: string): Promise<void> {
    await this.#withLenientChatModel(async () => {
      const chat = await this.getChatById(chatId);
      await chat.sendSeen();
    });
  }
}

export const whatsapp = new WhatsAppClient();
