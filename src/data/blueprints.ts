import type { FlutterAppConfig, WorkspaceTargets } from '../types.ts';

export const INFRA_TARGETS = {
  repoUrl: 'https://github.com/MATI-AI-HUB/automation-king-.git',
  repoWeb: 'https://github.com/MATI-AI-HUB/automation-king-',
  vercelUrl: 'https://banglar-voice-studio.vercel.app',
  renderUrl: 'https://banglar-voice-api.onrender.com',
  supabaseUrl: 'https://fqqdpngmftoddffvdukn.supabase.co',
} as const;

export const DEFAULT_TARGETS: WorkspaceTargets = {
  repoOwner: 'MATI-AI-HUB',
  repoName: 'automation-king-',
  vercelUrl: 'https://banglar-voice-studio.vercel.app',
  renderBaseUrl: 'https://banglar-voice-api.onrender.com',
  feedUrl: 'https://banglar-voice-api.onrender.com/api/public/feed.json?limit=20&offset=0',
  supabaseUrl: 'https://fqqdpngmftoddffvdukn.supabase.co',
};

export const FREE_TIER_BUDGET = [
  {
    layer: 'Frontend Edge & CDN',
    service: 'Vercel Hobby',
    limits: 'Personal/non-commercial terms, Edge caching via s-maxage',
    rule: 'Serve SSR/ISR and proxy /api/public/feed.json with s-maxage=60, stale-while-revalidate=300 so Render stays protected.',
  },
  {
    layer: 'Backend API',
    service: 'Render Free Web Service',
    limits: '512 MB RAM, 750 instance hrs/mo shared, 15-min idle sleep',
    rule: 'Run only 1 free web service on the workspace. Keep it strictly lightweight (API & webhooks). Never render 1080p FFmpeg inside Render.',
  },
  {
    layer: 'FFmpeg, Shorts, ePaper & APKs',
    service: 'GitHub Actions (Public Repo)',
    limits: 'Unlimited free standard Linux runner minutes (7 GB RAM), 500 MB artifacts',
    rule: 'Offload 10-min publishing, 1080x1920 Shorts rendering, sunset ePaper PDF/WebP, and 5 signed Flutter AAB/APK builds here.',
  },
  {
    layer: 'Database, Auth & Realtime',
    service: 'Supabase Free',
    limits: '500 MB DB, 1 GB Storage, 5 GB egress, 50k MAU, pauses after 7 days idle',
    rule: 'Store text & metadata in Postgres. Link external image URLs instead of base64 blobs. Run active cron + periodic cleanup.',
  },
  {
    layer: 'AI 5-Tier Cascade',
    service: 'Gemini -> Groq -> OpenRouter -> Meta -> Agnes',
    limits: 'Free rate limits per provider with independent 429 ceilings',
    rule: 'Apply 15s per-provider timeout, circuit-breaker fallback on 429/5xx, and strict JSON schema validation before staging drafts.',
  },
  {
    layer: 'Video Publishing',
    service: 'YouTube Data API v3',
    limits: '$0; 100 videos.insert/day, 100 search.list/day, 10,000 units/day general',
    rule: 'Cap uploads safely around 60-80/day to preserve headroom for thumbnails.set (50 units). Stop gracefully on HTTP 403 quotaExceeded.',
  },
] as const;

export const AI_CASCADE_TIERS = [
  {
    tier: 1,
    provider: 'Gemini',
    envKey: 'GEMINI_API_KEY',
    timeoutSec: 15,
    role: 'Primary Bengali journalism synthesis and structured JSON output',
    fallbackTrigger: 'HTTP 429, 5xx, timeout > 15s, or invalid JSON',
  },
  {
    tier: 2,
    provider: 'Groq',
    envKey: 'GROQ_API_KEY',
    timeoutSec: 15,
    role: 'Ultra-low-latency backup generation during Gemini rate spikes',
    fallbackTrigger: 'HTTP 429, 5xx, timeout > 15s, or word count < 250',
  },
  {
    tier: 3,
    provider: 'OpenRouter',
    envKey: 'OPENROUTER_API_KEY',
    timeoutSec: 18,
    role: 'Free-model router fallback for headline rewriting and summarization',
    fallbackTrigger: 'HTTP 429, 5xx, timeout > 18s, or truncated ending',
  },
  {
    tier: 4,
    provider: 'Meta',
    envKey: 'META_API_KEY',
    timeoutSec: 18,
    role: 'Secondary multilingual synthesis path for newsroom drafts',
    fallbackTrigger: 'HTTP 429, 5xx, timeout > 18s, or schema failure',
  },
  {
    tier: 5,
    provider: 'Agnes',
    envKey: 'AGNES_API_KEY',
    timeoutSec: 20,
    role: 'Terminal fallback before marking item quarantined for retry',
    fallbackTrigger: 'All 5 tiers exhausted -> quarantine draft with error_reason',
  },
] as const;

