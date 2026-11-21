# Release notes

## 0.1.0 — v1 implementation

This release provides a compiled Bun CLI and a separate Ratatui/Crossterm TUI.
The two binaries communicate through the private JSON Lines bridge protocol v1.

### Included

- Strict `stack.yaml` v1 loading, validation, comment-aware edits and external
  change protection.
- Node, Bun and Deno app runtimes; Vite React, Next, Hono, Express, Fastify,
  Nest and bare app presets, subject to the compatibility matrix.
- Postgres, Redis and MongoDB Compose output, health checks, volumes,
  development overrides and generated Makefile targets.
- Safe plan/apply behavior with a manifest, bounded diffs, owned-file force,
  and unconditional protection for untracked files.
- Headless CLI commands and a keyboard-first TUI for editing, preview, apply
  confirmation and doctor checks.
- Release packaging for Linux GNU and macOS on x64 and arm64. The release
  workflow builds and uploads tarballs; publishing remains a release-owner step.

### Known limitations

- Windows and Linux musl binaries are not provided.
- The CLI and TUI are separate executables and must be installed as a matched
  pair. The TUI requires a compatible `trpstack bridge --protocol 1` companion.
- TrpStack writes generated files but does not start containers or remove stale
  generated outputs. Run Docker Compose or generated Make targets yourself.
- `--force` can replace only modified files owned by the TrpStack manifest;
  untracked paths are never overwritten.
- The TUI is intended for terminals at least 80 columns by 24 rows. Use the CLI
  for headless or smaller-terminal environments.
