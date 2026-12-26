import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { Server } from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

let server: Server;
let base = "";
let cacheDir = "";
let app: import("express").Express;

beforeAll(async () => {
  cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), "win98-security-test-"));
  process.env.CACHE_DIR = cacheDir;
  process.env.RATE_LIMIT_RPM = "2";
  process.env.MAX_BODY_BYTES = "128";
  delete process.env.AZURE_SPEECH_KEY;
  vi.resetModules();
  ({ default: app } = await import("../server/src/app.js"));
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => {
      const address = server.address();
      base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
      resolve();
    });
  });
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fs.rm(cacheDir, { recursive: true, force: true });
  delete process.env.CACHE_DIR;
  delete process.env.RATE_LIMIT_RPM;
  delete process.env.MAX_BODY_BYTES;
});

describe("API protections", () => {
  it("rejects bodies over MAX_BODY_BYTES with a JSON 413", async () => {
    const response = await fetch(`${base}/api/tts/synthesize`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "x".repeat(300), voice: "en-US-AriaNeural" }),
    });
    expect(response.status).toBe(413);
    expect((await response.json() as { code: string }).code).toBe("TOO_LARGE");
  });

  it("returns 429 and Retry-After when the per-IP limit is exceeded", async () => {
    for (let i = 0; i < 2; i++) {
      const response = await fetch(`${base}/api/tts/voices`);
      expect(response.status).toBe(200);
    }
    const response = await fetch(`${base}/api/tts/voices`);
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBeTruthy();
    expect((await response.json() as { code: string }).code).toBe("RATE_LIMITED");
  });

  it("does not reveal a key suffix in config logs", async () => {
    const { maskSecret } = await import("../server/src/config.js");
    expect(maskSecret("super-secret-key")).toBe("****");
    expect(maskSecret("")).toBe("(empty)");
  });
});
