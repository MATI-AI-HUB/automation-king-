# syntax=docker/dockerfile:1.7
FROM node:22-bookworm-slim AS builder
WORKDIR /app
COPY package*.json ./
RUN if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi
COPY . .
RUN npm run build \
  && npx esbuild server.ts --bundle --platform=node --format=esm \
     --packages=external --outfile=dist-server/server.mjs

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production PORT=3000 PATH="/opt/venv/bin:$PATH"
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
     ffmpeg fonts-noto-core fonts-beng fontconfig ca-certificates python3 python3-venv \
  && python3 -m venv /opt/venv \
  && /opt/venv/bin/pip install --no-cache-dir edge-tts \
  && fc-cache -f \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package*.json ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev --no-audit --no-fund; else npm install --omit=dev --no-audit --no-fund; fi && npm cache clean --force
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server
COPY --from=builder /app/video-worker ./video-worker
COPY --from=builder /app/supabase ./supabase
COPY --from=builder /app/src/assets/images ./src/assets/images
RUN mkdir -p data/media && chown -R node:node /app
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node", "dist-server/server.mjs"]
