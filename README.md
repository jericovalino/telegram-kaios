# Telegram for KaiOS

A minimal third-party Telegram client for KaiOS feature phones (Nokia 8110 4G, 2720 Flip, 6300 4G, 8000 4G and similar), built for personal sideloading and testing.

**Scope (MVP):** phone-number login, verification code, 2FA password, chat list, reading text messages, sending text messages, starting a new conversation from contacts, photo previews, sending photos from device storage (with captions), refresh, logout, full D-pad/keypad navigation. No video/file sending, calls, stickers, channels, bots, or secret chats.

## Architecture

```
KaiOS app (plain HTML/CSS/JS, Gecko 48-safe)
        │  HTTPS/JSON + Bearer token
        ▼
Backend (Node.js 20+, TypeScript, Fastify, SQLite)
        │  MTProto via @mtcute/node
        ▼
Telegram
```

The phone never sees Telegram API credentials or MTProto sessions — it only holds an opaque session token. The backend stores the MTProto session string AES-256-GCM-encrypted in SQLite.

> **Why mtcute?** GramJS (`telegram` on npm) was archived in July 2026 and is no longer maintained. As of this writing the actively maintained user-account MTProto options are **mtcute** (`@mtcute/node`, used here) and **teleproto** (a GramJS-compatible fork).

## Repository layout

```
apps/kaios/       KaiOS web app (no build step, no framework)
apps/server/      Fastify + TypeScript backend
packages/shared/  Shared API DTO types (source of truth for the JSON contract)
scripts/          Icon generator, app packager
```

## Getting started

Requirements: Node.js ≥ 20, npm.

```bash
npm install
npm run build        # compiles shared types + server
npm run dev          # backend on http://localhost:3000 (tsx watch)
npm run dev:kaios    # KaiOS app on http://localhost:8080 (static dev server)
```

With no Telegram credentials configured, the backend runs in **mock mode** — a fake Telegram you can use to test the whole app:

- any phone number is accepted; the verification code is always **12345**
- phone numbers whose digits end in **2** require 2FA; the password is **hunter2**

Open http://localhost:8080 in a browser window sized ~240×320. Desktop key aliases: arrows, Enter, **Esc** = Back, **[** = left soft key, **]** = right soft key.

### Real Telegram mode

1. Create an application at https://my.telegram.org/apps to get `api_id` and `api_hash`.
2. `cp apps/server/.env.example apps/server/.env` and fill in:
   - `TELEGRAM_API_ID`, `TELEGRAM_API_HASH`
   - `SESSION_SECRET` — 32+ chars, e.g. `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
3. Restart the backend. `/health` should report `"mockTelegram": false`.

Heads-up: Telegram is strict with third-party MTProto logins from fresh `api_id`s — it may silently withhold verification codes (reported as "sent", never delivered) for hours to days after the `api_id` is created, and aggressive retries extend the flag. **QR login bypasses code delivery entirely**: press the right soft key (`]` on desktop) on the login screen, then scan the QR with the official Telegram app (Settings → Devices → Link Desktop Device). Never commit `.env`.

### Scripts

```bash
npm run build      # compile shared + server
npm run lint       # eslint (server)
npm run typecheck  # tsc --noEmit (all workspaces)
npm test           # backend API tests (node:test, in-memory SQLite, mock Telegram)
node scripts/make-icons.js    # regenerate placeholder icons
node scripts/package-app.js   # zip the app for sideloading → build/telegram-kaios.zip
```

## Backend API

All responses are JSON. Errors always look like `{"error":{"code":"...","message":"..."}}` with codes such as `AUTH_REQUIRED`, `INVALID_CODE`, `TWO_FACTOR_REQUIRED`, `INVALID_PASSWORD`, `RATE_LIMITED` (includes `retryAfter` seconds), `CHAT_NOT_FOUND`, `TELEGRAM_ERROR`.

| Endpoint | Auth | Purpose |
|---|---|---|
| `POST /auth/request-code` `{phoneNumber}` | — | starts login, returns `loginToken` |
| `POST /auth/verify-code` `{loginToken, code}` | — | returns `authenticated` (+`sessionToken`) or `two_factor_required` |
| `POST /auth/verify-2fa` `{loginToken, password}` | — | completes 2FA (code and QR flows) |
| `POST /auth/resend-code` `{loginToken}` | — | re-send via next channel (app → SMS → call) |
| `POST /auth/qr/start` | — | begin QR login, returns `loginToken` + inline QR SVG |
| `POST /auth/qr/status` `{loginToken}` | — | poll: `pending` (fresh QR) / `two_factor_required` / `authenticated` |
| `GET /auth/me` | Bearer | current user |
| `POST /auth/logout` | Bearer | invalidates local + Telegram session |
| `GET /chats` | Bearer | recent conversations (channels excluded) |
| `GET /contacts` | Bearer | contact list; a contact's `id` is also the chat id of the private conversation (which may not exist yet — history is empty and the first send creates it) |
| `GET /chats/:id/messages?limit=20&beforeId=` | Bearer | paginated history, oldest→newest; `nextBeforeId` pages backwards |
| `POST /chats/:id/messages` `{text}` | Bearer | send text (≤4096 chars) |
| `GET /chats/:id/messages/:msgId/media` | Bearer | JPEG/PNG thumbnail for photo/video messages (`hasPreview`) |
| `POST /chats/:id/media` | Bearer | send a photo: raw JPEG/PNG body (≤10 MB), optional caption (≤1024 chars) in a URL-encoded `X-Caption` header |

Session tokens are random 256-bit values stored hashed (SHA-256) with a 30-day TTL.

## Deploying the backend

Any Node 20+ host works. Run behind HTTPS in production (e.g. Caddy/nginx/Cloudflare in front of `node apps/server/dist/server.js`). The KaiOS app talks to whatever `API_BASE_URL` you bake into `apps/kaios/js/config.js` — for LAN testing use your computer's LAN IP (`http://192.168.x.x:3000`); the phone cannot reach `localhost`.

