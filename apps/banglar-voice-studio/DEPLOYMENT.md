# Banglar Voice 24News — Production Deployment Guide

Architecture: **Supabase** (Postgres + RLS + Storage) → **Render** (Docker Node 22 API + FFmpeg video renderer) → **Vercel** (lightweight static frontend with zero heavy rendering), plus **GitHub Actions** MP4 render fallback and an optional **non-Docker Python + FFmpeg queue worker** (`video-worker/`).

> **Why there is no `.zip` bundle and no direct Git push from this container**
> This sandbox has no `.git` repository or GitHub credentials, so it cannot push commits directly to `parliamentarianahosan-razib/Bn`. Use the **GitHub sync button** in AI Studio to commit and push all real source files straight into your repo. Skipping a `.zip` keeps CI/CD clean and avoids accidentally shipping `node_modules/`, local SQLite files, or secrets.

---

## 1. File-by-File Deployment Map

| File | Where It Deploys | Purpose |
| --- | --- | --- |
| `supabase/schema.sql` | Supabase SQL Editor | Full 20-table multi-tenant schema + RLS policies (fresh DB) |
| `supabase/saas_multitenant_migration.sql` | Supabase SQL Editor | Idempotent upgrade migration (existing single-tenant DB) |
| `Dockerfile` + `.dockerignore` | Render (Docker) | Node 22 + `ffmpeg`/`ffprobe` + Bengali Noto fonts + non-root runtime |
| `render.yaml` | Render Blueprint | Web service config (`banglar-voice-api`) + env var checklist |
| `vercel.json` | Vercel | Static Vite build (`dist/`), security headers, proxy rewrites to Render |
| `.github/workflows/render-video-fallback.yml` | GitHub Actions | Fallback 1280×720 H.264 MP4 renderer (`repository_dispatch` / manual) |
| `scripts/render-fallback-video.mjs` | GitHub Actions | Sharp + FFmpeg renderer + Supabase Storage + optional YouTube upload |
| `server/renderFallback.ts` | Render API | Triggers GitHub Actions fallback only when local FFmpeg fails/missing |
| `video-worker/worker.py` | Linux VPS / Windows | Non-Docker 4-stage FFmpeg queue worker (`input/processing/output/failed`) |
| `video-worker/video-worker.service` | Linux `systemd` | Hardened background daemon unit with auto-restart |
| `video-worker/.env.example` | Linux VPS / Windows | Worker env var template (no real secrets) |

---

## 2. Step-by-Step Deployment Order

### Step 1 — Supabase Backend (Database + Storage)
1. Open your Supabase project → **SQL Editor**.
2. Run `supabase/schema.sql` (for a brand-new DB) **or** `supabase/saas_multitenant_migration.sql` (for an existing single-tenant DB).
3. Go to **Storage** → create a **public** bucket named `banglar-voice-media` (must match `SUPABASE_STORAGE_BUCKET`).
4. Copy from **Project Settings → Database / API**:
   - `DATABASE_URL` (use the Session Pooler or direct Postgres connection string with SSL)
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY` (server-side secret **only** — never put in Vercel or Android)

### Step 2 — Push Source to GitHub
1. Click the **GitHub** button in AI Studio to push this updated workspace to `parliamentarianahosan-razib/Bn` (`main`).
2. Confirm `src/data/newsroomData.ts` is present on GitHub (`.gitignore` now ignores `/data/` at root only — fixing the earlier GitHub Actions build #3 error).
3. Add repository secrets under **GitHub → Settings → Secrets and variables → Actions** if you want the fallback video workflow to upload directly:
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - Optional: `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, `YOUTUBE_REFRESH_TOKEN`
   - Optional repository variables: `SUPABASE_STORAGE_BUCKET` (`banglar-voice-media`), `YOUTUBE_PRIVACY_STATUS` (`public`)

