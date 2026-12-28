# Video renderer only. Separate Render free service: rootDir=video-render.
FROM python:3.12-slim-bookworm
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg fonts-noto-core fontconfig libfribidi0 ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && pip install --no-cache-dir edge-tts==7.2.3 pillow==11.3.0 requests==2.32.3 \
 && test -f /usr/share/fonts/truetype/noto/NotoSansBengali-Bold.ttf
WORKDIR /app
ENV BV_FONT=/usr/share/fonts/truetype/noto/NotoSansBengali-Bold.ttf
COPY . .
RUN useradd -m bv
USER bv
CMD ["python", "-u", "app.py"]
