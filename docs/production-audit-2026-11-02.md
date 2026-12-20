# Banglar Voice Production A–Z Audit

**Audit date:** 2026-11-02 (Asia/Dhaka)  
**Repository:** `MATI-AI-HUB/automation-king-`  
**Production domain:** `https://www.banglarvoice24news.com`  
**Supabase project:** `fqqdpngmftoddffvdukn`  
**Audit standard:** Claims are marked complete only when verified from live HTTP responses, GitHub state, Vercel runtime evidence, or production Supabase telemetry.

## Executive finding

The core newsroom platform is running in production. Supabase background schedules are active, the news pipeline is producing successful runs, the e-paper table contains current published editions, the live article and public APIs respond successfully, and Facebook has recent published-post evidence. The AI editorial safeguard is also active: a source requiring rewriting is held rather than published raw.

The platform is **not 100% complete**. Two release-growth features committed to GitHub are not live on the custom domain: `/news-sitemap.xml` and `/api/indexnow/key` both return `404`. The general `/sitemap.xml` is live, but `robots.txt` currently advertises only that general sitemap. No persisted production user comments were found, so the comment UI/RLS contract is verified but a real user comment insertion is not proven. Social automation is active but not fully reconciled: Facebook has recent published evidence while pending and skipped rows remain.

The main deployment blocker was authorization, not application code. Vercel's official Git deployment rules require the commit author to have access to the Vercel project/team for private repositories and Pro/Enterprise teams [1]. The direct CLI token was also rejected because its account was not a member of the Vercel team. Later commits were authored with `matiailearninghub@gmail.com`, but the push actor/Git integration still has not produced a live deployment for the SEO routes. Therefore no claim is made that the SEO release is deployed.

## Evidence collected

### 1. GitHub source and release identity

Verified repository state:

- `main` is clean and matches `origin/main`.
- Remote `main` currently points to commit `7f6db29c0bb8ab2be14a6a4f0eb9ade1fb2a756c`.
- The latest commit is authored and committed as `MATI AI Learning Hub <matiailearninghub@gmail.com>`.
- Earlier deployment-fallback commits were authored by `MATI-AI-HUB <3.31898859e+08+MATI-AI-HUB@users.noreply.github.com>`.
- The working tree is clean.
- The direct-deploy workflow exists in `.github/workflows/vercel-direct-deploy.yml` and has a Vercel team-membership preflight.
- `.vercelignore` excludes local dependencies and build artifacts.

The owner-email commit proves Git metadata only. It does **not** prove that the GitHub push actor is the Vercel team member. Vercel documents that Git deployment authorization is evaluated against the commit author and the connected provider/login connection, not merely the text of the commit email [1].

### 2. Vercel deployment evidence

Live runtime evidence proves that the existing production deployment is active:

- Vercel runtime logs showed `/api/newsroom/cron-trigger` executing.
- At 03:15:14, the gateway rewrite call returned HTTP `200` in `4133ms`.
- At 03:30:15, the editorial fallback held an Al Jazeera video source because AI rewrite was required.
- Vercel log filters showed `Error: 0` and `Fatal: 0` in the inspected window.

The direct deployment workflow was not successful:

- First run failed because `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID` secrets were absent.
- After pinning verified project metadata, local Vercel build failed with `spawn sh ENOENT`.
- After switching to remote build, Vercel reported the path `frontend/frontend` because the project already has `frontend` configured as its root directory.
- After correcting the working directory, the remote deploy command remained pending for approximately 20 minutes and was cancelled; no successful deployment ID was produced.
- The workflow was then protected with a team-membership preflight so an unauthorized token fails immediately instead of consuming build time.

**Conclusion:** current production runtime is healthy, but the GitHub SEO release is not verified live.

### 3. Live public HTTP verification

Verified against `https://www.banglarvoice24news.com` during this audit:

| Surface | Result | Meaning |
|---|---:|---|
| `/` | HTTP 200 | Homepage reachable |
| `/epaper` | HTTP 200 | E-paper reader page reachable |
| `/api/public/epaper/latest` | HTTP 200 | Latest public e-paper API reachable |
| `/api/public/feed.json` | HTTP 200 | Public news feed reachable |
| `/sitemap.xml` | HTTP 200 | General sitemap is live |
| `/robots.txt` | HTTP 200 | Robots policy is live |
| `/api/health` | HTTP 200 | Health route reachable |
| `/api/social/dispatch` without auth | HTTP 401 | Social dispatch fails closed |
| A current `/article/[slug]` page | HTTP 200 | Article detail page reachable; comment marker present |
| `/news-sitemap.xml` | HTTP 404 | New News Sitemap is not deployed |
| `/api/indexnow/key` | HTTP 404 | New IndexNow key route is not deployed |

Current `robots.txt` contains the general sitemap URL but does not contain `news-sitemap.xml`.

### 4. Supabase background automation

Production `cron.job` evidence shows these jobs active:

- Daytime and overnight news ingest every 15 minutes.
- Daytime and overnight social dispatch.
- Failed-news retry every 5 minutes.
- API health monitor every 15 minutes.
- Daily and metrics/weekly social manager jobs.
- Daily e-paper job.
- Daily YouTube sync job.
- Per-minute newsletter worker.

Recent `news_pipeline_runs` were successful. The latest audited run fetched 48 sources, queued 2, processed 1, published 1, and failed 0. Multiple preceding 15-minute runs also had status `success` and failed `0`.

Current e-paper evidence:

- Edition `2026-11-02`: `article_count=30`, `is_published=true`.
- Editions for `2026-11-01` and earlier recent dates are also published with 30 articles.
- Public `/api/public/epaper/latest` returned HTTP 200.
- `archive_generated_at` was null in the audited rows; a separate archived PDF generation success is therefore **not proven**.

