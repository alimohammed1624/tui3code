# TUI3 Code

A terminal client for a stock T3 Code server. It uses the same connection and state code as the
web and mobile apps (`@t3tools/client-runtime`) and draws with [OpenTUI](https://github.com/anomalyco/opentui).

Requires [Bun](https://bun.sh).

## Connect

```sh
# With a pairing link from `t3 pair` (or the server's startup log):
bun apps/tui/src/bin.ts --pair 'http://127.0.0.1:3773/pair#token=...'

# Or with a bearer token from `t3 auth session issue --token-only`:
bun apps/tui/src/bin.ts --url http://127.0.0.1:3773 --token <token>

# Later runs reopen every saved server:
bun apps/tui/src/bin.ts        # or: vp run dev:tui
```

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

Press `F1` (or `?` outside the composer) for every key.
