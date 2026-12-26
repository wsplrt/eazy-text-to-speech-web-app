import fs from "node:fs/promises";
import { mkdirSync } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { config } from "./config.js";

export function ensureCacheDir(): void {
  try {
    mkdirSync(config.cacheDir, { recursive: true });
  } catch {
    /* ignore */
  }
}

export async function readJson<T>(file: string): Promise<T | null> {
  try {
    const raw = await fs.readFile(path.join(config.cacheDir, file), "utf8");
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export async function writeJson(file: string, data: unknown): Promise<void> {
  try {
    await fs.mkdir(config.cacheDir, { recursive: true });
    await fs.writeFile(path.join(config.cacheDir, file), JSON.stringify(data), "utf8");
  } catch (e) {
    console.warn("[cache] write failed:", (e as Error).message);
  }
}

export async function readFile(file: string): Promise<Buffer | null> {
  try {
    return await fs.readFile(path.join(config.cacheDir, file));
  } catch {
    return null;
  }
}

export async function writeFile(file: string, data: Buffer): Promise<void> {
  try {
    await fs.mkdir(config.cacheDir, { recursive: true });
    await fs.writeFile(path.join(config.cacheDir, file), data);
  } catch (e) {
    console.warn("[cache] write failed:", (e as Error).message);
  }
}

export function audioCacheKey(ssml: string, format: string): string {
  const h = crypto.createHash("sha256").update(ssml + "|" + format).digest("hex").slice(0, 32);
  return `audio-${h}.${format === "mp3" ? "mp3" : "wav"}`;
}
