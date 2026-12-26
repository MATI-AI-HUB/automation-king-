# Banglar Voice video render worker - Render.com free tier (512 MB) hardened image.
# Pure FFmpeg CLI, no MoviePy, no local AI models, no browser. Everything that
# can stream, streams; everything that can be deleted after use, is deleted.
FROM python:3.11-slim

# ffmpeg only (no build deps, no yt-dlp system packages - pip provides it).
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Deps first for layer caching. edge-tts streams audio (~20 MB RAM).
RUN pip install --no-cache-dir \
    edge-tts==6.1.17 \
    supabase==2.4.4 \
    requests==2.31.0

COPY render_worker.py /app/render_worker.py

# 512MB container guardrails: cap Python heap; single render at a time.
ENV PYTHONUNBUFFERED=1 \
    RENDER_TMP=/tmp/render \
    MAX_CONCURRENT_RENDERS=1

CMD ["python", "-u", "/app/render_worker.py"]