export const ISSUE_DIAGNOSES = [
  {
    issue: 'Missing complete article + photo every 10-14 min',
    cause: 'In-process cron stops when Render sleeps after 15 min idle, keepalive pings bare onrender.com, or image fetch errors skip silently.',
    fix: 'Run cron: "*/10 * * * *" in GitHub Actions with concurrency lock and external pinger hitting /health. Enforce Atomic Publish Gate.',
  },
  {
    issue: 'Incomplete articles published live',
    cause: 'Pipeline writes status="published" directly before checking word count, JSON completeness, or image HTTP 200 status.',
    fix: 'Insert as status="draft" first. Promote to "published" only inside a single gate checking title >= 25 chars, body >= 250 words, and HTTP 200 image/*.',
  },
  {
    issue: 'Actual YouTube channel not connected',
    cause: 'OAuth consent screen stuck in Testing mode (tokens expire every 7 days), missing youtube.upload scope, or API key used instead of OAuth.',
    fix: 'Switch OAuth consent to In Production, authorize the Brand Account, store refresh token in Secrets, and check HTTP 403 quotaExceeded.',
  },
  {
    issue: 'Article publish date/time missing on website',
    cause: 'DB column lacks DEFAULT now(), API omits published_at, or frontend lacks Asia/Dhaka formatting.',
    fix: 'Set published_at timestamptz NOT NULL DEFAULT now() and render in Intl.DateTimeFormat("bn-BD", { timeZone: "Asia/Dhaka" }) + NewsArticle JSON-LD.',
  },
  {
    issue: 'ePaper Sunset edition not active',
    cause: 'Cron set to 18:00 UTC instead of 18:00 BST (12:00 UTC), or PDF/WebP rendering OOMs Render 512 MB RAM.',
    fix: 'Schedule GitHub Actions workflow at 0 12 * * * UTC (6:00 PM BST), compress to WebP/optimized PDF, and record edition_slot="sunset".',
  },
  {
    issue: 'Vercel not deploying latest production commit',
    cause: 'Mismatched Root Directory, wrong Production Branch, missing NEXT_PUBLIC_* env vars, or failed build.',
    fix: 'Verify main branch + Root Directory in Vercel, run npm ci && npm run build locally, and add /api/version returning VERCEL_GIT_COMMIT_SHA.',
  },
] as const;

export const DEFAULT_FLUTTER_APPS: FlutterAppConfig[] = [
  {
    id: 'reader',
    flavor: 'reader',
    label: 'Banglar Voice Reader',
    applicationId: 'com.banglarvoice.reader',
    targetSdk: 35,
    apiBaseUrl: 'https://banglar-voice-studio.vercel.app',
    playTrack: 'production',
  },
  {
    id: 'reporter',
    flavor: 'reporter',
    label: 'Banglar Voice Reporter',
    applicationId: 'com.banglarvoice.reporter',
    targetSdk: 35,
    apiBaseUrl: 'https://banglar-voice-api.onrender.com',
    playTrack: 'production',
  },
  {
    id: 'editor',
    flavor: 'editor',
    label: 'Banglar Voice Editor',
    applicationId: 'com.banglarvoice.editor',
    targetSdk: 35,
    apiBaseUrl: 'https://banglar-voice-api.onrender.com',
    playTrack: 'internal',
  },
  {
    id: 'epaper',
    flavor: 'epaper',
    label: 'Banglar Voice ePaper',
    applicationId: 'com.banglarvoice.epaper',
    targetSdk: 35,
    apiBaseUrl: 'https://banglar-voice-studio.vercel.app',
    playTrack: 'production',
  },
  {
    id: 'studio',
    flavor: 'studio',
    label: 'Banglar Voice Broadcast',
    applicationId: 'com.banglarvoice.studio',
    targetSdk: 35,
    apiBaseUrl: 'https://banglar-voice-api.onrender.com',
    playTrack: 'internal',
  },
];

