# Incident audit and safe recovery implementation
## Termux + GitHub Actions + Supabase

Prepared: 2026-11-05. Status: evidence-based partial audit; operational tooling delivered. No live database access, workflow rerun, code push, migration repair, or production change was performed. Do not interpret locally tested scripts as a successful repair of your production systems.

## 1. Executive verdict

The output does NOT prove a conflict between GitHub and Supabase. It proves GitHub CLI could not resolve a repository from the current directory. There is also a failed reader_app job whose underlying error is missing, and an incomplete migration listing that does not establish a mismatch.

The easy fix for the repository-selection error is to specify the exact repository with --repo OWNER/REPO on every gh run command. This works outside a clone. It does not repair a failed Flutter build or a database schema.

Mental model: GitHub is the factory, the Actions run is the production batch, an artifact is the packed shipment, and Supabase is the warehouse with a shipment ledger. Your terminal was asking for a shipment without naming the factory. A successful end-of-shift cleanup does not mean the batch passed quality control. Matching ledger numbers do not prove every shelf contains the correct goods.

Complexity: repository selection is a small operational fix. Artifact availability is normally straightforward to diagnose. The build defect and database health cannot honestly be rated or fixed until the missing evidence is collected.

## 2. Evidence and confidence

| Finding | Evidence | Verdict |
| --- | --- | --- |
| Repository auto-detection failed | fatal: not a git repository; prompt ~ $ | Confirmed for the failed commands. It does not mean your repos were deleted. |
| Command boundaries are corrupted in the paste | buildgh, 3gh, apksls, aabls | Confirmed in the transcript; whether all were executed that way is unknown. |
| reader_app job failed | X build (reader_app) in 3m23s | Confirmed failure indicator; actual compiler, dependency, or signing error is absent. |
| APKs absent in current glob | ls: cannot access '*.apk' | No matching file in that directory; files may exist elsewhere. |
| Supabase migration conflict | Matching-looking timestamp columns, headers absent, last row truncated | Not established. |
| APK size targets | 18-22MB, 15-20MB, approximately 42MB | Expectations only; no downloaded package or measurement verifies them. |
| Wrong repo, expired artifacts, missing upload, SDK mismatch | Plausible explanations | Must be tested, not presented as proven causes. |

A home directory can contain many valid Git clones and still not itself be a clone. Do not run git init in your home directory, set GIT_DISCOVERY_ACROSS_FILESYSTEM, delete migrations, force-push, or reset the database to fix this message. Explicit repository selection is the appropriate control. [S1-S4]

The line 'Complete job' is consistent with Actions cleanup after a failed step; it is not equivalent to an overall success conclusion. Inspect the run conclusion and the failed job logs.

## 3. What connected repository inspection established

The connected GitHub account exposed five repositories: MATI-AI-HUB/automation-king-, MATI-AI-HUB/banglar-voice-newsroom, MATI-AI-HUB/BANGLARVOICE24NEWS, MATI-AI-HUB/MATI-AI-HUB-Newspaper, and MATI-AI-HUB/banglarvoice-app. The trailing hyphen in automation-king- is real and matters.

The directory automation-king- appears in your pasted home listing, making that repository a plausible candidate, NOT verified ownership of any supplied run ID. The recovery tool includes a read-only locate command to establish ownership using the credentials on your phone.

In automation-king-, the connected API returned these workflow-related commit messages:

- 92f1fc2644fd: fix(ci): restore android-release workflow file. Metadata confirms .github/workflows/android-release.yml changed.
- 3a1c2a9cd20e: fix(ci): use enforce-lockfile to restore 24 APK working state.
- e301a7f28456: fix(deps): downgrade camera to ^0.11.1 and camera_android_camerax to ^0.7.2 for Flutter 3.35.1 - fixes Dart ^3.12.0 requirement.
- 5d04625e2ae7: fix(ci): handle Dart SDK constraint and fallback main.dart.
- 4539a5014ddb: fix(ci): upgrade Flutter to 3.35.1 for Dart ^3.8.1.

These are maintainer intentions in commit messages, not proof that the fixes work, that those package constraints are correct, or that these commits produced the three runs. No file bodies, pubspec locks, signing configuration, or actual failing run logs were available through this inspection. Do not blindly downgrade packages based on these messages. [S15-S16]

