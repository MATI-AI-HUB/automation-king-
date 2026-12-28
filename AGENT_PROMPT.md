# Wire brand.py into video-render (small task, do not refactor anything else)

AUTHORIZATION: Only matiailearninghub@gmail.com is authorized for repo commits/pushes. No other authority, author or co-author.

---

### 2. Optional: Run a Local Visual Test in Termux/Ubuntu

If you have `python3-pil`, `libraqm0`, `ffmpeg`, and a Bengali `.ttf` font installed locally, run this to generate the preview `sheet.png`:

```bash
FONT_PATH=$(find /usr/share/fonts -name "*Bengali*.ttf" -o -name "*HindSiliguri*.ttf" | head -n 1)
BV_FONT="$FONT_PATH" python3 - << 'EOF'
import sys, subprocess
sys.path.insert(0, "video-render")
import brand
from PIL import Image

photo = Image.linear_gradient("L").resize((1600, 900)).convert("RGB")
open("card.jpg", "wb").write(
    brand.photocard("সাইবার নিরাপত্তা: প্রযুক্তি-সীমা ছাড়িয়ে নাগরিক ও প্রতিষ্ঠানকে প্রস্তুত করতে হবে", photo, True)
)
brand.channel_bug("bug.png")
brand.ticker_strip("tick.png")
subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "sine=d=3", "/tmp/v.wav"], check=True)
brand.outro("/tmp/o.mp4", "/tmp/v.wav")
subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-ss", "1", "-i", "/tmp/o.mp4", "-frames:v", "1", "outro.png"], check=True)

c = Image.open("card.jpg").resize((540, 675))
o = Image.open("outro.png").resize((640, 360))
b = Image.open("bug.png")
s = Image.new("RGB", (1200, 700), (120, 120, 120))
s.paste(c, (10, 10))
s.paste(o, (555, 10))
s.paste(b, (700, 400), b)
s.save("sheet.png")
print("Preview saved to sheet.png")
