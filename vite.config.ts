import { defineConfig } from "vite";

export default defineConfig({
  // Relative URLs are required for shared hosting in a subdirectory.
  base: "./",
  root: "client",
  build: {
    outDir: "../dist/client",
    emptyOutDir: true,
    target: "es2022",
  },
  server: {
    host: "0.0.0.0",
    port: 5173,
    proxy: {
      // `npm run dev` starts the PHP built-in server on port 8000.
      "/api": "http://127.0.0.1:8000",
      "/win98-assets": "http://127.0.0.1:8000",
    },
  },
  preview: { host: "0.0.0.0", port: 4173 },
});
