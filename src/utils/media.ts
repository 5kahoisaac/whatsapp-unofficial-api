import { createHash } from 'node:crypto';
import { mkdir, readdir, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { Message } from 'whatsapp-web.js';

import { env } from '../config/env.js';
import { mediaLogger } from '../logger.js';
import type { MediaDto } from '../types/dto.js';
import { sleep, withTimeout } from './backoff.js';
import { truncateForLog } from './redact.js';
import { serializedId } from './wa-id.js';

const DOWNLOAD_TIMEOUT_MS = 60_000;
const DOWNLOAD_ATTEMPTS = 3;
const RETRY_DELAY_MS = 1_500;
const STORED_INDEX_TTL_MS = 5_000;

const EXTENSION_BY_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'video/mp4': '.mp4',
  'video/3gpp': '.3gp',
  'audio/ogg': '.ogg',
  'audio/mpeg': '.mp3',
  'audio/mp4': '.m4a',
  'application/pdf': '.pdf',
};

const MIME_BY_EXTENSION: Record<string, string> = Object.fromEntries(
  Object.entries(EXTENSION_BY_MIME).map(([mime, ext]) => [ext, mime]),
);

export function extensionFor(mimetype: string | null, filename: string | null): string {
  if (filename) {
    const ext = path.extname(filename);
    if (ext) return ext;
  }
  if (!mimetype) return '.bin';
  const base = mimetype.split(';')[0]?.trim() ?? '';
  return EXTENSION_BY_MIME[base] ?? `.${base.split('/')[1] ?? 'bin'}`;
}

/**
 * Message IDs contain characters that are unsafe in paths (`_`, `@`, `.`), and
 * are attacker-influenced. Hash rather than sanitise — no traversal surface.
 */
export function mediaFilename(messageId: string, mimetype: string | null, filename: string | null): string {
  const digest = createHash('sha256').update(messageId || 'unknown').digest('hex').slice(0, 32);
  return `${digest}${extensionFor(mimetype, filename)}`;
}

export function mediaStorageDir(): string {
  return path.resolve(env.MEDIA_PATH);
}

/** Resolve a request path segment inside the media dir, refusing anything that escapes it. */
export function resolveMediaPath(name: string): string | null {
  const root = mediaStorageDir();
  const resolved = path.resolve(root, name);
  const withinRoot = resolved === root || resolved.startsWith(root + path.sep);
  return withinRoot ? resolved : null;
}

function base64Size(data: string): number {
  // Base64 encodes 3 bytes per 4 chars; subtract padding.
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  return Math.floor((data.length * 3) / 4) - padding;
}

/**
 * Download a message's media to disk and return its public descriptor.
 * Never throws: a failed download must not drop the message event.
 */
/**
 * Injected by the client layer at startup.
 *
 * `media` cannot import the client directly — the client imports the mappers,
 * which would close a cycle — so the downloader is handed in instead.
 */
let downloadRawMedia: (messageId: string) => Promise<{
  data: string;
  mimetype: string | null;
  filename: string | null;
} | null> = async () => null;

export function setMediaDownloader(downloader: typeof downloadRawMedia): void {
  downloadRawMedia = downloader;
}

export async function downloadMessageMedia(message: Message): Promise<MediaDto | null> {
  if (!message.hasMedia) return null;

  const base: MediaDto = { url: null, mimetype: null, filename: null, size: null, skippedReason: null };

  if (!env.AUTO_DOWNLOAD_MEDIA) {
    return { ...base, skippedReason: 'disabled' };
  }

  try {
    // The library's own Message.downloadMedia() addresses the message by
    // `id._serialized`, which does not exist in the current WhatsApp Web build,
    // so it fails for every attachment. Go through the client's own downloader,
    // which uses a correctly serialized id.
    const messageId = serializedId(message.id);
    let media: { data: string; mimetype: string | null; filename: string | null } | undefined;

    for (let attempt = 1; attempt <= DOWNLOAD_ATTEMPTS; attempt += 1) {
      media =
        (await withTimeout(downloadRawMedia(messageId), DOWNLOAD_TIMEOUT_MS, 'media download')) ??
        undefined;

      if (media?.data) break;

      if (attempt < DOWNLOAD_ATTEMPTS) {
        mediaLogger.debug(
          { messageId: serializedId(message.id), attempt },
          'downloadMedia returned no data, retrying',
        );
        await sleep(RETRY_DELAY_MS);
      }
    }

    if (!media?.data) {
      mediaLogger.warn(
        { messageId: serializedId(message.id), type: message.type, attempts: DOWNLOAD_ATTEMPTS },
        'downloadMedia returned no data — the media may have expired on WhatsApp servers, ' +
          'or whatsapp-web.js may be out of date for the current WhatsApp Web build',
      );
      return { ...base, skippedReason: 'failed' };
    }

    const size = base64Size(media.data);
    if (size > env.MAX_MEDIA_SIZE) {
      mediaLogger.warn(
        { messageId: serializedId(message.id), size, limit: env.MAX_MEDIA_SIZE },
        'media exceeds MAX_MEDIA_SIZE, not stored',
      );
      return { ...base, mimetype: media.mimetype ?? null, filename: media.filename ?? null, size, skippedReason: 'too_large' };
    }

    const dir = mediaStorageDir();
    await mkdir(dir, { recursive: true });
    const name = mediaFilename(serializedId(message.id), media.mimetype ?? null, media.filename ?? null);
    await writeFile(path.join(dir, name), Buffer.from(media.data, 'base64'));
    invalidateStoredIndex();

    return {
      url: `/media/${name}`,
      mimetype: media.mimetype ?? null,
      filename: media.filename ?? null,
      size,
      skippedReason: null,
    };
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    mediaLogger.warn(
      {
        messageId: serializedId(message.id),
        type: message.type,
        errName: err.name,
        errCode: err.code,
        err: err.message,
        // The real cause is usually in the frame beneath the message.
        stack: truncateForLog(err.stack, 800),
      },
      'media download failed',
    );
    return { ...base, skippedReason: 'failed' };
  }
}

