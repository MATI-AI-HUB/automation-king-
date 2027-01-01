import shutil, tempfile
from pathlib import Path
import app, hq_studio as h

out = Path("../hq-preview").resolve(); out.mkdir(exist_ok=True)
article = app.pick_article()
if not article: raise SystemExit("no eligible article")
script, keywords = app.make_script(article)
print(article["title_bn"]); print(script)
with tempfile.TemporaryDirectory() as d:
    tmp = Path(d); voice = app.VOICES[0]
    total = app.voice_to_length(script, voice, tmp) + 0.35
    photos = h.collect_photos(article, keywords, tmp)
    for vertical, name in ((False, "16x9"), (True, "9x16")):
        h.render(tmp, article, total, photos, vertical, f"body_{name}.mp4")
        h.finish(tmp, f"body_{name}.mp4", voice, vertical, f"out_{name}.mp4")
        shutil.copy2(tmp / f"out_{name}.mp4", out / f"news_{name}.mp4")
