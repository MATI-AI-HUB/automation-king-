# Wire brand.py into video-render (small task, do not refactor anything else)

AUTHORIZATION: Only matiailearninghub@gmail.com is authorized for repo commits/pushes. No other authority, author or co-author.

Branch: git checkout -b fix/photocard-and-video-font-bugs. Do NOT merge or push to main (Render auto-deploys main).

Read only video-render/ (including its Dockerfile), then:

1. Copy in brand.py and the SQL migration. In the Dockerfile set BV_FONT to the .ttf the lower-third already uses; ensure libraqm0, requests, Pillow are present.
2. Replace the top-right badge/timestamp with channel_bug().
3. Keep the white headline box. Replace the bottom marquee text with ticker_strip().
4. Synthesize OUTRO_TTS with the existing TTS, build outro(), append to every video. Match size, fps and audio format before concat.
5. Replace every Facebook photo-card / text posting path with post_facebook().
6. Check whether the site has a secured revalidation endpoint; if it does, call it after the videos row is saved. If not, report it.

Verify: render one video and one card locally with upload and posting DISABLED; show the frames. Report the diff. Stop there.
