# Security

Report vulnerabilities in TUI3 Code privately through this repository's
[security advisories](../../security/advisories/new) instead of a public issue.

TUI3 Code is a client. It stores saved servers, including bearer tokens, in
`$XDG_CONFIG_HOME/tui3code/connections.json` (or `TUI3_CONFIG_DIR`); anyone who can read that file
can act as you on those servers. Vulnerabilities in the T3 Code server itself belong upstream; see
[T3 Code's security policy](https://t3.codes/security-policy).
