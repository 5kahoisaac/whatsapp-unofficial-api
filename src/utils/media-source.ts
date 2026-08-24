import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

import pkg from 'whatsapp-web.js';
import type { MessageMedia as MessageMediaType } from 'whatsapp-web.js';

import { env } from '../config/env.js';
import type { MediaSource } from '../api/schemas.js';
import { resolveMediaPath } from './media.js';

const { MessageMedia } = pkg;

export class MediaSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MediaSourceError';
  }
}

/** RFC1918 / loopback / link-local / CGNAT / unique-local ranges. */
function isPrivateAddress(address: string): boolean {
  if (isIP(address) === 6) {
    const v6 = address.toLowerCase();
    if (v6 === '::1' || v6 === '::') return true;
    if (v6.startsWith('fc') || v6.startsWith('fd') || v6.startsWith('fe80')) return true;
    // IPv4-mapped IPv6, e.g. ::ffff:127.0.0.1
    const mapped = v6.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    return mapped?.[1] ? isPrivateAddress(mapped[1]) : false;
  }

  const parts = address.split('.').map(Number);
  const [a, b] = parts;
  if (a === undefined || b === undefined) return true;
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

/**
 * SSRF guard for caller-supplied media URLs. The gateway runs next to a browser
 * and (in Docker) on an internal network, so an unchecked fetch would be a
 * pivot into cloud metadata and sibling services.
 */
async function assertPublicUrl(rawUrl: string): Promise<void> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new MediaSourceError('content.url is not a valid URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new MediaSourceError('content.url must use http or https');
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host)
    ? [{ address: host }]
    : await lookup(host, { all: true }).catch(() => {
        throw new MediaSourceError(`Cannot resolve host ${host}`);
      });

  for (const { address } of addresses) {
    if (isPrivateAddress(address)) {
      throw new MediaSourceError(`Refusing to fetch ${host}: resolves to a private address`);
    }
  }
}

function assertSizeWithinLimit(base64: string): void {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  const size = Math.floor((base64.length * 3) / 4) - padding;
  if (size > env.MAX_MEDIA_SIZE) {
    throw new MediaSourceError(`Media is ${size} bytes, over the ${env.MAX_MEDIA_SIZE} byte limit`);
  }
}

/**
 * Turn a validated request payload into a whatsapp-web.js MessageMedia.
 *
 * `path` is resolved inside MEDIA_PATH only — an absolute or `../` path from a
 * caller must never read arbitrary files off the host.
 */
export async function toMessageMedia(source: MediaSource): Promise<MessageMediaType> {
  if (source.base64) {
    assertSizeWithinLimit(source.base64);
    return new MessageMedia(
      source.mimetype ?? 'application/octet-stream',
      source.base64,
      source.filename ?? null,
    );
  }

  if (source.url) {
    await assertPublicUrl(source.url);
    const media = await MessageMedia.fromUrl(source.url, {
      unsafeMime: Boolean(source.mimetype),
      filename: source.filename,
      ...(source.mimetype ? { mimetype: source.mimetype } : {}),
    });
    assertSizeWithinLimit(media.data);
    return media;
  }

  if (source.path) {
    const resolved = resolveMediaPath(source.path);
    if (!resolved) {
      throw new MediaSourceError(`content.path must stay inside ${env.MEDIA_PATH}`);
    }
    const media = MessageMedia.fromFilePath(resolved);
    assertSizeWithinLimit(media.data);
    return media;
  }

  throw new MediaSourceError('content requires one of url, base64 or path');
}

export { isPrivateAddress };
