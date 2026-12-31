# Banglar Voice API image (Render: rootDir=apps/banglar-voice-studio, dockerfilePath=./Dockerfile).
FROM node:22-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ffmpeg \
      fonts-noto-core \
      fonts-dejavu-core \
      fontconfig \
      libharfbuzz0b \
      libraqm0 \
      libfribidi0 \
      python3 \
      python3-venv \
      ca-certificates \
 && fc-cache -fv \
 && fc-match "Noto Sans Bengali:bold" \
 && fc-match "Noto Sans:bold" \
 && python3 -m venv /opt/venv && /opt/venv/bin/pip install --no-cache-dir edge-tts==7.2.3 pillow==11.3.0 \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package*.json ./
# Dev dependencies are required at runtime: the server starts through tsx and imports vite.
RUN npm ci --include=dev
COPY . .
RUN npx vite build
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
CMD ["npm", "start"]
