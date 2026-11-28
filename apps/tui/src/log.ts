import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { configDir } from "./config.ts";

const logPath = () => NodePath.join(configDir(), "tui3.log");

/** The terminal is the UI, so diagnostics go to a file instead of stdout. */
export function logLine(level: "info" | "warn" | "error", ...parts: ReadonlyArray<unknown>) {
  const text = parts
    .map((part) =>
      part instanceof Error
        ? (part.stack ?? part.message)
        : typeof part === "string"
          ? part
          : Bun.inspect(part),
    )
    .join(" ");
  try {
    NodeFS.mkdirSync(configDir(), { recursive: true, mode: 0o700 });
    NodeFS.appendFileSync(logPath(), `${new Date().toISOString()} ${level} ${text}\n`);
  } catch {
    // Logging must never take the UI down.
  }
}

export const fileReporter = {
  warn: (message: string, cause: unknown) => logLine("warn", message, cause),
  error: (message: string, cause: unknown) => logLine("error", message, cause),
};
