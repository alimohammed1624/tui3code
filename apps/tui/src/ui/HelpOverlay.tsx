import { useKeyboard } from "@opentui/react";

import { type ActiveBinding, COMMAND_SPECS, commandKeyLabel } from "../state/keymap.ts";
import { Overlay } from "./Overlay.tsx";
import { colors } from "./theme.ts";

const SECTIONS: ReadonlyArray<{
  readonly title: string;
  readonly keys: ReadonlyArray<readonly [string, string]>;
}> = [
  {
    title: "Thread list",
    keys: [
      ["j/k or ↑/↓", "move"],
      ["Enter / l", "open thread, fold project"],
      ["n", "new thread in this project"],
      ["m or .", "thread or project actions"],
      ["p", "pin / unpin"],
      ["r", "rename"],
      ["s", "settle / un-settle (thread)"],
      ["z", "snooze / wake (thread)"],
      ["u", "mark unread (thread)"],
      ["a", "archive"],
      ["x", "delete thread / remove project"],
      ["+", "add a project"],
      ["A", "archived threads and projects"],
      ["g / G", "first / last"],
    ],
  },
  {
    title: "Conversation",
    keys: [
      ["j/k or ↑/↓", "scroll"],
      ["Space / PgDn", "scroll a page"],
      ["g / G", "top / bottom"],
    ],
  },
  {
    title: "Composer",
    keys: [
      ["Enter", "send (queues while a turn runs)"],
      ["Shift+Enter / Ctrl+J", "new line"],
      ["Esc", "stop the running turn"],
      ["Ctrl+C", "stop the running turn; twice to quit"],
      ["/", "commands: /model, /side, /clear, provider commands, skills"],
      ["@", "mention a workspace file"],
      ["$", "use a skill"],
      ["Tab / Enter", "insert the highlighted suggestion"],
    ],
  },
  {
    title: "Find in thread",
    keys: [
      ["Enter / ↓", "next match"],
      ["Shift+Enter / ↑", "previous match"],
      ["Esc", "close"],
    ],
  },
  {
    title: "Terminal",
    keys: [["Alt+1-9", "go to terminal N"]],
  },
  {
    title: "Requests",
    keys: [
      ["y / s / n / c", "approve / for session / decline / cancel"],
      ["1-9, ↑↓, Enter", "answer a question; t types an answer"],
    ],
  },
];

export function HelpOverlay(props: {
  readonly bindings: ReadonlyArray<ActiveBinding>;
  readonly onClose: () => void;
}) {
  useKeyboard((key) => {
    key.preventDefault();
    if (key.name === "escape" || key.name === "q" || key.name === "?" || key.name === "f1") {
      props.onClose();
    }
  });
  const custom = new Set(
    props.bindings
      .filter((binding) => binding.source === "server")
      .map((binding) => binding.command),
  );
  const commands = COMMAND_SPECS.filter((spec) => !/^thread\.jump\.[2-9]$/.test(spec.id))
    .map((spec) => ({
      spec,
      keys: commandKeyLabel(props.bindings, spec.id),
    }))
    .filter((entry) => entry.keys !== "");
  const anywhere = commands.filter((entry) => entry.spec.inTerminal !== true);
  const terminal = commands.filter((entry) => entry.spec.inTerminal === true);
  const row = (keys: string, label: string, fromServer: boolean) => (
    <text key={`${keys}:${label}`}>
      <span fg={colors.warning}>{keys.padEnd(24)}</span>
      <span fg={colors.text}>{label}</span>
      {fromServer ? <span fg={colors.info}> (keybindings.json)</span> : null}
    </text>
  );
  return (
    <Overlay title="Keys" width={80} height="90%" footer="Esc close">
      <scrollbox flexGrow={1}>
        <box flexDirection="column" marginBottom={1}>
          <text fg={colors.accent}>
            <b>Anywhere</b>
          </text>
          {anywhere.map((entry) =>
            row(
              entry.spec.id === "thread.jump.1" ? "Alt+1-9" : entry.keys,
              entry.spec.id === "thread.jump.1" ? "go to thread N in the list" : entry.spec.title,
              custom.has(entry.spec.id),
            ),
          )}
          {row("Tab / Shift+Tab", "next / previous pane", false)}
          {row("? (outside the composer)", "this help", false)}
        </box>
        <box flexDirection="column" marginBottom={1}>
          <text fg={colors.accent}>
            <b>Terminal drawer</b>
          </text>
          {terminal.map((entry) => row(entry.keys, entry.spec.title, custom.has(entry.spec.id)))}
        </box>
        {SECTIONS.map((section) => (
          <box key={section.title} flexDirection="column" marginBottom={1}>
            <text fg={colors.accent}>
              <b>{section.title}</b>
            </text>
            {section.keys.map(([keys, label]) => row(keys, label, false))}
          </box>
        ))}
        <text fg={colors.dim}>
          Keys from the server's keybindings.json replace these when a terminal can send them.
        </text>
      </scrollbox>
    </Overlay>
  );
}
