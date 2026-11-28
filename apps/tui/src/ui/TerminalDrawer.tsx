import { EmbeddedTerminalRenderable } from "@opentui/core";
import { useAtomMount, useAtomSubscribe, useAtomValue } from "@effect/atom-react";
import { extend } from "@opentui/react";
import {
  INITIAL_TERMINAL_OUTPUT_CURSOR,
  readTerminalOutputUpdate,
  type TerminalBufferState,
} from "@t3tools/client-runtime/state/terminal";
import type { EnvironmentId, TerminalSummary, ThreadId } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useEffect, useMemo, useRef, useState } from "react";

import { appAtomRegistry } from "../connection/runtime.ts";
import { fileReporter } from "../log.ts";
import { terminalEnvironment } from "../state/workspace.ts";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { colors } from "./theme.ts";

declare module "@opentui/react" {
  interface OpenTUIComponents {
    "embedded-terminal": typeof EmbeddedTerminalRenderable;
  }
}

extend({ "embedded-terminal": EmbeddedTerminalRenderable });

const EMPTY_SUMMARIES: ReadonlyArray<TerminalSummary> = [];
const NO_METADATA_ATOM = Atom.make(
  AsyncResult.success<ReadonlyArray<TerminalSummary>>(EMPTY_SUMMARIES),
);
const decoder = new TextDecoder();

export interface TerminalTarget {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly cwd: string;
  readonly worktreePath: string | null;
}

/** Terminal ids are `term-N`, like the web and mobile apps', so all clients share them. */
export function nextTerminalId(existing: ReadonlyArray<string>): string {
  let index = 1;
  while (existing.includes(`term-${index}`)) index += 1;
  return `term-${index}`;
}

function writeTerminal(target: TerminalTarget, terminalId: string, data: string) {
  if (data.length === 0) return;
  void runAtomCommand(
    appAtomRegistry,
    terminalEnvironment.write,
    {
      environmentId: target.environmentId,
      input: { threadId: target.threadId, terminalId, data },
    },
    {},
    fileReporter,
  );
}

export function useThreadTerminals(
  environmentId: EnvironmentId | null,
  threadId: ThreadId | null,
): ReadonlyArray<TerminalSummary> {
  const metadata = useAtomValue(
    environmentId === null
      ? NO_METADATA_ATOM
      : terminalEnvironment.metadata({ environmentId, input: null }),
  );
  if (environmentId === null || threadId === null) return EMPTY_SUMMARIES;
  const terminals = AsyncResult.getOrElse(metadata, () => EMPTY_SUMMARIES);
  return terminals.filter(
    (terminal) =>
      terminal.threadId === threadId && terminal.status !== "exited" && terminal.status !== "error",
  );
}

