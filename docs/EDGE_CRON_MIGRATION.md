# Supabase Edge Cron Migration

## Edge functions
- `ingest`: full newsroom feed collection, AI rewrite, rights/sensitivity/publish gates, queue/run logging, and post-ingest dispatch handoff.
- `social-dispatch`: existing owned-channel delivery queue worker and platform readiness gates.
- `social-manager`: existing daily plan, metrics refresh, weekly strategy tasks.
- `cron-epaper`: builds and upserts the Dhaka-date edition.
- `cron-youtube-sync`: syncs the configured YouTube channel Atom feed, applies quarantine checks, and upserts inventory.

Cron calls the Edge Function URL directly; no Vercel API route is used for these scheduled jobs.

## Schedule (UTC)
- `ingest`: every 30 minutes.
- `social-dispatch`: every 30 minutes.
- `social-manager-daily-plan`: 01:10 daily.
- `social-manager-metrics`: every 6 hours at minute 20.
- `social-manager-weekly-strategy`: Monday 01:40.
- `cron-epaper`: daily 18:00 UTC (00:00 Asia/Dhaka).
- `cron-youtube-sync`: daily 18:30 UTC (00:30 Asia/Dhaka).

## Authentication
Each function is deployed with platform JWT verification disabled only because it is an internal scheduled endpoint. The handler independently checks the `NEWSROOM_INGEST_KEY` / `CRON_SECRET` stored encrypted in Supabase Vault. Cron reads the decrypted value inside Postgres and sends it as a Bearer token. No key is placed in source control or exposed to clients.

## Cutover and operations
The migration unschedules old Vercel-targeting cron jobs and schedules Edge URLs. pg_cron success means an HTTP request was queued, not that the Edge Function completed successfully. Inspect `net._http_response`, Edge Function logs, and each domain run/audit table.
Do not manually replay `social-dispatch` in Production as a smoke test because it may publish queued content.
