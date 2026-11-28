# TUI3 Code

A terminal client for coding agents. TUI3 Code connects to a standard T3 Code server and gives you
its threads, agents, diffs, terminals and git tools without leaving the terminal.

> **Unofficial.** TUI3 Code is an unofficial fork based on the
> [T3 Code](https://github.com/pingdotgg/t3code) source code. It is not affiliated with, endorsed
> by, or maintained by T3 Tools, Inc. Report TUI3 Code problems in this repository, not upstream.

<p align="center">
  <img src="./.github/readme/tui3/tui3-demo.gif" width="100%" alt="TUI3 Code demo: threads, a streaming reply, an approval, the diff viewer, terminal, git panel, command palette and settings" />
</p>

<p align="center"><a href="./.github/readme/tui3/tui3-demo.mp4">Watch the demo as MP4</a></p>

## How it works

TUI3 Code is only a client. The server is the stock, unmodified T3 Code server (the `t3` command
or the desktop app). Threads you start in the terminal show up in the web, desktop and phone apps,
and the other way round.

The TUI lives in [`apps/tui`](./apps/tui). It uses the same connection and state code as the
official web and mobile apps (`packages/client-runtime`) and draws with
[OpenTUI](https://github.com/anomalyco/opentui).

## Quick start

You need a running T3 Code server with at least one agent signed in (for example
`claude auth login` or `codex login`). If you don't already run the desktop app or `t3`, start one
with `npx t3@latest`.

1. Install TUI3 Code (Linux and macOS, x64 and arm64):

   ```sh
   curl -fsSL https://raw.githubusercontent.com/alimohammed1624/tui3code/main/install.sh | sh
   ```

   This puts a single `tui3` binary in `~/.local/bin`. Set `TUI3_INSTALL_DIR` to install
   elsewhere or `TUI3_VERSION` to pin a version. Run it again to upgrade.

2. Get a pairing link from the server (`npx t3@latest pair`) and connect:

   ```sh
   tui3 --pair '<pairing link>'
   ```

The server is remembered. Next time, just run `tui3`.

To use a token instead of a pairing link:

```sh
tui3 --url http://127.0.0.1:3773 --token "$(npx t3@latest auth session issue --token-only)"
```

Press `F1` (or `?` outside the composer) to see every key. See [`apps/tui/README.md`](./apps/tui/README.md)
for config locations and options.

### Building from source

With [Bun](https://bun.sh) and [Vite+](https://viteplus.dev/guide/) (`vp`):

```sh
git clone https://github.com/alimohammed1624/tui3code.git
cd tui3code
vp i
bun apps/tui/src/bin.ts --pair '<pairing link>'   # run from source
cd apps/tui && bun run build:binary                # or build a standalone dist/tui3
```

## Features

**Available now**

- Several servers at once, with connection status and automatic reconnect
- Projects and threads with live status: running, needs approval, question, error, plan, unread
- Streaming conversation with Markdown, code blocks and tables; tool calls fold into steps
- Composer with queueing, stop, `/` commands, `@` file mentions, skills and file attachments
- Approvals and agent questions
- Model, model options, access mode and Plan/Build mode
- Diffs for each turn and for the whole thread
- Terminals inside each thread, shared with the other apps
- Git: commit, push, create PR, pull, branches, and new threads in their own worktree
- Checkpoints: rewind a thread, or fork it from any turn
- Proposed plans: implement, give feedback, copy or save
- Command palette (`Ctrl+K`) with commands, thread search by title and by message, and new
  threads in any project
- Your own keys from the server's `keybindings.json`, where a terminal can send them
- Rename, delete, pin, settle, snooze, mark unread and archive threads; an archived view to
  restore them
- Add, rename, pin, archive and remove projects; add, remove and run project scripts
- Find in thread, go to file, a file browser, and project content search with a read-only viewer
- Notifications when a thread you are not looking at finishes or needs you: in the app, and on the
  desktop in terminals that support it
- Settings saved to the server: default and text models, access mode, providers (enable,
  disable, binary path), source control, worktrees, threads, projects and beta switches; this
  terminal's notification options; and the keys, with adding and removing your own
- Pull requests: list by state across projects, checks, description and diff; `#` in the
  composer mentions one
- Issues from project remotes and connected trackers: list, read with comments, mention, or start
  a thread from one
- Scheduled tasks: create, edit, run now, pause, resume and delete
- Workflows: definitions, runs, their steps, answering their questions, cancel and resume
- Usage: plan limits per provider, and spend and tokens per model by period
- Sharing and access: the MCP address for outside agents, sign-in codes, pairing links, signed-in
  clients to sign out, and issue tracker status
- Servers: add by pairing link or address and token, show, rename, disconnect, reconnect, remove

**Not planned:** features that need a graphical display, such as the browser preview, device
viewer, voice input, and image or PDF viewers.

## Screenshots

|                                                                                 |                                                                                             |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| ![Threads and chat](./.github/readme/tui3/01-sidebar-chat.png) Threads and chat | ![Streaming reply](./.github/readme/tui3/02b-streaming-reply.png) Markdown, code and tables |
| ![Approval](./.github/readme/tui3/02-approval.png) Approvals                    | ![Diff viewer](./.github/readme/tui3/03-diff.png) Diff viewer                               |
| ![Terminal](./.github/readme/tui3/04-terminal.png) Terminal                     | ![Git panel](./.github/readme/tui3/05-git.png) Git                                          |
| ![Command palette](./.github/readme/tui3/06-palette.png) Command palette        | ![Settings](./.github/readme/tui3/07-settings.png) Settings                                 |
| ![Keys](./.github/readme/tui3/08-help.png) Every key (F1)                       |                                                                                             |

## Development

Follow the upstream [development runbook](./docs/operations/00_development.md) to run a local
server. The [architecture overview](./docs/internals/01_architecture.md) explains how the server
and clients talk.

This fork tracks upstream `main`. Changes stay inside `apps/tui` where possible, so upstream
updates merge cleanly.

## License

The source code is licensed under the [MIT License](./LICENSE).

"T3 Code" and the T3 logos are trademarks of T3 Tools, Inc. This fork does not use them as its
own branding. See [TRADEMARK.md](./TRADEMARK.md).
