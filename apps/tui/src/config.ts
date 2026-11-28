import * as NodeOS from "node:os";
import * as NodePath from "node:path";

export const APP_NAME = "TUI3 Code";
export const APP_VERSION = "0.0.0";

/** `TUI3_CONFIG_DIR` overrides `$XDG_CONFIG_HOME/tui3code`. */
export function configDir(): string {
  const override = process.env.TUI3_CONFIG_DIR?.trim();
  if (override) return override;
  const xdg = process.env.XDG_CONFIG_HOME?.trim();
  return NodePath.join(xdg || NodePath.join(NodeOS.homedir(), ".config"), "tui3code");
}
