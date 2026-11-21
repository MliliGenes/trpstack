#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIST="$ROOT/release/dist"
mkdir -p "$DIST"

for target in linux-x64 linux-arm64 darwin-x64 darwin-arm64; do
	package="$DIST/trpstack-platform-$target"
	for binary in trpstack trpstack-tui; do
		if [[ ! -x "$package/bin/$binary" ]]; then
			printf 'Missing %s; build all four pairs before packaging.\n' "$package/bin/$binary" >&2
			exit 1
		fi
	done
	npm pack "$package" --pack-destination "$DIST"
done

npm pack "$ROOT/release/npm" --pack-destination "$DIST"