### 5. Social automation

Social scheduler jobs are active. Facebook evidence is real and recent:

- Recent rows include `status='published'` with external IDs such as `672069106229728_1118384094310983`.
- Recent published timestamps include `2026-11-01 21:00:44+00`, `20:05:18+00`, and `19:05:20+00`.
- The atomic `claim_social_posts` function exists in production with `SECURITY DEFINER` and `search_path=pg_catalog, public`.

The system is not fully reconciled:

- Recent Facebook `pending` rows remain.
- Recent `skipped` rows remain.
- Other platforms are not all ready. Production readiness data reported missing credentials for Instagram, LinkedIn, Telegram, TikTok, while X and YouTube were not marked ready in the audited registry.

Therefore the accurate claim is **Facebook automation is active with historical/current success, but multi-platform automation is not fully live or backlog-free**.

### 6. Live comments

The live article HTML contains the reader-comment marker and the production database has the expected RLS policies:

- Anonymous and authenticated users may insert only `pending` comments for published articles.
- Anonymous and authenticated users may read only approved comments.
- Editors have separate read, moderate, and delete policies.

However, the audited `public.article_comments` query returned zero rows. Therefore:

- Comment UI and database policy design: verified.
- A real production user comment successfully inserted: **not verified**.
- Approved comment rendering: **not verified**.

No artificial production comment was inserted because that would create user-facing test data without user approval.

### 7. News Sitemap and IndexNow design review

The GitHub source contains the intended implementation:

- A runtime-generated two-day News Sitemap route.
- IndexNow key endpoint.
- Server-side IndexNow notification after authenticated publication revalidation.
- Robots advertisement for the News Sitemap.

Google's current guidance says a News Sitemap should contain only recent articles from the last two days and include the required news publication, language, date, and title tags [2]. The source implementation was designed around that requirement.

IndexNow requires a valid 8–128 character key, ownership verification through a hosted UTF-8 key file, and a successful submission response of HTTP 200; HTTP 200 means the search engine received the URL, not that indexing is already complete [3]. Because the live key route is HTTP 404 and no live key file was verified, IndexNow is **not active in production**.

## Completion matrix

| Area | Status | Evidence-based conclusion |
|---|---|---|
| Core live website | Complete for current release | Homepage, article, feed, e-paper, health routes return 200 |
| Supabase scheduling | Verified active | Required pg_cron jobs are active |
| News ingest | Verified healthy | Recent successful runs; latest audited run published 1, failed 0 |
| AI rewrite safeguard | Verified active | Gateway 200; raw source held when rewrite required |
| E-paper public reader | Verified reachable | Current published edition and public API available |
| E-paper archive/PDF | Not proven complete | Recent `archive_generated_at` values were null |
| Facebook automation | Partially complete | Recent published IDs exist; pending/skipped backlog remains |
| Multi-platform social | Not complete | Registry shows unavailable/missing provider readiness |
| Live comments | Partially complete | UI/RLS verified; zero persisted comments, no end-to-end insertion proof |
| General sitemap | Complete/current | `/sitemap.xml` HTTP 200 |
| Google News Sitemap | Not deployed | `/news-sitemap.xml` HTTP 404 |
| IndexNow | Not deployed | `/api/indexnow/key` HTTP 404; ownership key unverified |
| GitHub source | Complete/clean | `main` clean and pushed |
| Vercel SEO release | Not complete | No successful deployment evidence for the new routes |
| Vercel current runtime | Healthy | Runtime logs show successful cron/gateway execution and no fatal errors in window |

## Required closure actions

1. Fix the **Vercel Git integration identity**, not the application. The connected GitHub account must correspond to the Vercel owner/team member, or the owner must authorize/add the GitHub identity in the Vercel project. Vercel's official dashboard also supports creating a deployment directly from a commit SHA or branch when automatic deployment is interrupted [1].
2. Deploy the already-pushed `main` release through the connected Vercel Git integration or Vercel dashboard using the owner-authorized Git identity. Do not use the rejected non-member CLI token.
3. After deployment, verify `/news-sitemap.xml` is HTTP 200, contains the Google News namespace and recent article entries, and `robots.txt` advertises it.
4. Verify the IndexNow key endpoint or root key file is HTTP 200, then submit one real published article URL and record the IndexNow HTTP response. Do not equate a 200 submission response with guaranteed search indexing [3].
5. Have an actual reader submit one harmless comment through the live article UI, then verify only its ID/status/timestamp (not its text) and moderate it through the normal editor flow.
6. Reconcile social pending/skipped rows idempotently; do not delete them or disable the dispatcher. Preserve provider evidence and avoid duplicate external posts.
7. Verify e-paper archive generation separately; the current published HTML edition is proven, but archived PDF/storage generation is not.

## Final rating

**Current production readiness: 7.5/10.** The core newsroom, scheduler, AI gateway, public feed, e-paper reader, security boundary, and Facebook publishing are operational. The score is not higher because the SEO/IndexNow release is not live, comments have no persisted end-to-end evidence, e-paper archival is unproven, and the social backlog/provider readiness is incomplete.

A 10/10 claim would require the live route checks and production evidence listed in the closure actions to pass. This audit intentionally does not claim those outcomes before verification.

## References

[1]: https://vercel.com/docs/git "Vercel Git deployment and commit-author access requirements"
[2]: https://developers.google.com/search/docs/crawling-indexing/sitemaps/news-sitemap "Google News Sitemap requirements"
[3]: https://www.indexnow.org/documentation "IndexNow submission and ownership-key requirements"
