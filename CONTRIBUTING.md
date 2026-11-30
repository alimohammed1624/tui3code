# Contributing

TUI3 Code is a small, unofficial terminal client for T3 Code servers. Bug reports and focused fixes
are welcome.

- **Issues:** report TUI3 Code problems in this repository, not upstream. Include your terminal,
  OS, `tui3 --version`, the server version, and the steps to reproduce.
- **Pull requests:** one problem per PR. Keep changes inside `apps/tui` where possible. Say how you
  checked the fix against a running server; a screenshot or recording helps for visual changes.
- **Server or protocol bugs** belong upstream in [T3 Code](https://github.com/pingdotgg/t3code) if
  they reproduce in the official apps too.

## Setup

You need [Bun](https://bun.sh) and [Vite+](https://viteplus.dev/guide/) (`vp`).

```sh
vp i
bun apps/tui/src/bin.ts --pair '<pairing link>'
```

See [AGENTS.md](./AGENTS.md) for typecheck, test, lint and build commands.
