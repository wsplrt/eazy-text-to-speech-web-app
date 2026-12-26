import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import type { Server } from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// This file uses the real Express app and the real Azure client, with only the
// outbound Azure HTTP responses mocked. Local API requests continue to use the
// original fetch implementation.
const realFetch = globalThis.fetch;
const azureFetch = vi.fn();
let cacheDir = "";
let server: Server;
let base = "";
let app: import("express").Express;

const voice = {
  name: "en-US-TestNeural",
  shortName: "en-US-TestNeural",
  locale: "en-US",
  gender: "Female",
  voiceType: "Neural",
  styleList: ["general", "cheerful"],
};

beforeAll(async () => {
  cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), "win98-speech-test-"));
  process.env.AZURE_SPEECH_KEY = "test-secret-key";
  process.env.AZURE_SPEECH_REGION = "testregion";
  process.env.CACHE_DIR = cacheDir;
  process.env.RATE_LIMIT_RPM = "1000";
  process.env.MAX_TEXT_CHARS = "5000";
  vi.resetModules();

  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("tts.speech.microsoft.com")) return azureFetch(input, init);
    return realFetch(input, init);
  }));

  ({ default: app } = await import("../server/src/app.js"));
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => {
      const address = server.address();
      base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
      resolve();
    });
  });
});

beforeEach(() => {
  azureFetch.mockReset();
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  vi.unstubAllGlobals();
  delete process.env.AZURE_SPEECH_KEY;
  delete process.env.AZURE_SPEECH_REGION;
  delete process.env.CACHE_DIR;
  await fs.rm(cacheDir, { recursive: true, force: true });
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

async function post(route: string, body: unknown): Promise<Response> {
  return realFetch(`${base}${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("API routes with mocked Azure HTTP", () => {
  it("fetches and caches the official voices list", async () => {
    azureFetch.mockResolvedValue(jsonResponse([{
      Name: "Microsoft Server Speech Text to Speech Voice (en-US, TestNeural)",
      ShortName: voice.shortName,
      Locale: voice.locale,
      Gender: voice.gender,
      VoiceType: voice.voiceType,
      StyleList: voice.styleList,
      DisplayName: "Test",
    }]));
    const first = await realFetch(`${base}/api/tts/voices`);
    expect(first.status).toBe(200);
    const firstBody = await first.json() as { source: string; count: number; voices: typeof voice[] };
    expect(firstBody.source).toBe("azure");
    expect(firstBody.count).toBe(1);
    expect(firstBody.voices[0].shortName).toBe(voice.shortName);
    expect(firstBody.voices[0].styleList).toEqual(voice.styleList);
    expect(azureFetch).toHaveBeenCalledTimes(1);
    const [url, init] = azureFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://testregion.tts.speech.microsoft.com/cognitiveservices/voices/list");
    expect(new Headers(init.headers).get("Ocp-Apim-Subscription-Key")).toBe("test-secret-key");

    const second = await realFetch(`${base}/api/tts/voices`);
    const secondBody = await second.json() as { source: string };
    expect(secondBody.source).toBe("cache");
    expect(azureFetch).toHaveBeenCalledTimes(1);
  });

  it("synthesizes through the official endpoint and then uses disk cache", async () => {
    azureFetch.mockResolvedValue(new Response(Buffer.from("mock-mp3-audio"), { status: 200, headers: { "Content-Type": "audio/mpeg" } }));
    const payload = { text: "Cache me please", voice: voice.shortName, format: "mp3" as const, rate: 10 };
    const first = await post("/api/tts/synthesize", payload);
    expect(first.status).toBe(200);
    expect(first.headers.get("content-type")).toContain("audio/mpeg");
    expect(first.headers.get("x-cache")).toBe("MISS");
    expect(Buffer.from(await first.arrayBuffer()).toString()).toBe("mock-mp3-audio");
    expect(azureFetch).toHaveBeenCalledTimes(1);
    const [url, init] = azureFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://testregion.tts.speech.microsoft.com/cognitiveservices/v1");
    expect(init.method).toBe("POST");
    const headers = new Headers(init.headers);
    expect(headers.get("Ocp-Apim-Subscription-Key")).toBe("test-secret-key");
    expect(headers.get("X-Microsoft-OutputFormat")).toBe("audio-16khz-32kbitrate-mono-mp3");
    expect(String(init.body)).toContain(voice.shortName);
    expect(String(init.body)).toContain("Cache me please");

    const second = await post("/api/tts/synthesize", payload);
    expect(second.status).toBe(200);
    expect(second.headers.get("x-cache")).toBe("HIT");
    expect(azureFetch).toHaveBeenCalledTimes(1);
  });

  it("rejects malformed JSON values without calling Azure", async () => {
    const response = await post("/api/tts/synthesize", { text: 42, voice: voice.shortName });
    expect(response.status).toBe(400);
    expect((await response.json() as { code: string }).code).toBe("VALIDATION");
    expect(azureFetch).not.toHaveBeenCalled();
  });

  it("returns a sanitized Azure authentication error", async () => {
    azureFetch.mockResolvedValue(jsonResponse({ error: "bad test-secret-key" }, 401));
    const response = await post("/api/tts/synthesize", { text: "Auth test", voice: voice.shortName });
    expect(response.status).toBe(401);
    const body = await response.json() as { code: string; error: string };
    expect(body.code).toBe("AUTH_FAILED");
    expect(body.error).not.toContain("test-secret-key");
    expect(body.error).toContain("[redacted]");
  });

  it("batch exports multiple chunks as one MP3 stream", async () => {
    azureFetch.mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const ssml = String(init?.body);
      const marker = ssml.includes("first chunk") ? "one|" : "two|";
      return new Response(Buffer.from(marker), { status: 200 });
    });
    const response = await post("/api/tts/batch-export", {
      chunks: ["first chunk", "second chunk"], voice: voice.shortName, format: "mp3",
    });
    expect(response.status).toBe(200);
    expect(Buffer.from(await response.arrayBuffer()).toString()).toBe("one|two|");
    expect(azureFetch).toHaveBeenCalledTimes(2);
  });
});
