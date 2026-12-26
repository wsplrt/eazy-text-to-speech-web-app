import app from "./app.js";
import { config, logConfig } from "./config.js";
import { ensureCacheDir } from "./cache.js";

ensureCacheDir();
logConfig();

const server = app.listen(config.port, config.host, () => {
  console.log(`[server] Win98 Speech Studio listening on http://${config.host}:${config.port}`);
});

const shutdown = (sig: string) => {
  console.log(`[server] ${sig} received, shutting down...`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
};
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

export { server };
