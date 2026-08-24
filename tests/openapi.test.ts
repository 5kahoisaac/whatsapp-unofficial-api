import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createFakeClient } from './helpers/fake-client.js';

const fake = createFakeClient();

vi.mock('../src/client/whatsapp-client.js', async () => {
  const actual = await vi.importActual<typeof import('../src/client/whatsapp-client.js')>(
    '../src/client/whatsapp-client.js',
  );
  return { ...actual, whatsapp: fake };
});

const { buildServer } = await import('../src/api/server.js');

let app: Awaited<ReturnType<typeof buildServer>>;
let spec: Record<string, never>;

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
  spec = app.swagger() as Record<string, never>;
});

afterAll(async () => {
  await app.close();
});

describe('OpenAPI document', () => {
  it('is OpenAPI 3.1', () => {
    expect(spec.openapi).toMatch(/^3\.1/);
  });

  it('documents every route', () => {
    const paths = Object.keys(spec.paths);

    for (const expected of [
      '/health',
      '/session',
      '/session/qr',
      '/session/logout',
      '/session/restart',
      '/messages/send',
      '/messages/{messageId}',
      '/messages/{messageId}/react',
      '/chats',
      '/chats/{chatId}',
      '/chats/{chatId}/messages',
      '/chats/{chatId}/seen',
      '/chats/{chatId}/typing',
      '/contacts',
      '/contacts/{contactId}',
      '/media/{name}',
    ]) {
      expect(paths).toContain(expected);
    }
  });

  it('gives every documented operation a summary and a 200 response', () => {
    for (const [path, methods] of Object.entries(spec.paths as Record<string, never>)) {
      for (const [method, operation] of Object.entries(methods as Record<string, never>)) {
        const op = operation as { summary?: string; responses?: Record<string, unknown> };
        expect(op.summary, `${method.toUpperCase()} ${path} has no summary`).toBeTruthy();
        expect(Object.keys(op.responses ?? {}).length, `${method.toUpperCase()} ${path}`).toBeGreaterThan(0);
      }
    }
  });

  it('declares the API-key security scheme', () => {
    expect((spec.components as Record<string, never>).securitySchemes).toHaveProperty('apiKey');
  });

  it('leaves /health unauthenticated', () => {
    expect((spec.paths as Record<string, never>)['/health'].get.security).toEqual([]);
  });

  it('documents the message.received webhook', () => {
    const webhook = (spec.webhooks as Record<string, never>)['message.received'];

    expect(webhook).toBeDefined();
    expect(webhook.post.requestBody.content['application/json'].schema.properties.data.$ref).toBe(
      '#/components/schemas/Message',
    );
  });

  it('documents the webhook signature and delivery headers', () => {
    const names = (
      (spec.webhooks as Record<string, never>)['message.received'].post.parameters as {
        name: string;
      }[]
    ).map((parameter) => parameter.name);

    expect(names).toContain('x-webhook-signature');
    expect(names).toContain('x-webhook-delivery');
  });

  it('registers the Message schema the webhook refs', () => {
    const schema = (spec.components as Record<string, never>).schemas.Message;

    expect(schema.properties).toHaveProperty('chatId');
    expect(schema.properties).toHaveProperty('media');
  });

  it('serves the UI at /docs', async () => {
    const response = await app.inject({ method: 'GET', url: '/docs' });

    // The UI redirects to /docs/static/index.html
    expect([200, 302]).toContain(response.statusCode);
  });

  it('serves the raw spec as JSON', async () => {
    const response = await app.inject({ method: 'GET', url: '/docs/json' });

    expect(response.statusCode).toBe(200);
    expect(response.json().openapi).toMatch(/^3\.1/);
  });
});

describe('response serialization', () => {
  it('does not strip fields from a health payload', async () => {
    const response = await app.inject({ method: 'GET', url: '/health' });
    const { data } = response.json();

    // A schema missing a key would silently drop it — assert the full shape.
    for (const key of ['status', 'me', 'uptime', 'readyForSeconds', 'qrAvailable', 'lastError', 'memoryMb']) {
      expect(data, `health response lost ${key}`).toHaveProperty(key);
    }
    expect(data.me).toHaveProperty('phone');
  });

  it('keeps the full session state shape', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/session',
      headers: { 'x-api-key': 'test-api-key-0123456789abcdef' },
    });

    for (const key of [
      'sessionId',
      'status',
      'me',
      'readyForSeconds',
      'lastError',
      'qrAvailable',
      'qrAttempts',
      'reconnectAttempts',
    ]) {
      expect(response.json().data, `session response lost ${key}`).toHaveProperty(key);
    }
  });

  it('keeps per-recipient send results intact', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/messages/send',
      headers: { 'x-api-key': 'test-api-key-0123456789abcdef' },
      payload: { chatId: '5511999999999@c.us', content: 'hello' },
    });

    const [result] = response.json().data;
    expect(result).toMatchObject({ chatId: '5511999999999@c.us', ok: true });
    expect(result.message).toHaveProperty('ack');
    expect(result.message).toHaveProperty('timestamp');
  });
});
