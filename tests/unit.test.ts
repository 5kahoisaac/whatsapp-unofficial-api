import { describe, expect, it } from 'vitest';

import { PacedQueue, backoffDelay, withTimeout } from '../src/utils/backoff.js';
import { extensionFor, mediaFilename, resolveMediaPath } from '../src/utils/media.js';
import { isPrivateAddress } from '../src/utils/media-source.js';
import { qrFingerprint, truncateForLog } from '../src/utils/redact.js';
import { describeMessage, passesInboundFilter, toLogEntry } from '../src/events/message-mapper.js';
import type { MessageDto } from '../src/types/dto.js';

function messageDto(overrides: Partial<MessageDto> = {}): MessageDto {
  return {
    id: 'false_5511999999999@c.us_ABC',
    sessionId: 'default',
    chatId: '5511999999999@c.us',
    from: '5511999999999@c.us',
    to: null,
    author: null,
    fromMe: false,
    isGroup: false,
    type: 'chat',
    timestamp: 1_700_000_000,
    body: 'hello',
    caption: null,
    hasMedia: false,
    media: null,
    isForwarded: false,
    forwardingScore: 0,
    isStatus: false,
    isEphemeral: false,
    mentionedIds: [],
    quoted: null,
    location: null,
    vcards: [],
    ack: 1,
    links: [],
    ...overrides,
  };
}

describe('backoffDelay', () => {
  it('never exceeds the configured maximum', () => {
    for (let attempt = 1; attempt <= 20; attempt += 1) {
      expect(backoffDelay(attempt, 2000, 60_000)).toBeLessThanOrEqual(60_000);
    }
  });

  it('returns a non-negative delay for the first attempt', () => {
    expect(backoffDelay(1, 2000, 60_000)).toBeGreaterThanOrEqual(0);
  });
});

describe('PacedQueue', () => {
  it('runs tasks in submission order', async () => {
    const queue = new PacedQueue(0);
    const order: number[] = [];

    await Promise.all([1, 2, 3].map((n) => queue.run(async () => void order.push(n))));

    expect(order).toEqual([1, 2, 3]);
  });

  it('keeps serving later tasks after one rejects', async () => {
    const queue = new PacedQueue(0);

    await expect(queue.run(async () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    await expect(queue.run(async () => 'ok')).resolves.toBe('ok');
  });
});

describe('withTimeout', () => {
  it('rejects when the promise does not settle in time', async () => {
    await expect(withTimeout(new Promise(() => {}), 10, 'test op')).rejects.toThrow('test op timed out');
  });
});

describe('media paths', () => {
  it('hashes message ids so path-unsafe characters never reach the filesystem', () => {
    const name = mediaFilename('false_5511999999999@c.us_ABC/../../etc', 'image/jpeg', null);

    expect(name).toMatch(/^[0-9a-f]{32}\.jpg$/);
  });

  it('prefers an explicit filename extension over the mimetype', () => {
    expect(extensionFor('application/octet-stream', 'invoice.pdf')).toBe('.pdf');
  });

  it('refuses a path that escapes the media directory', () => {
    expect(resolveMediaPath('../../etc/passwd')).toBeNull();
    expect(resolveMediaPath('/etc/passwd')).toBeNull();
  });

  it('accepts a plain filename inside the media directory', () => {
    expect(resolveMediaPath('abc123.jpg')).toContain('abc123.jpg');
  });
});

describe('isPrivateAddress', () => {
  it.each([
    ['127.0.0.1', true],
    ['10.1.2.3', true],
    ['172.16.0.1', true],
    ['172.32.0.1', false],
    ['192.168.1.1', true],
    ['169.254.169.254', true],
    ['100.64.0.1', true],
    ['8.8.8.8', false],
    ['::1', true],
    ['fd00::1', true],
    ['::ffff:127.0.0.1', true],
    ['2606:4700:4700::1111', false],
  ])('classifies %s as private=%s', (address, expected) => {
    expect(isPrivateAddress(address)).toBe(expected);
  });
});

describe('log redaction', () => {
  it('truncates long strings', () => {
    expect(truncateForLog('x'.repeat(1000))).toContain('[+488 chars]');
  });

  it('leaves short strings intact', () => {
    expect(truncateForLog('hello')).toBe('hello');
  });

  it('reduces a QR payload to a fingerprint', () => {
    const fingerprint = qrFingerprint('2@abcdefghijklmnop,verysecret');

    expect(fingerprint).not.toContain('verysecret');
    expect(fingerprint).toContain('29 chars');
  });

  it('never emits media bytes in a log entry', () => {
    const entry = toLogEntry(
      messageDto({
        hasMedia: true,
        body: null,
        caption: 'a photo',
        media: { url: '/media/abc.jpg', mimetype: 'image/jpeg', filename: null, size: 1234, skippedReason: null },
      }),
    );

    expect(JSON.stringify(entry)).not.toMatch(/base64|data"\s*:/);
    expect(entry.mediaPath).toBe('/media/abc.jpg');
    expect(entry.mediaSize).toBe(1234);
  });
});

describe('passesInboundFilter', () => {
  it('drops status broadcasts by default', () => {
    expect(passesInboundFilter(messageDto({ isStatus: true }))).toBe(false);
  });

  it('keeps an ordinary private message', () => {
    expect(passesInboundFilter(messageDto())).toBe(true);
  });
});

describe('describeMessage', () => {
  it('names the sender and shows the text for a private message', () => {
    expect(describeMessage(messageDto(), 'Alice')).toBe(
      'msg from Alice (5511999999999@c.us): hello',
    );
  });

  it('falls back to the JID when no display name is known', () => {
    expect(describeMessage(messageDto(), null)).toBe('msg from 5511999999999@c.us: hello');
  });

  it('shows group name and author for group messages', () => {
    const dto = messageDto({
      isGroup: true,
      chatId: '123-456@g.us',
      author: '5511888888888@c.us',
      body: 'morning',
    });

    expect(describeMessage(dto, 'Bob', 'Team Chat')).toBe('msg from Team Chat / Bob: morning');
  });

  it('marks our own messages as outbound', () => {
    expect(describeMessage(messageDto({ fromMe: true }), 'Alice')).toContain('msg sent to Alice');
  });

  it('describes media by type instead of leaving the line empty', () => {
    const dto = messageDto({ type: 'image', body: null, hasMedia: true });

    expect(describeMessage(dto, 'Alice')).toContain('[image]');
  });

  it('includes the filename for documents', () => {
    const dto = messageDto({
      type: 'document',
      body: null,
      hasMedia: true,
      media: { url: null, mimetype: 'application/pdf', filename: 'invoice.pdf', size: 10, skippedReason: null },
    });

    expect(describeMessage(dto, 'Alice')).toContain('[document invoice.pdf]');
  });

  it('prefers a caption when the media has one', () => {
    const dto = messageDto({ type: 'image', body: null, caption: 'look', hasMedia: true });

    expect(describeMessage(dto, 'Alice')).toContain(': look');
  });

  it('truncates a very long body', () => {
    const dto = messageDto({ body: 'x'.repeat(500) });

    expect(describeMessage(dto, 'Alice')).toContain('[+380 chars]');
  });
});
