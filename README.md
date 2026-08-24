# WhatsApp Web Gateway

A Node 22+ / TypeScript service that wraps a real WhatsApp Web session — driven by headless
Chromium via [whatsapp-web.js](https://github.com/pedroslopez/whatsapp-web.js) — behind a
documented HTTP + WebSocket API.

QR login, persistent sessions, full inbound message capture (text, media, location, contacts,
reactions, polls), structured logging, and outbound messaging to any chat or group. Ships with
signed **webhooks**, an **OpenAPI 3.1** reference at `/docs`, and a password-gated **web dashboard**
at `/app`.

---

## ⚠️ Risks & legal disclaimer

**Read this before running anything.**

- This is an **unofficial, reverse-engineered client**. It automates the WhatsApp Web interface;
  it is not built on any Meta-sanctioned API.
- **It violates WhatsApp's Terms of Service.** Section 3(b) of the WhatsApp Business Terms and the
  Consumer Terms both prohibit accessing the service through automated or non-official means.
- **Your account can be banned**, temporarily or permanently, with no appeal and no warning. Bans
  can extend to the phone number itself, not just the session.
- WhatsApp Web's internals change without notice. A working install can break on any WhatsApp
  release, and library updates lag those changes.
- **Use a secondary number you can afford to lose.** Never link a primary personal or business
  number.

### Acceptable use

This project is for **personal, low-volume, testing** use only.

| Do | Don't |
|---|---|
| Reply to people who messaged you first | Send unsolicited messages |
| Automate your own small workflows | Bulk marketing, promotions, or broadcast lists |
| Prototype and learn | Anything at scale, or resold as a service |
| Respect human-like pacing | Hammer the send endpoint |

Rate limits ship deliberately conservative (`RATE_LIMIT_MAX=60`/min, `SEND_MIN_INTERVAL_MS=1200`,
`SEND_MAX_RECIPIENTS=5`). Raising them raises your ban risk. If you need volume, you need the
official API — see the comparison below.

---

## Quick start

```bash
git clone <this-repo> && cd headless-whatsapp
npm install

cp .env.example .env
# Generate an API key and paste it into .env as API_KEY=
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

npm run dev
```

A QR code prints to the terminal. On your phone: **WhatsApp → Settings → Linked devices → Link a
device**. Scan it.

The log goes `qr` → `authenticated` → `loading` → `ready`. Then send your first message:

```bash
curl -X POST http://localhost:3000/messages/send \
  -H "x-api-key: $API_KEY" \
  -H 'content-type: application/json' \
  -d '{"chatId":"5511999999999@c.us","content":"hello from the gateway"}'
```

Interactive docs: **http://localhost:3000/docs** — the URL is printed at startup. Raw OpenAPI 3.1
spec at `/docs/json`, including the webhook contract.

The session persists in `.wwebjs_auth/`. Restarts reconnect without a new QR until you log out or
WhatsApp invalidates it.

### Troubleshooting startup

| Symptom | Cause | Fix |
|---|---|---|
| `Invalid environment configuration: API_KEY` | No `.env`, or `API_KEY` unset | `cp .env.example .env` and set `API_KEY` |
| `Could not find Chrome (ver. ...)` | Puppeteer has no browser cached | Set `CHROME_EXECUTABLE_PATH` to an installed Chrome, or run `npx puppeteer browsers install chrome` |
| `EADDRINUSE: 0.0.0.0:3000` | Port taken by an earlier run | `lsof -ti:3000 \| xargs kill`, or set `PORT` |
| Server restarts whenever a message arrives | `tsx watch` seeing writes to `media/` and `.wwebjs_auth/` | Already handled — the `dev` script ignores those paths |
| QR reprints in a loop | Scan not completing | Check the phone's connectivity; after `MAX_QR_RETRIES` the client restarts itself |

`.env` is loaded by Node's own `--env-file-if-exists`, not `dotenv` — which is why **Node 22+** is
required. In Docker the variables come from compose's `env_file`, so no `.env` exists in the image.

---

## Architecture

```
                    ┌──────────────────────────────────────────┐
   HTTP / WS ──────▶│  src/api      Fastify, routes, Swagger   │
                    │  src/middleware  API-key auth, rate limit│
                    └──────────────┬───────────────────────────┘
                                   │  DTOs only — never raw wwebjs objects
                    ┌──────────────▼───────────────────────────┐
                    │  src/events   listeners, mappers, bus    │
                    └──────────────┬───────────────────────────┘
                                   │
                    ┌──────────────▼───────────────────────────┐
                    │  src/client   lifecycle, state machine,  │
                    │               reconnect backoff, paced   │
                    │               send queue                 │
                    └──────────────┬───────────────────────────┘
                                   │
                    ┌──────────────▼───────────────────────────┐
                    │  whatsapp-web.js → Puppeteer → Chromium  │
                    │            → web.whatsapp.com            │
                    └──────────────────────────────────────────┘
```

| Directory | Responsibility |
|---|---|
| `src/config/` | Zod-validated env. The only place `process.env` is read. |
| `src/client/` | Client lifecycle, session state machine, reconnect, paced send queue. |
| `src/events/` | wwebjs listeners, `Message` → `MessageDto` mapping, in-process bus. |
| `src/api/` | Fastify app, routes, request schemas, response envelope. |
| `src/middleware/` | API-key auth and dashboard session auth (both constant-time). |
| `src/types/` | Public DTOs. Nothing leaks Puppeteer or wwebjs internals. |
| `src/utils/` | Media download/retention, SSRF + traversal guards, backoff, log redaction, id normalisation. |
| `web/` | Svelte 5 + Tailwind dashboard, built by Vite and served at `/app`. |

Three boundaries are load-bearing:

1. **Nothing raw crosses the API.** Every response is built by a mapper in `src/events/` from a DTO
   in `src/types/dto.ts`. The Puppeteer page is unreachable from a route handler.
2. **All outbound sends go through one paced queue** (`PacedQueue` in `src/utils/backoff.ts`).
   Serialised, with a minimum gap between sends. Ban-risk mitigation, not politeness.
3. **Logs cannot carry payloads.** `src/utils/redact.ts` holds the pino redaction paths; the
   log projection (`toLogEntry`) reduces media to metadata and truncates bodies. QR strings are
   logged as fingerprints only — a QR is a login credential.

### Session lifecycle

```
initializing ──▶ qr ──▶ authenticated ──▶ loading ──▶ ready
      ▲          │                                      │
      │          └── MAX_QR_RETRIES exceeded ──▶ restart│
      │                                                 │
      └────── exponential backoff w/ jitter ◀── disconnected / auth_failure
```

Reconnects use full-jitter exponential backoff (`RECONNECT_BASE_DELAY_MS` →
`RECONNECT_MAX_DELAY_MS`). A deterministic retry storm against WhatsApp Web is itself a ban signal,
so the delay is never skipped.

---

## API reference

The full, always-current reference is the Swagger UI at **`/docs`** (spec at `/docs/json`). Every
route carries request and response schemas, so the UI shows exact payload shapes and you can call
endpoints from the browser. The `message.received` webhook is documented there too, under an
OpenAPI 3.1 `webhooks` section. The tables below are a summary.

Every endpoint except `/health` requires `x-api-key: <API_KEY>` (or `Authorization: Bearer <key>`).
All JSON responses use one envelope:

```json
{ "success": true, "data": {}, "error": null, "meta": { "count": 5 } }
```

### Session

| Method | Path | Notes |
|---|---|---|
| `GET` | `/health` | **Unauthenticated.** Status, linked account, uptime, RSS. |
| `GET` | `/session` | Full session state. |
| `GET` | `/session/qr?format=text\|png\|dataurl` | Pending QR. `409` if none. |
| `POST` | `/session/logout` | Destroys stored credentials — next start shows a fresh QR. |
| `POST` | `/session/restart` | Restarts the browser, keeps credentials. |

### Messages

| Method | Path | Notes |
|---|---|---|
| `POST` | `/messages/send` | Text or media, to one chat or several. |
| `GET` | `/messages/:messageId?download=` | Fetch one message. |
| `POST` | `/messages/:messageId/react` | `{"emoji":"👍"}`; empty string removes. |

Send a text:

```json
{ "chatId": "5511999999999@c.us", "content": "hello" }
```

Send media — exactly one of `url`, `base64`, or `path`:

```json
{
  "chatId": "5511999999999@c.us",
  "content": {
    "type": "image",
    "url": "https://example.com/photo.jpg",
    "caption": "look at this"
  },
  "options": { "quotedMessageId": "false_5511999999999@c.us_ABC", "linkPreview": false }
}
```

Fan out to several chats (capped at `SEND_MAX_RECIPIENTS`) with `chatIds` instead of `chatId`. The
response is per-recipient, so one failure doesn't hide the rest:

```json
{
  "success": true,
  "data": [
    { "chatId": "5511999999999@c.us", "ok": true, "message": { "id": "…", "ack": 1 } },
    { "chatId": "5511888888888@c.us", "ok": false, "error": "Chat not found" }
  ],
  "meta": { "requested": 2, "failed": 1 }
}
```

### Chats, contacts, media

| Method | Path | Notes |
|---|---|---|
| `GET` | `/chats?limit=&offset=&type=all\|private\|group&includeEmpty=` | Newest first, paginated. |
| `GET` | `/chats/:chatId` | One chat. |
| `GET` | `/chats/:chatId/messages?limit=&offset=&before=&download=` | Newest first, paginated. |
| `POST` | `/chats/:chatId/seen` | Mark read. |
| `POST` | `/chats/:chatId/typing` | `{"state":"typing"\|"recording"\|"clear"}`. |
| `GET` | `/contacts?limit=&offset=&onlyMyContacts=` | Contact directory, paginated. |
| `GET` | `/contacts/:contactId` | One contact. |
| `GET` | `/contacts/:contactId/avatar` | Profile picture URL, or `null` if unset/private. |
| `GET` | `/media/:name` | Downloaded media. Authenticated; served only from `MEDIA_PATH`. |

List endpoints page with `limit`/`offset` and report `meta.total` plus `meta.hasMore`, so a client
can load incrementally rather than pulling thousands of rows at once.

**`/chats` returns only chats with real activity.** WhatsApp keeps a `Chat` model for every contact
in your address book; listing those turns a conversation list into a phone book. Pass
`includeEmpty=true` for the raw set.

### Diagnostics

| Method | Path | Notes |
|---|---|---|
| `GET` | `/diagnostics/config` | Non-secret runtime config (webhook target origin, limits, media settings). |
| `GET` | `/diagnostics/self-test` | Exercises every read endpoint; per-endpoint pass/fail and timing. Read-only. |
| `POST` | `/diagnostics/webhook-test` | Sends one signed synthetic `message.received` to `WEBHOOK_URL`. |

**Getting the file from a message.** Media that arrived while the gateway was running is already on
disk, and `media.url` points at it (`GET /media/:name`, authenticated). History endpoints return
`media.skippedReason: "not_downloaded"` for anything not yet stored rather than re-fetching it —
rendering a page of history should not pull megabytes from WhatsApp. Pass `?download=true` to fetch
those on demand:

```bash
# already-stored media resolves with no WhatsApp round trip
curl -s -H "x-api-key: $API_KEY" "$BASE/chats/5511999999999@c.us/messages?limit=20" \
  | jq '.data[] | select(.hasMedia) | {type, media}'

# force a fetch for anything missing, then download the bytes
curl -s -H "x-api-key: $API_KEY" "$BASE/messages/<id>?download=true" | jq .data.media
curl -s -H "x-api-key: $API_KEY" "$BASE/media/<name>" -o file.bin
```

Voice recordings arrive as `type: "ptt"` (`.ogg`), stickers as `type: "sticker"` (`.webp`), and
documents keep their original `media.filename`.

Downloads do **not** go through the library's `Message.downloadMedia()` — see
[WhatsApp Web compatibility](#whatsapp-web-compatibility) for why it fails on the current build.

`chatId` format: `<number>@c.us` for people, `<id>@g.us` for groups.

### Webhooks

Set `WEBHOOK_URL` and every message **from someone else** is POSTed to it. Your own outbound
messages are excluded unless you set `WEBHOOK_INCLUDE_OWN_MESSAGES=true`.

```json
{
  "event": "message.received",
  "sessionId": "default",
  "at": "2026-08-24T10:15:00.000Z",
  "data": { "id": "…", "chatId": "5511999999999@c.us", "type": "image", "media": { "url": "/media/….jpg" } }
}
```

| Header | Value |
|---|---|
| `x-webhook-event` | `message.received` |
| `x-webhook-delivery` | the message id, for idempotency |
| `x-webhook-signature` | `sha256=<hmac>` when `WEBHOOK_SECRET` is set |

**Verify the signature before parsing** — it covers the raw bytes, and without it anyone who
learns your URL can forge messages. Working receiver: `node examples/webhook-receiver.mjs`.

Delivery is fire-and-forget with exponential backoff, so a slow endpoint never stalls message
handling. Retries happen on 5xx, 408 and 429; other 4xx are treated as permanent. Reply 2xx
promptly and do the work asynchronously. `x-webhook-delivery` repeats across retries — use it to
deduplicate, since delivery is at-least-once.

Unlike `content.url` on sends, `WEBHOOK_URL` is **not** SSRF-filtered: it is operator config, and
pointing it at localhost is a normal deployment.

### WebSocket

`GET /ws/events` — browsers can't set headers on a WS handshake, so the key may also go in the
query: `ws://localhost:3000/ws/events?apiKey=…`

Every frame: `{ "event": "...", "sessionId": "...", "at": "ISO-8601", "data": {...} }`

Events: `status`, `qr`, `authenticated`, `ready`, `auth_failure`, `disconnected`, `message`,
`message_create` (your own outbound), `message_ack`, `message_revoked`.

On connect you get the current `status`, plus the pending `qr` if login is mid-flight — so a client
that connects late isn't blind.

```bash
API_KEY=… node examples/listen.mjs
```

---

## Dashboard

A single-page dashboard at **`/app`**, gated by a master password.

```bash
# in .env
DASHBOARD_PASSWORD=pick-something-long
DASHBOARD_COOKIE_SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
```

Then `npm run build && npm run dev` and open http://localhost:3000/app.

| Page | Route | What it does |
|---|---|---|
| Session | `#/session` | QR to scan when logged out; account, uptime, restart/logout when linked |
| Chats | `#/chats/<chatId>?q=&type=` | Chat list, conversation, send text/image/video/document/voice |
| Contacts | `#/contacts?q=&mine=1` | Searchable directory, one click to message |
| Profile | `#/profile` | Linked account details |
| API | `#/api?m=&p=` | Self-test, webhook tester, and an arbitrary request runner |

The chat and contact lists are **virtualised** and page as you scroll, so a few thousand contacts
cost the same as a screenful. Conversations load the newest 50 messages and page back when you
scroll to the top. Profile pictures, contact names, and group senders resolve through shared caches
— one lookup each, however many times a person appears.

Live WebSocket events are **merged into the visible state**, never used as a trigger to refetch: a
refetch per inbound message is exactly the traffic pattern that gets an account flagged.

**Hash routing**, not history mode: the page is `#/chats/5511…@c.us?q=invoice&type=group`, so filters
live in the URL and every view is a shareable, reload-safe link — with no server-side catch-all
rewrite and no base-path configuration.

| Method | Path | Notes |
|---|---|---|
| `POST` | `/app/login` | Exchange the master password for a session cookie. Rate-limited 10/min. |
| `POST` | `/app/logout` | Clear the cookie. |
| `GET` | `/app/session` | Whether the caller holds a valid dashboard session. |

### Auth

`DASHBOARD_PASSWORD` is exchanged at `POST /app/login` for an **httpOnly, SameSite=Strict** cookie
holding a stateless HMAC-signed token (`Secure` in production). Every route under `/app/*` checks
it — an anonymous request gets the login page, never the dashboard bundle, and bundle assets return
401. The login endpoint is rate-limited to 10/min separately from the global limit, since it guards
one shared password.

The login page's own CSS and JS are the one exception — they are served without a session, since a
visitor cannot sign in through an unstyled page that failed to load its script. Those filenames are
parsed out of `login.html` at startup, so they track Vite's content hashes across builds. The
dashboard bundle itself stays gated.

That cookie also authenticates the gateway's own API, so **no API key is ever embedded in page
scripts** — a leaked bundle exposes nothing. `x-api-key` still works for programmatic clients.

Set `DASHBOARD_COOKIE_SECRET` explicitly in production; without it a fresh one is generated per boot
and every restart signs everyone out. Leave `DASHBOARD_PASSWORD` empty to disable `/app` entirely.

### Stack

Svelte 5 + Tailwind v4, built by Vite to ~12KB gzipped. Svelte compiles to direct DOM updates with
no virtual-DOM runtime, which suits a small admin panel far better than a React-family library —
the whole dashboard ships in less JS than React alone would cost.

`npm run build` builds API and SPA together. `npm run dev:web` runs Vite with HMR, proxying API
calls to a gateway on port 3000.

Voice recording uses `MediaRecorder`, which browsers gate behind a secure context — it works on
`localhost`, but needs HTTPS on any other host.

## Docker

```bash
cp .env.example .env      # set API_KEY
docker compose up --build
docker compose logs -f    # the QR prints here
```

The image is multi-stage and runs **non-root** as `gateway`. Notes worth knowing:

- Chromium comes from Debian (`/usr/bin/chromium`), not Puppeteer's download — smaller image,
  patched by the distro.
- `shm_size: 1gb`. Chromium crashes tabs on Docker's default 64MB `/dev/shm`.
- Session and media live on **named volumes** (`wa-session`, `wa-media`), not bind mounts — the
  session survives rebuilds and credentials never land in the working tree.
- `dumb-init` is PID 1, to reap the zombie Chromium processes Puppeteer leaves behind.
- `--no-sandbox` is required in-container. That is a real weakening of Chromium's sandbox; don't
  point this browser at untrusted pages.

---

## WhatsApp Web compatibility

whatsapp-web.js 1.34 is **partly broken** against the WhatsApp Web build shipping today. These were
diagnosed against a live session; the workarounds live in `src/client/` and `src/utils/wa-id.ts`.
They matter if you fork this, and they explain code that otherwise looks paranoid.

| Symptom | Cause | Workaround here |
|---|---|---|
| Every attachment fails with an opaque `r` | The library passes `id._serialized` into the page, but the minified build stores the serialized id under another key (seen as `$1`), so it looks up `Msg.get(undefined)` | `serializedId()` normalises ids; `downloadMediaById()` runs the download against a correct one |
| `/chats` returns 7 of 266 chats | `WWebJS.getChats()` maps every chat through `getChatModel` under one `Promise.all`, so a single unserialisable chat rejects the lot | `getChatSummaries()` wraps the helper so failures fall back to a minimal read |
| Every endpoint 503s forever | `ready` is never emitted on some accounts, though the page is fully usable | A probe promotes the session once the injected helpers answer |
| `__name is not defined` | The TS loader rewrites named functions through a helper that does not exist in the browser | No transpiled named function enters `page.evaluate`; such code is passed as a **source string** |
| An `evaluate` returns `undefined` for no reason | The result is structured-cloned, and one live WhatsApp model (`groupMetadata`) poisons the whole return | Only primitives cross back |

### History is limited by WhatsApp, not by this code

A linked device only receives a recent slice of history — about **15 messages per chat** on the
account this was built against. `loadEarlierMsgs` is driven properly before every fetch, but when
WhatsApp has nothing more it returns nothing, instantly and without a network call. So
`hasMore: false` on a chat you know is long is **correct**: the rest of that history lives on your
phone and is never sent to Web. Scroll-back works for any chat that does have more.

Expect these to shift. The failure modes are logged with enough detail to re-diagnose:
`src/utils/serialize-error.ts` captures `name`, `code`, `validation`, and a truncated stack rather
than a bare `message`, which is what made each of the above findable.

---

## Configuration

Full list with defaults in [`.env.example`](.env.example). The ones that matter most:

| Variable | Default | Why you'd change it |
|---|---|---|
| `API_KEY` | — | **Required**, min 16 chars. |
| `HEADLESS` | `true` | `false` to watch the browser while debugging. |
| `SEND_MIN_INTERVAL_MS` | `1200` | Minimum gap between sends. Lowering raises ban risk. |
| `SEND_MAX_RECIPIENTS` | `5` | Fan-out cap per request. |
| `RATE_LIMIT_MAX` | `60` | Per API key per window. |
| `AUTO_DOWNLOAD_MEDIA` | `true` | Off if you only want metadata. |
| `MAX_MEDIA_SIZE` | `16777216` | Larger media is logged, not stored. |
| `MEDIA_RETENTION_HOURS` | `24` | `0` disables the hourly sweep. |
| `INBOUND_CHAT_FILTER` | `all` | `private` or `group` to narrow capture. |
| `MARK_SEEN_ON_RECEIVE` | `false` | Auto-read receipts. |
| `WEBHOOK_URL` | — (unset) | POST every inbound message to this URL. Empty disables webhooks. |
| `WEBHOOK_SECRET` | — (unset) | Adds the `x-webhook-signature` HMAC header. Set it. |
| `DASHBOARD_PASSWORD` | — (unset) | Master password for `/app`. Empty disables the dashboard. |
| `DASHBOARD_COOKIE_SECRET` | — (unset) | Signs session cookies. Unset means everyone is logged out on restart. |
| `DASHBOARD_SESSION_HOURS` | `12` | Session lifetime. |

Env is validated by Zod at import time, so a misconfigured container fails at boot rather than on
the first request.

---

## Security notes

- **API key** is compared in constant time; the endpoint can't be timed to recover it.
- **SSRF guard** on `content.url`: http/https only, and the resolved address is rejected if it
  falls in loopback, RFC1918, link-local (`169.254.169.254` — cloud metadata), CGNAT, or IPv6
  unique-local ranges. The gateway sits next to a browser on an internal network; an unchecked
  fetch would be a pivot.
- **Path traversal guard** on `content.path` and `GET /media/:name` — both resolve inside
  `MEDIA_PATH` or are refused. Stored filenames are SHA-256 prefixes of the message ID, so
  attacker-influenced IDs never reach the filesystem.
- **Log redaction**: base64 bodies, session tokens, API keys, and QR strings are censored by pino
  and by the log projection. Extend `src/utils/redact.ts` rather than bypassing it.
- **Error responses** never echo internals — WhatsApp errors routinely embed page state.
- `.wwebjs_auth/` is gitignored. It contains credentials for the linked account. Treat a leak as a
  full account compromise: run `npm run session:reset` and re-link.

---

## Development

| Task | Command |
|---|---|
| Dev server (watch) | `npm run dev` |
| Dashboard dev (HMR) | `npm run dev:web` |
| Build (API + SPA) | `npm run build` |
| Build SPA only | `npm run build:web` |
| Start built | `npm start` |
| Test | `npm test` |
| Coverage | `npm run test:coverage` |
| Typecheck | `npm run typecheck` |
| Lint | `npm run lint` |
| Reset session | `npm run session:reset` |

Tests mock the WhatsApp client end-to-end (`tests/helpers/fake-client.ts`), so the suite never
launches a browser or touches the network. 118 tests run in about half a second.

Example clients live in [`examples/`](examples/): `curl.sh`, `listen.mjs` (WebSocket stream),
`send.py` (stdlib-only Python), and `webhook-receiver.mjs` (signature-verifying receiver).

---

## Comparison

### vs. the official WhatsApp Cloud API

| | This gateway | Meta Cloud API |
|---|---|---|
| Legality | Violates ToS | Sanctioned |
| Ban risk | Real and permanent | None |
| Cost | Free | Per-conversation pricing |
| Setup | Scan a QR | Business verification, ~days |
| Message templates | Not required | Required outside the 24h window |
| Access to existing chats | Full history and contacts | New conversations only |
| Group messaging | Yes | Limited |
| Stability | Breaks when WhatsApp Web changes | Versioned, supported |

**Use the Cloud API for anything real.** This project exists for personal automation and learning
where the official API's verification and template requirements don't fit.

### vs. Baileys (not chosen for v1)

[Baileys](https://github.com/WhiskeySockets/Baileys) speaks the multi-device WebSocket protocol
directly — no browser, so roughly 10× less RAM, faster boot, and no Chromium in the image.

v1 uses whatsapp-web.js anyway because:

- **Session restore is simpler.** `LocalAuth` persists a Chromium profile; Baileys makes you manage
  and re-key auth state yourself.
- **The object model is richer.** `Message`, `Chat`, `Contact` map almost one-to-one onto the DTOs
  here. Baileys hands you protobufs to interpret.
- **Media handling is built in** — in principle. In practice `downloadMedia()` is broken against the
  current WhatsApp Web build and had to be reimplemented here, so this advantage is thinner than it
  looks.
- **Failure modes are more visible.** When WhatsApp Web changes, a Puppeteer selector fails loudly;
  a protocol change in Baileys can fail subtly.

The trade is honest: Baileys is the better choice under memory pressure or at multi-account scale.
The client layer is isolated behind `src/client/`, so swapping engines means reimplementing that
directory, not the API.

---

## Future work

Not built, deliberately, and roughly in priority order:

- **Pairing-code login** as an alternative to QR.
- **Multi-account** — `sessionId` is already threaded through the client layer, so this is additive:
  a session registry plus isolated browser contexts.
- **BullMQ/Redis outbound queue** for delivery guarantees across restarts.
- **RemoteAuth** (MongoDB/Redis) for multi-instance session storage.
- **Prometheus metrics** — messages in/out, session uptime, browser RSS, error counts.
- **Dual-mode with the Cloud API**, to give a migration path off this thing.

Built since v1: **webhooks**, the **`/app` dashboard**, **OpenAPI 3.1 docs**, and the
**diagnostics** endpoints.

---

## License

Released under the [MIT License](LICENSE).

Provided as-is for educational and personal use. You are responsible for how you use it, including
any consequences to the WhatsApp accounts you link.
