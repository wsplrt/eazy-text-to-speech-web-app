import { Router, type Request, type Response, type NextFunction } from "express";
import { config, azureConfigured, redactSecrets } from "./config.js";
import { fetchAzureVoices, synthesizeAzure, AzureError } from "./azure.js";
import { readJson, writeJson, readFile, writeFile, audioCacheKey } from "./cache.js";
import { resolveSsml } from "../../shared/ssml.js";
import { FALLBACK_VOICES } from "../../shared/voices.js";
import { OUTPUT_MIME, type AudioFormat, type SynthesizeRequest, type Voice } from "../../shared/types.js";

interface VoicesCacheFile {
  voices: Voice[];
  cachedAt: string;
}

let memoryVoices: { voices: Voice[]; at: number } | null = null;

type AsyncRoute = (req: Request, res: Response) => Promise<void>;

/** Express 4 does not automatically forward rejected async handlers. */
function asyncRoute(handler: AsyncRoute) {
  return (req: Request, res: Response, next: NextFunction): void => {
    void handler(req, res).catch(next);
  };
}

function asRecord(body: unknown): Record<string, unknown> {
  return body !== null && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
}

function requestAbortSignal(req: Request, res: Response): AbortSignal {
  const controller = new AbortController();
  req.once("aborted", () => controller.abort());
  res.once("close", () => {
    if (!res.writableEnded) controller.abort();
  });
  return controller.signal;
}

function sendValidation(res: Response, message: string, code = "VALIDATION"): void {
  res.status(400).json({ error: message, code });
}

function parseFormat(value: unknown, res: Response): AudioFormat | null {
  if (value === undefined) return "mp3";
  if (value === "mp3" || value === "wav") return value;
  sendValidation(res, "Field 'format' must be 'mp3' or 'wav'.");
  return null;
}

function validateNumberFields(body: Record<string, unknown>, res: Response): boolean {
  for (const field of ["rate", "pitch", "volume", "styleDegree"] as const) {
    const value = body[field];
    if (value !== undefined && (typeof value !== "number" || !Number.isFinite(value))) {
      sendValidation(res, `Field '${field}' must be a finite number.`);
      return false;
    }
  }
  for (const field of ["locale", "style"] as const) {
    const value = body[field];
    if (value !== undefined && typeof value !== "string") {
      sendValidation(res, `Field '${field}' must be a string.`);
      return false;
    }
  }
  return true;
}

async function diskVoices(): Promise<{ voices: Voice[]; cachedAt: string } | null> {
  const disk = await readJson<VoicesCacheFile>("voices.json");
  if (disk && Array.isArray(disk.voices) && disk.voices.length > 0) {
    return { voices: disk.voices, cachedAt: disk.cachedAt };
  }
  return null;
}

async function getVoices(): Promise<{ voices: Voice[]; source: "azure" | "cache" | "fallback"; cachedAt?: string }> {
  const ttlMs = config.voicesCacheTtlSec * 1000;
  if (memoryVoices && Date.now() - memoryVoices.at < ttlMs) {
    return { voices: memoryVoices.voices, source: "cache", cachedAt: new Date(memoryVoices.at).toISOString() };
  }
  if (azureConfigured()) {
    try {
      const voices = await fetchAzureVoices();
      if (voices.length === 0) throw new AzureError(502, "EMPTY_VOICES", "Azure returned an empty voice list.");
      memoryVoices = { voices, at: Date.now() };
      const cachedAt = new Date().toISOString();
      await writeJson("voices.json", { voices, cachedAt } satisfies VoicesCacheFile);
      return { voices, source: "azure", cachedAt };
    } catch (e) {
      console.warn("[voices] Azure fetch failed, trying disk cache:", redactSecrets((e as Error).message));
    }
  }
  const disk = await diskVoices();
  if (disk) {
    memoryVoices = { voices: disk.voices, at: Date.now() };
    return { voices: disk.voices, source: "cache", cachedAt: disk.cachedAt };
  }
  return { voices: FALLBACK_VOICES, source: "fallback" };
}

