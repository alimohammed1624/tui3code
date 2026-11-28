#!/usr/bin/env bun
import * as NodeUtil from "node:util";

import type { EnvironmentCatalogState } from "@t3tools/client-runtime/state/connections";

import { APP_NAME, APP_VERSION, configDir } from "./config.ts";
import { catalogPath } from "./connection/catalogStore.ts";

const USAGE = `${APP_NAME} ${APP_VERSION}: a terminal client for a T3 Code server

Usage:
  tui3                                 open the servers saved earlier
  tui3 --url <http://host:port> --token <bearer>
                                       save a server reached with a bearer token
  tui3 --pair <pairing url>            pair with a server using its one-time link

Options:
  --url <url>       server address, e.g. http://127.0.0.1:3773
  --token <token>   bearer token (from \`t3 auth session issue --token-only\`)
  --pair <url>      pairing link (from \`t3 pair\`), e.g. http://host:3773/pair#token=...
  --forget          remove every saved server and exit
  -h, --help        show this help
  -v, --version     show the version

Saved servers live in ${catalogPath()}.
Set TUI3_CONFIG_DIR to keep them somewhere else.
Release builds update themselves on startup; set TUI3_NO_UPDATE=1 to turn that off.`;

function fail(message: string): never {
  process.stderr.write(`${APP_NAME}: ${message}\n`);
  process.exit(1);
}

const { values } = (() => {
  try {
    return NodeUtil.parseArgs({
      options: {
        url: { type: "string" },
        token: { type: "string" },
        pair: { type: "string" },
        forget: { type: "boolean" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "v" },
      },
      strict: true,
    });
  } catch (error) {
    return fail(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`);
  }
})();

if (values.help) {
  process.stdout.write(`${USAGE}\n`);
  process.exit(0);
}
if (values.version) {
  process.stdout.write(`${APP_VERSION}\n`);
  process.exit(0);
}
if (values.forget) {
  const fs = await import("node:fs/promises");
  await fs.rm(catalogPath(), { force: true });
  process.stdout.write(`Forgot every saved server (${configDir()}).\n`);
  process.exit(0);
}
if ((values.url === undefined) !== (values.token === undefined)) {
  fail("--url and --token go together.");
}
if (values.pair !== undefined && values.url !== undefined) {
  fail("use either --pair or --url with --token, not both.");
}

const { updateOnStartup, relaunch } = await import("./update.ts");
if (await updateOnStartup()) await relaunch();

// Loaded after argument handling so `--help` answers without starting the runtime.
const { runAtomCommand } = await import("@t3tools/client-runtime/state/runtime");
const { appAtomRegistry } = await import("./connection/runtime.ts");
const Onboarding = await import("./connection/onboarding.ts");
const { environmentCatalog } = await import("./state/atoms.ts");
const { fileReporter } = await import("./log.ts");
const { squashAtomCommandFailure } = await import("@t3tools/client-runtime/state/runtime");

function describe(cause: unknown): string {
  const error = squashAtomCommandFailure({ cause: cause as never });
  return error instanceof Error ? error.message : String(error);
}

if (values.pair !== undefined) {
  process.stdout.write(`Pairing with ${new URL(values.pair).origin}…\n`);
  const result = await runAtomCommand(
    appAtomRegistry,
    Onboarding.connectPairingUrl,
    { pairingUrl: values.pair },
    {},
    fileReporter,
  );
  if (result._tag !== "Success") fail(`pairing failed: ${describe(result.cause)}`);
} else if (values.url !== undefined && values.token !== undefined) {
  process.stdout.write(`Connecting to ${values.url}…\n`);
  const result = await runAtomCommand(
    appAtomRegistry,
    Onboarding.connectBearerToken,
    // Shell captures can carry a trailing newline, and people paste the header form.
    { url: values.url, token: values.token.trim().replace(/^Bearer\s+/i, "") },
    {},
    fileReporter,
  );
  if (result._tag !== "Success") fail(`could not connect: ${describe(result.cause)}`);
}

const release = appAtomRegistry.mount(environmentCatalog.catalogAtom);
const catalog = await new Promise<EnvironmentCatalogState>((resolve) => {
  const check = () => {
    const value = appAtomRegistry.get(environmentCatalog.catalogValueAtom);
    if (value.isReady) resolve(value);
    else setTimeout(check, 20);
  };
  check();
});
if (catalog.entries.size === 0) {
  release();
  fail(`no saved servers.\n\n${USAGE}`);
}

const { createCliRenderer } = await import("@opentui/core");
const { createRoot } = await import("@opentui/react");
const { RegistryContext } = await import("@effect/atom-react");
const { createElement } = await import("react");
const { App } = await import("./ui/App.tsx");
const { initSyntaxStyle } = await import("./ui/theme.ts");

const renderer = await createCliRenderer({ exitOnCtrlC: false, useMouse: true });
initSyntaxStyle(renderer);
createRoot(renderer).render(
  createElement(RegistryContext.Provider, { value: appAtomRegistry }, createElement(App)),
);

// A closed terminal must end the process; the renderer would otherwise keep the runtime alive.
for (const signal of ["SIGHUP", "SIGTERM"] as const) {
  process.on(signal, () => {
    renderer.destroy();
    process.exit(0);
  });
}
