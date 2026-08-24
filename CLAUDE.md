# WhatsApp Web Unofficial REST API Gateway

Node 22+ / TypeScript (strict) service wrapping a real WhatsApp Web session (whatsapp-web.js +
headless Chromium) behind a Fastify HTTP + WebSocket API.

## Commands

| Task      | Command                                  |
|-----------|------------------------------------------|
| dev       | `npm run dev`      (tsx watch)           |
| build     | `npm run build`    (tsc)                 |
| start     | `npm start`        (node dist/src/index.js) |
| test      | `npm test`         (vitest run)          |
| typecheck | `npm run typecheck` (tsc --noEmit)       |
| lint      | `npm run lint`     (eslint)              |
| docker    | `docker compose up --build`              |
| reset     | `npm run session:reset` (destroys auth)  |

## Project rules

- **Never log media payloads or session data.** No base64 bodies, no `.wwebjs_auth` contents, no
  QR strings at info level. `src/utils/redact.ts` holds the pino redaction paths — extend it, don't
  bypass it.
- **Never expose Puppeteer or whatsapp-web.js internals through the API.** Everything crossing the
  HTTP/WS boundary goes through a mapper in `src/events/` or `src/types/dto.ts`.
- **Zod-validate every request body and every env var.** No `process.env.X` reads outside
  `src/config/env.ts`.
- Rate limits default conservative on purpose (ban risk). Do not raise defaults without being asked.
- One WhatsApp account per process. Keep `sessionId` threaded through the client layer so multi-session
  is additive later, but don't build multi-session now.

## Legal

Unofficial reverse-engineered client. Violates WhatsApp's Terms of Service. Account bans are
possible. Personal / low-volume / testing use only — never bulk marketing or unsolicited messaging.

## Layout

```
src/config/   env schema, puppeteer args
src/client/   WhatsApp client lifecycle, state machine, reconnect backoff
src/events/   wwebjs event listeners, message -> DTO mapping, internal bus
src/api/      Fastify app, routes, websocket
src/middleware/ api-key auth, rate limit
src/types/    DTOs mirroring Message / Chat / Contact
src/utils/    media handling, backoff, redaction
```
