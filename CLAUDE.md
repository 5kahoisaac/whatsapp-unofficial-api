# WhatsApp Web Unofficial REST API Gateway

Node 22+ / TypeScript (strict) service wrapping a real WhatsApp Web session (whatsapp-web.js +
headless Chromium) behind a Fastify HTTP + WebSocket API.

## Commands

| Task      | Command                                  |
|-----------|------------------------------------------|
| dev       | `npm run dev`      (tsx watch)           |
| build     | `npm run build`    (tsc + SPA)           |
| build:web | `npm run build:web` (vite, SPA only)     |
| dev:web   | `npm run dev:web`  (vite HMR, proxies API) |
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

## WhatsApp Web compatibility (hard-won — don't undo these)

whatsapp-web.js 1.34 is partly broken against the current WhatsApp Web build. Each item below was
diagnosed against a live session; the workarounds live in `src/client/`.

- **Message ids are not at `id._serialized`.** The minified build exposes the serialized form under
  another key (seen as `$1`). Always read ids via `serializedId()` in `src/utils/wa-id.ts`. The
  library's own `Message.downloadMedia()` hits this, which is why media downloads go through
  `whatsapp.downloadMediaById()` instead.
- **Never pass a transpiled function to `page.evaluate`.** The TS loader rewrites named functions
  through a `__name` helper that does not exist in the page (`__name is not defined`). Inline
  anonymous arrows are fine; anything needing named functions is passed as a **source string**.
- **Only primitives may cross back from `page.evaluate`.** The result is structured-cloned, and one
  live WhatsApp model (`groupMetadata` especially) silently turns the whole result into `undefined`.
- **`WWebJS.getChats()` rejects wholesale if one chat fails to serialise.** `getChatSummaries()`
  wraps `getChatModel` so a failure falls back to a minimal read instead of losing the chat —
  dropping them cut a 266-chat list to 7.
- **`ready` is not always emitted.** A probe promotes the session to ready once the injected helpers
  answer, or every endpoint 503s forever.
- **Linked devices only hold a recent slice of history** (~15 messages/chat here). `loadEarlierMsgs`
  returning nothing is normal, not a bug — the rest never leaves the phone.

## Dashboard rules

- Auth is an httpOnly cookie, never an API key in page scripts. `/app/*` assets stay gated; only the
  files `login.html` references are public.
- Merge live events into state; never refetch per message (that traffic pattern gets accounts flagged).
- Svelte 5: don't seed `$state` from a prop (it captures only the first value), and `untrack` any
  effect that writes what it reads, or it loops and locks the tab.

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
src/utils/    media handling, backoff, redaction, WhatsApp id normalisation
web/          Svelte 5 + Tailwind SPA dashboard served at /app (hash routing)
web/src/lib/  router, API client, live-event store, contact/avatar caches, virtual list
```
