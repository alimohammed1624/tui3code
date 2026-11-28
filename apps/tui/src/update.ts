import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { APP_NAME, APP_VERSION } from "./config.ts";
import { logLine } from "./log.ts";

const REPO = "alimohammed1624/tui3code";
const CHECK_TIMEOUT_MS = 3_000;
const DOWNLOAD_TIMEOUT_MS = 120_000;

function parseVersion(version: string): ReadonlyArray<number> | null {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  return match ? match.slice(1).map(Number) : null;
}

function isNewer(candidate: ReadonlyArray<number>, current: ReadonlyArray<number>): boolean {
  for (let i = 0; i < 3; i++) {
    if (candidate[i]! !== current[i]!) return candidate[i]! > current[i]!;
  }
  return false;
}

/** `releases/latest` redirects to the tag page, which avoids the API's anonymous rate limit. */
async function latestTag(): Promise<string | null> {
  const response = await fetch(`https://github.com/${REPO}/releases/latest`, {
    redirect: "manual",
    signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
  });
  const tag = /\/releases\/tag\/([^/?#]+)$/.exec(response.headers.get("location") ?? "")?.[1];
  return tag ? decodeURIComponent(tag) : null;
}

async function download(url: string): Promise<Buffer> {
  const response = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`GET ${url}: HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function install(tag: string, target: string): Promise<void> {
  const asset = `tui3-${process.platform}-${process.arch}.tar.gz`;
  const base = `https://github.com/${REPO}/releases/download/${tag}`;
  const [tarball, checksums] = await Promise.all([
    download(`${base}/${asset}`),
    download(`${base}/checksums.txt`),
  ]);

  const expected = checksums
    .toString("utf8")
    .split("\n")
    .find((line) => line.trim().endsWith(` ${asset}`))
    ?.split(/\s+/)[0];
  if (!expected) throw new Error(`checksums.txt has no entry for ${asset}`);
  const actual = NodeCrypto.createHash("sha256").update(tarball).digest("hex");
  if (actual !== expected) throw new Error(`checksum mismatch for ${asset}`);

  const tmp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "tui3-update-"));
  try {
    NodeFS.writeFileSync(NodePath.join(tmp, asset), tarball);
    const tar = Bun.spawnSync(["tar", "-xzf", asset, "tui3"], { cwd: tmp, stderr: "pipe" });
    if (tar.exitCode !== 0) throw new Error(`tar: ${tar.stderr.toString().trim()}`);
    // Stage beside the target so the final rename is atomic and safe while this binary runs.
    const staged = NodePath.join(NodePath.dirname(target), ".tui3.new");
    NodeFS.copyFileSync(NodePath.join(tmp, "tui3"), staged);
    NodeFS.chmodSync(staged, 0o755);
    NodeFS.renameSync(staged, target);
  } finally {
    NodeFS.rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * Installs a newer release over the running binary and returns true when it did. Only release
 * builds update; failures are logged and never block startup. `TUI3_NO_UPDATE=1` opts out.
 */
export async function updateOnStartup(): Promise<boolean> {
  const current = parseVersion(APP_VERSION);
  if (!current || process.env.TUI3_NO_UPDATE) return false;

  const target = process.execPath;
  let installing = false;
  try {
    const tag = await latestTag();
    const latestVersion = tag?.replace(/^tui3-v/, "");
    const latest = latestVersion ? parseVersion(latestVersion) : null;
    if (!tag || !latest || !isNewer(latest, current)) return false;

    try {
      NodeFS.accessSync(NodePath.dirname(target), NodeFS.constants.W_OK);
    } catch {
      process.stderr.write(
        `${APP_NAME} ${latestVersion} is available, but ${target} is not writable. Rerun the installer to update.\n`,
      );
      return false;
    }

    process.stderr.write(`Updating ${APP_NAME} ${APP_VERSION} → ${latestVersion}…\n`);
    installing = true;
    await install(tag, target);
    logLine("info", `updated ${APP_VERSION} → ${latestVersion}`);
    return true;
  } catch (error) {
    logLine("warn", installing ? "update failed" : "update check failed", error);
    // Offline or slow checks stay quiet; a failed install the user saw starting does not.
    if (installing) {
      const reason = error instanceof Error ? error.message : String(error);
      process.stderr.write(`${APP_NAME}: update failed (${reason}); continuing.\n`);
    }
    return false;
  }
}

/** Runs the freshly installed binary with the same arguments and exits with its status. */
export async function relaunch(): Promise<never> {
  const child = Bun.spawn([process.execPath, ...process.argv.slice(2)], {
    stdio: ["inherit", "inherit", "inherit"],
    env: { ...process.env, TUI3_NO_UPDATE: "1" },
  });
  for (const signal of ["SIGHUP", "SIGTERM", "SIGINT"] as const) {
    process.on(signal, () => child.kill(signal));
  }
  process.exit(await child.exited);
}