export const GO_LIVE_CHECKLIST = [
  {
    id: 'git_sync',
    area: 'Git Sync',
    title: 'Local main cleanly rebased onto origin/main',
    detail: 'All upstream PRs preserved, 96-hour recovered commits included, and zero secrets committed in git history.',
  },
  {
    id: 'backend_health',
    area: 'Render API',
    title: '/health returns HTTP 200 under 2 seconds when warm',
    detail: 'Verify curl -i https://banglar-voice-api.onrender.com/health responds cleanly without cold-start failures.',
  },
  {
    id: 'keepalive_target',
    area: 'GitHub Actions',
    title: 'autopilot-keepalive.yml targets banglar-voice-api.onrender.com/health',
    detail: 'Never points to bare onrender.com marketing domain. Runs green in Actions tab.',
  },
  {
    id: 'feed_headers',
    area: 'Feed Reliability',
    title: '/api/public/feed.json returns pagination, s-maxage=60, and ETag',
    detail: 'Passes 20 concurrent requests with zero Broken pipe errors and no base64 image payloads.',
  },
  {
    id: 'vercel_sha',
    area: 'Vercel Edge',
    title: 'Production deployment SHA matches origin/main HEAD',
    detail: 'Confirm https://banglar-voice-studio.vercel.app/api/version matches git rev-parse HEAD.',
  },
  {
    id: 'autopilot_10m',
    area: 'Newsroom Cron',
    title: 'Three consecutive 10-minute runs produce complete articles with photos',
    detail: 'Every published article has valid image_url, >= 250 words, and Asia/Dhaka timestamp visible on site.',
  },
  {
    id: 'reporter_gate',
    area: 'DB Trigger',
    title: 'Reporter submissions blocked from publish without human editor verification',
    detail: 'Direct insert with source_type="reporter" and status="published" without verified_by is rejected by Postgres.',
  },
  {
    id: 'epaper_sunset',
    area: 'ePaper Sunset',
    title: 'Sunset edition renders at 12:00 UTC (18:00 BST)',
    detail: 'Compressed WebP/PDF appears in UI under today BST date with edition_slot="sunset".',
  },
  {
    id: 'youtube_oauth',
    area: 'YouTube Shorts',
    title: 'OAuth consent In Production and dry-run confirms channel ID',
    detail: 'Refresh token does not expire after 7 days; vertical 1080x1920 unlisted smoke upload succeeds.',
  },
  {
    id: 'flutter_apks',
    area: 'Play Store APKs',
    title: 'All 5 flavors built with release keystore and unique applicationId',
    detail: 'Signed .aab and .apk pass apksigner verify with zero debug endpoints or committed keystores.',
  },
] as const;

export const SECRET_INVENTORY = [
  { scope: 'GitHub Actions Secrets', names: ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'GEMINI_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY', 'META_API_KEY', 'AGNES_API_KEY', 'PEXELS_API_KEY', 'PIXABAY_API_KEY', 'YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET', 'YOUTUBE_REFRESH_TOKEN', 'YOUTUBE_CHANNEL_ID', 'KEYSTORE_BASE64', 'KEY_ALIAS', 'KEYSTORE_PASSWORD', 'KEY_PASSWORD'] },
  { scope: 'Vercel Production Env', names: ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'NEXT_PUBLIC_API_URL', 'NEXT_PUBLIC_TIMEZONE'] },
  { scope: 'Render Web Service Env', names: ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'FRONTEND_ORIGIN', 'PORT', 'EPAPER_ENABLED', 'YOUTUBE_CHANNEL_ID'] },
] as const;

