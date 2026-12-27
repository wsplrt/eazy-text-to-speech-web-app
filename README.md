# Win98 Speech Studio — Edge + PHP 8.4

**Win98 Speech Studio** is a Windows 98–style Text-to-Speech studio for ordinary
Apache shared hosting. The production artifact contains a static Vite frontend
and a self-contained **PHP 8.4** backend for **Edge Neural TTS**.
It uses Microsoft Edge Read Aloud and requires **no API key, region, account,
card, SSH, Node.js, Express, Docker, Composer, or reverse proxy on the host**.

- Switchable Win98, XP Luna, Windows 7 Aero, and Windows 10 Fluent desktop,
  windows, menus, taskbar, tray/clock, player and dialogs
- Voice catalog with search, language/gender/Neural/HD filters, selected voice,
  favorites and history persisted in `localStorage`; unsupported voices are hidden
- Plain Text/SSML text, tab, rate/pitch/volume, and catalog/filters survive
  closing and reopening Speech Studio; cached voices avoid duplicate requests
- Plain Text ⇄ SSML editor, tag insertion, phrase presets and counters
- Rate / Pitch / Volume controls and MP3 output; legacy Azure style/degree
  controls are disabled and incoming style markup is removed during conversion
- Chunked playback, progress, `AbortController`, A/B compare and IndexedDB cache
- Server-side batch export, SHA-256 disk audio cache, file/IP rate limiting and
  safe JSON errors without internal paths
- Local `bartekl1/windows-ui-assets` icons/cursors/sounds for XP–11, with
  per-theme manifests for `win98`, `xp`, `7`, and `10` plus SVG/CSS fallbacks
  for missing Win98 artwork, frames, gradients, and control states

## Build the hosting archive

Node.js and npm are needed **only on the development machine** to run the
frontend/asset build. PHP is needed on the hosting, not in the Node build
container.

```bash
npm install
npm run build          # alias for the PHP + static release archives
# or explicitly:
npm run build:php-zip
```

The command runs `tsc --noEmit`, builds the Vite frontend, prepares the assets,
creates a clean allowlist release folder, and verifies the archives:

```text
release/win98-speech-studio-edge-php.zip
release/win98-speech-studio-edge-php.tar.gz
```

Identical copies are also written to `dist/` and to the repository root:

```text
win98-speech-studio-edge-php.zip
win98-speech-studio-edge-php.tar.gz
```

The unpacked release is in `release/php/`. It contains the static frontend,
`api/tts.php`, the self-contained `api/edge-tts.php`, third-party license
notices, `cache/.gitkeep`, `.htaccess`, and `DEPLOY_PHP.md` (plus asset files).
It does not contain `node_modules`, `.git`, `src`, `server`, `tests`, or any
`.env` file. For a release folder without archives, use
`npm run build:php-release`.

The older Node/Express implementation remains only for compatibility with the
original development/tests (`npm run build:node` and `npm run start:node`); it is
not used by the PHP hosting artifact.

## Reg.ru / ispmanager deployment

Follow [`php/DEPLOY_PHP.md`](php/DEPLOY_PHP.md), or use this short checklist:

1. Create a website and select **PHP 8.4 FastCGI**. Leave **Reverse proxy**
   disabled; there is no Node backend to proxy to.
2. Unpack `win98-speech-studio-edge-php.zip` into the website root, so
   `index.html` and `api/` are directly in that root.
3. Make `cache/` writable by the PHP user. Keep `.htaccess` in the root and
   enable `mod_rewrite` if your panel provides that option.
4. Do **not** create a `.env` file. No credentials or region are needed.
5. Open the site and check **Connection / Diagnostics**. The tray should show
   **Edge Neural TTS**.

The `.htaccess` returns `403` for `cache/`, `.env*`, VCS data, and the internal
PHP client; serves existing files; executes `api/tts.php`; and falls back to
`index.html` for SPA routes. Relative frontend URLs also work in a subfolder;
open subfolder URLs with a trailing slash.

## PHP endpoint

All browser requests go to the same origin, relative to the site directory:

| Method | URL | Purpose |
|---|---|---|
| `GET` | `api/tts.php?action=health` | Edge runtime readiness and cache writability |
| `GET` | `api/tts.php?action=voices` | Edge voices, 12–24-hour disk cache, `STALE`/offline fallback |
| `POST` | `api/tts.php?action=synthesize` | JSON text/converted SSML → `audio/mpeg`; also used for each client chunk |
| `POST` | `api/tts.php?action=batch-export` | 1–50 chunks merged into one MP3 |

`api/tts.php` does not read `.env` and has no mandatory credentials. Voices
responses normalize Edge's fields to camelCase (`shortName`, `locale`, `gender`,
`voiceType`, `styleList`, `supported`). The default voice-cache TTL is 24 hours
and is clamped to 12–24 hours. Audio is cached by SHA-256 of the complete
converted SSML and Edge output format. Successful responses include the correct
`Content-Type: audio/mpeg`, `Content-Length`, and `X-Cache: MISS` → `HIT`.

Optional environment variables are `TTS_CACHE_DIR`, `TTS_VOICES_TTL_SEC`,
`TTS_RATE_LIMIT_RPM`, `TTS_MAX_TEXT_CHARS`, `TTS_MAX_BODY_BYTES`,
`TTS_CONNECT_TIMEOUT_SEC`, and `TTS_RECEIVE_TIMEOUT_SEC`. Defaults are a
writable `cache/` directory, 30 requests/minute/IP, 5,000 characters per
text/chunk, and a 256 KiB JSON body. If Edge is unreachable, an expired voice
cache is returned as `STALE`; without a cache, a small offline list is used.

## Local development

With PHP available, `npm run dev` starts the PHP built-in server on port `8000`
and Vite on port `5173`. The Vite proxy forwards `/api` and `/win98-assets` to
PHP. This is only a development convenience; Apache + PHP-FastCGI is the
production target.

## Checks

```bash
npm run typecheck
npm test                 # shared and legacy Node tests
npm run build:php-zip
php tests/php-edge-test.php   # when native PHP 8.4 is available
php -l api/tts.php
php -l api/edge-tts.php
```

The offline PHP suite covers Sec-MS-GEC v2 known-answer vectors, voice
normalization, SSML conversion/validation, MP3 cache `MISS` → `HIT`, voice
cache/`STALE`/fallback, and related validation. In this environment the suite
was also run with PHP 8.4 WASM. The release builder runs native `php -l`
 automatically when `php` is available, checks archive CRCs/readability, and rejects
environment files, secrets, VCS data, dependencies, source directories, and
tests.

## Assets and third-party notices

`scripts/prepare-assets.mjs` downloads a selective set of UI assets from
[bartekl1/windows-ui-assets](https://github.com/bartekl1/windows-ui-assets)
into `dist/win98-assets/{win98,xp,7,10}/` and writes a manifest for every
theme plus a root aggregate manifest. The upstream repository contains
Windows XP–11 assets, not a Windows 98 set, so Win98 uses XP as the closest
match and records that explicitly. Missing files receive generated SVG/CSS
fallbacks and never break the build. Frames, gradients, and control states
are local generated entries, not mislabeled upstream artwork. The selected
theme is stored in `localStorage` as `speech_studio_theme`. Manifests record
license metadata; verify redistribution terms before publishing the assets.

See [`api/THIRD_PARTY_NOTICES.md`](api/THIRD_PARTY_NOTICES.md) and
`api/licenses/` for the MsEdgeTTS MIT notice and the edge-tts protocol/license
reference. Edge Read Aloud is an unofficial browser service, not an official
Azure Speech API; Microsoft may change or rate-limit it.
