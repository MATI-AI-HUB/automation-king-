#!/usr/bin/env bash
# build-5-apks.sh — builds all 5 Flutter debug APKs (admin, reader, reporter, studio, tv) in GitHub Actions.
# Uses the existing "Build Debug APKs" workflow (build-debug-apks.yml); the repo is public so Actions minutes are free.
set -euo pipefail
REPO="MATI-AI-HUB/automation-king-"
REF="${1:-main}"
OUT="$HOME/apks-$(date +%Y%m%d-%H%M)"

gh auth switch -u MATI-AI-HUB >/dev/null 2>&1 || true

echo "== trigger on $REPO@$REF =="
gh workflow run build-debug-apks.yml --repo "$REPO" --ref "$REF"
sleep 12
RUN_ID=$(gh run list --repo "$REPO" --workflow build-debug-apks.yml --branch "$REF" --limit 1 --json databaseId -q '.[0].databaseId')
echo "run id: $RUN_ID  (https://github.com/$REPO/actions/runs/$RUN_ID)"

echo "== waiting (last build took ~18 min) =="
gh run watch "$RUN_ID" --repo "$REPO" --exit-status --interval 30 || {
  echo "BUILD FAILED — last 80 log lines of failed steps:"; gh run view "$RUN_ID" --repo "$REPO" --log-failed | tail -80; exit 1; }

mkdir -p "$OUT"
gh run download "$RUN_ID" --repo "$REPO" --dir "$OUT"
echo "== APKs =="; find "$OUT" -name '*.apk' -exec ls -lh {} \;
echo "Install: termux-setup-storage once, then: cp -r $OUT ~/storage/downloads/"