export function buildTermuxRebaseScript(options: {
  branch: string;
  healthPath: string;
  createBackup: boolean;
  autoStash: boolean;
}): string {
  const safeBranch = options.branch.trim() || 'main';
  const safePath = options.healthPath.startsWith('/') ? options.healthPath.trim() : `/${options.healthPath.trim()}`;
  const targetUrl = `https://banglar-voice-api.onrender.com${safePath}`;

  const lines: string[] = [
    'set -euo pipefail',
    '',
    `git remote set-url origin ${INFRA_TARGETS.repoUrl}`,
    `BRANCH="${safeBranch}"`,
  ];

  if (options.createBackup) {
    lines.push(
      'BACKUP="backup/pre-rebase-$(date +%Y%m%d-%H%M%S)"',
      'git branch "$BACKUP"',
      'echo "Safety backup created at branch: $BACKUP"',
    );
  }

  if (options.autoStash) {
    lines.push(
      '',
      'STASHED=0',
      'if ! git diff --quiet || ! git diff --cached --quiet; then',
      '  git stash push -u -m "pre-rebase-autostash-$(date +%s)"',
      '  STASHED=1',
      '  echo "Uncommitted changes stashed"',
      'fi',
    );
  }

  lines.push(
    '',
    'KF=".github/workflows/autopilot-keepalive.yml"',
    'if [ -f "$KF" ]; then',
    '  python3 - "$KF" <<\'PY\'',
    'import re, sys',
    'path = sys.argv[1]',
    'text = open(path, "r", encoding="utf-8").read()',
    `target = "${targetUrl}"`,
    'fixed = re.sub(',
    '    r"https?://(?:www\\.)?onrender\\.com(?:/health)?(?=[\\s\\"\'\\)\\]|,]|$)",',
    '    target,',
    '    text,',
    ')',
    'if fixed != text:',
    '    open(path, "w", encoding="utf-8").write(fixed)',
    '    print(f"Patched bare onrender.com URL in {path}")',
    'else:',
    '    print(f"No bare onrender.com URL found in {path}")',
    'PY',
    '  if ! git diff --quiet -- "$KF"; then',
    '    git add "$KF"',
    `    git commit -m "fix(ci): point keepalive workflow to banglar-voice-api.onrender.com${safePath}"`,
    '  fi',
    'fi',
    '',
    'git fetch origin "$BRANCH"',
    'echo "Commits only on origin/$BRANCH (upstream PRs to keep):"',
    'git log --oneline HEAD..origin/"$BRANCH" || true',
    'echo "Commits only on local $BRANCH (replayed on top):"',
    'git log --oneline origin/"$BRANCH"..HEAD || true',
    '',
    'git rebase "origin/$BRANCH"',
  );

  if (options.autoStash) {
    lines.push(
      '',
      'if [ "$STASHED" -eq 1 ]; then',
      '  git stash pop || echo "Check stash conflicts with: git status"',
      'fi',
    );
  }

  lines.push(
    '',
    'git push origin "$BRANCH"',
    'echo "Rebased cleanly onto origin/$BRANCH and pushed via fast-forward."',
  );

  return lines.join('\n');
}

export const FORENSIC_GIT_COMMANDS = `# 1. All commits and authors in the last 96 hours across all branches
git log --all --since="96 hours ago" --stat \\
  --pretty=format:"%C(yellow)%h%Creset | %ad | %C(cyan)%an%Creset | %s" --date=iso

# 2. Commits that deleted files in the last 96 hours
git log --all --since="96 hours ago" --diff-filter=D --summary

# 3. Inspect recent reflog entries for overwritten local commits
git reflog -n 30

# 4. Search commit history for a missing feature
git log --all -S "epaper" --oneline -n 20
git log --all -S "youtube" --oneline -n 20

# 5. Inspect diff and cherry-pick selectively without immediate commit
git diff <bad_commit> <good_commit> --stat
git cherry-pick --no-commit <good_commit>`;

export const FEED_NODE_PATCH = `import crypto from "crypto";

app.get("/api/public/feed.json", async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit ?? "20", 10) || 20, 1), 50);
    const offset = Math.max(parseInt(req.query.offset ?? "0", 10) || 0, 0);

    let aborted = false;
    req.on("close", () => {
      if (!res.writableEnded) aborted = true;
    });

    const { data, error, count } = await supabase
      .from("articles")
      .select(
        "id, slug, title, summary, category, image_url, author, source_type, youtube_video_id, published_at, updated_at",
        { count: "exact" }
      )
      .eq("status", "published")
      .not("published_at", "is", null)
      .not("image_url", "is", null)
      .order("published_at", { ascending: false })
      .range(offset, offset + limit - 1);

    if (aborted || res.destroyed) return;
    if (error) {
      return res.status(503).json({ error: "feed_unavailable", retryAfter: 30 });
    }

    const payload = JSON.stringify({
      generated_at: new Date().toISOString(),
      timezone: "Asia/Dhaka",
      pagination: {
        limit,
        offset,
        total: count ?? data.length,
        has_more: offset + data.length < (count ?? 0),
      },
      items: data ?? [],
    });

    const etag = \`"\${crypto.createHash("sha1").update(payload).digest("hex")}"\`;
    res.set({
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=30, s-maxage=60, stale-while-revalidate=300",
      "CDN-Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
      "ETag": etag,
      "X-Content-Type-Options": "nosniff",
    });

    if (req.headers["if-none-match"] === etag) {
      return res.status(304).end();
    }
    if (aborted || res.destroyed) return;
    return res.status(200).send(payload);
  } catch (err) {
    if (err?.code === "EPIPE" || err?.code === "ECONNRESET" || res.destroyed) return;
    console.error("[feed.json]", err);
    if (!res.headersSent) {
      res.status(500).json({ error: "internal_feed_error" });
    }
  }
});`;

