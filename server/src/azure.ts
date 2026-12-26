import { config, azureConfigured, redactSecrets } from "./config.js";
import { OUTPUT_FORMATS } from "../../shared/types.js";
import type { AudioFormat, Voice } from "../../shared/types.js";

export class AzureError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "AzureError";
    this.status = status;
    this.code = code;
  }
}

function baseUrl(): string {
  return `https://${encodeURIComponent(config.azureRegion)}.tts.speech.microsoft.com`;
}

/** Fetch with a bounded timeout and turn network failures into a useful API error. */
async function azureFetch(url: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(30_000) });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new AzureError(502, "AZURE_UNAVAILABLE", redactSecrets(`Azure request failed: ${(e as Error).message || String(e)}`));
  }
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** Normalize both the REST PascalCase response and already-normalized data. */
function normalizeVoice(raw: unknown): Voice | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const shortName = text(value.shortName) ?? text(value.ShortName) ?? text(value.name) ?? text(value.Name);
  if (!shortName) return null;
  const locale = text(value.locale) ?? text(value.Locale) ?? shortName.match(/^([a-z]{2,3}-[A-Z]{2})/)?.[1] ?? "en-US";
  const gender = text(value.gender) ?? text(value.Gender) ?? "Unknown";
  const voiceType = text(value.voiceType) ?? text(value.VoiceType) ?? (/neural/i.test(shortName) ? "Neural" : "Standard");
  const rawStyles = value.styleList ?? value.StyleList;
  const styleList = Array.isArray(rawStyles) ? rawStyles.filter((style): style is string => typeof style === "string") : [];
  return {
    name: text(value.name) ?? text(value.Name) ?? shortName,
    shortName,
    locale,
    gender,
    voiceType,
    styleList,
    status: text(value.status) ?? text(value.Status),
    displayName: text(value.displayName) ?? text(value.DisplayName) ?? text(value.LocalName),
    description: text(value.description) ?? text(value.Description),
  };
}

/** Official voices list endpoint. */
export async function fetchAzureVoices(signal?: AbortSignal): Promise<Voice[]> {
  if (!azureConfigured()) {
    throw new AzureError(503, "NOT_CONFIGURED", "AZURE_SPEECH_KEY / AZURE_SPEECH_REGION are not set.");
  }
  const res = await azureFetch(`${baseUrl()}/cognitiveservices/voices/list`, {
    headers: { "Ocp-Apim-Subscription-Key": config.azureKey },
    signal,
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new AzureError(
      res.status,
      res.status === 401 || res.status === 403 ? "AUTH_FAILED" : "AZURE_ERROR",
      redactSecrets(`Voices list failed (${res.status}): ${body.slice(0, 300)}`),
    );
  }
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    throw new AzureError(502, "INVALID_RESPONSE", "Azure returned an invalid voices response.");
  }
  return Array.isArray(data) ? data.map(normalizeVoice).filter((voice): voice is Voice => voice !== null) : [];
}

/** Official synthesis endpoint: POST SSML -> audio bytes. */
export async function synthesizeAzure(
  ssml: string,
  format: AudioFormat,
  signal?: AbortSignal,
): Promise<Buffer> {
  if (!azureConfigured()) {
    throw new AzureError(503, "NOT_CONFIGURED", "AZURE_SPEECH_KEY / AZURE_SPEECH_REGION are not set.");
  }
  const res = await azureFetch(`${baseUrl()}/cognitiveservices/v1`, {
    method: "POST",
    headers: {
      "Ocp-Apim-Subscription-Key": config.azureKey,
      "Content-Type": "application/ssml+xml",
      "X-Microsoft-OutputFormat": OUTPUT_FORMATS[format],
      "User-Agent": "Win98SpeechStudio/1.0",
    },
    body: ssml,
    signal,
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    const code =
      res.status === 401 || res.status === 403
        ? "AUTH_FAILED"
        : res.status === 429
          ? "RATE_LIMITED"
          : res.status === 400
            ? "BAD_SSML"
            : "AZURE_ERROR";
    throw new AzureError(res.status, code, redactSecrets(`Synthesis failed (${res.status}): ${body.slice(0, 500)}`));
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length === 0) throw new AzureError(502, "EMPTY_AUDIO", "Azure returned empty audio.");
  return buf;
}
