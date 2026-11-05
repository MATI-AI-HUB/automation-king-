#!/usr/bin/env bash
# Existing release signing/environment stay in the original workflow. MIT license.
set -euo pipefail
ROOT="${GITHUB_WORKSPACE:-$(git rev-parse --show-toplevel)}"
APP="${1:?Usage: build-app.sh app_name}"
TARGET="$(python3 "$ROOT/scripts/android-recovery/repair.py" target "$APP")"
cd "$ROOT/mobile_monorepo/apps/$APP"
test -f "$TARGET" || { echo "Missing target: $TARGET" >&2; exit 1; }
printf 'App=%s Target=%s Commit=%s\n' "$APP" "$TARGET" "$(git rev-parse HEAD)"
flutter --version
# First recovery deliberately resolves under the pinned SDK. Review and commit locks.
# Add the marker only AFTER valid lockfiles are generated and committed.
if test -f "$ROOT/scripts/android-recovery/enforce-lockfiles"; then
  flutter pub get --enforce-lockfile
else
  flutter pub get
  echo 'RECOVERY MODE: lock resolution is not yet enforced. Do not call this reproducible.'
fi
# Avoid a second implicit pub get. Do not add a dummy main.dart or remove signing.
flutter build appbundle --release --target "$TARGET" --no-pub
