.PHONY: build build-cli build-tui check check-ts check-rust e2e

build: build-cli build-tui

build-cli:
	mkdir -p dist
	bun run build

build-tui:
	cargo build --workspace --locked

check: check-ts check-rust

check-ts: build-cli
	bun run lint
	bun run typecheck
	bun test tests/*.test.ts tests/generators

check-rust: build-tui
	cargo fmt --all -- --check
	cargo clippy --workspace --all-targets --locked -- -D warnings
	cargo test --workspace --locked

e2e: build
	bun test tests/e2e
