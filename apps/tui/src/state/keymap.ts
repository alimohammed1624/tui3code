import type { KeyEvent } from "@opentui/core";
import type {
  KeybindingCommand,
  KeybindingShortcut,
  KeybindingWhenNode,
  ResolvedKeybindingRule,
} from "@t3tools/contracts";
import {
  DEFAULT_RESOLVED_KEYBINDINGS,
  parseKeybindingShortcut,
  parseKeybindingWhenExpression,
} from "@t3tools/shared/keybindings";

/** A web command the TUI runs, or a TUI-only one (`tui.*`). */
export type TuiCommandId = KeybindingCommand | `tui.${string}`;

export interface CommandSpec {
  readonly id: TuiCommandId;
  readonly title: string;
  /** TUI keys, used unless the server's keybindings.json binds the command to keys a terminal can send. */
  readonly keys: ReadonlyArray<string>;
  /** In the terminal drawer only these commands see keys; everything else goes to the shell. */
  readonly inTerminal?: boolean;
  /** Its keys mean something else outside the terminal (Alt+↑ there is the previous thread). */
  readonly onlyInTerminal?: boolean;
  readonly when?: string;
}

/**
 * Web defaults a terminal can send already match these keys (Ctrl+K palette, Ctrl+P go to file,
 * Ctrl+F find, Ctrl+D diff, Ctrl+N new thread, Ctrl+B sidebar, F6 focus). Web chords a terminal
 * cannot send (Cmd, Ctrl+Shift, Ctrl+digit, Ctrl+J taken by new line) get a terminal-safe key.
 */
export const COMMAND_SPECS: ReadonlyArray<CommandSpec> = [
  { id: "commandPalette.toggle", title: "Command palette", keys: ["ctrl+k"] },
  { id: "filePicker.toggle", title: "Go to file", keys: ["ctrl+p"] },
  { id: "projectSearch.toggle", title: "Search project contents", keys: ["alt+s"] },
  { id: "tui.files.browse", title: "Browse files", keys: ["alt+b"] },
  { id: "chat.find", title: "Find in thread", keys: ["ctrl+f"] },
  { id: "chat.new", title: "New thread in the current project", keys: ["ctrl+n"] },
  { id: "sidebar.toggle", title: "Focus the thread list", keys: ["ctrl+b"] },
  { id: "tui.focus.composer", title: "Focus the composer", keys: ["ctrl+l"] },
  { id: "workspace.focusNext", title: "Next pane", keys: ["f6"] },
  { id: "workspace.focusPrevious", title: "Previous pane", keys: ["shift+f6"] },
  { id: "modelPicker.toggle", title: "Choose a model", keys: ["ctrl+o"] },
  { id: "composer.effort", title: "Model options (reasoning, etc.)", keys: ["alt+e"] },
  { id: "tui.accessMode", title: "Access mode (approvals)", keys: ["ctrl+a"] },
  { id: "tui.togglePlanMode", title: "Toggle Plan / Build mode", keys: ["ctrl+t"] },
  { id: "diff.toggle", title: "Diff viewer", keys: ["ctrl+d"] },
  { id: "tui.expandWork", title: "Expand / collapse tool calls", keys: ["ctrl+e"] },
  { id: "tui.git", title: "Git: status, commit, push, PR, branches, worktree", keys: ["ctrl+g"] },
  {
    id: "terminal.toggle",
    title: "Show / focus / hide the terminal",
    keys: ["ctrl+`", "ctrl+space"],
    inTerminal: true,
  },
  { id: "terminal.new", title: "New terminal", keys: ["alt+t"], inTerminal: true },
  {
    id: "terminal.close",
    title: "Close this terminal",
    keys: ["alt+w"],
    inTerminal: true,
    onlyInTerminal: true,
  },
  {
    id: "terminal.previous",
    title: "Previous terminal",
    keys: ["alt+arrowleft"],
    inTerminal: true,
    onlyInTerminal: true,
  },
  {
    id: "terminal.next",
    title: "Next terminal",
    keys: ["alt+arrowright"],
    inTerminal: true,
    onlyInTerminal: true,
  },
  {
    id: "tui.terminal.leave",
    title: "Leave the terminal (shell keeps running)",
    keys: ["alt+arrowup"],
    inTerminal: true,
    onlyInTerminal: true,
  },
  { id: "tui.checkpoints", title: "Checkpoints: rewind or fork", keys: ["ctrl+y"] },
  { id: "tui.plan", title: "Act on the proposed plan", keys: ["alt+p"] },
  { id: "tui.attach", title: "Attach a file by path", keys: ["alt+f"] },
  { id: "thread.steerQueuedMessage", title: "Send queued messages now", keys: ["ctrl+r"] },
  { id: "tui.queue.removeLast", title: "Remove the last queued message", keys: ["ctrl+x"] },
  { id: "thread.previous", title: "Previous thread", keys: ["alt+arrowup"] },
  { id: "thread.next", title: "Next thread", keys: ["alt+arrowdown"] },
  { id: "thread.pin", title: "Pin / unpin this thread", keys: [] },
  { id: "thread.settle", title: "Settle / un-settle this thread", keys: [] },
  { id: "thread.copyReference", title: "Copy thread ID", keys: [] },
  { id: "tui.thread.actions", title: "Thread actions…", keys: ["alt+m"] },
  { id: "tui.archived", title: "Archived threads and projects", keys: [] },
  { id: "tui.settings", title: "Settings", keys: ["f2"] },
  { id: "tui.pullRequests", title: "Pull requests", keys: ["alt+r"] },
  { id: "tui.issues", title: "Issues", keys: ["alt+i"] },
  { id: "tui.scheduledTasks", title: "Scheduled tasks", keys: [] },
  { id: "tui.workflows", title: "Workflows", keys: [] },
  { id: "usage.open", title: "Usage and plan limits", keys: ["alt+u"] },
  { id: "tui.integrations", title: "Sharing, access, MCP and integrations", keys: [] },
  { id: "tui.servers", title: "Servers: add, switch, rename, remove", keys: [] },
  { id: "tui.project.add", title: "Add project", keys: [] },
  { id: "tui.help", title: "Keys", keys: ["f1"] },
  { id: "tui.quit", title: "Quit", keys: ["ctrl+q"] },
  ...Array.from({ length: 9 }, (_, index) => ({
    id: `thread.jump.${index + 1}` as KeybindingCommand,
    title: `Go to thread ${index + 1}`,
    keys: [`alt+${index + 1}`],
  })),
];