## Sideloading onto a phone

All the common Nokia KaiOS phones (8110 4G, 2720 Flip, 6300 4G, 8000 4G) run **KaiOS 2.5.x (Gecko 48)** — these instructions target that. KaiOS 3.x is different (see below).

### 1. Prepare the app

- Edit `apps/kaios/js/config.js` → set `API_BASE_URL` to a URL the phone can reach.
- The app ships as `type: "privileged"` with the `systemXHR` permission so cross-origin API calls work regardless of CORS.

### 2. Enable debug mode on the phone

On the home screen dial `*#*#33284#*#*`. A bug icon appears in the status bar. (Dial it again to disable.)

### 3. Connect over ADB

Install `adb` (`brew install android-platform-tools` on macOS), plug the phone in via USB, then:

```bash
adb devices                 # phone should be listed
adb forward tcp:6000 localfilesystem:/data/local/debugger-socket
```

### 4. Install with WebIDE

Firefox removed WebIDE in v68, so you need an old browser — any one of:

- **Firefox 52 ESR** (or any 48–59 build) — commonly recommended by the BananaHackers community
- **Pale Moon ≤ 28.6.1** or **Waterfox Classic**
- the **gDeploy** CLI (BananaHackers) if you'd rather not run an old browser

In WebIDE: *Remote Runtime* → `localhost:6000` → *Open Packaged App…* → select the `apps/kaios/` folder → press ▶ (Install and Run). The app appears in the phone's app list.

To update: press ▶ again. To uninstall: long-press the app icon in the launcher → Delete, or use WebIDE's runtime apps panel.

`node scripts/package-app.js` produces `build/telegram-kaios.zip` if you prefer OmniSD-style on-device installation (jailbroken phones only; note that Nokia firmware v16+ restricted OmniSD imports — ADB + WebIDE is the reliable path).

### KaiOS 3.x (e.g. newer HMD/Alcatel devices)

Different rules: manifest is `manifest.webmanifest` (with a `b2g_features` object), the engine is Gecko 84, and sideloading requires the official `appscmd` CLI **on debug-enabled developer devices only** — retail KaiOS 3.x units cannot be sideloaded at all. This MVP targets 2.5.x; a 3.x port would need a converted manifest but the same JS runs fine (Gecko 84 ⊃ Gecko 48 features).

## KaiOS compatibility notes

The frontend deliberately avoids anything newer than Gecko 48:

- **no `async/await`** (needs Gecko 52) — Promise chains only
- **no ES modules** (needs Gecko 60) — plain `<script>` tags, `window.App` namespace
- **XMLHttpRequest** instead of fetch — works everywhere and supports `mozSystem`
- no object spread, no optional chaining, no service workers
- CSS: flexbox and CSS variables only (both fine on Gecko 48)

## Testing

`npm test` covers: invalid phone, wrong/expired code, 2FA success + wrong password, session auth, logout invalidation, chat retrieval, contact list + new-conversation-from-contact flow, message pagination (no page overlap), send + echo in history, empty/oversized message rejection, unknown-chat 404, and the error envelope for unknown routes.

On-device checklist: login flow end to end, D-pad-only navigation on every screen, behavior with the network off (airplane mode), app restart with a live session (should skip login), logout, and memory pressure (keep the chat list ≤ 40 dialogs).

## Security

- **Phone allowlist**: set `ALLOWED_TELEGRAM_PHONES` (comma-separated) so only your account can complete a login — enforced before contacting Telegram on the code flow, and re-checked after authentication on both flows (the only reliable point for QR, where the account is unknown until scanned). Non-allowed QR logins are logged out of Telegram immediately and nothing is persisted. **Always set this before exposing the server publicly** — an open server is an open Telegram relay on your `api_id`.
- **Rate limits**: per-IP, 120 req/min globally; much tighter on auth routes (request-code 5/min, resend 3/min, verify 10/min, qr/start 5/min, qr/status 60/min).
- Session tokens map to exactly one account — there is no API path from one client's token to another user's data or Telegram session.
- Telegram `api_id`/`api_hash` and MTProto sessions never leave the backend.
- MTProto session strings are encrypted at rest (AES-256-GCM, key derived from `SESSION_SECRET` via scrypt).
- Client session tokens are stored hashed; verification codes and passwords are never logged or persisted (request bodies are excluded from server logs).
- The phone stores only the opaque session token in `localStorage`.
- Use HTTPS for any non-LAN deployment.

## Known limitations / assumptions

- One backend instance (in-memory pending-login map and client pool; no horizontal scaling).
- Chat list capped at 40 dialogs; broadcast channels are hidden by design.
- No live updates — messages arrive on refresh, not via push.
- The real-Telegram path compiles and boots but was developed against mtcute 0.31.0 typings without a live account; first login with real credentials is the remaining manual verification step.
- mtcute is pre-1.0; pin the version (`0.31.x`) and read its changelog before upgrading.
