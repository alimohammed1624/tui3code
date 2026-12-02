<p align="center">
  <picture>
    <source srcset="./.github/readme/tui3/wordmark-dark.svg" media="(prefers-color-scheme: dark)">
    <source srcset="./.github/readme/tui3/wordmark-light.svg" media="(prefers-color-scheme: light)">
    <img src="./.github/readme/tui3/wordmark-light.svg" alt="TUI3 Code" width="380">
  </picture>
</p>

<p align="center">A terminal client for coding agents. Your T3 Code threads, agents, diffs, terminals and git, without leaving the terminal.</p>

<p align="center">
  <a href="https://github.com/alimohammed1624/tui3code/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/alimohammed1624/tui3code?style=flat-square&display_name=release"></a>
  <img alt="Platform: Linux and macOS" src="https://img.shields.io/badge/platform-Linux%20%7C%20macOS-informational?style=flat-square">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-3178c6?style=flat-square&logo=typescript&logoColor=white">
  <img alt="Runs on Bun" src="https://img.shields.io/badge/runs%20on-Bun-f472b6?style=flat-square">
  <img alt="Drawn with OpenTUI" src="https://img.shields.io/badge/drawn%20with-OpenTUI-178a6b?style=flat-square">
  <a href="./LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue?style=flat-square"></a>
</p>

<p align="center">
  <a href="#install"><strong>Install</strong></a> ·
  <a href="#connect">Connect</a> ·
  <a href="#features">Features</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="./apps/tui/README.md">Client docs</a> ·
  <a href="https://github.com/alimohammed1624/tui3code/releases">Releases</a>
</p>

<p align="center">
  <img src="./.github/readme/tui3/tui3-demo.gif" width="100%" alt="TUI3 Code demo: threads, a streaming reply, an approval, the diff viewer, terminal, git panel, command palette and settings" />
</p>

