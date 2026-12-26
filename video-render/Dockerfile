# Video renderer only. Separate Render free service: rootDir=video-render.
FROM python:3.12-slim-bookworm
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg fonts-noto-core fontconfig ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && pip install --no-cache-dir edge-tts==7.2.3
WORKDIR /app
COPY app.py .
RUN useradd -m bv
USER bv
CMD ["python", "-u", "app.py"]
