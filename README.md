# TUI3 Code

A terminal client for coding agents. TUI3 Code connects to a standard T3 Code server and gives you
its threads, agents, diffs, terminals and git tools without leaving the terminal.

> **Unofficial.** TUI3 Code is an unofficial fork based on the
> [T3 Code](https://github.com/pingdotgg/t3code) source code. It is not affiliated with, endorsed
> by, or maintained by T3 Tools, Inc. Report TUI3 Code problems in this repository, not upstream.

## How it works

TUI3 Code is only a client. The server is the stock, unmodified T3 Code server (the `t3` command
or the desktop app). Threads you start in the terminal show up in the web, desktop and phone apps,
and the other way round.

The TUI lives in [`apps/tui`](./apps/tui). It uses the same connection and state code as the
official web and mobile apps (`packages/client-runtime`) and draws with
[OpenTUI](https://github.com/anomalyco/opentui).

## Quick start

You need [Bun](https://bun.sh), [Vite+](https://viteplus.dev/guide/) (`vp`), and a running T3 Code
server with at least one agent signed in (for example `claude auth login` or `codex login`).

1. Start a server, if you don't already run the desktop app or `t3`:

   ```sh
   npx t3@latest
   ```

2. Get a pairing link from the server:

   ```sh
   npx t3@latest pair
   ```

3. Clone this repository, install, and connect:

   ```sh
   git clone https://github.com/alimohammed1624/tui3code.git
   cd tui3code
   vp i
   bun apps/tui/src/bin.ts --pair '<pairing link>'
   ```

The server is remembered. Next time, run `bun apps/tui/src/bin.ts` (or `vp run dev:tui`).

To use a token instead of a pairing link:

```sh
bun apps/tui/src/bin.ts --url http://127.0.0.1:3773 --token "$(npx t3@latest auth session issue --token-only)"
```

Press `F1` (or `?` outside the composer) to see every key. See [`apps/tui/README.md`](./apps/tui/README.md)
for config locations and options.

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

**Planned**

- Settings, pull request and issue views, scheduled tasks, workflows, usage and MCP status

**Not planned:** features that need a graphical display, such as the browser preview, device
viewer, voice input, and image or PDF viewers.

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
