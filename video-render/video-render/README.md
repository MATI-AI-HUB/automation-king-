# Deploy

1. From the repo root (Termux):
   git pull
   unzip -o ~/storage/downloads/banglar-voice-fix.zip
   git add apps/banglar-voice-studio/Dockerfile video-render supabase/manual
   git commit -m "fix: restore API Dockerfile, add standalone video renderer"
   git push origin main
   The push redeploys banglar-voice-api with the current main. Check that it goes live.
2. Render > New > Web Service > same repo. Root Directory: video-render. Runtime: Docker. Plan: Free. Region: Singapore.
3. Environment: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RENDER_SECRET (long random string), GROQ_API_KEY,
   YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET, YOUTUBE_REFRESH_TOKEN. Optional: GEMINI_API_KEY, YOUTUBE_PRIVACY, PEXELS_API_KEY (stock footage).
   Optional music: add video-render/music.mp3, only a track you are licensed to use.
4. Test once with YOUTUBE_PRIVACY=private:
   curl -X POST https://YOUR-SERVICE.onrender.com/render -H "x-render-secret: YOUR_SECRET"
   Watch the logs for "done: slot". A test uses one of the day's 10 slots and also adds the video to the site,
   so delete that public.videos row and the YouTube video afterwards. Then set YOUTUBE_PRIVACY=public.
5. Add the two Vault secrets and run supabase/manual/video_render_cron.sql in the SQL editor.
6. On banglar-voice-api set AUTOPILOT_AUTO_START=false, so two systems don't publish into the same video slots.
   Delete the unused VITE_SERVICE_ROLE_KEY variable.

## Preview without publishing
Before adding the Vault secrets:
    curl -X POST https://YOUR-SERVICE.onrender.com/preview -H "x-render-secret: YOUR_SECRET"
Wait for "preview ready" in the logs, then download at once (a restart or sleep deletes it):
    curl -f -o ~/storage/downloads/preview.mp4 https://YOUR-SERVICE.onrender.com/preview -H "x-render-secret: YOUR_SECRET"
