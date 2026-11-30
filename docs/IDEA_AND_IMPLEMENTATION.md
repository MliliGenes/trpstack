# My Idea and How TrpStack Implements It

**My idea was to describe a development stack once and turn it into a usable Docker Compose project.** I wanted a versioned `stack.yaml` to be the source of truth for apps, runtimes, databases, ports, packages, and dependencies, with both a command-line interface and a terminal UI for working with it. This project was fully vibe-coded, but the goal was still to make its output predictable, inspectable, and safe to regenerate.

## The idea in practice

TrpStack is a generator, not a container manager. It reads `stack.yaml`, validates the requested stack, and generates project files such as app skeletons, Dockerfiles, Compose configuration, a Makefile, and `.env.example`. You review or edit those files, then run Docker Compose yourself when you want to start the services.

The core flow is:

```text
stack.yaml → parse and validate → normalized stack model → generate a plan → safely write files
```

The spec stays authoritative. TrpStack does not silently start containers, resolve floating package versions, put database secrets into the spec, or delete stale generated files on reruns.

## How it is implemented

### One owner for stack behavior

The CLI and the TUI share TypeScript business logic running on Bun. TypeScript owns YAML parsing and comment-aware edits, validation, defaults, the normalized intermediate representation, preview planning, generation, and file writes. Generators consume the normalized representation rather than interpreting raw YAML independently.

The Rust TUI, built with Ratatui and Crossterm, owns terminal input and rendering. It sends typed requests to the CLI's TypeScript bridge over a versioned JSON Lines protocol. That division keeps terminal behavior in Rust without duplicating stack rules in two languages.

### Two ways to use it

- **CLI:** `init`, `add app`, `add db`, `generate`, and `doctor` support terminal and headless workflows, including JSON output for automation.
- **TUI:** screens cover project settings, apps, databases, dependencies, preview, generation, and host checks. Edits remain drafts until validated and saved; generation requires a saved spec and explicit confirmation.

### Generated project contents

Based on the selected app kinds and runtimes, TrpStack emits app starters and runtime-specific Dockerfiles for Node, Bun, or Deno. It can also generate Compose services for Postgres, Redis, and MongoDB, development overrides, health checks, a Makefile with common targets, and an example environment file. Exact package versions and a compatibility matrix make generated manifests reproducible.

### Safe previews and writes

Before writing, TrpStack builds a plan of output paths and their changes. A manifest tracks generated files. Existing untracked files are never overwritten, even with `--force`; modified files that TrpStack owns require explicit force. Saving `stack.yaml` checks for external edits so a concurrent change is not silently lost. An unchanged rerun should write nothing.

## How the idea is verified

The implementation is organized as paired build and verification tickets. Fast checks cover formatting, linting, type checking, and Bun and Rust tests. Integration tests exercise generated Compose projects and terminal sessions, including health checks, HTTP responses, and cleanup. Documentation examples and the recorded TUI walkthrough are also checked so the demo instructions stay grounded in the actual project.

## Try the demo

The [README quickstart](../README.md) shows how to generate and run a sample stack. The [minimal example](examples/minimal/stack.yaml) and [full-stack example](examples/full-stack/stack.yaml) can be copied into a working directory. The [TUI walkthrough](tui-walkthrough.md) shows the preview-first editing flow.

To start the generated services locally, copy `.env.example` to `.env`, review its local-development values, and run `docker compose up --build -d` from the generated project. TrpStack creates the files; Docker Compose runs them.