### Step 3 — Render (Docker API + FFmpeg Video Renderer)
1. In Render → **New → Blueprint** → connect `parliamentarianahosan-razib/Bn`.
2. Render reads `render.yaml` and builds `Dockerfile` (installs Node 22, `/usr/bin/ffmpeg`, `/usr/bin/ffprobe`, `fonts-noto-core`, `fonts-beng`).
3. Fill in all required env vars (`sync: false` in `render.yaml`):
   - `APP_URL`: `https://banglarvoice24news.com`
   - `ALLOWED_ORIGINS`: `https://banglarvoice24news.com,https://www.banglarvoice24news.com`
   - `BVAI_STAFF_TOKEN`: strong random 32+ char secret
   - `VAULT_ENCRYPTION_KEY`: strong random 32+ char secret
   - `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`
   - `GEMINI_API_KEY` (plus optional `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `META_LLAMA_API_KEY`, `AGNES_API_KEY`)
   - Optional YouTube OAuth2: `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, `YOUTUBE_REFRESH_TOKEN`
   - Optional GitHub Actions fallback trigger: `GITHUB_DISPATCH_REPO=parliamentarianahosan-razib/Bn` and `GITHUB_DISPATCH_TOKEN` (fine-grained PAT with `actions:write` only)
4. After deploy completes, verify:
   - `GET https://<your-render-service>.onrender.com/api/health` returns `ok: true`, `videoCapabilities.ffmpegAvailable: true`, `videoCapabilities.ffprobeAvailable: true`, and `cloudReady: true`.

### Step 4 — Vercel (Static Frontsite)
1. Before deploying, replace `https://banglar-voice-api.onrender.com` inside `vercel.json` if your Render service URL differs.
2. In Vercel → **Add New Project** → import `parliamentarianahosan-razib/Bn`.
3. Leave framework preset as **Vite** (`npm run build`, output `dist`). **Do not** add any server secrets (`SUPABASE_SERVICE_ROLE_KEY`, `BVAI_STAFF_TOKEN`, `GEMINI_API_KEY`, `YOUTUBE_*`) to Vercel!
4. Optional custom domain: attach `banglarvoice24news.com` and `www.banglarvoice24news.com`.
5. Vercel serves static HTML/CSS/JS while proxying `/api/*`, `/news/:slug` (SSR OpenGraph meta), `/media/*`, and `/.well-known/assetlinks.json` straight to Render.

### Step 5 — GitHub Actions Fallback Video Renderer
- Trigger automatically: when local FFmpeg is unavailable or fails on Render and `cardMirror.publicUrl` + `GITHUB_DISPATCH_REPO` + `GITHUB_DISPATCH_TOKEN` are set, `server/pipeline.ts` sends `repository_dispatch` (`render-broadcast-video`).
- Trigger manually: **GitHub → Actions → Fallback Broadcast Video Renderer (FFmpeg) → Run workflow**.
- Outputs: uploads `fallback-output/` as a 7-day workflow artifact and uploads `<package_id>.mp4` to Supabase Storage when secrets are set (plus YouTube when `upload_to_youtube=true` and OAuth2 secrets are set).

### Step 6 — Optional Non-Docker Python + FFmpeg Queue Worker
For a dedicated Linux VPS or Windows machine without Docker:

```bash
# Linux (Ubuntu/Debian)
sudo apt-get update && sudo apt-get install -y ffmpeg python3
sudo useradd -r -m -s /usr/sbin/nologin bvai || true
sudo mkdir -p /opt/banglar-voice/video-worker
sudo cp video-worker/worker.py video-worker/.env.example /opt/banglar-voice/video-worker/
sudo cp video-worker/.env.example /opt/banglar-voice/video-worker/.env
sudo chown -R bvai:bvai /opt/banglar-voice
sudo chmod 600 /opt/banglar-voice/video-worker/.env
# Edit /opt/banglar-voice/video-worker/.env with real keys if auto-upload is desired
sudo cp video-worker/video-worker.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now video-worker.service
sudo journalctl -u video-worker.service -f
```

**Windows (NSSM alternative)**:
1. Install Python 3.11+ and add `ffmpeg.exe` to `PATH`.
2. Copy `video-worker\.env.example` to `video-worker\.env`.
3. Install as a service with [NSSM](https://nssm.cc/):
   `nssm install BanglarVoiceWorker "C:\Python312\python.exe" "C:\banglar-voice\video-worker\worker.py"`
   `nssm set BanglarVoiceWorker AppDirectory "C:\banglar-voice\video-worker"`
   `nssm start BanglarVoiceWorker`

**Queue drop contract** (inside `WORKER_BASE_DIR/input/`):
- `<job_id>.mp3` (or `.wav`, `.m4a`, `.aac`)
- `<job_id>.jpg` (or `.jpeg`, `.png`, `.webp`)
- Optional `<job_id>.json`: `{"tenant_id":"banglarvoice-main","title_bn":"...","description_bn":"..."}`

---

## 3. Environment Variable Security Rules
- **Never** commit `.env`, `.jks`, or real API keys to GitHub.
- **Never** expose `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, `BVAI_STAFF_TOKEN`, `VAULT_ENCRYPTION_KEY`, `GEMINI_API_KEY`, `YOUTUBE_*`, or `GITHUB_DISPATCH_TOKEN` in Vercel frontend variables or Android APKs.
- All 20 Postgres tables enforce RLS via `public.current_bvai_tenant_id()`; anon reads on private tables are revoked.
- `ALLOWED_ORIGINS` rejects wildcard `*` with credentials.
