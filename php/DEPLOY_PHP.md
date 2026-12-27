# Win98 Speech Studio — Edge PHP shared hosting

This release is a static frontend plus a self-contained PHP 8.4 backend for
**Edge Neural TTS (Free / No Key)**. It uses Microsoft Edge Read Aloud, not an
Azure Speech subscription. No API key, region, account, card, SSH, Node.js,
Composer, Docker, or reverse proxy is needed on the shared host.

> Edge Read Aloud is a browser service, not a documented official Azure API.
> Microsoft can change its protocol or rate-limit an IP. The endpoint has disk
> caches and safe offline voice fallback, but synthesis requires outbound HTTPS.

## Reg.ru / ispmanager checklist

1. Create the website in ispmanager and select **PHP 8.4 FastCGI**. Do not
   enable “Reverse proxy” or proxy the site to Node/another application.
2. Download `win98-speech-studio-edge-php.zip` and unpack it into the website
   root — the directory that will contain `index.html`, `api/`, and `cache/`.
   Do not leave an extra nested folder unless the site is intentionally installed
   in a subfolder.
3. Make `cache/` writable by the PHP/FastCGI user (commonly `0775`, or the
   permissions recommended by Reg.ru). The PHP user must be able to create,
   rename, and read files in it. No SSH is required if the panel exposes a
   file-permissions tool.
4. Keep `.htaccess` in the site root and enable Apache `mod_rewrite` if the
   panel offers that option. It returns `403` for `cache/`, `.env*`, VCS data,
   and the internal `api/edge-tts.php` client; executes `api/tts.php`; serves
   existing static files; and retains the `index.html` SPA fallback.
5. Enable PHP **OpenSSL** and JSON support. cURL is optional: the client can use
   PHP HTTPS streams for the voice catalog, while synthesis uses TLS sockets.
   `mbstring` is optional but improves UTF-8 character counting. No PHP sockets
   extension is required.
6. **Do not create or upload `.env`.** There are no Azure key/region settings.
   Optional tuning can be supplied as environment variables in the hosting
   panel: `TTS_CACHE_DIR`, `TTS_VOICES_TTL_SEC` (clamped to 12–24 hours),
   `TTS_RATE_LIMIT_RPM`, `TTS_MAX_TEXT_CHARS`, `TTS_MAX_BODY_BYTES`,
   `TTS_CONNECT_TIMEOUT_SEC`, and `TTS_RECEIVE_TIMEOUT_SEC`.
7. Open the site. The tray should show **Edge Neural TTS (Free / No Key)**.
   Open **Connection / Diagnostics** and check both health and voices.

## Post-unpack checks

From the site's public URL (replace `https://example.com/` with your address):

```text
GET  https://example.com/api/tts.php?action=health
GET  https://example.com/api/tts.php?action=voices
```

`health` returns HTTP 200 JSON with `provider` equal to
`Edge Neural TTS (Free / No Key)`, `requiresKey: false`, `edgeReady`, and
`cacheWritable`. `ok` is true only when the runtime and cache are ready.

`voices` returns camelCase voice fields (`shortName`, `locale`, `gender`,
`voiceType`, `styleList`, `supported`) and a `source` of `edge`, `cache`,
`STALE`, or `fallback`. A successful first fetch is cached on disk for 24 hours
(by default). If Microsoft is unreachable, an older disk catalog is returned as
`STALE`; without any catalog, a small offline list is returned.

Then press **Speak** in the UI. A successful synthesis returns `audio/mpeg`,
the correct `Content-Length`, and `X-Cache: MISS`; repeating the same request
returns `X-Cache: HIT`. MP3 files and the voice catalog are stored only in
`cache/`, which Apache must not serve publicly.

## API and limits

- `GET api/tts.php?action=health`
- `GET api/tts.php?action=voices`
- `POST api/tts.php?action=synthesize` — JSON `text` or converted `ssml`, plus
  `voice`, `rate`, `pitch`, `volume`, and optional `format: "mp3"`.
- `POST api/tts.php?action=batch-export` — 1–50 chunks merged into one MP3.

Defaults: 5,000 characters per text/chunk, 256 KiB JSON body, and 30 requests
per minute per IP. Limits and all errors are safe JSON; internal paths and
upstream response bodies are not exposed. Legacy Azure `style`/`styledegree`
markup is removed during SSML conversion. WAV is not offered because the Edge
client returns MP3 directly.

For a site installed in a subfolder, keep all files together and open the
subfolder URL with its trailing slash. Frontend asset and API URLs are relative;
no backend hostname needs to be configured.