const SPEC_BY_ID = new Map(COMMAND_SPECS.map((spec) => [spec.id, spec]));

/** Keys the composer and terminal need for themselves; a server binding never takes them. */
const RESERVED = new Set(["ctrl+c", "ctrl+j", "ctrl+m", "ctrl+i", "ctrl+h", "ctrl+["]);

export interface ActiveBinding {
  readonly command: TuiCommandId;
  readonly shortcut: KeybindingShortcut;
  readonly whenAst?: KeybindingWhenNode;
  readonly source: "server" | "tui";
}

export interface KeyContext {
  readonly terminalFocus: boolean;
  readonly composerFocus: boolean;
  readonly sidebarFocus: boolean;
  readonly timelineFocus: boolean;
  readonly turnRunning: boolean;
  /** The composer or a find field has the keyboard, so plain keys are text. */
  readonly typing: boolean;
}

function ruleKey(rule: ResolvedKeybindingRule): string {
  return JSON.stringify([rule.command, rule.shortcut, rule.whenAst ?? null]);
}

const DEFAULT_RULE_KEYS = new Set(DEFAULT_RESOLVED_KEYBINDINGS.map(ruleKey));

/** Terminals send Ctrl only with letters, space and backtick, and never send Cmd or Ctrl+Shift. */
function terminalCanSend(shortcut: KeybindingShortcut): boolean {
  if (shortcut.metaKey) return false;
  const ctrl = shortcut.ctrlKey || shortcut.modKey;
  if (ctrl && shortcut.shiftKey) return false;
  if (ctrl && !/^[a-z]$/.test(shortcut.key) && shortcut.key !== " " && shortcut.key !== "`") {
    return false;
  }
  if (RESERVED.has(shortcutLabel(shortcut).toLowerCase())) return false;
  return true;
}

/**
 * The keys in effect: rules the user added to keybindings.json (anything the server sends that is
 * not a web default) for commands the TUI has, when a terminal can send them, then the TUI's own.
 */
export function resolveBindings(
  serverRules: ReadonlyArray<ResolvedKeybindingRule> | null | undefined,
): ReadonlyArray<ActiveBinding> {
  const custom: ActiveBinding[] = [];
  const customized = new Set<TuiCommandId>();
  for (const rule of serverRules ?? []) {
    if (DEFAULT_RULE_KEYS.has(ruleKey(rule))) continue;
    const spec = SPEC_BY_ID.get(rule.command) ?? scriptSpec(rule.command);
    if (spec === undefined || !terminalCanSend(rule.shortcut)) continue;
    custom.push({
      command: rule.command,
      shortcut: rule.shortcut,
      ...(rule.whenAst ? { whenAst: rule.whenAst } : {}),
      source: "server",
    });
    customized.add(rule.command);
  }
  const defaults: ActiveBinding[] = [];
  for (const spec of COMMAND_SPECS) {
    if (customized.has(spec.id)) continue;
    const whenAst = spec.when ? (parseKeybindingWhenExpression(spec.when) ?? undefined) : undefined;
    for (const key of spec.keys) {
      const shortcut = parseKeybindingShortcut(key);
      if (shortcut === null) continue;
      defaults.push({
        command: spec.id,
        shortcut,
        ...(whenAst ? { whenAst } : {}),
        source: "tui",
      });
    }
  }
  return [...custom, ...defaults];
}

