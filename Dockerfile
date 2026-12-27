# ---- Legacy Node image (PHP shared hosting does not use Docker) ----
# Build:  docker build -t win98-speech-studio .
# Run:    docker run --rm -p 3000:3000 -e AZURE_SPEECH_KEY=... -e AZURE_SPEECH_REGION=eastus win98-speech-studio

# Stage 1: install + build everything
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --no-audit --no-fund
COPY . .
# prepare-assets downloads the closest available XP-era UI assets into dist/win98-assets/
RUN npm run build:node

# Stage 2: production runtime (no dev deps, no sources)
FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/dist ./dist
# server needs shared/ compiled output only (already inside dist/server + dist/client)
RUN mkdir -p /app/data/cache && chown -R node:node /app
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -qO- http://127.0.0.1:3000/health || exit 1
CMD ["node", "dist/server/index.js"]