## 4. Immediate Termux recovery: lowest-risk commands

Run commands on separate lines. Do not paste shell prompts, success icons, comments joined to commands, or expected output as if they were commands.

```bash
pkg update
pkg install git gh python unzip coreutils
# Only if not already authenticated:
gh auth status || gh auth login
```

The gh package exists in the official Termux package tree. Use your normal account login; never paste a GitHub token into this chat. [S14]

Unpack the delivered toolkit, enter its directory, then identify the run owner:

```bash
python audit.py locate --run 42081508317 42081526286 42081544232
```

This checks repositories visible to your current gh login. An inaccessible private repository can appear as 404. No match does not prove the run never existed; check the account, permissions, deletion, and repository ownership.

Set REPO from a successful locate result. The following value is a candidate and must be replaced if locate returns another owner/repository:

```bash
REPO='MATI-AI-HUB/automation-king-'
gh repo view "$REPO" --json nameWithOwner,url
# This next command verifies run ownership and exposes overall status:
gh run view 42081508317 --repo "$REPO"
```

If run view returns 404, STOP using that repository for this run. Do not run further commands under an assumed association. Different runs can belong to different repositories.

Once ownership is confirmed, these work from your home directory; no cd or clone is required:

```bash
gh run list --repo "$REPO" --limit 3
gh run watch 42081508317 --repo "$REPO" --exit-status
# Run this separately even if watch exits nonzero:
gh run view 42081508317 --repo "$REPO" --log-failed
```

The watch command refreshes the terminal by default. Official gh documentation currently says gh run watch does not support fine-grained PAT authentication. If that affects you, do not broaden tokens merely for monitoring; use the REST status polling alternative below. [S2-S3]

```bash
# Ctrl-C stops monitoring. No rerun or write occurs.
while true; do
  gh api "repos/$REPO/actions/runs/42081508317" \
    --jq '[.status, .conclusion, .html_url] | @tsv' || break
  sleep 10
done
```

List actual artifact names before using -n:

```bash
gh api --paginate \
  "repos/$REPO/actions/runs/42081508317/artifacts?per_page=100" \
  --jq '.artifacts[] | [.name, .size_in_bytes, .expires_at] | @tsv'
```

Do not assume the artifact is named apks or aab. Download all available artifacts into a unique run directory, preventing stale files from being mistaken for a new build:

```bash
OUT=$(mktemp -d "$HOME/apk-run-42081508317.XXXXXX")
gh run download 42081508317 --repo "$REPO" --dir "$OUT"
find "$OUT" -type f \( -name '*.apk' -o -name '*.aab' \) \
  -exec ls -lh {} \; -exec sha256sum {} \;
```

Repeat for 42081526286 and 42081544232 only after confirming the repository of each run. A single selected artifact is extracted directly into the destination; multiple artifacts normally receive separate artifact-named directories. That is another reason ls *.apk in the home directory can miss them. [S1]

The complete collector handles all three runs, stores failed logs, paginates metadata, measures exact file bytes and MiB, records hashes, and checks ZIP CRCs plus Android manifest paths:

```bash
python audit.py github --repo "$REPO" \
  --run 42081508317 42081526286 42081544232 --download
```

Exit 0 means the requested checks completed without a flagged issue. Exit 2 means a failed/incomplete run, missing requested packages, package-format issue, or migration review item was found. Exit 1 means a tooling/input/connection error. An Actions failure does not prevent collecting artifacts from another run. The collector does not rerun workflows or change the repository.

Important: an empty artifact API response does not prove a build never created artifacts. Expired artifacts are no longer listed in current GitHub APIs or run summaries, and deleted artifacts also disappear. Check upload logs and retention. The API size is the artifact archive size, not necessarily the APK size. [S4-S5]

## 5. Durable GitHub repository fixes

Do not replace your entire existing workflow from this audit: its app paths, entrypoints, secrets, signing method, and locked toolchain are not verified. Apply the following small controls only at the verified locations.

### 5.1 Use correct app directories and deterministic builds

