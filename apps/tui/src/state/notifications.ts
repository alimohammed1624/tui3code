import type { CliRenderer } from "@opentui/core";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

import { APP_NAME } from "../config.ts";
import { appAtomRegistry } from "../connection/runtime.ts";
import { environmentThreadShells } from "./atoms.ts";
import { readPrefs } from "./prefs.ts";
import { isThreadRunning } from "./selectors.ts";

interface Seen {
  readonly running: boolean;
  readonly approval: boolean;
  readonly input: boolean;
}

function seen(thread: EnvironmentThreadShell): Seen {
  return {
    running: isThreadRunning(thread),
    approval: thread.hasPendingApprovals,
    input: thread.hasPendingUserInput,
  };
}

function change(before: Seen, thread: EnvironmentThreadShell): string | null {
  const after = seen(thread);
  if (after.approval && !before.approval) return "needs your approval";
  if (after.input && !before.input) return "has a question for you";
  if (before.running && !after.running) {
    const status = thread.latestRun?.status;
    if (status === "failed") return "failed";
    if (status === "completed") return "finished";
  }
  return null;
}

/**
 * A desktop notification (OSC 9/777 through the renderer) when a thread you are not looking at
 * finishes, fails, or waits for you; and for the open thread too while the terminal is unfocused.
 */
export function startThreadNotifications(
  renderer: CliRenderer,
  options: {
    readonly activeThreadKey: () => string | null;
    readonly onNotice: (text: string) => void;
  },
): () => void {
  let focused = true;
  const onFocus = () => {
    focused = true;
  };
  const onBlur = () => {
    focused = false;
  };
  renderer.on("focus", onFocus);
  renderer.on("blur", onBlur);
  let previous: Map<string, Seen> | null = null;
  const release = appAtomRegistry.subscribe(
    environmentThreadShells.navigationThreadShellsAtom,
    (threads) => {
      const next = new Map<string, Seen>();
      for (const thread of threads) {
        const key = `thread:${thread.environmentId}:${thread.id}`;
        next.set(key, seen(thread));
        const before = previous?.get(key);
        if (before === undefined) continue;
        const what = change(before, thread);
        if (what === null) continue;
        const onScreen = options.activeThreadKey() === key && focused;
        if (onScreen) continue;
        const text = `${thread.title} ${what}`;
        const prefs = readPrefs();
        if (prefs.desktopNotifications) renderer.triggerNotification(text, APP_NAME);
        if (prefs.bell) process.stdout.write("\x07");
        if (prefs.notices && options.activeThreadKey() !== key) options.onNotice(text);
      }
      previous = next;
    },
    { immediate: true },
  );
  return () => {
    release();
    renderer.off("focus", onFocus);
    renderer.off("blur", onBlur);
  };
}
