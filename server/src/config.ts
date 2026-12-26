import "dotenv/config";
import path from "node:path";

function num(v: string | undefined, dflt: number): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : dflt;
}

export const config = {
  port: num(process.env.PORT, 3000),
  host: process.env.HOST || "0.0.0.0",
  azureKey: process.env.AZURE_SPEECH_KEY || "",
  azureRegion: (process.env.AZURE_SPEECH_REGION || "eastus").trim(),
  corsOrigin: (process.env.CORS_ORIGIN || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  cacheDir: process.env.CACHE_DIR || "./data/cache",
  voicesCacheTtlSec: num(process.env.VOICES_CACHE_TTL_SEC, 21600),
  rateLimitRpm: num(process.env.RATE_LIMIT_RPM, 30),
  maxTextChars: num(process.env.MAX_TEXT_CHARS, 5000),
  maxBodyBytes: num(process.env.MAX_BODY_BYTES, 262144),
  clientDir: path.resolve(process.cwd(), "dist/client"),
  assetsDir: path.resolve(process.cwd(), "dist/win98-assets"),
};

export function azureConfigured(): boolean {
  return Boolean(config.azureKey && config.azureRegion);
}

/** Mask a secret for logs without revealing even a suffix. */
export function maskSecret(s: string): string {
  return s ? "****" : "(empty)";
}

/** Remove the configured key from an error message before logging/returning it. */
export function redactSecrets(message: string): string {
  return config.azureKey ? message.split(config.azureKey).join("[redacted]") : message;
}

export function logConfig(): void {
  console.log(
    `[config] port=${config.port} region=${config.azureRegion} key=${maskSecret(config.azureKey)} ` +
      `cache=${config.cacheDir} rpm=${config.rateLimitRpm} maxChars=${config.maxTextChars}`,
  );
}
