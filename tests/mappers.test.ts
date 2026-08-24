import { describe, expect, it } from 'vitest';

import { chatSchema, contactSchema } from '../src/api/dto-schemas.js';
import { mapChat, mapContact } from '../src/events/entity-mapper.js';

/**
 * whatsapp-web.js leaves fields undefined on real chats — archived ones and
 * read-only broadcasts especially. The mappers must produce a total DTO, or
 * the strict response schema rejects it and the endpoint 500s.
 */
function rawChat(overrides: Record<string, unknown> = {}): never {
  return {
    id: { _serialized: '5511999999999@c.us' },
    name: 'Alice',
    isGroup: false,
    isReadOnly: false,
    isMuted: false,
    archived: false,
    pinned: false,
    unreadCount: 0,
    timestamp: 1_700_000_000,
    lastMessage: null,
    ...overrides,
  } as never;
}

describe('mapChat survives undefined fields', () => {
  it.each([
    ['isReadOnly', { isReadOnly: undefined }],
    ['isMuted', { isMuted: undefined }],
    ['isGroup', { isGroup: undefined }],
    ['unreadCount', { unreadCount: undefined }],
    ['timestamp', { timestamp: undefined }],
    ['archived', { archived: undefined }],
    ['pinned', { pinned: undefined }],
    ['name', { name: undefined }],
  ])('produces a schema-valid DTO when %s is undefined', (_field, overrides) => {
    const result = chatSchema.safeParse(mapChat(rawChat(overrides)));

    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
  });

  it('handles a lastMessage with undefined fields', () => {
    const chat = rawChat({
      lastMessage: { id: { _serialized: 'm1' }, body: undefined, type: undefined, timestamp: undefined, fromMe: undefined },
    });

    const result = chatSchema.safeParse(mapChat(chat));
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
  });

  it('coerces a NaN timestamp to null rather than emitting NaN', () => {
    expect(mapChat(rawChat({ timestamp: Number.NaN })).timestamp).toBeNull();
  });
});

describe('mapContact survives undefined fields', () => {
  it('produces a schema-valid DTO from a sparse contact', () => {
    const contact = {
      id: { _serialized: '5511999999999@c.us' },
      number: undefined,
      name: undefined,
      pushname: undefined,
      shortName: undefined,
      isMe: undefined,
      isUser: undefined,
      isGroup: undefined,
      isMyContact: undefined,
      isBlocked: undefined,
    } as never;

    const result = contactSchema.safeParse(mapContact(contact));
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
  });
});