function TerminalPane(props: {
  readonly target: TerminalTarget;
  readonly terminalId: string;
  readonly focused: boolean;
  readonly rows: number;
  readonly onExit: () => void;
  /** Typed into the shell once it runs, like a project script. */
  readonly pendingInput?: string;
  readonly onInputSent?: () => void;
}) {
  const { target, terminalId } = props;
  const viewRef = useRef<EmbeddedTerminalRenderable | null>(null);
  const cursor = useRef(INITIAL_TERMINAL_OUTPUT_CURSOR);
  const [status, setStatus] = useState<TerminalBufferState["status"]>("starting");
  const [exited, setExited] = useState(false);
  const [session] = useState(() =>
    terminalEnvironment.createSession({
      target: { environmentId: target.environmentId, threadId: target.threadId, terminalId },
      gridSize: { cols: 80, rows: 12 },
      canOperate: () => true,
      onExit: () => setExited(true),
    }),
  );
  const { onExit } = props;
  // The session reports the shell's exit from outside React.
  useEffect(() => {
    if (exited) onExit();
  }, [exited, onExit]);
  // The first attach input opens the shell; later grids arrive through resize.
  const attachInput = useMemo(
    () => ({
      threadId: target.threadId,
      terminalId,
      cwd: target.cwd,
      worktreePath: target.worktreePath,
      cols: 80,
      rows: 12,
    }),
    [target.threadId, target.cwd, target.worktreePath, terminalId],
  );
  useAtomMount(session.driver({ kind: "attached", input: attachInput }));
  useAtomSubscribe(
    terminalEnvironment.attach({ environmentId: target.environmentId, input: attachInput }),
    (result) => {
      if (!AsyncResult.isSuccess(result)) return;
      const buffer = result.value;
      setStatus(buffer.status);
      const view = viewRef.current;
      if (view === null) return;
      const update = readTerminalOutputUpdate(buffer.output, cursor.current);
      cursor.current = update.cursor;
      // RIS clears the emulator before a replayed history.
      if (update.type === "reset") view.write(`\x1bc${update.data}`);
      else if (update.type === "append") view.write(update.data);
    },
    { immediate: true },
  );

  useEffect(() => {
    const view = viewRef.current;
    if (view === null) return;
    if (props.focused) view.focus();
    else view.blur();
  }, [props.focused]);

  const { pendingInput, onInputSent } = props;
  const sentInput = useRef<string | null>(null);
  // The shell opens on the server; the script waits until it runs.
  useEffect(() => {
    if (pendingInput === undefined || status !== "running" || sentInput.current === pendingInput) {
      return;
    }
    sentInput.current = pendingInput;
    writeTerminal(target, terminalId, pendingInput);
    onInputSent?.();
  }, [pendingInput, status, onInputSent, target, terminalId]);

  const write = (data: string) => writeTerminal(target, terminalId, data);

  return (
    <box flexDirection="column" height={props.rows} flexShrink={0}>
      <embedded-terminal
        ref={viewRef}
        height={Math.max(1, props.rows - (status !== "running" && status !== "starting" ? 1 : 0))}
        width="100%"
        maxScrollback={5000}
        onData={(bytes) => write(decoder.decode(bytes))}
        onTerminalResize={(cols, rows) => session.reportGridSize({ cols, rows })}
      />
      {status !== "running" && status !== "starting" ? (
        <text fg={colors.muted}>{`Shell ${status}.`}</text>
      ) : null}
    </box>
  );
}

/** The thread's terminals: a tab row and the active shell below it. */
export function TerminalDrawer(props: {
  readonly target: TerminalTarget;
  readonly terminalIds: ReadonlyArray<string>;
  readonly activeId: string;
  readonly focused: boolean;
  readonly height: number;
  readonly onExit: (terminalId: string) => void;
  readonly pendingInputs?: Readonly<Record<string, string>>;
  readonly onInputSent?: (terminalId: string) => void;
}) {
  const pendingInput = props.pendingInputs?.[props.activeId];
  return (
    <box
      border
      borderStyle="rounded"
      borderColor={props.focused ? colors.borderFocused : colors.border}
      title={" Terminal "}
      bottomTitle={
        props.focused
          ? " Ctrl+` hide · Alt+Up leave · Alt+T new · Alt+←/→ or Alt+1-9 switch · Alt+W close "
          : " Ctrl+` to focus "
      }
      flexDirection="column"
      height={props.height}
      flexShrink={0}
    >
      <text>
        {props.terminalIds.map((id) => (
          <span
            key={id}
            fg={id === props.activeId ? colors.accent : colors.muted}
          >{` ${id === props.activeId ? "▸" : " "}${id} `}</span>
        ))}
      </text>
      <TerminalPane
        key={`${props.target.threadId}:${props.activeId}`}
        target={props.target}
        terminalId={props.activeId}
        focused={props.focused}
        rows={Math.max(1, props.height - 3)}
        onExit={() => props.onExit(props.activeId)}
        {...(pendingInput === undefined ? {} : { pendingInput })}
        onInputSent={() => props.onInputSent?.(props.activeId)}
      />
    </box>
  );
}