function sendAzureError(res: Response, e: unknown): void {
  if (e instanceof AzureError) {
    res.status(e.status).json({ error: redactSecrets(e.message), code: e.code });
    return;
  }
  console.error("[api] unexpected error:", redactSecrets(e instanceof Error ? e.stack ?? e.message : String(e)));
  res.status(500).json({ error: "Internal server error.", code: "INTERNAL" });
}

export function createApiRouter(): Router {
  const r = Router();

  r.get("/tts/voices", asyncRoute(async (_req, res) => {
    const { voices, source, cachedAt } = await getVoices();
    res.json({ voices, source, cachedAt, count: voices.length });
  }));

  r.post("/tts/synthesize", asyncRoute(async (req, res) => {
    const body = asRecord(req.body);
    const voice = typeof body.voice === "string" ? body.voice.trim() : "";
    if (!voice) {
      sendValidation(res, "Field 'voice' is required.");
      return;
    }
    if (voice.length > 200) {
      sendValidation(res, "Field 'voice' is too long.");
      return;
    }
    const text = body.text === undefined ? "" : body.text;
    const rawSsml = body.ssml === undefined ? "" : body.ssml;
    if (typeof text !== "string" || typeof rawSsml !== "string") {
      sendValidation(res, "Fields 'text' and 'ssml' must be strings.");
      return;
    }
    const format = parseFormat(body.format, res);
    if (!format || !validateNumberFields(body, res)) return;
    const textLen = text.length + rawSsml.length;
    if (textLen > config.maxTextChars) {
      sendValidation(res, `Text exceeds the limit of ${config.maxTextChars} characters (${textLen}). Split it into chunks.`, "TOO_LONG");
      return;
    }
    const request: SynthesizeRequest = {
      text,
      ssml: rawSsml,
      voice,
      format,
      locale: body.locale as string | undefined,
      rate: body.rate as number | undefined,
      pitch: body.pitch as number | undefined,
      volume: body.volume as number | undefined,
      style: body.style as string | undefined,
      styleDegree: body.styleDegree as number | undefined,
    };
    const { ssml, error } = resolveSsml(request);
    if (error) {
      sendValidation(res, error, /SSML|tag|root|voice/i.test(error) ? "BAD_SSML" : "VALIDATION");
      return;
    }
    if (Buffer.byteLength(ssml) > config.maxBodyBytes) {
      sendValidation(res, "SSML payload too large.", "TOO_LONG");
      return;
    }

    // Server-side audio cache; the key includes the complete SSML and format.
    const key = audioCacheKey(ssml, format);
    const cached = await readFile(key);
    if (cached) {
      res.setHeader("Content-Type", OUTPUT_MIME[format]);
      res.setHeader("X-Cache", "HIT");
      res.setHeader("Content-Disposition", `attachment; filename="speech.${format === "mp3" ? "mp3" : "wav"}"`);
      res.send(cached);
      return;
    }
    const signal = requestAbortSignal(req, res);
    try {
      const audio = await synthesizeAzure(ssml, format, signal);
      await writeFile(key, audio);
      res.setHeader("Content-Type", OUTPUT_MIME[format]);
      res.setHeader("X-Cache", "MISS");
      res.setHeader("Content-Disposition", `attachment; filename="speech.${format === "mp3" ? "mp3" : "wav"}"`);
      res.send(audio);
    } catch (e) {
      sendAzureError(res, e);
    }
  }));

  /** Synthesize up to 50 chunks and merge them into one WAV or MP3 stream. */
  r.post("/tts/batch-export", asyncRoute(async (req, res) => {
    const body = asRecord(req.body);
    const voice = typeof body.voice === "string" ? body.voice.trim() : "";
    if (!voice) {
      sendValidation(res, "Field 'voice' is required.");
      return;
    }
    if (!Array.isArray(body.chunks) || body.chunks.some((chunk) => typeof chunk !== "string")) {
      sendValidation(res, "Field 'chunks' must be an array of strings.");
      return;
    }
    const chunks = (body.chunks as string[]).filter((chunk) => chunk.trim());
    if (chunks.length === 0 || chunks.length > 50) {
      sendValidation(res, "Provide 1..50 text chunks.");
      return;
    }
    const format = parseFormat(body.format, res);
    if (!format || !validateNumberFields(body, res)) return;
    const parts: Buffer[] = [];
    const signal = requestAbortSignal(req, res);
    try {
      for (const chunk of chunks) {
        if (chunk.length > config.maxTextChars) {
          sendValidation(res, `Chunk exceeds ${config.maxTextChars} chars.`, "TOO_LONG");
          return;
        }
        const isSsmlChunk = /^(?:<\?xml[\s\S]*?\?>\s*)?<speak[\s>]/i.test(chunk.trimStart());
        const { ssml, error } = resolveSsml(isSsmlChunk ? {
          ssml: chunk,
          voice,
          format,
        } : {
          text: chunk,
          voice,
          format,
          locale: body.locale as string | undefined,
          rate: body.rate as number | undefined,
          pitch: body.pitch as number | undefined,
          volume: body.volume as number | undefined,
          style: body.style as string | undefined,
          styleDegree: body.styleDegree as number | undefined,
        });
        if (error) {
          sendValidation(res, error, "BAD_SSML");
          return;
        }
        const key = audioCacheKey(ssml, format);
        const cached = await readFile(key);
        const part = cached ?? await synthesizeAzure(ssml, format, signal);
        parts.push(part);
        if (!cached) await writeFile(key, part);
      }
    } catch (e) {
      sendAzureError(res, e);
      return;
    }
    const merged = format === "wav" ? concatWav(parts) : Buffer.concat(parts);
    res.setHeader("Content-Type", OUTPUT_MIME[format]);
    res.setHeader("Content-Disposition", `attachment; filename="speech-batch.${format === "mp3" ? "mp3" : "wav"}"`);
    res.send(merged);
  }));

  return r;
}

