# Agent instructions for TrpStack

Read `PLAN.md` and `design.json` before changing code. `PLAN.md` defines the v1 scope, decisions, protocol, acceptance gates and task order. This file applies to the entire repository, including `tui/` and generated templates.

## Work discipline

1. Pick exactly one `Bxx` implementation ticket or one `Txx` verification ticket. Update its status to `DOING`; change it to `DONE` only after its paired test passes. Do not start a dependent ticket while its prerequisite test is failing.
2. Keep build and test work in separate changes. A `Bxx` ticket changes production code and may compile or probe it; a `Txx` ticket adds tests/fixtures/CI and runs the prescribed gate. When the test exposes a bug, return to the paired build ticket, fix it, and rerun the test.
3. Keep each change scoped to the ticket's area in `PLAN.md`. Public interface changes must be recorded in its Decision Log. Do not combine unrelated tickets.
4. Record any dependency, template version, spec v1, IR or protocol change in the `PLAN.md` Decision Log with date, reason and compatibility impact. Existing rules remain binding until the plan changes.
5. Do not guess when a missing decision changes a public contract or would delete/overwrite user data. Record the choice and its rationale, or ask the owner when there is no safe deterministic option.
6. Run `make check` for each completed pair; run `make e2e` when a ticket touches generated boot behavior, packaging, bridge integration or PTY interaction. Document environmental skips explicitly; CI still must pass.

## Ownership boundaries

- TypeScript on Bun is the sole owner of `stack.yaml` parsing, comment-aware edits, validation, normalized IR, template rendering, preview planning, file writes, CLI commands and the bridge. Keep reusable logic in `src/core/` and pure generators; side effects belong in `src/writer/` and boundary modules.
- Rust with Ratatui and Crossterm owns terminal state, rendering and keyboard input. TUI screen code dispatches typed actions, then calls the bridge. It may not parse YAML, derive Compose settings, duplicate validation or write generated output.
- The bridge uses JSON Lines protocol v1 on stdin/stdout. Never log to stdout. Validate each message, echo request IDs, enforce line bounds and communicate errors with stable codes. A typed protocol change needs TS/Rust contract fixtures and an explicit version decision.
- `stack.yaml` stays authoritative. TUI changes remain drafts until the TS bridge validates and saves them. Never apply an unsaved draft. Check the file hash before saving to protect external changes.
- Generators read only normalized IR, never raw YAML or terminal state. All output paths must be rooted inside the generated project; reject traversal and collisions.
- A plan and an apply must use the same writer rules. Untracked files are untouchable even with `--force`; owned modified files require explicit force. Do not remove stale generated files in v1.

## Tests and fixtures

- Follow each build ticket with its separate matching test ticket. Assert behavior observable at the boundary, not just internal helper calls.
- Generate golden trees using the project regeneration script; never hand edit expected generated output. Review every changed golden diff.
- Test YAML comments and ordering, no-op byte identity, external edit conflicts, safe reruns, invalid spec errors, TUI small-terminal rendering and bridge failures where applicable.
- Verify Docker output using `docker compose config` and clean isolated end-to-end runs. Clean up containers and volumes created by a test even if it fails.
- Keep snapshots small and intentional. Do not update snapshots to hide a failing invariant.

## UI implementation

- Treat `design.json` as the source for colors, spacing, sizing, states and key hints. If a UI task changes those contracts, change `design.json` first and record the decision.
- Keep layout responsive at 80x24. Show the small-terminal fallback below its declared minimum. Honor `NO_COLOR` and basic monochrome terminals.
- Global keys apply only when an input is not actively capturing them. Confirm destructive actions and quitting with an unsaved draft. Display errors next to the affected field and in the status line.

## Completion report

Report the ticket pair, files changed, decision entries, commands run, result, and any concrete remaining limitation. Update paired statuses in `PLAN.md`; do not call a task done based only on compilation.
