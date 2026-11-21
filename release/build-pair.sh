#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET="${1:-}"
CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$ROOT/target}"
export CARGO_TARGET_DIR

case "$TARGET" in
	linux-x64)
		RUST_TARGET="x86_64-unknown-linux-gnu"
		BUN_TARGET="bun-linux-x64"
		TEMPLATE="linux-x64"
		;;
	linux-arm64)
		RUST_TARGET="aarch64-unknown-linux-gnu"
		BUN_TARGET="bun-linux-arm64"
		TEMPLATE="linux-arm64"
		;;
	darwin-x64)
		RUST_TARGET="x86_64-apple-darwin"
		BUN_TARGET="bun-darwin-x64"
		TEMPLATE="darwin-x64"
		;;
	darwin-arm64)
		RUST_TARGET="aarch64-apple-darwin"
		BUN_TARGET="bun-darwin-arm64"
		TEMPLATE="darwin-arm64"
		;;
	*)
		printf 'Usage: %s {linux-x64|linux-arm64|darwin-x64|darwin-arm64}\n' "$0" >&2
		exit 2
		;;
esac

for tool in bun cargo rustup; do
	if ! command -v "$tool" >/dev/null 2>&1; then
		printf 'Missing required build tool: %s\n' "$tool" >&2
		exit 1
	fi
done

PACKAGE="trpstack-platform-${TARGET}"
DIST="$ROOT/release/dist"
OUTPUT="$DIST/$PACKAGE"
if [[ -e "$OUTPUT" ]]; then
	printf 'Refusing to replace existing output: %s\nRemove that generated package directory and retry.\n' "$OUTPUT" >&2
	exit 1
fi
mkdir -p "$DIST"
STAGE="$(mktemp -d "$DIST/.${PACKAGE}.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/bin"

rustup target add "$RUST_TARGET"
(
	cd "$ROOT"
	cargo build --locked --release --target "$RUST_TARGET" -p trpstack-tui
	bun build --compile --target "$BUN_TARGET" ./src/cli/index.ts --outfile "$STAGE/bin/trpstack"
)
cp "$CARGO_TARGET_DIR/$RUST_TARGET/release/trpstack-tui" "$STAGE/bin/trpstack-tui"
cp "$ROOT/release/npm/platforms/$TEMPLATE/package.json" "$STAGE/package.json"
chmod 755 "$STAGE/bin/trpstack" "$STAGE/bin/trpstack-tui"
mv "$STAGE" "$OUTPUT"
trap - EXIT
printf 'Built matched CLI/TUI package: %s\n' "$OUTPUT"