export const FEED_PYTHON_PATCH = `import hashlib
import json
from datetime import datetime, timezone
from fastapi import APIRouter, Query, Request, Response

router = APIRouter()

@router.get("/api/public/feed.json")
async def public_feed(
    request: Request,
    limit: int = Query(20, ge=1, le=50),
    offset: int = Query(0, ge=0),
):
    rows, total = await fetch_published_feed_rows(limit=limit, offset=offset)
    if await request.is_disconnected():
        return Response(status_code=204)

    body_dict = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "timezone": "Asia/Dhaka",
        "pagination": {
            "limit": limit,
            "offset": offset,
            "total": total,
            "has_more": (offset + len(rows)) < total,
        },
        "items": rows,
    }
    body_bytes = json.dumps(body_dict, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    etag = f'"{hashlib.sha1(body_bytes).hexdigest()}"'
    headers = {
        "Cache-Control": "public, max-age=30, s-maxage=60, stale-while-revalidate=300",
        "CDN-Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
        "ETag": etag,
    }
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers=headers)

    return Response(content=body_bytes, media_type="application/json; charset=utf-8", headers=headers)`;

export const FEED_VERCEL_PROXY_PATCH = `// app/api/public/feed.json/route.ts (Next.js App Router on Vercel Edge)
export const runtime = "edge";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const limit = Math.min(Math.max(Number(searchParams.get("limit") || 20), 1), 50);
  const offset = Math.max(Number(searchParams.get("offset") || 0), 0);

  const upstream = \`https://banglar-voice-api.onrender.com/api/public/feed.json?limit=\${limit}&offset=\${offset}\`;
  const res = await fetch(upstream, {
    headers: { Accept: "application/json" },
    next: { revalidate: 60 },
  });

  if (!res.ok) {
    return new Response(JSON.stringify({ error: "upstream_feed_unavailable" }), {
      status: 503,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  }

  const body = await res.text();
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=30, s-maxage=60, stale-while-revalidate=300",
      "CDN-Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
    },
  });
}`;

export const FEED_SQL_INDEX = `-- Optimize ordered feed queries on Supabase Free (500 MB DB)
CREATE INDEX IF NOT EXISTS idx_articles_public_feed
  ON public.articles (published_at DESC)
  WHERE status = 'published' AND image_url IS NOT NULL;`;

export const KEEPALIVE_WORKFLOW_YAML = `name: Autopilot Keep-Alive

on:
  schedule:
    - cron: "*/10 * * * *"
  workflow_dispatch:

concurrency:
  group: autopilot-keepalive
  cancel-in-progress: false

jobs:
  ping-backend:
    runs-on: ubuntu-latest
    timeout-minutes: 3
    steps:
      - name: Wake Render backend health endpoint
        run: |
          curl -fsSL \\
            --max-time 30 \\
            --retry 2 \\
            --retry-delay 5 \\
            "https://banglar-voice-api.onrender.com/health"`;

export const REPORTER_GATE_SQL = `ALTER TABLE public.articles
  ADD COLUMN IF NOT EXISTS source_type text NOT NULL DEFAULT 'auto_ai',
  ADD COLUMN IF NOT EXISTS verified_by uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS published_at timestamptz,
  ADD COLUMN IF NOT EXISTS completeness_score integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS error_reason text;

CREATE OR REPLACE FUNCTION public.enforce_reporter_human_verification()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.source_type = 'reporter' AND NEW.status = 'published' THEN
    IF NEW.verified_by IS NULL OR NEW.verified_at IS NULL THEN
      RAISE EXCEPTION 'BLOCKED: Reporter articles require human editor verification before publishing.';
    END IF;
  END IF;

  IF NEW.status = 'published' THEN
    IF NEW.image_url IS NULL OR length(trim(NEW.image_url)) < 10 THEN
      RAISE EXCEPTION 'BLOCKED: Cannot publish incomplete article without valid image_url.';
    END IF;
    IF NEW.published_at IS NULL THEN
      NEW.published_at := now();
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_publish_gate ON public.articles;
CREATE TRIGGER trg_enforce_publish_gate
  BEFORE INSERT OR UPDATE ON public.articles
  FOR EACH ROW EXECUTE FUNCTION public.enforce_reporter_human_verification();`;

export const EPAPER_SUNSET_YAML = `name: ePaper Sunset Edition (18:00 BST)

on:
  schedule:
    # 12:00 UTC == 18:00 Asia/Dhaka (BST, UTC+6)
    - cron: "0 12 * * *"
  workflow_dispatch:

concurrency:
  group: epaper-sunset
  cancel-in-progress: false

jobs:
  build-sunset-epaper:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    env:
      SUPABASE_URL: \${{ secrets.SUPABASE_URL }}
      SUPABASE_SERVICE_ROLE_KEY: \${{ secrets.SUPABASE_SERVICE_ROLE_KEY }}
      EPAPER_SLOT: sunset
      TZ: Asia/Dhaka
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: "22"
      - name: Generate compressed WebP/PDF sunset edition
        run: echo "Replace with repo ePaper builder command (e.g. npm run epaper:build -- --slot sunset)"`;