Inside the actual Flutter application directory, not necessarily repository root:

```bash
flutter --version
flutter pub get --enforce-lockfile
flutter analyze
flutter test
flutter build apk --release --split-per-abi
flutter build appbundle --release
```

These are Linux CI commands unless your Android/Termux build environment is independently supported and configured. If --enforce-lockfile is unsupported by the project's installed toolchain, check flutter pub get --help and pin a compatible Flutter/Dart version instead of silently dropping reproducibility.

Commit application pubspec.lock files; pin the Flutter SDK and compatible Java/Gradle/Android Gradle Plugin versions already proven for the project. Record the checkout SHA in the build report. Resolve actual SDK/dependency errors from the first failing step. Do not auto-rewrite SDK constraints or generate a fallback main.dart to make a broken release go green: that can ship the wrong application.

The split APK output for an ordinary, unflavored build includes build/app/outputs/flutter-apk/app-arm64-v8a-release.apk. App bundle output is build/app/outputs/bundle/release/app.aab. Flavor and custom build settings can alter names and paths. These commands do not automatically rename packages to admin-arm64-v8a-release.apk or reporter-arm64-v8a-release.apk. Sizes depend on assets and dependencies; no 18-22MB guarantee is justified. An AAB is for distribution tooling/Play, not direct installation like an APK. [S6]

### 5.2 Stop silent missing uploads and matrix artifact collisions

The included upload-fragment.yml is a FRAGMENT for an existing matrix job whose matrix key is app and whose values are verified app directories. Do not use it as a complete workflow. Merge it after successful build and signing steps:

```yaml
- name: Upload split APKs
  uses: actions/upload-artifact@v4
  with:
    name: apks-${{ matrix.app }}-${{ github.run_attempt }}
    path: ${{ matrix.app }}/build/app/outputs/flutter-apk/*.apk
    if-no-files-found: error
    compression-level: 0
    retention-days: 14
```

v4 is a documented compatible example, not a claim that it is the newest release. For hardened production, replace the action tag with a reviewed full commit SHA after selecting a supported release, and update it deliberately. If your matrix repeats app values across OS/flavor dimensions, include those dimensions in the artifact name as well. Artifact names must be unique per run/upload when using immutable artifacts. APKs are already compressed; compression-level 0 avoids wasted compression effort. [S7]

Set workflow permissions to the minimum needed, commonly contents: read for building. Preserve the verified release-signing identity. In Linux CI use Android SDK apksigner to verify the APK certificate, not only unzip or sha256sum. A valid ZIP/hash does not prove signer identity, application ID, intended flavor, installability, or malware absence. Never ship a debug-signed artifact as a trusted production release.

## 6. Supabase backend: diagnose before changing anything

Your pasted timestamps, including 20261007000000, 20261007000001 and 20261007000002, are distinct migration versions. One-second increments are not themselves a conflict. Headers and a complete local/remote listing are needed to interpret the truncated last row.

Supabase migration list compares timestamps, not full SQL content or live schema equivalence. Even a fully matched list cannot certify correct tables, functions, indexes, RLS, or data. [S8]

### 6.1 Important current compatibility change

Supabase's v3 migration guide says v3 became the default installation on November 2, 2026. Database commands now target local by default unless --remote is specified; hosted mutations require confirmation and unattended mutations require explicit --yes. The older CLI reference still documents --linked. For the new behavior, prefer the v3 migration guide plus the installed command's --help. This is a documentation/version difference, NOT evidence that your installation is broken. [S8-S10]

```bash
supabase --version
supabase migration list --help
supabase db push --help
```

Do not install or upgrade the CLI during an incident without recording and pinning the known-good version. Official installation sources document desktop/server platforms, not native Android/Termux support. A Linux ARM64 executable is not automatically an Android-compatible executable. The getting-started guide describes containers and an experimental native runtime for selected Linux/macOS environments, not a guaranteed native Termux stack. Never assume a Docker-based local reset or dump works on an ordinary unrooted Android phone. [S9-S11]

If a working CLI is already installed, first enter the VERIFIED clone containing supabase/config.toml and migrations. To find a clone safely, inspect the origin of candidate directories rather than assuming a directory name:

```bash
for d in "$HOME/ak-main" "$HOME/automation-king-"; do
  if git -C "$d" rev-parse --show-toplevel >/dev/null 2>&1; then
    printf '\nCandidate: %s\n' "$d"
    git -C "$d" remote get-url origin
    git -C "$d" status --short
  fi
done
```

Origin URLs can contain credentials in a poorly configured clone; inspect locally and redact before sharing. Do not git pull or reset a dirty working tree automatically. Choose the same reviewed checkout whose migrations are intended for this database.

Sign in if necessary; use the exact project reference from the Supabase dashboard, not an application name. Linking selects a target and changes local linkage; it does not prove that target is correct for every app:

```bash
supabase login
supabase projects list
# Replace the value; NEVER use this literal placeholder.
PROJECT_REF='REPLACE_WITH_VERIFIED_PROJECT_REF'
supabase link --project-ref "$PROJECT_REF"
```

Inspect installed help if linking syntax has changed. Cross-check the chosen ref against the application's intended Supabase URL and the GitHub environment configuration without printing secret values.

For v3:

```bash
supabase migration list --remote
supabase db push --remote --dry-run
```

For a pinned, working v2 installation:

```bash
supabase migration list --linked
supabase db push --linked --dry-run
```

--dry-run previews pending migration selection; it does not prove SQL will execute successfully, simulate every application effect, or establish a backup. Some CLI versions may have confirmation behavior even around planning. Run interactively, inspect help, and do not add --yes globally to bypass safeguards.

### 6.2 Native Termux backend audit without depending on Supabase CLI

The toolkit provides an alternative using the open-source PostgreSQL client. It sends catalog/history SELECTs inside a read-only transaction, with query/connection timeouts and verified TLS. It requests no database/schema/history modifications and retrieves no application row data.

```bash
pkg install postgresql
```

Download the appropriate trusted database root certificate using Supabase Database settings. Keep the certificate in Termux private storage. From your trusted Connect settings, copy host, username, port and database, NOT the password into shell commands:

```bash
read -r -p 'Database host from Connect settings: ' PGHOST
read -r -p 'Database user from Connect settings: ' PGUSER
read -r -p 'Trusted root certificate file path: ' PGSSLROOTCERT
export PGHOST PGUSER PGSSLROOTCERT
export PGPORT=5432 PGDATABASE=postgres PGSSLMODE=verify-full
unset PGPASSWORD
python audit.py backend \
  --migrations '/ABSOLUTE/VERIFIED/CLONE/supabase/migrations'
```

psql prompts for the database password locally. Do not enter it into this chat, put it into a command-line URL, or commit it. The tool rejects PGPASSWORD to avoid relying on a process-visible password environment variable. Certificate mismatch must be investigated; do not weaken TLS to hide the error. [S12-S13]

Direct Supabase connections commonly require IPv6 without the IPv4 add-on. An IPv4-only mobile network can use the dashboard's shared SESSION pooler for this read-only audit, using the exact pooler host and postgres.PROJECT_REF username, generally port 5432. Do not invent the region/host. Do not use the transaction pooler on port 6543 as a general migration/backup workaround; official guidance recommends direct connections for those operations. For writes, use a supported Linux machine with the proper direct network path. Connection failures are not migration conflicts. [S12]

The backend report contains local filenames/hashes, remote versions, local-only and remote-only versions, and public-schema RLS-enabled flags. It does NOT verify all custom schemas, policy logic, roles/grants, Auth settings, Storage object contents, Realtime configuration, or application correctness. An RLS flag does not prove authorization is correct. History table absence or permission errors are audit findings, not permission to recreate or clear it.

If Supabase CLI does not work on Termux, keep Termux as the control terminal and run its reviewed version on a supported Linux host over SSH. This is safer than installing an unverified Android binary or trying to start Docker in native Termux. It is an execution-location change, not a database repair.

## 7. Backend decision table: soft remedy versus durable fix

