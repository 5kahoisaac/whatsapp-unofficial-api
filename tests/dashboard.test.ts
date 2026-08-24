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
const { issueToken, verifyToken } = await import('../src/middleware/dashboard-auth.js');

const PASSWORD = 'dashboard-master-password';
let app: Awaited<ReturnType<typeof buildServer>>;

function cookieFrom(header: string | string[] | undefined): string {
  const raw = Array.isArray(header) ? header[0] : header;
  return (raw ?? '').split(';')[0] ?? '';
}

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

describe('dashboard session tokens', () => {
  it('accepts a token it issued', () => {
    expect(verifyToken(issueToken())).toBe(true);
  });

  it('rejects a tampered token', () => {
    const token = issueToken();
    expect(verifyToken(`${token.slice(0, -1)}0`)).toBe(false);
  });

  it('rejects a malformed token without throwing', () => {
    expect(verifyToken('nonsense')).toBe(false);
    expect(verifyToken(undefined)).toBe(false);
  });

  it('rejects an expired token', () => {
    const past = Date.now() - 1000 * 60 * 60 * 24 * 30;
    expect(verifyToken(issueToken(past), Date.now())).toBe(false);
  });
});

describe('POST /app/login', () => {
  it('rejects the wrong password', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/app/login',
      payload: { password: 'wrong-password-same-length' },
    });

    expect(response.statusCode).toBe(401);
    expect(response.headers['set-cookie']).toBeUndefined();
  });

  it('sets an httpOnly SameSite cookie on the right password', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/app/login',
      payload: { password: PASSWORD },
    });

    expect(response.statusCode).toBe(200);
    const raw = String(response.headers['set-cookie']);
    expect(raw).toContain('HttpOnly');
    expect(raw).toContain('SameSite=Strict');
  });

  it('rejects an empty password', async () => {
    const response = await app.inject({ method: 'POST', url: '/app/login', payload: { password: '' } });

    expect(response.statusCode).toBe(400);
  });
});

describe('/app/* gating', () => {
  it('serves the login shell to an anonymous visitor, not the dashboard', async () => {
    const response = await app.inject({ method: 'GET', url: '/app/' });

    // Either the login page, or a 503 when the bundle isn't built — never the app.
    expect(response.body).not.toContain('id="app"');
  });

  it('refuses bundle assets without a session', async () => {
    const response = await app.inject({ method: 'GET', url: '/app/assets/index.js' });

    expect(response.statusCode).toBe(401);
  });

  it('serves the login page own assets to anonymous visitors', async () => {
    // Without this the login page renders unstyled: the browser gets a 401 JSON
    // body where a stylesheet was expected and refuses it on MIME grounds.
    const shell = await app.inject({ method: 'GET', url: '/app/' });
    if (shell.statusCode !== 200) return; // bundle not built in this environment

    const referenced = [...shell.body.matchAll(/(?:src|href)="(?:\/app\/)?(assets\/[^"]+)"/g)].map(
      (match) => match[1] as string,
    );
    expect(referenced.length).toBeGreaterThan(0);

    for (const asset of referenced) {
      const response = await app.inject({ method: 'GET', url: `/app/${asset}` });
      expect(response.statusCode, `${asset} must load without a session`).toBe(200);
      expect(response.headers['content-type'], `${asset} served with the wrong MIME`).not.toContain(
        'application/json',
      );
    }
  });

  it('keeps the dashboard bundle gated even though login assets are public', async () => {
    const login = await app.inject({ method: 'POST', url: '/app/login', payload: { password: PASSWORD } });
    const authed = await app.inject({
      method: 'GET',
      url: '/app/',
      headers: { cookie: cookieFrom(login.headers['set-cookie']) },
    });
    if (authed.statusCode !== 200) return;

    const dashboardBundle = [...authed.body.matchAll(/(?:src|href)="(?:\/app\/)?(assets\/index-[^"]+)"/g)].map(
      (match) => match[1] as string,
    );

    for (const asset of dashboardBundle) {
      const anonymous = await app.inject({ method: 'GET', url: `/app/${asset}` });
      expect(anonymous.statusCode, `${asset} must stay private`).toBe(401);
    }
  });

  it('rejects an asset path that escapes the bundle directory', async () => {
    const login = await app.inject({ method: 'POST', url: '/app/login', payload: { password: PASSWORD } });
    const cookie = cookieFrom(login.headers['set-cookie']);

    const response = await app.inject({
      method: 'GET',
      url: '/app/..%2f..%2fpackage.json',
      headers: { cookie },
    });

    expect([400, 404]).toContain(response.statusCode);
  });

  it('reports authentication state', async () => {
    const anonymous = await app.inject({ method: 'GET', url: '/app/session' });
    expect(anonymous.json().data.authenticated).toBe(false);

    const login = await app.inject({ method: 'POST', url: '/app/login', payload: { password: PASSWORD } });
    const authed = await app.inject({
      method: 'GET',
      url: '/app/session',
      headers: { cookie: cookieFrom(login.headers['set-cookie']) },
    });
    expect(authed.json().data.authenticated).toBe(true);
  });

  it('clears the cookie on logout', async () => {
    const response = await app.inject({ method: 'POST', url: '/app/logout' });

    expect(String(response.headers['set-cookie'])).toContain('Max-Age=0');
  });
});

describe('dashboard cookie authenticates the API', () => {
  it('lets the dashboard call the API without an API key', async () => {
    const login = await app.inject({ method: 'POST', url: '/app/login', payload: { password: PASSWORD } });

    const response = await app.inject({
      method: 'GET',
      url: '/chats',
      headers: { cookie: cookieFrom(login.headers['set-cookie']) },
    });

    expect(response.statusCode).toBe(200);
  });

  it('still rejects a request with neither cookie nor key', async () => {
    const response = await app.inject({ method: 'GET', url: '/chats' });

    expect(response.statusCode).toBe(401);
  });

  it('ignores a forged cookie', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/chats',
      headers: { cookie: 'wa_dashboard=1.9999999999999.aa.deadbeef' },
    });

    expect(response.statusCode).toBe(401);
  });
});

describe('password normalisation', () => {
  it.each([
    ['plain', 'secret123'],
    ['padded', '  secret123  '],
    ['double-quoted', '"secret123"'],
    ['single-quoted', "'secret123'"],
    ['quoted and padded', '"  secret123  "'],
    ['CRLF trailing carriage return', 'secret123\r'],
  ])('accepts a %s .env value', async (_label, raw) => {
    // A messy .env value must still match the password a human types, or the
    // byte-length check rejects the correct password.
    const { loadEnv } = await import('../src/config/env.js');
    const parsed = loadEnv({ API_KEY: 'x'.repeat(20), DASHBOARD_PASSWORD: raw } as NodeJS.ProcessEnv);

    expect(parsed.DASHBOARD_PASSWORD).toBe('secret123');
  });
});