export function buildFlutterWorkflowYaml(apps: FlutterAppConfig[]): string {
  const matrixItems = apps
    .map(
      (app) => `          - flavor: ${app.flavor}
            app_id: ${app.applicationId}
            api_base: ${app.apiBaseUrl}`,
    )
    .join('\n');

  return `name: Build 5 Signed Flutter Apps

on:
  workflow_dispatch:
  push:
    tags:
      - "mobile-v*"

jobs:
  build-signed-matrix:
    runs-on: ubuntu-latest
    timeout-minutes: 25
    strategy:
      fail-fast: false
      matrix:
        include:
${matrixItems}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: "17"
      - uses: subosito/flutter-action@v2
        with:
          channel: stable
          cache: true
      - name: Decode release keystore from GitHub Secrets
        env:
          KEYSTORE_BASE64: \${{ secrets.KEYSTORE_BASE64 }}
        run: |
          echo "$KEYSTORE_BASE64" | base64 -d > android/app/upload-keystore.jks
      - name: Analyze & test flavor
        run: |
          flutter pub get
          flutter analyze
          flutter test
      - name: Build Play Store AAB & QA APK (\${{ matrix.flavor }})
        env:
          KEY_ALIAS: \${{ secrets.KEY_ALIAS }}
          KEYSTORE_PASSWORD: \${{ secrets.KEYSTORE_PASSWORD }}
          KEY_PASSWORD: \${{ secrets.KEY_PASSWORD }}
        run: |
          flutter build appbundle --release --flavor \${{ matrix.flavor }} \\
            --build-number=\${{ github.run_number }} \\
            --dart-define=API_BASE_URL=\${{ matrix.api_base }} \\
            --obfuscate --split-debug-info=build/symbols/\${{ matrix.flavor }}
          flutter build apk --release --flavor \${{ matrix.flavor }} \\
            --build-number=\${{ github.run_number }} \\
            --dart-define=API_BASE_URL=\${{ matrix.api_base }}
      - name: Remove decoded keystore
        if: always()
        run: rm -f android/app/upload-keystore.jks
      - uses: actions/upload-artifact@v4
        with:
          name: banglar-voice-\${{ matrix.flavor }}-\${{ github.run_number }}
          retention-days: 7
          path: |
            build/app/outputs/bundle/\${{ matrix.flavor }}Release/*.aab
            build/app/outputs/flutter-apk/app-\${{ matrix.flavor }}-release.apk`;
}

export interface CopilotSectionToggle {
  id: string;
  label: string;
  content: string;
}

