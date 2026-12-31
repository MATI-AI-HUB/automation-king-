# Video renderer only. Separate Render free service: rootDir=video-render.
FROM python:3.12-slim-bookworm
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ffmpeg \
      fonts-noto-core \
      fonts-dejavu-core \
      fontconfig \
      libharfbuzz0b \
      libraqm0 \
      libfribidi0 \
      ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && fc-cache -fv \
 && pip install --no-cache-dir edge-tts==7.2.3 pillow==11.3.0 requests==2.32.3 \
 && test -f /usr/share/fonts/truetype/noto/NotoSansBengali-Bold.ttf \
 && (test -f /usr/share/fonts/truetype/noto/NotoSans-Bold.ttf || test -f /usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf)
WORKDIR /app
ENV BV_FONT=/usr/share/fonts/truetype/noto/NotoSansBengali-Bold.ttf \
    BV_LATIN_FONT=/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf \
    FONTCONFIG_PATH=/etc/fonts
RUN python -c "import os, subprocess; from PIL import ImageFont, features; \
assert features.check('raqm'), 'Pillow lacks libraqm'; \
bn = os.environ['BV_FONT']; \
lt = os.environ['BV_LATIN_FONT']; \
lt = lt if os.path.isfile(lt) else subprocess.check_output(['fc-match', '-f', '%{file}', 'Noto Sans:bold'], text=True).strip(); \
fbn = ImageFont.truetype(bn, 40, layout_engine=ImageFont.Layout.RAQM); \
flt = ImageFont.truetype(lt, 40, layout_engine=ImageFont.Layout.RAQM); \
tofu_bn = fbn.getmask('\U0010FFFD'); tofu_lt = flt.getmask('\U0010FFFD'); \
assert all((fbn.getmask(c).size, bytes(fbn.getmask(c))) != (tofu_bn.size, bytes(tofu_bn)) for c in ('\u0995', '\u09ac', 'যুক্তবর্ণ')), 'Bengali glyph check failed'; \
assert all((flt.getmask(c).size, bytes(flt.getmask(c))) != (tofu_lt.size, bytes(tofu_lt)) for c in ('B', 'a', '@', ':', '/', '.')), 'Latin glyph check failed'; \
print('FONT_CHECK_OK', bn, lt)"
COPY . .
RUN useradd -m bv
USER bv
CMD ["python", "-u", "app.py"]
