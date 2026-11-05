#!/usr/bin/env python3
"""Conservative repository repair. No remote writes, SQL writes, or guessed app shells.
Requires Python 3.10+. Run in a recovery Git worktree. MIT license.
"""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

APPS = ('admin_app', 'reader_app', 'reporter_app', 'studio_app', 'tv_app')
MAIN = re.compile(r'\b(?:void|Future\s*<\s*void\s*>|FutureOr\s*<\s*void\s*>)?\s*main\s*\(')

def root():
    return Path(subprocess.check_output(['git', 'rev-parse', '--show-toplevel'], text=True).strip())

def write(path, text):
    """Atomic individual-file replacement; full Git diff remains reviewable."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix='.' + path.name)
    try:
        with os.fdopen(fd, 'w') as out:
            out.write(text)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)

def source_without_comments(text):
    # Lexical convenience only, NOT a Dart parser. Analyzer/build is mandatory.
    return re.sub(r'/\*.*?\*/|//[^\n]*', '', text, flags=re.S)

def candidates(base, app):
    folder = base / 'mobile_monorepo/apps' / app
    if not (folder / 'pubspec.yaml').is_file():
        raise ValueError(f'{app}: missing pubspec.yaml; app layout differs')
    return [p.relative_to(folder).as_posix() for p in sorted((folder / 'lib').rglob('*.dart'))
            if MAIN.search(source_without_comments(p.read_text()))]

def choose(base, overrides):
    unknown = set(overrides) - set(APPS)
    if unknown:
        raise ValueError(f'Unknown apps: {sorted(unknown)}')
    result = {}
    for app in APPS:
        options = candidates(base, app)
        if app in overrides:
            path = Path(overrides[app])
            folder = (base / 'mobile_monorepo/apps' / app).resolve()
            if path.is_absolute() or not (folder / path).resolve().is_relative_to(folder):
                raise ValueError(f'{app}: target escapes app directory')
            if overrides[app] not in options:
                raise ValueError(f'{app}: explicit target has no recognized main(): {options}')
            result[app] = overrides[app]
        elif len(options) == 1:
            result[app] = options[0]
        else:
            raise ValueError(f'{app}: {len(options)} main() candidates {options}; provide --targets JSON. No files changed.')
    return result

PATTERN = re.compile(r'(?m)^(?P<i>[ \t]+)flutter pub get[ \t]*\n'
                     r'(?P=i)TARGET=[^\n]+\n'
                     r'(?P=i)if \[ ! -f "\$TARGET" \]; then TARGET="lib/main\.dart"; fi[ \t]*\n'
                     r'(?P=i)flutter build appbundle --release --target "\$TARGET"[ \t]*$')

def workflow_patch(text):
    if 'bash "$GITHUB_WORKSPACE/scripts/android-recovery/build-app.sh"' in text:
        return text
    found = list(PATTERN.finditer(text))
    if len(found) != 1:
        raise ValueError('Workflow does not match the four logged build commands exactly. Inspect it manually; refusing a broad YAML rewrite.')
    match = found[0]
    return text[:match.start()] + match['i'] + 'bash "$GITHUB_WORKSPACE/scripts/android-recovery/build-app.sh" "${{ matrix.app }}"' + text[match.end():]

BUILD = '''#!/usr/bin/env bash
# Existing release signing/environment stay in the original workflow. MIT license.
set -euo pipefail
ROOT="${GITHUB_WORKSPACE:-$(git rev-parse --show-toplevel)}"
APP="${1:?Usage: build-app.sh app_name}"
TARGET="$(python3 "$ROOT/scripts/android-recovery/repair.py" target "$APP")"
cd "$ROOT/mobile_monorepo/apps/$APP"
test -f "$TARGET" || { echo "Missing target: $TARGET" >&2; exit 1; }
printf 'App=%s Target=%s Commit=%s\\n' "$APP" "$TARGET" "$(git rev-parse HEAD)"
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
'''

def plugin_patch(settings, app):
    """Only add a missing Kotlin plugin on a verified AGP8 / Kotlin2.0-2.1 DSL.
    AGP9 is deliberately rejected: selecting its compatibility strategy needs review.
    """
    def version(name):
        matches = re.findall(r'id\(\s*"' + re.escape(name) + r'"\s*\)\s+version\s+"([0-9]+\.[0-9]+(?:\.[0-9]+)?)"', settings)
        if len(matches) != 1:
            raise ValueError(f'Cannot verify single literal plugin version for {name}')
        return tuple(map(int, matches[0].split('.')))
    agp = version('com.android.application')
    kgp = version('org.jetbrains.kotlin.android')
    if agp[0] != 8 or not ((2, 0) <= kgp[:2] <= (2, 1)):
        raise ValueError(f'Review required: AGP={agp}, KGP={kgp}. No automatic AGP9 migration or downgrade.')
    blocks = list(re.finditer(r'(?m)^plugins\s*\{', app))
    if len(blocks) != 1:
        raise ValueError('Expected one top-level plugins block')
    start = blocks[0].end()
    end = app.find('}', start)
    if end == -1 or '{' in app[start:end]:
        raise ValueError('Complex plugins DSL; manual review required')
    block = app[start:end]
    if re.search(r'id\("(?:kotlin-android|org\.jetbrains\.kotlin\.android)"\)|kotlin\("android"\)', block):
        raise ValueError('Kotlin Android plugin already present; missing plugin is not established. Inspect scope/version/plugin errors.')
    if 'apply false' in block or 'alias(' in block:
        raise ValueError('Indirect or disabled plugin application; manual review required')
    return app[:start] + '\n    id("org.jetbrains.kotlin.android")' + app[start:]

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='cmd', required=True)
    sub.add_parser('inspect')
    ep = sub.add_parser('entrypoints')
    ep.add_argument('--targets', type=Path, help='JSON object app_name: lib/actual_main.dart')
    ep.add_argument('--apply', action='store_true')
    target = sub.add_parser('target')
    target.add_argument('app', choices=APPS)
    kp = sub.add_parser('kotlin-plugin')
    kp.add_argument('app', choices=APPS)
    kp.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    base = root()
    if args.cmd == 'inspect':
        for app in APPS:
            print(f'\n{app}: main() candidates = {candidates(base, app)}')
            android = base / 'mobile_monorepo/apps' / app / 'android'
            for relative in ('settings.gradle.kts', 'settings.gradle', 'gradle/wrapper/gradle-wrapper.properties', 'gradle.properties', 'app/build.gradle.kts', 'app/build.gradle'):
                file = android / relative
                if file.is_file():
                    for n, line in enumerate(file.read_text().splitlines(), 1):
                        # Only disclose configuration identifiers, not arbitrary source/secrets.
                        if re.search(r'com.android.application|org.jetbrains.kotlin.android|kotlin-android|compilerOptions|jvmTarget|distributionUrl|android.builtInKotlin|android.newDsl', line):
                            if re.search(r'password|token|secret|credential', line, re.I):
                                line = '[redacted]'
                            print(f'  {relative}:{n}: {line.strip()}')
        return
    if args.cmd == 'target':
        manifest = json.loads((base / 'scripts/android-recovery/entrypoints.json').read_text())
        value = manifest[args.app]
        folder = (base / 'mobile_monorepo/apps' / args.app).resolve()
        if Path(value).is_absolute() or not (folder / value).resolve().is_relative_to(folder):
            raise ValueError('Unsafe manifest target')
        print(value)
        return
    if args.cmd == 'kotlin-plugin':
        android = base / 'mobile_monorepo/apps' / args.app / 'android'
        dest = android / 'app/build.gradle.kts'
        revised = plugin_patch((android / 'settings.gradle.kts').read_text(), dest.read_text())
        print(f'Validated missing KGP application in {dest.relative_to(base)}')
        if args.apply:
            write(dest, revised)
        else:
            print('Dry run. Use --apply to add the missing plugin only.')
        return
    overrides = json.loads(args.targets.read_text()) if args.targets else {}
    selected = choose(base, overrides)
    workflow = base / '.github/workflows/android-release.yml'
    revised = workflow_patch(workflow.read_text())
    print(json.dumps(selected, indent=2))
    if not args.apply:
        print('Dry run passed. Use --apply after checking app identities/flavors.')
        return
    dest = base / 'scripts/android-recovery'
    if (dest / 'repair.py').resolve() != Path(__file__).resolve():
        write(dest / 'repair.py', Path(__file__).read_text())
    write(dest / 'entrypoints.json', json.dumps(selected, indent=2) + '\n')
    write(dest / 'build-app.sh', BUILD)
    write(workflow, revised)
    print('Entrypoints/workflow patched. Signing and dependency constraints not changed. Review git diff.')

if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, OSError, subprocess.CalledProcessError) as exc:
        print(f'STOP: {exc}', file=sys.stderr)
        sys.exit(2)