export const COPILOT_PROMPT_SECTIONS: CopilotSectionToggle[] = [
  {
    id: 'audit',
    label: '96-Hour Commit & Deletion Forensics',
    content: `### 1. 96-Hour Audit & Recovery
- Inspect git history for the last 96 hours (\`git log --since="96 hours ago" --stat\`, \`--diff-filter=D\`).
- Output table: Commit SHA | Author | Date (UTC/BST) | Impact | Keep/Restore/Skip | Reason.
- Restore deleted authentic production features (ePaper Sunset, YouTube Shorts, AI 5-tier cascade, timestamps, Reporter gate) onto a clean branch without reverting upstream PRs.`,
  },
  {
    id: 'keepalive',
    label: 'Keep-Alive URL Fix',
    content: `### 2. Keep-Alive Workflow (.github/workflows/autopilot-keepalive.yml)
- Replace any bare \`https://onrender.com\` URL with \`https://banglar-voice-api.onrender.com/health\`.
- Add \`--max-time 30 --retry 2\` and concurrency guard so pings never overlap.`,
  },
  {
    id: 'feed',
    label: 'Feed Broken Pipe & Caching Fix',
    content: `### 3. Eliminate Broken Pipe on /api/public/feed.json
- Enforce strict pagination (limit default 20, max 50; offset >= 0).
- Query summary columns only (zero base64 image payloads).
- Guard aborted sockets (\`req.on('close')\` / \`request.is_disconnected()\`) and swallow EPIPE/ECONNRESET cleanly.
- Set headers: \`Cache-Control: public, max-age=30, s-maxage=60, stale-while-revalidate=300\`, \`CDN-Cache-Control: public, s-maxage=60, stale-while-revalidate=300\`, and ETag (304 Not Modified).
- Add Supabase index on \`(published_at DESC) WHERE status = 'published' AND image_url IS NOT NULL\`.
- Proxy /api/public/feed.json through Vercel Edge.`,
  },
  {
    id: 'autopilot',
    label: '10-Min Autopilot & 5-Tier AI Cascade',
    content: `### 4. 10-Minute Complete Article + Photo Autopilot
- Run scheduled publishing in GitHub Actions (\`cron: '*/10 * * * *'\`) with concurrency lock.
- Implement Atomic Publish Gate: insert as \`status='draft'\`, promote to \`status='published'\` only when title >= 25 chars, body >= 250 words, image_url returns HTTP 200 image/*, published_at is set, and duplicate check passes.
- Route failures to \`status='quarantined'\` with \`error_reason\`.
- Enforce 5-tier cascade: Gemini -> Groq -> OpenRouter -> Meta -> Agnes (15s timeout, fallback on 429/5xx/invalid JSON).`,
  },
  {
    id: 'timestamps',
    label: 'Asia/Dhaka BST Timestamps & JSON-LD',
    content: `### 5. Timestamps & SEO Metadata
- Enforce \`published_at timestamptz NOT NULL DEFAULT now()\` on articles, feed items, ePaper, and videos.
- Render publish date and time in \`Asia/Dhaka\` (BST, UTC+6) across cards, article pages, and tickers.
- Output NewsArticle JSON-LD (\`datePublished\`, \`dateModified\`, \`image\`, \`headline\`).`,
  },
  {
    id: 'youtube',
    label: 'YouTube OAuth & Shorts Pipeline',
    content: `### 6. YouTube Channel Integration & Shorts
- Authenticate uploads exclusively via \`YOUTUBE_CLIENT_ID\`, \`YOUTUBE_CLIENT_SECRET\`, \`YOUTUBE_REFRESH_TOKEN\`, \`YOUTUBE_CHANNEL_ID\`.
- Render 1080x1920 vertical Shorts with FFmpeg in GitHub Actions (never on Render 512 MB RAM).
- Respect split quota buckets (100 videos.insert/day, 100 search.list/day, 10,000 units/day general) and handle HTTP 403 quotaExceeded cleanly.
- Add \`--dry-run\` ownership check.`,
  },
  {
    id: 'epaper',
    label: 'ePaper Sunset Edition (18:00 BST)',
    content: `### 7. Premium ePaper Sunset Edition
- Restore Sunset ePaper UI route, \`epaper_editions\` table, and GitHub Actions workflow scheduled at \`0 12 * * *\` UTC (18:00 BST).
- Compress outputs as WebP/optimized PDF to stay within Supabase Free 1 GB Storage and 5 GB egress.`,
  },
  {
    id: 'reporter',
    label: 'Human-Verified Reporter DB Trigger',
    content: `### 8. Mandatory Reporter Verification Gate
- Add Postgres trigger \`enforce_reporter_human_verification()\` blocking \`source_type = 'reporter'\` from \`status = 'published'\` unless \`verified_by\` and \`verified_at\` are set by editor/admin.
- Automated \`source_type = 'auto_ai'\` publishes automatically after passing Atomic Publish Gate.`,
  },
  {
    id: 'flutter',
    label: '5 Signed Flutter APKs & AAB Matrix',
    content: `### 9. Play Store-Quality Flutter Releases
- Audit all 5 flavors for unique \`applicationId\`, release signing via Secrets (\`KEYSTORE_BASE64\`, \`KEY_ALIAS\`, \`KEYSTORE_PASSWORD\`, \`KEY_PASSWORD\`), R8/minify, production API URLs, and clean \`flutter analyze\`.
- Configure \`.github/workflows/build-flutter-apps.yml\` matrix without committing keystores.`,
  },
  {
    id: 'security',
    label: 'Zero-Secret & Vercel Verification',
    content: `### 10. Security Scan & Vercel Reliability
- Confirm zero secrets or Supabase \`service_role\` keys exist in client bundles, Flutter code, or git history.
- Verify vercel.json, Root Directory, build command, and add \`/api/version\` returning \`VERCEL_GIT_COMMIT_SHA\`.
- Generate \`docs/GO_LIVE_VERIFICATION.md\` with secret names and smoke test commands.`,
  },
];

