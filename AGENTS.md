# TUI3 Code

TUI3 Code (`tui3`) is a terminal client for T3 Code servers. It is only a client: the server is the
stock T3 Code server (`t3` or the desktop app), which lives upstream and is not in this repository.

This repository started from the [T3 Code](https://github.com/pingdotgg/t3code) source code and
keeps only what the terminal client needs.

## Where code lives

- `apps/tui` - the client. OpenTUI + React, run and compiled with Bun. Entry: `src/bin.ts`.
- `packages/client-runtime` - connection, auth, RPC and state shared with upstream's clients.
- `packages/contracts` - Effect/Schema wire contracts. They must match the server version users run.
- `packages/shared` - shared runtime utilities (subpath exports, no barrel).
- `packages/provider-*`, `source-control-*`, `secret-provider-*`, `issue-tracker-linear`,
  `effect-acp` - pulled in by `client-runtime` for provider, forge and tracker definitions.
- `oxlint-plugin-t3code` - lint rules referenced by `vite.config.ts` and by disable comments.

## Working here

- Install: `vp i`. Run from source: `bun apps/tui/src/bin.ts --pair '<pairing link>'` (or `vp run dev`).
- Typecheck: `vp run --filter @t3tools/tui typecheck` (and the package you touched).
- Tests: `vp test run <files>` from the owning package. Do not run the whole suite unless asked.
- Lint/format: `vp lint <paths>`, `vp fmt`. The pre-commit hook runs both on staged files.
- Binary: `vp run build:binary` (writes `apps/tui/dist/tui3`). Releases are built by
  `.github/workflows/tui3-release.yml` when a `tui3-v*` tag is pushed.

## Verifying changes

Run the client against a real server, not just tests. Start a private server with its own data
directory and port (for example `npx t3@latest` with `--base-dir` pointed at a scratch folder), pair
with `t3 pair`, and drive `tui3` in a pty (for example a private tmux socket). Never point a test
server at the user's real T3 data (`~/.t3/userdata`), and only stop processes you started.

## Taste

- Keep changes inside `apps/tui` where possible; shared packages mirror upstream's wire contracts.
- Inferred types over annotations. Avoid `any`.
- Default to no comment; write one only for a constraint the code can't show.
- React effects only synchronize with external systems; derive in render and act in handlers.
- No continuously repainting animations.

## Branding

"T3 Code" and the T3 logos are trademarks of T3 Tools, Inc. Do not use them as this project's
branding. See [TRADEMARK.md](TRADEMARK.md).
