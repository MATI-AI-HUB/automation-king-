# Migration history reconciliation — 2026-11-04

## Scope and safety

- Target: production Supabase project `fqqdpngmftoddffvdukn` (PostgreSQL 17.6.1).
- This audit used read-only database queries and GitHub file inspection.
- No production DDL, data writes, migration repair, or deployment was performed.
- A GitHub repair branch was created for the two restored files and this report: `fix/restore-remote-migration-history-2026-11-04`.
- Supabase preview branch creation remains deferred.

## Findings

1. The Supabase project reports `ACTIVE_HEALTHY`.
2. `supabase_migrations.schema_migrations` contains 70 rows, with no duplicate version values.
3. The migration history table has columns `version`, `statements`, `name`, `created_by`, `idempotency_key`, and `rollback`; it has no migration status column.
4. Two applied migration versions were recorded remotely but their expected files were absent from `main`:
   - `20261101093455_restrict_video_trigger_rpc`
   - `20261101103644_newsletter_worker_hardening`
5. The production objects represented by those statements currently exist: video-generation privilege functions, newsletter receipt/dead-letter/config tables, and newsletter delivery/dead-letter/dispatch functions.
6. The restored files in this branch were reconstructed from the exact SQL statements stored in the corresponding production migration-history rows. They do not add a new migration version or alter production history.
7. `set_updated_at()` exists once in `public`. The two e-paper table migrations use `IF NOT EXISTS`; a separate pages migration adds the `pages` column, which is present in production.
8. The latest PR #52 CI failure is not a migration failure. Worker, frontend, and PostgreSQL 17 article-comments jobs passed. The secret-pattern scan matched the JWT detector regex in `.gitleaks.toml`, and Gitleaks history scan reported one finding that still requires triage.

## Repair decision

- Do not run `supabase migration repair` for these two versions: the history rows and corresponding production objects are present. Rewriting the remote history would be unnecessary and could cause an already-applied migration to be replayed or omitted on fresh branch builds.
- Restore the missing migration files verbatim from `schema_migrations.statements` (done in this branch).
- Before merging this repair branch, replay the complete migration directory against a disposable PostgreSQL 17 database and confirm the restored versions apply in sequence.
- Compare every remote history version against the complete repository migration inventory. The two missing files identified here are confirmed; a full 70-file inventory comparison remains an explicit gate.
- If any other history row has no file, restore its exact recorded SQL only after reviewing dependencies. If a file exists but the corresponding production object is absent, do not mark it applied; prepare a new forward-only repair migration after evidence-based review.
- Keep PR #52 separate. Its migration still needs `CREATE TABLE IF NOT EXISTS` and `CREATE INDEX IF NOT EXISTS`; its SQL integration test must be converted to pgTAP and must pass on a fresh PostgreSQL 17 replay before preview validation.

## Outstanding gates

- Full remote-history ↔ repository-file inventory comparison.
- Replay all migrations from an empty PostgreSQL 17 database.
- Resolve the secret-scan false positive without weakening real secret detection; triage the single Gitleaks history finding.
- Run pgTAP queue/RLS/role/feature-flag/retry tests and a two-session `SKIP LOCKED` concurrency test on a disposable preview database.
- Run Supabase security and performance advisors after preview migration.
- Do not merge PR #52 or deploy production until all Phase A–F acceptance gates pass.