function scriptSpec(command: string): CommandSpec | undefined {
  return /^script\.[a-z0-9][a-z0-9-]*\.run$/.test(command)
    ? { id: command as TuiCommandId, title: command, keys: [] }
    : undefined;
}

function evaluateWhen(node: KeybindingWhenNode, context: KeyContext): boolean {
  switch (node.type) {
    case "identifier":
      switch (node.name) {
        case "terminalFocus":
          return context.terminalFocus;
        case "composerFocus":
        case "editableFocus":
          return context.composerFocus;
        case "turnRunning":
          return context.turnRunning;
        case "isMac":
          return process.platform === "darwin";
        default:
          return false;
      }
    case "not":
      return !evaluateWhen(node.node, context);
    case "and":
      return evaluateWhen(node.left, context) && evaluateWhen(node.right, context);
    case "or":
      return evaluateWhen(node.left, context) || evaluateWhen(node.right, context);
  }
}

const EVENT_KEY_ALIASES: Record<string, string> = {
  up: "arrowup",
  down: "arrowdown",
  left: "arrowleft",
  right: "arrowright",
  return: "enter",
  space: " ",
};

function eventKey(key: KeyEvent): string {
  // Terminals send Ctrl+` and Ctrl+Space as NUL.
  if (key.sequence === "\u0000") return " ";
  const name = key.name.toLowerCase();
  return EVENT_KEY_ALIASES[name] ?? name;
}

function shortcutKeyMatches(shortcut: KeybindingShortcut, key: string): boolean {
  // Ctrl+` arrives as NUL, the same as Ctrl+Space.
  const normalized = shortcut.key === "`" ? " " : (EVENT_KEY_ALIASES[shortcut.key] ?? shortcut.key);
  return normalized === key;
}

function matchesShortcut(shortcut: KeybindingShortcut, key: KeyEvent): boolean {
  const ctrl = shortcut.ctrlKey || shortcut.modKey;
  const alt = shortcut.altKey;
  if (ctrl !== key.ctrl) return false;
  if (alt !== (key.meta || key.option)) return false;
  // Shift is part of a typed character (`?`), so only letters and named keys compare it.
  const name = eventKey(key);
  const shiftMatters = name.length > 1 || /^[a-z]$/.test(name);
  if (shiftMatters && shortcut.shiftKey !== key.shift) return false;
  return shortcutKeyMatches(shortcut, name);
}

/** The command a key runs here, if any. */
export function matchCommand(
  bindings: ReadonlyArray<ActiveBinding>,
  key: KeyEvent,
  context: KeyContext,
): TuiCommandId | null {
  for (const binding of bindings) {
    const spec = SPEC_BY_ID.get(binding.command);
    if (!context.terminalFocus && spec?.onlyInTerminal === true && binding.source === "tui") {
      continue;
    }
    if (context.terminalFocus) {
      const terminalRule =
        binding.whenAst !== undefined && JSON.stringify(binding.whenAst).includes("terminalFocus");
      if (spec?.inTerminal !== true && !terminalRule) continue;
    }
    if (binding.whenAst !== undefined && !evaluateWhen(binding.whenAst, context)) continue;
    const plain = !binding.shortcut.ctrlKey && !binding.shortcut.modKey && !binding.shortcut.altKey;
    if (plain && context.typing && binding.shortcut.key.length === 1) continue;
    if (matchesShortcut(binding.shortcut, key)) return binding.command;
  }
  return null;
}

const KEY_LABELS: Record<string, string> = {
  " ": "Space",
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
  enter: "Enter",
  escape: "Esc",
};

export function shortcutLabel(shortcut: KeybindingShortcut): string {
  const parts: string[] = [];
  if (shortcut.ctrlKey || shortcut.modKey) parts.push("Ctrl");
  if (shortcut.metaKey) parts.push("Cmd");
  if (shortcut.altKey) parts.push("Alt");
  if (shortcut.shiftKey) parts.push("Shift");
  const key = KEY_LABELS[shortcut.key] ?? shortcut.key;
  parts.push(key.length === 1 ? key.toUpperCase() : key[0]!.toUpperCase() + key.slice(1));
  return parts.join("+");
}

/** "Ctrl+K", or "" when the command has no key here. */
export function commandKeyLabel(
  bindings: ReadonlyArray<ActiveBinding>,
  command: TuiCommandId,
): string {
  const labels = bindings
    .filter((binding) => binding.command === command)
    .map((binding) => shortcutLabel(binding.shortcut));
  // Ctrl+` and Ctrl+Space are one key to a terminal.
  return [...new Set(labels)].filter((label) => label !== "Ctrl+Space").join(" / ");
}