> [!NOTE]
> **Unofficial.** TUI3 Code is an unofficial project based on the
> [T3 Code](https://github.com/pingdotgg/t3code) source code. It is not affiliated with, endorsed
> by, or maintained by T3 Tools, Inc. Report TUI3 Code problems in this repository, not upstream.

## What it is

TUI3 Code connects to a standard T3 Code server and gives you its threads, agents, diffs, terminals
and git tools without leaving the terminal.

- **Only a client.** The server is the stock, unmodified T3 Code server (the `t3` command or the
  desktop app).
- **One set of threads.** Threads you start in the terminal show up in the web, desktop and phone
  apps, and the other way round.
- **Same core as the official apps.** It uses the same connection and state code as the official
  web and mobile apps (`packages/client-runtime`) and draws with
  [OpenTUI](https://github.com/anomalyco/opentui).
- **A single binary.** The installer puts one standalone `tui3` binary on your machine, and it
  updates itself.

## Install

You need a running T3 Code server with at least one agent signed in (for example
`claude auth login` or `codex login`). If you don't already run the desktop app or `t3`, start one
with `npx t3@latest`.

```sh
curl -fsSL https://raw.githubusercontent.com/alimohammed1624/tui3code/main/install.sh | sh
```

This puts a single `tui3` binary in `~/.local/bin`.

| Platform | Status |
| --- | --- |
| Linux x64 and arm64 (glibc) | Prebuilt |
| macOS x64 and arm64 | Prebuilt |
| musl-based Linux (e.g. Alpine), other systems | [Build from source](#building-from-source) |

<details>
<summary><strong>Installer options and updates</strong></summary>

<br>

| Variable | Effect |
| --- | --- |
| `TUI3_INSTALL_DIR=DIR` | Install somewhere other than `~/.local/bin` |
| `TUI3_VERSION=X.Y.Z` | Install a specific version instead of the latest release |
| `TUI3_NO_UPDATE=1` | `tui3` updates itself on startup when a new release is out; this keeps you on your version |

The installer checks the download against the release's `checksums.txt`. Running it again
upgrades an existing install.

</details>

### Building from source

With [Bun](https://bun.sh) and [Vite+](https://viteplus.dev/guide/) (`vp`):

```sh
git clone https://github.com/alimohammed1624/tui3code.git
cd tui3code
vp i
bun apps/tui/src/bin.ts --pair '<pairing link>'   # run from source
cd apps/tui && bun run build:binary                # or build a standalone dist/tui3
```

## Connect

Get a pairing link from the server (`npx t3@latest pair`) and connect:

```sh
tui3 --pair '<pairing link>'
```

The server is remembered. Next time, just run `tui3`.

To use a token instead of a pairing link:

```sh
tui3 --url http://127.0.0.1:3773 --token "$(npx t3@latest auth session issue --token-only)"
```

### Keys

Press <kbd>F1</kbd> (or <kbd>?</kbd> outside the composer) to see every key. A few to start with:

| Keys | Action |
| --- | --- |
| <kbd>F1</kbd> | Every key |
| <kbd>Ctrl</kbd>+<kbd>K</kbd> | Command palette |
| <kbd>F2</kbd> | Settings |
| <kbd>Ctrl</kbd>+<kbd>P</kbd> | Go to file |
| <kbd>Ctrl</kbd>+<kbd>F</kbd> | Find in thread |
| <kbd>Alt</kbd>+<kbd>B</kbd> / <kbd>Alt</kbd>+<kbd>S</kbd> | Browse files / search project contents |
| <kbd>Alt</kbd>+<kbd>R</kbd> / <kbd>Alt</kbd>+<kbd>I</kbd> | Pull requests / issues |
| <kbd>Alt</kbd>+<kbd>U</kbd> | Usage |

See [`apps/tui/README.md`](./apps/tui/README.md) for config locations and options.

## Features

| Area | Available now |
| --- | --- |
| **Servers** | Several servers at once, with connection status and automatic reconnect. Add by pairing link or address and token, show, rename, disconnect, reconnect, remove |
| **Threads** | Projects and threads with live status: running, needs approval, question, error, plan, unread. Rename, delete, pin, settle, snooze, mark unread and archive threads; an archived view to restore them |
| **Chat** | Streaming conversation with Markdown, code blocks and tables; tool calls fold into steps. Approvals and agent questions |
| **Composer** | Queueing, stop, `/` commands, `@` file mentions, skills and file attachments. Model, model options, access mode and Plan/Build mode |
| **Plans and checkpoints** | Proposed plans: implement, give feedback, copy or save. Checkpoints: rewind a thread, or fork it from any turn |
| **Code** | Diffs for each turn and for the whole thread. Terminals inside each thread, shared with the other apps. Find in thread, go to file, a file browser, and project content search with a read-only viewer |
| **Git** | Commit, push, create PR, pull, branches, and new threads in their own worktree |
| **Pull requests and issues** | Pull requests: list by state across projects, checks, description and diff; `#` in the composer mentions one. Issues from project remotes and connected trackers: list, read with comments, mention, or start a thread from one |
| **Projects** | Add, rename, pin, archive and remove projects; add, remove and run project scripts |
| **Command palette** | <kbd>Ctrl</kbd>+<kbd>K</kbd>, with commands, thread search by title and by message, and new threads in any project. Your own keys from the server's `keybindings.json`, where a terminal can send them |
| **Notifications** | When a thread you are not looking at finishes or needs you: in the app, and on the desktop in terminals that support it |
| **Automation** | Scheduled tasks: create, edit, run now, pause, resume and delete. Workflows: definitions, runs, their steps, answering their questions, cancel and resume |
| **Settings** | Saved to the server: default and text models, access mode, providers (enable, disable, binary path), source control, worktrees, threads, projects and beta switches; this terminal's notification options; and the keys, with adding and removing your own |
| **Usage, sharing and access** | Plan limits per provider, and spend and tokens per model by period. The MCP address for outside agents, sign-in codes, pairing links, signed-in clients to sign out, and issue tracker status |

**Not planned:** features that need a graphical display, such as the browser preview, device
viewer, voice input, and image or PDF viewers.

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="./.github/readme/tui3/01-sidebar-chat.png" width="100%" alt="Threads and chat"><p align="center"><sub><b>Threads and chat</b></sub></p></td>
    <td width="50%"><img src="./.github/readme/tui3/02b-streaming-reply.png" width="100%" alt="Markdown, code and tables"><p align="center"><sub><b>Markdown, code and tables</b></sub></p></td>
  </tr>
  <tr>
    <td width="50%"><img src="./.github/readme/tui3/02-approval.png" width="100%" alt="Approvals"><p align="center"><sub><b>Approvals</b></sub></p></td>
    <td width="50%"><img src="./.github/readme/tui3/03-diff.png" width="100%" alt="Diff viewer"><p align="center"><sub><b>Diff viewer</b></sub></p></td>
  </tr>
  <tr>
    <td width="50%"><img src="./.github/readme/tui3/04-terminal.png" width="100%" alt="Terminal"><p align="center"><sub><b>Terminal</b></sub></p></td>
    <td width="50%"><img src="./.github/readme/tui3/05-git.png" width="100%" alt="Git"><p align="center"><sub><b>Git</b></sub></p></td>
  </tr>
  <tr>
    <td width="50%"><img src="./.github/readme/tui3/06-palette.png" width="100%" alt="Command palette"><p align="center"><sub><b>Command palette</b></sub></p></td>
    <td width="50%"><img src="./.github/readme/tui3/07-settings.png" width="100%" alt="Settings"><p align="center"><sub><b>Settings</b></sub></p></td>
  </tr>
</table>

<details>
<summary><strong>Every key (F1)</strong></summary>

<br>

<img src="./.github/readme/tui3/08-help.png" width="100%" alt="Every key (F1)" />

</details>

## Development

This repository holds only the terminal client (`apps/tui`) and the shared packages it builds on
(`packages/`). The server is the stock T3 Code server; run one locally with `npx t3@latest` for
development. See [AGENTS.md](./AGENTS.md) for the commands to typecheck, test and build, and
[CONTRIBUTING.md](./CONTRIBUTING.md) before opening a pull request.

## License

The source code is licensed under the [MIT License](./LICENSE).

"T3 Code" and the T3 logos are trademarks of T3 Tools, Inc. This project does not use them as
its own branding. See [TRADEMARK.md](./TRADEMARK.md).