| Observation after verification | Lowest-risk remedy | Durable correction |
| --- | --- | --- |
| Complete local and remote histories match | Do not repair history | Validate schema/RLS and keep immutable migrations plus CI checks |
| Local-only version; SQL not yet applied | Review the SQL and dry-run | Back up; test in staging; apply through one authorized deploy path |
| Remote-only version | Recover the exact historical file from trusted Git history/deployment archive | Restore the original version/content, never a guessed empty file |
| SQL effects exist but history entry missing | Prove every relevant effect and migration provenance first | A single reviewed --status applied repair may be justified |
| History entry exists but schema differs | Do not mark reverted just to force a rerun | Prefer a new forward corrective migration tested on staging |
| Duplicate local version filenames | Stop deployment and determine whether either has shipped | Rename only an unapplied migration; preserve shipped history |
| Wrong database project or Git branch | Select the correct target/checkout | Separate environments, explicit targets and protected deployments |
| RLS/API authentication defect | Diagnose grants, policies and token role | Correct the least-privilege policy; never use service_role in the app |

A migration repair changes the LEDGER, not the shelves. --status applied inserts a history record without executing the migration SQL. --status reverted removes a history record; it does not undo schema or data changes. Replaying a supposedly reverted migration can fail or destroy data. Never automate repair across every timestamp. [S8]

Only after backup, migration-content review, schema verification and approval could an administrator run a SINGLE selected repair. This is intentionally not executed by any delivered script:

```bash
# CONDITIONAL ADMIN EXAMPLES ONLY -- NOT A RECOMMENDATION TO RUN NOW
# VERSION must be one specifically reviewed migration version.
# v3 target:
supabase migration repair "$VERSION" --status applied --remote
# v2 equivalent, do not run both:
supabase migration repair "$VERSION" --status applied --linked
```

Before any write, take an access-controlled backup and verify a restore in a non-production environment. On a supported Linux host, a full logical pg_dump with compatible client/server versions can be part of the plan; encrypted storage, cluster roles, Supabase managed-service state, and Storage object bytes need separate coverage. Supabase db dump is not automatically a complete backup: its default is schema-focused, excludes managed schemas such as auth/storage, and commonly uses a container. A schema-only dump is not a data backup. [S8,S12]

Production deployment is conditional: approve the exact pending SQL, run it in staging, verify tenant isolation and application behavior, then deploy only those approved migrations with the explicit correct target. Do not execute db reset, bulk --include-all, or history rewrites to remove an error message.

## 8. Application security and QC gates

Use publishable/legacy anon keys in public mobile clients, with correct database grants and RLS. Secret/service_role keys bypass RLS and must remain in backend services. Obfuscation and --dart-define do not make embedded credentials secret. If a privileged key was bundled or leaked, rotate it and audit access; hiding a log line is insufficient. [S17]

Release acceptance requires ALL of the following, not just small APK size:

1. Run belongs to the expected repository, branch and reviewed commit SHA.
2. The intended reader/admin/reporter jobs pass their actual build/test/sign steps.
3. Expected artifacts exist, match the intended ABI/flavor and have measured sizes.
4. Hashes are recorded; APK signature certificate/application ID are verified against trusted release identity.
5. Install/update tests pass on a real supported device; AAB validation is separate.
6. The application targets the correct Supabase environment and contains no privileged backend key.
7. Migration selection and live schema are reviewed; expected RLS allows legitimate actions and denies unauthorized/cross-tenant actions.
8. Logs contain no unredacted credentials; backup/restore and rollback/forward-fix plan are verified.

Do not disable RLS, weaken certificate checks, expose signing keys, or grant broad token permissions to make the pipeline green. No insecure shortcut in this audit is labeled as a fix.

## 9. Open-source requirement: precise scope

The delivered audit code uses Python's standard library and is MIT-licensed. Git, GitHub CLI, PostgreSQL and the Supabase CLI/codebase have open-source implementations. Supabase's main repository is Apache-2.0 and its CLI packages are MIT. [S9,S18]

However, GitHub.com/hosted Actions and managed Supabase are hosted services; using open-source client tools does not make the entire deployment 100% self-hosted open source. If you require full operational independence, use an open-source forge/CI stack and self-hosted Supabase on a supported Linux server, reviewing licenses of every selected component and runtime. That is a separate migration, not the easy repair of this incident. The lowest-risk immediate fix preserves your existing services and changes only target selection/diagnostics.

