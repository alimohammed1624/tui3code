import { useKeyboard } from "@opentui/react";

import { Overlay } from "./Overlay.tsx";
import { colors } from "./theme.ts";

const SECTIONS: ReadonlyArray<{
  readonly title: string;
  readonly keys: ReadonlyArray<readonly [string, string]>;
}> = [
  {
    title: "Anywhere",
    keys: [
      ["Tab / Shift+Tab", "next / previous pane"],
      ["Ctrl+B", "focus the thread list"],
      ["Ctrl+L", "focus the composer"],
      ["Ctrl+O", "choose a model"],
      ["Ctrl+K", "model options (reasoning, etc.)"],
      ["Ctrl+A", "access mode (approvals)"],
      ["Ctrl+T", "toggle Plan / Build mode"],
      ["Ctrl+D", "diff viewer"],
      ["Ctrl+E", "expand / collapse tool calls"],
      ["Ctrl+N", "new thread in the current project"],
      ["Ctrl+G", "git: status, commit, push, PR, branches, worktree"],
      ["Ctrl+` (Ctrl+Space)", "show / focus / hide the terminal"],
      ["Ctrl+Y", "checkpoints: rewind or fork"],
      ["Ctrl+P", "act on the proposed plan"],
      ["Ctrl+F", "attach a file by path"],
      ["Ctrl+R", "send queued messages now"],
      ["Ctrl+X", "remove the last queued message"],
      ["Ctrl+C", "stop the running turn; twice to quit"],
      ["Ctrl+Q", "quit"],
      ["F1 / ?", "this help (? outside the composer)"],
    ],
  },
  {
    title: "Thread list",
    keys: [
      ["j/k or ↑/↓", "move"],
      ["Enter / l", "open thread, fold project"],
      ["n", "new thread in this project"],
      ["g / G", "first / last"],
    ],
  },
  {
    title: "Conversation",
    keys: [
      ["j/k or ↑/↓", "scroll"],
      ["PgUp / PgDn", "scroll a page"],
      ["g / G", "top / bottom"],
    ],
  },
  {
    title: "Composer",
    keys: [
      ["Enter", "send (queues while a turn runs)"],
      ["Shift+Enter / Ctrl+J", "new line"],
      ["Esc", "stop the running turn"],
      ["/", "commands: /model, /side, /clear, provider commands, skills"],
      ["@", "mention a workspace file"],
      ["$", "use a skill"],
      ["Tab / Enter", "insert the highlighted suggestion"],
    ],
  },
  {
    title: "Terminal",
    keys: [
      ["Alt+Up", "back to the composer (shell keeps running)"],
      ["Alt+T", "new terminal"],
      ["Alt+← / Alt+→", "previous / next terminal"],
      ["Alt+1-9", "go to terminal N"],
      ["Alt+W", "close this terminal"],
    ],
  },
  {
    title: "Requests",
    keys: [
      ["y / s / n / c", "approve / for session / decline / cancel"],
      ["1-9, ↑↓, Enter", "answer a question; t types an answer"],
    ],
  },
];

export function HelpOverlay(props: { readonly onClose: () => void }) {
  useKeyboard((key) => {
    key.preventDefault();
    if (key.name === "escape" || key.name === "q" || key.name === "?" || key.name === "f1") {
      props.onClose();
    }
  });
  return (
    <Overlay title="Keys" width={72} height="90%" footer="Esc close">
      <scrollbox flexGrow={1}>
        {SECTIONS.map((section) => (
          <box key={section.title} flexDirection="column" marginBottom={1}>
            <text fg={colors.accent}>
              <b>{section.title}</b>
            </text>
            {section.keys.map(([keys, label]) => (
              <text key={keys}>
                <span fg={colors.warning}>{keys.padEnd(24)}</span>
                <span fg={colors.text}>{label}</span>
              </text>
            ))}
          </box>
        ))}
      </scrollbox>
    </Overlay>
  );
}