interface WavPart {
  header: Buffer;
  pcm: Buffer;
  fmt: Buffer | null;
}

/** Parse RIFF chunks instead of searching for an arbitrary "data" byte sequence. */
function parseWav(part: Buffer): WavPart | null {
  if (part.length < 12 || part.subarray(0, 4).toString("ascii") !== "RIFF" || part.subarray(8, 12).toString("ascii") !== "WAVE") return null;
  let offset = 12;
  let fmt: Buffer | null = null;
  while (offset + 8 <= part.length) {
    const id = part.subarray(offset, offset + 4).toString("ascii");
    const size = part.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (start + size > part.length) return null;
    if (id === "fmt ") fmt = part.subarray(offset, start + size);
    if (id === "data") return { header: part.subarray(0, offset), pcm: part.subarray(start, start + size), fmt };
    offset = start + size + (size % 2);
  }
  return null;
}

/** Concatenate PCM WAV files with identical fmt chunk (16kHz 16-bit mono). */
export function concatWav(parts: Buffer[]): Buffer {
  if (parts.length === 0) return Buffer.alloc(0);
  if (parts.length === 1) return parts[0];
  const parsed = parts.map(parseWav);
  if (parsed.some((part) => part === null)) return Buffer.concat(parts);
  const wavParts = parsed as WavPart[];
  const firstFmt = wavParts[0].fmt;
  if (wavParts.some((part) => !firstFmt || !part.fmt || !part.fmt.equals(firstFmt))) return Buffer.concat(parts);
  const header = wavParts[0].header;
  const pcm = Buffer.concat(wavParts.map((part) => part.pcm));
  const out = Buffer.alloc(header.length + 8 + pcm.length);
  header.copy(out, 0);
  out.write("data", header.length, "ascii");
  out.writeUInt32LE(pcm.length, header.length + 4);
  pcm.copy(out, header.length + 8);
  out.writeUInt32LE(out.length - 8, 4);
  return out;
}

export function healthPayload() {
  return {
    ok: true,
    service: "win98-speech-studio",
    azureConfigured: azureConfigured(),
    region: config.azureRegion,
    uptimeSec: Math.round(process.uptime()),
    time: new Date().toISOString(),
  };
}
