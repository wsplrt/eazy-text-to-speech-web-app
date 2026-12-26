import type { Request, Response, NextFunction } from "express";

/** Simple in-memory per-IP fixed-window rate limiter. */
export function createRateLimiter(rpm: number) {
  const windowMs = 60_000;
  const hits = new Map<string, { count: number; reset: number }>();

  // periodic cleanup
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  }, windowMs);
  timer.unref();

  return function rateLimit(req: Request, res: Response, next: NextFunction): void {
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const now = Date.now();
    let entry = hits.get(ip);
    if (!entry || entry.reset < now) {
      entry = { count: 0, reset: now + windowMs };
      hits.set(ip, entry);
    }
    entry.count += 1;
    res.setHeader("X-RateLimit-Limit", String(rpm));
    res.setHeader("X-RateLimit-Remaining", String(Math.max(0, rpm - entry.count)));
    if (entry.count > rpm) {
      res.setHeader("Retry-After", String(Math.ceil((entry.reset - now) / 1000)));
      res.status(429).json({
        error: "Rate limit exceeded. Please slow down and retry later.",
        code: "RATE_LIMITED",
      });
      return;
    }
    next();
  };
}