## 10. Delivered implementation, validation and limitations

Files: audit.py (collector), test_audit.py (17 tests), upload-fragment.yml (merge-only example), backend-audit.sql (read-only SQL for inspection), LICENSE, audit-report.md, audit-report.html, audit-report.pdf, verification.txt and SHA256SUMS.txt.

Commands after extracting the package:

```bash
python -m unittest -v test_audit
python audit.py --help
python audit.py local --migrations '/VERIFIED/CLONE/supabase/migrations'
```

Validated locally: 17 unit/mocked-integration tests passed; Python compilation and CLI help passed; report generation and PDF text extraction checked. Tests cover version comparisons, duplicate migration IDs, hashes, symlink rejection, private evidence directories, archive checks, pagination intent, no shell interpolation, TLS enforcement, read-only SQL, mocked psql, and failed-run evidence collection.

Not validated live: Android/Termux runtime, actual run ownership or logs, production database connectivity, real APK signer identity, actual schema equivalence, or a successful release. The fake archives in tests prove only the checker's behavior, not a valid Android application. Backend tests mock psql and do not claim SQL was executed against a real server. Remote read-only auditing still consumes small network/database resources and requires legitimate permissions.

The honest next step is to run locate, the per-repository GitHub collector, and the read-only backend collector. Use the resulting redacted failed-step log and version comparison to choose the smallest real patch. Keep raw evidence private. No source change or SQL repair is justified until it is tied to the actual error.

## 11. Primary sources and evidence links

S1. GitHub CLI download command, repository selection and extraction behavior: https://cli.github.com/manual/gh_run_download

S2. GitHub CLI run view, failed logs and fields: https://cli.github.com/manual/gh_run_view

S3. GitHub CLI watch, exit status and authentication limitation: https://cli.github.com/manual/gh_run_watch

S4. GitHub Actions artifacts REST endpoint, metadata and permissions: https://docs.github.com/rest/actions/artifacts

S5. GitHub change: expired artifacts no longer listed: https://github.blog/changelog/2026-09-24-expired-github-actions-artifacts-no-longer-shown-in-ui-and-api/

S6. Flutter Android release builds and outputs: https://docs.flutter.dev/deployment/android

S7. Official upload-artifact v4 README, immutable names and missing-file errors: https://github.com/actions/upload-artifact/tree/v4

S8. Supabase CLI reference, migration list/repair/push/dump semantics (older --linked examples): https://supabase.com/docs/reference/cli/introduction

S9. Supabase CLI repository, installation and license: https://github.com/supabase/cli

S10. Supabase v3 migration guide, target and confirmation changes: https://supabase.com/docs/guides/local-development/cli/migrating-to-v3

S11. Supabase local-development CLI installation/runtime guide: https://supabase.com/docs/guides/local-development/cli/getting-started

S12. Supabase PostgreSQL connectivity, SSL, direct/session/transaction connections: https://supabase.com/docs/guides/database/connecting-to-postgres

S13. PostgreSQL connection environment variables and password warning: https://www.postgresql.org/docs/current/libpq-envars.html

S14. Official Termux gh package: https://github.com/termux/termux-packages/tree/master/packages/gh

S15. Connected private repository workflow-change metadata: https://github.com/MATI-AI-HUB/automation-king-/commit/92f1fc2644fda4caa4e5abf49abcdce756c76985

S16. Connected private repository dependency-fix commit metadata: https://github.com/MATI-AI-HUB/automation-king-/commit/e301a7f2845667aa9cb50076f0abe8ef93cb86cd

S17. Supabase API key security and public mobile clients: https://supabase.com/docs/guides/getting-started/api-keys

S18. Supabase codebase and license: https://github.com/supabase/supabase

S19. PostgreSQL read-only transaction semantics: https://www.postgresql.org/docs/current/sql-set-transaction.html

S20. GitHub CLI API pagination and explicit GET: https://cli.github.com/manual/gh_api

S21. Supabase maintainer v3 rollout announcement: https://github.com/supabase/supabase/discussions/52779

Private repository links require your existing access and may not open for other readers. Exact commit metadata, not a full file-content review, was inspected in this audit.
