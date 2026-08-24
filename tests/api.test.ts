import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createFakeClient } from './helpers/fake-client.js';

const fake = createFakeClient();

// Mocked before buildServer is imported, so the routes close over the fake.
vi.mock('../src/client/whatsapp-client.js', async () => {
  const actual = await vi.importActual<typeof import('../src/client/whatsapp-client.js')>(
    '../src/client/whatsapp-client.js',
  );
  return { ...actual, whatsapp: fake };
});

const { buildServer } = await import('../src/api/server.js');

const API_KEY = 'test-api-key-0123456789abcdef';
let app: Awaited<ReturnType<typeof buildServer>>;

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

describe('GET /health', () => {
  it('is reachable without an API key', async () => {
    const response = await app.inject({ method: 'GET', url: '/health' });

    expect(response.statusCode).toBe(200);
    expect(response.json().data.status).toBe('ready');
  });

  it('reports the linked account', async () => {
    const response = await app.inject({ method: 'GET', url: '/health' });

    expect(response.json().data.me.phone).toBe('5511999999999');
  });
});

describe('authentication', () => {
  it('rejects a request with no API key', async () => {
    const response = await app.inject({ method: 'GET', url: '/chats' });

    expect(response.statusCode).toBe(401);
    expect(response.json().success).toBe(false);
  });

  it('rejects a wrong API key', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/chats',
      headers: { 'x-api-key': 'wrong-key-but-same-length-padding' },
    });

    expect(response.statusCode).toBe(401);
  });

  it('accepts the key as a Bearer token', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/chats',
      headers: { authorization: `Bearer ${API_KEY}` },
    });

    expect(response.statusCode).toBe(200);
  });
});

describe('POST /messages/send', () => {
  const auth = { 'x-api-key': API_KEY };

  it('sends a text message and returns the sent id', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/messages/send',
      headers: auth,
      payload: { chatId: '5511999999999@c.us', content: 'hello' },
    });

    expect(response.statusCode).toBe(200);
    const [result] = response.json().data;
    expect(result.ok).toBe(true);
    expect(result.message.id).toContain('5511999999999@c.us');
    expect(fake.sendMessage).toHaveBeenCalledWith('5511999999999@c.us', 'hello', expect.any(Object));
  });

  it('rejects a malformed chatId', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/messages/send',
      headers: auth,
      payload: { chatId: 'not-a-jid', content: 'hello' },
    });

    expect(response.statusCode).toBe(400);
  });

  it('rejects a body with both chatId and chatIds', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/messages/send',
      headers: auth,
      payload: {
        chatId: '5511999999999@c.us',
        chatIds: ['5511999999999@c.us'],
        content: 'hello',
      },
    });

    expect(response.statusCode).toBe(400);
  });

  it('caps fan-out at SEND_MAX_RECIPIENTS', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/messages/send',
      headers: auth,
      payload: {
        chatIds: Array.from({ length: 12 }, (_, index) => `55119999999${String(index).padStart(2, '0')}@c.us`),
        content: 'bulk',
      },
    });

    expect(response.statusCode).toBe(400);
  });

  it('rejects a media payload with two sources', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/messages/send',
      headers: auth,
      payload: {
        chatId: '5511999999999@c.us',
        content: { type: 'image', url: 'https://example.com/a.jpg', base64: 'AAAA' },
      },
    });

    expect(response.statusCode).toBe(400);
  });
});

describe('GET /session/qr', () => {
  it('returns 409 when no QR is pending', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/session/qr',
      headers: { 'x-api-key': API_KEY },
    });

    expect(response.statusCode).toBe(409);
  });
});

describe('not found handler', () => {
  it('returns the envelope shape', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/nope',
      headers: { 'x-api-key': API_KEY },
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ success: false, data: null });
  });
});
