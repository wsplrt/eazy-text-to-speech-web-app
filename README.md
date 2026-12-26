# Win98 Speech Studio

All-in-one **Text-to-Speech studio in Windows 98 style** — one Node.js service, one port, one deploy.
The same server serves the built frontend **and** proxies the **official Microsoft Azure AI Speech**
REST API, so your subscription key never reaches the browser.

- Voice catalog with search, language/gender/Neural/HD/style filters, favorites & history (localStorage)
- Plain Text ⇄ SSML editor with tag insertion, phrase presets, char/byte/duration counters
- Rate / Pitch / Volume / style / styledegree, MP3 & WAV output
- Chunked playback with progress + `AbortController` cancel, A/B voice compare, IndexedDB audio cache
- Server-side batch export (merged WAV/MP3), server audio cache, per-IP rate limiting
- Win98 desktop: draggable windows, taskbar, Start menu, tray clock + Azure status, classic dialogs

## Quick start (local)

```bash
cp .env.example .env        # then fill AZURE_SPEECH_KEY / AZURE_SPEECH_REGION
npm install
npm run build               # assets + client + server -> dist/
npm start                   # http://localhost:3000
```

Dev mode (hot reload, Vite proxy to the API):

```bash
npm run dev                 # API on :3000, client on :5173
```

## Docker (one container)

```bash
cp .env.example .env        # set AZURE_SPEECH_KEY / AZURE_SPEECH_REGION
docker compose up --build   # http://localhost:3000
```

Or without Compose:

```bash
docker build -t win98-speech-studio .
docker run --rm -p 3000:3000 \
  -e AZURE_SPEECH_KEY=... -e AZURE_SPEECH_REGION=eastus \
  win98-speech-studio
```

## Deploy to a VPS / PaaS

The app is a single process (`node dist/server/index.js`). Point your platform at the
container or run the build output directly:

- **Render / Railway / Fly.io**: deploy the `Dockerfile`, set `AZURE_SPEECH_KEY` and
  `AZURE_SPEECH_REGION`, expose port `3000` (or `$PORT`).
- **VPS (systemd / pm2)**:

```bash
npm ci && npm run build
PORT=3000 node dist/server/index.js   # or: pm2 start dist/server/index.js --name speech-studio
```

No backend URL needs to be configured on the frontend — it always calls same-origin
`/api/tts/*`. Set `CORS_ORIGIN` only if you intentionally host the UI elsewhere.

## Configuration (`.env`)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | Listen port |
| `HOST` | `0.0.0.0` | Listen host |
| `AZURE_SPEECH_KEY` | — | Azure Speech key (server-only) |
| `AZURE_SPEECH_REGION` | `eastus` | Azure region, e.g. `eastus`, `westeurope` |
| `CACHE_DIR` | `./data/cache` | Server cache (voices + audio) |
| `VOICES_CACHE_TTL_SEC` | `21600` | Voices list cache TTL |
| `RATE_LIMIT_RPM` | `30` | Requests/min per IP |
| `MAX_TEXT_CHARS` | `5000` | Max text length per request |
| `MAX_BODY_BYTES` | `262144` | Max JSON body size |
| `CORS_ORIGIN` | *(empty)* | Comma-separated extra origins (optional) |
| `TRUST_PROXY` | `1` | Set to `0` only for direct exposure without a trusted reverse proxy |

## API (same origin)

| Method | Route | Description |
|---|---|---|
| `GET` | `/health` | Liveness + Azure config status |
| `GET` | `/api/tts/voices` | Voice list (cached; offline fallback subset) |
| `POST` | `/api/tts/synthesize` | SSML/text → `audio/mpeg` or `audio/wav` |
| `POST` | `/api/tts/batch-export` | Chunked synthesis → one merged file |

Synthesis example:

```bash
curl -X POST localhost:3000/api/tts/synthesize \
  -H 'Content-Type: application/json' \
  -d '{"text":"Hello from Win98!","voice":"en-US-AriaNeural","format":"mp3","rate":10}' \
  -o speech.mp3
```

## Win98 assets

`scripts/prepare-assets.mjs` downloads UI assets from
[bartekl1/windows-ui-assets](https://github.com/bartekl1/windows-ui-assets) into
`dist/win98-assets/` and writes `asset-manifest.json`. Note: the upstream repo
contains **Windows XP–11** assets only (no Win98), so the XP set is used as the
closest match; any missing file gets a generated SVG fallback and the build
never fails on network errors. The manifest records the upstream license metadata;
the repository currently declares no license, so verify redistribution terms before
publishing the assets. Without an Azure key the app still starts and serves the
offline voice catalog; real synthesis requires `AZURE_SPEECH_KEY`.

## Tests & checks

```bash
npm run typecheck   # tsc --noEmit
npm test            # SSML, voices, audio merging, API routes (Azure mocked), API protections
npm run build       # full production bundle
```