/**
 * Index of already-downloaded media, keyed by the hash prefix of its message ID.
 *
 * History endpoints must not re-download media just to render a page of
 * messages, so they look here instead. One `readdir` is cached briefly, which
 * keeps a 50-message page to a single filesystem call.
 */
let storedIndex: { at: number; byHash: Map<string, string> } | null = null;

async function storedMediaIndex(): Promise<Map<string, string>> {
  if (storedIndex && Date.now() - storedIndex.at < STORED_INDEX_TTL_MS) {
    return storedIndex.byHash;
  }

  const byHash = new Map<string, string>();
  try {
    for (const name of await readdir(mediaStorageDir())) {
      const hash = name.split('.')[0];
      if (hash) byHash.set(hash, name);
    }
  } catch {
    // Media directory may not exist yet — an empty index is correct.
  }

  storedIndex = { at: Date.now(), byHash };
  return byHash;
}

/** Invalidate the cache after a write, so a fresh download is visible at once. */
function invalidateStoredIndex(): void {
  storedIndex = null;
}

/**
 * Describe media already on disk for a message, without contacting WhatsApp.
 * Returns a descriptor with `skippedReason: 'not_downloaded'` when absent.
 */
export async function describeStoredMedia(messageId: string | undefined): Promise<MediaDto> {
  // Some messages come back without an id; hashing undefined throws.
  if (!messageId) {
    return { url: null, mimetype: null, filename: null, size: null, skippedReason: 'not_downloaded' };
  }

  const hash = createHash('sha256').update(messageId).digest('hex').slice(0, 32);
  const name = (await storedMediaIndex()).get(hash);

  if (!name) {
    return { url: null, mimetype: null, filename: null, size: null, skippedReason: 'not_downloaded' };
  }

  let size: number | null = null;
  try {
    size = (await stat(path.join(mediaStorageDir(), name))).size;
  } catch {
    // Swept between the index build and this stat — report it as absent.
    return { url: null, mimetype: null, filename: null, size: null, skippedReason: 'not_downloaded' };
  }

  return {
    url: `/media/${name}`,
    mimetype: MIME_BY_EXTENSION[path.extname(name)] ?? null,
    filename: null,
    size,
    skippedReason: null,
  };
}

/** Delete stored media older than MEDIA_RETENTION_HOURS. No-op when retention is 0. */
export async function sweepExpiredMedia(): Promise<number> {
  if (env.MEDIA_RETENTION_HOURS === 0) return 0;

  const dir = mediaStorageDir();
  const cutoff = Date.now() - env.MEDIA_RETENTION_HOURS * 3_600_000;
  let removed = 0;

  try {
    for (const name of await readdir(dir)) {
      const full = path.join(dir, name);
      try {
        const info = await stat(full);
        if (info.isFile() && info.mtimeMs < cutoff) {
          await unlink(full);
          removed += 1;
        }
      } catch {
        // File vanished between readdir and stat — nothing to clean up.
      }
    }
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code !== 'ENOENT') mediaLogger.warn({ err: err.message }, 'media sweep failed');
  }

  if (removed > 0) {
    invalidateStoredIndex();
    mediaLogger.info({ removed }, 'swept expired media');
  }
  return removed;
}
