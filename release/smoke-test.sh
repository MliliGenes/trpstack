#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIST="$ROOT/release/dist"
VERSION="$(node -p 'require(process.argv[1]).version' "$ROOT/release/npm/package.json")"
PLATFORM="$(node -p '`${process.platform}-${process.arch}`')"
LAUNCHER_TARBALL="$DIST/trpstack-${VERSION}.tgz"
PLATFORM_TARBALL="$DIST/trpstack-platform-${PLATFORM}-${VERSION}.tgz"

for file in "$LAUNCHER_TARBALL" "$PLATFORM_TARBALL"; do
	if [[ ! -f "$file" ]]; then
		printf 'Missing package tarball: %s\nRun release/pack.sh first.\n' "$file" >&2
		exit 1
	fi
done

TEMP="$(mktemp -d "${TMPDIR:-/tmp}/trpstack-npm-smoke.XXXXXX")"
trap 'rm -rf "$TEMP"' EXIT

INSTALL="$TEMP/fresh-install"
npm install --prefix "$INSTALL" --ignore-scripts --omit=optional --no-audit --no-fund \
	"$LAUNCHER_TARBALL" "$PLATFORM_TARBALL" >/dev/null
LAUNCHER="$INSTALL/node_modules/.bin/trpstack"
HELP="$($LAUNCHER --help)"
if [[ "$HELP" != *"Usage:"* ]]; then
	printf 'Fresh npm install did not launch the native CLI.\n' >&2
	exit 1
fi

set +e
"$LAUNCHER" bridge --protocol 2 >"$TEMP/protocol.stdout" 2>"$TEMP/protocol.stderr"
PROTOCOL_STATUS=$?
set -e
if [[ "$PROTOCOL_STATUS" -ne 2 ]] \
	|| ! grep -q 'Unsupported bridge invocation' "$TEMP/protocol.stderr" \
	|| ! grep -q 'Expected: trpstack bridge --protocol 1' "$TEMP/protocol.stderr" \
	|| [[ -s "$TEMP/protocol.stdout" ]]; then
	cat "$TEMP/protocol.stderr" >&2
	printf 'Mismatched bridge protocol diagnostic was not actionable.\n' >&2
	exit 1
fi

MISSING="$TEMP/missing-companion"
npm install --prefix "$MISSING" --ignore-scripts --omit=optional --no-audit --no-fund \
	"$LAUNCHER_TARBALL" >/dev/null
set +e
"$MISSING/node_modules/.bin/trpstack" --help >"$TEMP/missing.stdout" 2>"$TEMP/missing.stderr"
MISSING_STATUS=$?
set -e
if [[ "$MISSING_STATUS" -ne 127 ]] \
	|| ! grep -q 'optional trpstack-platform-' "$TEMP/missing.stderr" \
	|| ! grep -q 'Reinstall trpstack with optional dependencies enabled' "$TEMP/missing.stderr"; then
	cat "$TEMP/missing.stderr" >&2
	printf 'Missing native companion diagnostic was not actionable.\n' >&2
	exit 1
fi

python3 "$ROOT/tests/release-pty-smoke.py" "$LAUNCHER" "$TEMP"
printf 'Npm fresh-install, TUI PTY, missing companion, and protocol checks passed for %s.\n' "$PLATFORM"