export function assembleCopilotPrompt(selectedIds: Set<string>): string {
  const header = `# Role & Mission
You are the Principal Release Engineer, SRE, Security Architect, and Broadcast Media Systems Engineer for the public monorepo \`MATI-AI-HUB/automation-king-\`.

Production Targets (never mix URLs):
- GitHub Monorepo: ${INFRA_TARGETS.repoUrl}
- Frontend Edge (Vercel): ${INFRA_TARGETS.vercelUrl}
- Backend API (Render Free, 512 MB RAM, 750 hrs/mo): ${INFRA_TARGETS.renderUrl}
- Database / Realtime / Storage (Supabase Free): ${INFRA_TARGETS.supabaseUrl}

Constraint: Strictly $0/month free-tier infrastructure. Never commit secrets, tokens, or keystores.

## Tasks`;

  const body = COPILOT_PROMPT_SECTIONS.filter((s) => selectedIds.has(s.id))
    .map((s) => s.content)
    .join('\n\n');

  const footer = `## Verification Before Opening PR
- Run web build, linter, backend syntax checks, and Flutter analyze where available.
- Open one clean Pull Request summarizing restored features, root-cause fixes, verification outputs, and manual dashboard actions remaining (OAuth In Production, Play Store keystore secrets, Vercel Root Directory).`;

  return [header, body, footer].filter(Boolean).join('\n\n');
}

export function formatBst(iso: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

export function formatUtc(iso: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

export function buildAllPatchesBundle(targets: WorkspaceTargets = DEFAULT_TARGETS): string {
  const safeHealthUrl = `${targets.renderBaseUrl.replace(/\/+$/, '')}/health`;
  const rebaseScript = buildTermuxRebaseScript({
    branch: 'main',
    healthPath: '/health',
    createBackup: true,
    autoStash: true,
  })
    .replaceAll('https://github.com/MATI-AI-HUB/automation-king-.git', `https://github.com/${targets.repoOwner}/${targets.repoName}.git`)
    .replaceAll('https://banglar-voice-api.onrender.com/health', safeHealthUrl);

  const flutterYaml = buildFlutterWorkflowYaml(DEFAULT_FLUTTER_APPS);
  const copilotMd = assembleCopilotPrompt(new Set(COPILOT_PROMPT_SECTIONS.map((s) => s.id)));
  const keepaliveYaml = KEEPALIVE_WORKFLOW_YAML.replaceAll(
    'https://banglar-voice-api.onrender.com/health',
    safeHealthUrl,
  );

  const sections: Array<{ path: string; content: string }> = [
    { path: 'scripts/rebase-and-fix.sh', content: rebaseScript },
    { path: 'scripts/forensic-audit.sh', content: FORENSIC_GIT_COMMANDS },
    { path: 'patches/feed-handler.js', content: FEED_NODE_PATCH },
    { path: 'patches/feed_handler.py', content: FEED_PYTHON_PATCH },
    { path: 'patches/vercel-feed-route.ts', content: FEED_VERCEL_PROXY_PATCH },
    { path: 'sql/001_feed_index.sql', content: FEED_SQL_INDEX },
    { path: 'sql/002_reporter_verification_gate.sql', content: REPORTER_GATE_SQL },
    { path: '.github/workflows/autopilot-keepalive.yml', content: keepaliveYaml },
    { path: '.github/workflows/epaper-sunset.yml', content: EPAPER_SUNSET_YAML },
    { path: '.github/workflows/build-flutter-apps.yml', content: flutterYaml },
    { path: 'docs/COPILOT_MASTER_PROMPT.md', content: copilotMd },
  ];

  const header = [
    '#!/usr/bin/env bash',
    '# Banglar Voice Release Studio — Self-Extracting Patch Bundle',
    `# Generated: ${new Date().toISOString()}`,
    `# Target Repo: ${targets.repoOwner}/${targets.repoName}`,
    '# Extracts all scripts, SQL gates, workflows, and Copilot prompt into ./banglar-voice-bundle/',
    'set -euo pipefail',
    'OUT_DIR="./banglar-voice-bundle"',
    'mkdir -p "$OUT_DIR/scripts" "$OUT_DIR/patches" "$OUT_DIR/sql" "$OUT_DIR/.github/workflows" "$OUT_DIR/docs"',
    '',
  ].join('\n');

  const body = sections
    .map(
      (s) =>
        `cat <<'BV_EOF_MARKER' > "$OUT_DIR/${s.path}"\n${s.content.replace(/\n$/, '')}\nBV_EOF_MARKER\n`,
    )
    .join('\n');

  const footer = [
    'chmod +x "$OUT_DIR/scripts/"*.sh',
    'echo "Extracted 11 release files into $OUT_DIR"',
    'ls -la "$OUT_DIR"',
  ].join('\n');

  return `${header}${body}\n${footer}\n`;
}

export function downloadAllPatchesBundle(targets: WorkspaceTargets = DEFAULT_TARGETS): void {
  const content = buildAllPatchesBundle(targets);
  const blob = new Blob([content], { type: 'text/x-shellscript;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'banglar-voice-release-bundle.sh';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
