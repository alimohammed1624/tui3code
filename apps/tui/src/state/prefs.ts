import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { Atom } from "effect/reactivity";

import { configDir } from "../config.ts";
import { appAtomRegistry } from "../connection/runtime.ts";

/** Settings that belong to this terminal client, not to any server. */
export interface TuiPrefs {
  /** OSC 9/777 desktop notifications when a thread finishes or waits for you. */
  readonly desktopNotifications: boolean;
  /** Ring the terminal bell with each notification. */
  readonly bell: boolean;
  /** Show the in-app notice line for threads you are not looking at. */
  readonly notices: boolean;
}

const DEFAULT_PREFS: TuiPrefs = { desktopNotifications: true, bell: false, notices: true };

function prefsPath(): string {
  return NodePath.join(configDir(), "prefs.json");
}

function load(): TuiPrefs {
  try {
    const raw = JSON.parse(NodeFS.readFileSync(prefsPath(), "utf8")) as Partial<TuiPrefs>;
    return {
      desktopNotifications:
        typeof raw.desktopNotifications === "boolean"
          ? raw.desktopNotifications
          : DEFAULT_PREFS.desktopNotifications,
      bell: typeof raw.bell === "boolean" ? raw.bell : DEFAULT_PREFS.bell,
      notices: typeof raw.notices === "boolean" ? raw.notices : DEFAULT_PREFS.notices,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export const prefsAtom = Atom.make<TuiPrefs>(load()).pipe(Atom.keepAlive);

export function readPrefs(): TuiPrefs {
  return appAtomRegistry.get(prefsAtom);
}

export function updatePrefs(patch: Partial<TuiPrefs>): void {
  const next = { ...readPrefs(), ...patch };
  appAtomRegistry.set(prefsAtom, next);
  NodeFS.mkdirSync(configDir(), { recursive: true, mode: 0o700 });
  NodeFS.writeFileSync(prefsPath(), `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
}
