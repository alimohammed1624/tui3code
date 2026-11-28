# TUI3 Code

A terminal client for a stock T3 Code server. It uses the same connection and state code as the
web and mobile apps (`@t3tools/client-runtime`) and draws with [OpenTUI](https://github.com/anomalyco/opentui).

## Install

```sh
curl -fsSL https://raw.githubusercontent.com/alimohammed1624/tui3code/main/install.sh | sh
```

The installer puts a standalone `tui3` binary (no Bun or Node needed) in `~/.local/bin`, or in
`TUI3_INSTALL_DIR`. Set `TUI3_VERSION` to install a specific version. `tui3` updates itself on
startup when a new release is out; set `TUI3_NO_UPDATE=1` to stay on your version.

## Connect

```sh
# With a pairing link from `t3 pair` (or the server's startup log):
tui3 --pair 'http://127.0.0.1:3773/pair#token=...'

# Or with a bearer token from `t3 auth session issue --token-only`:
tui3 --url http://127.0.0.1:3773 --token <token>

# Later runs reopen every saved server:
tui3
```

From a checkout, run `bun apps/tui/src/bin.ts` (or `vp run dev:tui`) instead of `tui3`, with the
same options. `bun run build:binary` in this folder builds `dist/tui3` for the current platform;
`.github/workflows/tui3-release.yml` builds every platform when a `tui3-v*` tag is pushed.

Saved servers live in `$XDG_CONFIG_HOME/tui3code/connections.json` (mode 600). Set
`TUI3_CONFIG_DIR` to use another folder; `--forget` removes them. Diagnostics go to `tui3.log`
in the same folder, never to the terminal.

## What works

- Connection status and automatic reconnect, several servers at once
- Projects and threads with status (running, approval, question, error, plan, unread)
- Streaming conversation with Markdown, code blocks and tables; tool calls fold into steps
- Composer: send, queue while a turn runs, send queued now, remove queued, stop a turn
- Approvals and agent questions
- Model, model options (reasoning and so on), access mode, Plan/Build mode
- Diff viewer for each turn and for the whole thread
- Terminal drawer: the thread's shells, shared with web and mobile, several per thread
- Git: branch and status, commit / push / create PR (with the default-branch prompt), pull,
  switch or create branches
- New threads in this folder or in a new worktree from a chosen base branch
- Checkpoints: rewind the conversation (and restore files in worktree threads), or fork a thread
  from any turn
- Composer: `/` commands (`/model`, `/side`, `/clear`, provider commands, skills), `@` file
  mentions, `$` skills, and file attachments by path (images inline, other files uploaded)
- Proposed plans: implement here or in a new thread, give feedback, copy, save to the workspace
- Command palette (`Ctrl+K`): commands with their keys, the open thread's and project's actions,
  threads by title (and by message, searched on the server), and new threads in any project
- Keys: rules you add to the server's `keybindings.json` replace the TUI's keys for the same
  command when a terminal can send them (no Cmd, Ctrl+Shift or Ctrl+digit); `F1` lists the keys
  in effect
- Thread list: `m` actions menu, `p` pin, `r` rename, `s` settle, `z` snooze or wake (snoozed
  threads wait at the bottom with their wake time), `u` mark unread, `a` archive, `x` delete,
  `+` add a project, `Shift+A` archived threads and projects (restore or delete them)
- Projects: rename, pin, archive, remove, and add, remove or run scripts (they run in a new
  terminal in the open thread)
- Find in thread (`Ctrl+F`), go to file (`Ctrl+P`), browse files (`Alt+B`), search project
  contents (`Alt+S`), with a read-only, highlighted file viewer
- Previous / next thread (`Alt+↑/↓`) and thread 1-9 (`Alt+1-9`)
- When a thread you are not looking at finishes, fails or waits for you, the status line says so
  and the terminal gets a desktop notification if it supports one (OSC 9/777/99)
- Settings (`F2`): the web Settings pages that make sense here, saved to the server; providers
  can be enabled, disabled or pointed at another binary; "This terminal" holds the notification
  options (`prefs.json` beside `connections.json`); Keybindings adds or removes your own keys
- Pull requests (`Alt+R`): open, merged, closed or all, for this project or every project; open
  one for its checks, description and diff (`d`); `m` mentions it in the composer, and `#` in the
  composer searches them
- Issues (`Alt+I`): from GitHub, GitLab or Forgejo remotes and connected Linear or Jira; `t`
  starts a thread from an issue, `m` mentions it
- Scheduled tasks, Workflows, Sharing and access, and Servers (command palette); Usage (`Alt+U`,
  `g` allows reading a provider's usage files)

Press `F1` (or `?` outside the composer) for every key.

If `--url` with `--token` fails with "rejected this token", the token belongs to another server's
data folder or was revoked; issue one with the same `--base-dir` the server runs with, or pair.
