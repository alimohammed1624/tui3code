#!/usr/bin/env bun
// Builds a standalone `tui3` for the host: `bun scripts/build-binary.ts [--version X] [--outdir D]`.
// Bun embeds OpenTUI's native library from the installed `@opentui/core-<os>-<arch>`; other
// platforms' packages are not installed, so they are external.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

const { values } = NodeUtil.parseArgs({
  options: {
    version: { type: "string" },
    outdir: { type: "string" },
  },
  strict: true,
});

const appDir = NodePath.resolve(import.meta.dir, "..");
const outdir = NodePath.resolve(values.outdir ?? NodePath.join(appDir, "dist"));

// oxlint-disable-next-line t3code/no-global-process-runtime -- plain build script, not Effect code
const os = NodeOS.platform();
// oxlint-disable-next-line t3code/no-global-process-runtime -- plain build script, not Effect code
const arch = NodeOS.arch();
if ((os !== "linux" && os !== "darwin") || (arch !== "x64" && arch !== "arm64")) {
  throw new Error(`unsupported build host: ${os}-${arch}`);
}

const opentuiPlatforms = [
  "darwin-x64",
  "darwin-arm64",
  "linux-x64",
  "linux-x64-musl",
  "linux-arm64",
  "linux-arm64-musl",
  "win32-x64",
  "win32-arm64",
];
const hostPlatform = `${os}-${arch}`;
const external = opentuiPlatforms
  .filter((platform) => platform !== hostPlatform)
  .map((platform) => `@opentui/core-${platform}`);

const version = values.version ?? process.env.TUI3_VERSION ?? "0.0.0-dev";
const outfile = NodePath.join(outdir, "tui3");
NodeFS.mkdirSync(outdir, { recursive: true });

const result = await Bun.build({
  entrypoints: [NodePath.join(appDir, "src/bin.ts")],
  compile: { outfile },
  target: "bun",
  minify: true,
  external,
  define: {
    "process.env.TUI3_BUILD_VERSION": JSON.stringify(version),
  },
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}

console.log(`built ${outfile} (${hostPlatform}, ${version})`);
