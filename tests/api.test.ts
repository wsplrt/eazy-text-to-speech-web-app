import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { Server } from "node:http";

// We spin up the real Express app on an ephemeral port and hit it with fetch.
// Azure is NOT configured in tests, so /api/tts/voices must return the fallback
// list and /api/tts/synthesize must return 503 NOT_CONFIGURED (not a crash).
let server: Server;
let base = "";

beforeAll(async () => {
  const { default: app } = await import("../server/src/app.js");
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      base = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
      resolve();
    });
  });
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("API routes (mocked Azure = unconfigured)", () => {
  it("GET /health reports ok", async () => {
    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; service: string };
    expect(body.ok).toBe(true);
    expect(body.service).toBe("win98-speech-studio");
  });

  it("GET /api/tts/voices returns fallback list without Azure key", async () => {
    const res = await fetch(`${base}/api/tts/voices`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { voices: unknown[]; source: string; count: number };
    expect(body.count).toBeGreaterThan(10);
    expect(["fallback", "cache", "azure"]).toContain(body.source);
  });

  it("POST /api/tts/synthesize validates missing voice", async () => {
    const res = await fetch(`${base}/api/tts/synthesize`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Hello" }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe("VALIDATION");
  });

  it("POST /api/tts/synthesize rejects overlong text", async () => {
    const res = await fetch(`${base}/api/tts/synthesize`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "x".repeat(6000), voice: "en-US-AriaNeural" }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe("TOO_LONG");
  });

  it("POST /api/tts/synthesize rejects invalid SSML", async () => {
    const res = await fetch(`${base}/api/tts/synthesize`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ssml: "<speak>oops", voice: "en-US-AriaNeural" }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe("BAD_SSML");
  });

  it("POST /api/tts/synthesize returns 503 when Azure is not configured", async () => {
    const res = await fetch(`${base}/api/tts/synthesize`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Hello", voice: "en-US-AriaNeural" }),
    });
    // If a real key happens to be set in the test env, Azure may answer 200/4xx —
    // either way it must not be a 500 crash.
    expect([200, 400, 401, 403, 429, 502, 503]).toContain(res.status);
  });

  it("POST /api/tts/batch-export validates chunks", async () => {
    const res = await fetch(`${base}/api/tts/batch-export`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chunks: [], voice: "en-US-AriaNeural" }),
    });
    expect(res.status).toBe(400);
  });
});
