# TrpStack

TrpStack turns one versioned `stack.yaml` into a Docker Compose project. The
TypeScript/Bun CLI and the Rust terminal UI share a bridge: YAML parsing,
validation, previews and writes stay in TypeScript. TrpStack generates files;
it does **not** start containers.

## Try it from this checkout

Requirements: Bun 1.2.22, Rust 1.91.1, and (for generated services) Docker
Compose v2. To build both executables and run the fast checks:

```sh
bun install --frozen-lockfile
make build
make check
```

The CLI is `dist/trpstack`; the companion UI is `target/debug/trpstack-tui`.
Add `dist/` to `PATH` to use the commands below. In an interactive terminal,
`trpstack` opens the UI; without a terminal it prints help. `trpstack tui`
explicitly opens the companion UI.

```sh
export PATH="$PWD/dist:$PATH"
mkdir hello-stack
cd hello-stack
trpstack init hello
trpstack add app api --kind hono --runtime bun --port 3000 --package zod@3.23.8
trpstack add db db --engine postgres --version 16
trpstack doctor
trpstack generate
```

`init` refuses to overwrite an existing `stack.yaml`. Each `add` validates and
saves the spec before generating files. `doctor` is read-only. To run the
generated project yourself, copy `.env.example` to `.env`, replace its local
development credentials as appropriate, and use the generated Makefile or
Docker Compose directly:

```sh
cp .env.example .env
docker compose up --build -d
docker compose ps
docker compose down
```

The generated `Makefile` includes `up`, `down`, build/log/status and per-service
targets. `down` preserves named database volumes; remove them explicitly with
`docker compose down --volumes` only when you intend to delete the data.

## The spec and generated files

`stack.yaml` is the source of truth. See the [minimal example](docs/examples/minimal/stack.yaml)
and [full-stack example](docs/examples/full-stack/stack.yaml). Names must be
unique, ports cannot collide, dependencies must exist and be acyclic, and
package versions are exact pins. `trpstack doctor --json` and other CLI
commands accept `--json` for automation.

`trpstack generate` previews the same writer plan it applies. Existing
untracked files are never overwritten, even with `--force`; modified
generator-owned files require explicit force. Stale generated files are not
removed in v1. The TUI's Preview screen is read-only. Generate requires a
confirmation, and forcing owned-file changes requires a separate confirmation.

The TUI requires the CLI companion beside it (as in the release packages) or
available as `trpstack` on `PATH`. Source builds keep the two executables
separate. See the [recorded TUI walkthrough](docs/tui-walkthrough.md) and
[release notes](docs/RELEASE_NOTES.md).

## Tests and release packages

```sh
make check  # format, lint, typecheck and fast tests
make e2e    # Docker and PTY integration tests
```

Linux GNU and macOS binary pairs for x64/arm64 are packaged under `release/`.
The release workflow uploads npm tarballs but does not publish them. Build and
installation details are in [release/README.md](release/README.md).
