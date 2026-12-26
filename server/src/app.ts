import express from "express";
import cors from "cors";
import fs from "node:fs";
import path from "node:path";
import { config, redactSecrets } from "./config.js";
import { createRateLimiter } from "./ratelimit.js";
import { createApiRouter, healthPayload } from "./routes.js";

/** Build the Express application without opening a port (useful for tests). */
export function createApp(): express.Express {
  const app = express();
  app.disable("x-powered-by");
  // Respect the proxy used by the one-container deployment. Deployments that
  // are directly exposed should set TRUST_PROXY=0 in the environment.
  app.set("trust proxy", process.env.TRUST_PROXY === "0" ? false : 1);

  if (config.corsOrigin.length > 0) {
    app.use(cors({ origin: config.corsOrigin, methods: ["GET", "POST", "OPTIONS"] }));
    console.log("[cors] allowed origins:", config.corsOrigin.join(", "));
  }

  // Body size guards apply to both JSON and URL-encoded requests.
  app.use(express.json({ limit: config.maxBodyBytes }));
  app.use(express.urlencoded({ extended: true, limit: config.maxBodyBytes }));

  app.get("/health", (_req, res) => res.json(healthPayload()));

  const limiter = createRateLimiter(config.rateLimitRpm);
  app.use("/api", limiter, createApiRouter());
  app.use("/api", (_req, res) => res.status(404).json({ error: "API route not found.", code: "NOT_FOUND" }));

  // Static assets and the built SPA are served from the same origin.
  if (fs.existsSync(config.assetsDir)) {
    app.use("/win98-assets", express.static(config.assetsDir, { maxAge: "7d", immutable: true }));
  } else {
    console.warn(`[assets] ${config.assetsDir} not found — run: npm run prepare:assets`);
  }
  if (fs.existsSync(config.clientDir)) {
    app.use(express.static(config.clientDir, {
      maxAge: "1d",
      setHeaders(res, filePath) {
        if (filePath.endsWith("index.html")) res.setHeader("Cache-Control", "no-cache");
      },
    }));
    // SPA fallback (API paths are excluded).
    app.get(/^(?!\/api|\/health|\/win98-assets).*/, (_req, res) => {
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(path.join(config.clientDir, "index.html"));
    });
  } else {
    app.get("/", (_req, res) => {
      res.type("html").send("<h1>Win98 Speech Studio</h1><p>Client not built. Run <code>npm run build</code>.</p>");
    });
  }

  // JSON body parser and other Express errors use the same API error shape.
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const e = err as { type?: string; status?: number; message?: string };
    if (e.type === "entity.too.large" || e.status === 413) {
      res.status(413).json({ error: `Request body too large (limit ${config.maxBodyBytes} bytes).`, code: "TOO_LARGE" });
      return;
    }
    if (e.type === "entity.parse.failed" || e.status === 400) {
      res.status(400).json({ error: "Invalid JSON body.", code: "BAD_JSON" });
      return;
    }
    console.error("[server] unhandled:", err);
    res.status(500).json({ error: "Internal server error.", code: "INTERNAL" });
  });

  return app;
}

export default createApp();
