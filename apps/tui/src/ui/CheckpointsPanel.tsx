import type { KeyEvent } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import type { ThreadCheckpointSummary } from "@t3tools/client-runtime/state/thread-checkpoints";
import type { RunId } from "@t3tools/contracts";
import { useState } from "react";

import { Overlay } from "./Overlay.tsx";
import { FilterList, type ListEntry } from "./Pickers.tsx";
import { colors } from "./theme.ts";

export interface RevertTarget {
  readonly turnCount: number;
  readonly checkpointId?: string | undefined;
  readonly scopeId?: string | undefined;
  /** Files can be restored only from a ready snapshot. */
  readonly canRestoreFiles: boolean;
  readonly runId: RunId | null;
  readonly label: string;
}

function firstLine(text: string, max = 60): string {
  const line = text.trim().split("\n")[0] ?? "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/**
 * Turn points the thread can rewind to or fork from: after each completed turn, plus the
 * thread's start. Rewinding drops later turns; restoring files also resets the workspace.
 */
export function CheckpointsPanel(props: {
  readonly checkpoints: ReadonlyArray<ThreadCheckpointSummary>;
  readonly promptForRun: (runId: RunId) => string | null;
  readonly running: boolean;
  readonly onRevert: (target: RevertTarget, restoreFiles: boolean) => void;
  readonly onFork: (runId: RunId) => void;
  readonly onClose: () => void;
}) {
  const [confirm, setConfirm] = useState<RevertTarget | null>(null);
  const ordered = [...props.checkpoints].sort(
    (a, b) => b.checkpointTurnCount - a.checkpointTurnCount,
  );
  // A rewind leaves later checkpoints behind; their turns are gone from the conversation.
  const live = ordered.filter((checkpoint) => props.promptForRun(checkpoint.runId) !== null);
  const targets: RevertTarget[] = live.map((checkpoint) => {
    const prompt = props.promptForRun(checkpoint.runId);
    const files = checkpoint.filesTotal?.count ?? checkpoint.files.length;
    return {
      turnCount: checkpoint.checkpointTurnCount,
      checkpointId: checkpoint.checkpointId,
      scopeId: checkpoint.scopeId,
      canRestoreFiles: checkpoint.status === "ready",
      runId: checkpoint.runId,
      label: `After turn ${checkpoint.checkpointTurnCount}: ${prompt ? firstLine(prompt) : "(no prompt)"}${files > 0 ? ` · ${files} file${files === 1 ? "" : "s"}` : ""}`,
    };
  });
  targets.push({
    turnCount: 0,
    canRestoreFiles: true,
    runId: null,
    label: "Start of the thread",
  });

  useKeyboard((key: KeyEvent) => {
    if (confirm !== null) {
      key.preventDefault();
      if (key.name === "escape") return setConfirm(null);
      if (key.name === "f" && confirm.canRestoreFiles) {
        props.onRevert(confirm, true);
        return props.onClose();
      }
      if (key.name === "c") {
        props.onRevert(confirm, false);
        return props.onClose();
      }
    }
  });

  const entries: Array<ListEntry<RevertTarget>> = targets.map((target, index) => ({
    key: `${target.turnCount}:${target.checkpointId ?? index}`,
    label: target.label,
    current: index === 0,
    value: target,
  }));

  return (
    <Overlay
      title="Checkpoints"
      width={100}
      height={24}
      {...(confirm === null
        ? { footer: "Enter rewind here · Ctrl+F fork from here · type to filter · Esc close" }
        : {})}
    >
      {props.running ? (
        <text fg={colors.warning}>Stop the running turn before rewinding.</text>
      ) : null}
      {confirm !== null ? (
        <box flexDirection="column">
          <text fg={colors.warning}>{`Rewind to: ${confirm.label}`}</text>
          <text fg={colors.muted}>Later turns leave the conversation.</text>
          <text fg={confirm.canRestoreFiles ? colors.text : colors.dim}>
            {`f  Rewind and restore files${confirm.canRestoreFiles ? "" : " (no file snapshot)"}`}
          </text>
          <text fg={colors.text}>c Rewind the conversation only</text>
          <text fg={colors.dim}>Esc goes back</text>
        </box>
      ) : (
        <CheckpointList
          entries={entries}
          onChoose={(target) => {
            if (!props.running) setConfirm(target);
          }}
          onFork={(target) => {
            if (target.runId === null) return;
            props.onFork(target.runId);
            props.onClose();
          }}
          onClose={props.onClose}
        />
      )}
    </Overlay>
  );
}

function CheckpointList(props: {
  readonly entries: ReadonlyArray<ListEntry<RevertTarget>>;
  readonly onChoose: (target: RevertTarget) => void;
  readonly onFork: (target: RevertTarget) => void;
  readonly onClose: () => void;
}) {
  return (
    <FilterList
      entries={props.entries}
      visibleRows={16}
      onChoose={props.onChoose}
      onClose={props.onClose}
      ctrlActions={{ f: props.onFork }}
    />
  );
}
