# Banglar Voice Studio API (Express + Vite build) with ffmpeg and Bengali fonts.
FROM node:22-bookworm-slim

ENV NODE_ENV=production

# ffmpeg/ffprobe for MP4 rendering (server code expects /usr/bin/ffmpeg) + Bengali fonts for captions.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg fonts-noto-core fonts-beng ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# tsx (a devDependency) is needed at runtime by `npm start`, so dev deps are kept.
COPY package.json package-lock.json ./
RUN npm ci --include=dev --no-audit --no-fund

COPY . .
RUN npm run build \
    && mkdir -p data \
    && chown -R node:node /app

USER node
EXPOSE 10000
CMD ["npm", "start"]
