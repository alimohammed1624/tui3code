import type { KeyEvent, ScrollBoxRenderable, TextareaRenderable } from "@opentui/core";
import { useAtomValue } from "@effect/atom-react";
import { useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  EMPTY_ENVIRONMENT_THREAD_STATE,
  type EnvironmentThreadState,
} from "@t3tools/client-runtime/state/threads";
import type { ThreadCheckpointSummary } from "@t3tools/client-runtime/state/thread-checkpoints";
import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import type { ThreadQueueWorkflowState } from "@t3tools/client-runtime/state/thread-workflows";
import type {
  EnvironmentId,
  ModelSelection,
  ProjectId,
  ProviderInteractionMode,
  RuntimeMode,
  ServerConfig,
  ThreadId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useEffect, useRef, useState } from "react";

import { APP_NAME } from "../config.ts";
import * as Actions from "../state/actions.ts";
import {
  environmentThreadDetails,
  environmentThreads,
  environmentThreadShells,
  serverEnvironment,
  sidebarEnvironmentsAtom,
  threadEnvironment,
} from "../state/atoms.ts";
import {
  buildSidebarRows,
  defaultModelSelection,
  defaultRuntimeMode,
  interactionModeLabel,
  isThreadRunning,
  modelLabel,
  runtimeModeLabel,
  type SidebarRow,
} from "../state/selectors.ts";
import { DiffViewer } from "./DiffViewer.tsx";
import { HelpOverlay } from "./HelpOverlay.tsx";
import { ModelPicker, RuntimeModePicker, TraitsPicker } from "./Pickers.tsx";
import { ApprovalPanel, UserInputPanel } from "./RequestPanel.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { colors } from "./theme.ts";
import { Timeline } from "./Timeline.tsx";

type Focus = "sidebar" | "timeline" | "composer";
type OverlayKind = "help" | "model" | "traits" | "access" | "diff";
type Selection =
  | { readonly kind: "thread"; readonly environmentId: EnvironmentId; readonly threadId: ThreadId }
  | {
      readonly kind: "draft";
      readonly environmentId: EnvironmentId;
      readonly projectId: ProjectId;
    };

interface DraftSettings {
  readonly modelSelection: ModelSelection | null;
  readonly runtimeMode: RuntimeMode | null;
  readonly interactionMode: ProviderInteractionMode;
}

const EMPTY_SHELL_ATOM = Atom.make<EnvironmentThreadShell | null>(null);
const EMPTY_THREAD_ATOM = Atom.make(
  AsyncResult.success<EnvironmentThreadState>(EMPTY_ENVIRONMENT_THREAD_STATE),
);
const EMPTY_REQUESTS: PendingThreadRequests = { approvals: [], userInputs: [] };
const EMPTY_REQUESTS_ATOM = Atom.make<PendingThreadRequests | null>(EMPTY_REQUESTS);
const EMPTY_CHECKPOINTS_ATOM = Atom.make<ReadonlyArray<ThreadCheckpointSummary>>([]);
const EMPTY_CONFIG_ATOM = Atom.make<ServerConfig | null>(null);
const EMPTY_QUEUE_ATOM = Atom.make<ThreadQueueWorkflowState | null>(null);
const FOCUS_ORDER: ReadonlyArray<Focus> = ["sidebar", "timeline", "composer"];

function visit(target: Actions.ThreadTarget, opened: boolean) {
  void Actions.run(threadEnvironment.visit, {
    environmentId: target.environmentId,
    input: {
      threadId: target.threadId,
      visitedAt: new Date().toISOString(),
      ...(opened ? { opened } : {}),
    },
  });
}

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  // A running turn shows its elapsed time.
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

function elapsed(fromIso: string | null | undefined, now: number): string {
  if (!fromIso) return "";
  const seconds = Math.max(0, Math.floor((now - Date.parse(fromIso)) / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export function App() {
  const renderer = useRenderer();
  const { width } = useTerminalDimensions();
  const [focus, setFocus] = useState<Focus>("sidebar");
  const [overlay, setOverlay] = useState<OverlayKind | null>(null);
  const [cursor, setCursor] = useState(0);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [expandWork, setExpandWork] = useState(false);
  const [draft, setDraft] = useState<DraftSettings>({
    modelSelection: null,
    runtimeMode: null,
    interactionMode: "default",
  });
  const [flash, setFlash] = useState<{ readonly text: string; readonly color: string } | null>(
    null,
  );
  const [sending, setSending] = useState(false);
  const quitArmedAt = useRef(0);
  const composerRef = useRef<TextareaRenderable | null>(null);
  const timelineRef = useRef<ScrollBoxRenderable | null>(null);

  const environments = useAtomValue(sidebarEnvironmentsAtom);
  const threads = useAtomValue(environmentThreadShells.navigationThreadShellsAtom);
  const rows = buildSidebarRows(environments, threads, collapsed);

  // The selection is state, so this reference stays stable between renders.
  const threadRef = selection?.kind === "thread" ? selection : null;
  const environmentId = selection?.environmentId ?? environments[0]?.environmentId ?? null;
  const config = useAtomValue(
    environmentId === null ? EMPTY_CONFIG_ATOM : serverEnvironment.configValueAtom(environmentId),
  );
  const shell = useAtomValue(
    threadRef === null ? EMPTY_SHELL_ATOM : environmentThreadShells.threadShellAtom(threadRef),
  );
  const threadResult = useAtomValue(
    threadRef === null
      ? EMPTY_THREAD_ATOM
      : environmentThreads.stateAtom(threadRef.environmentId, threadRef.threadId),
  );
  const requests =
    useAtomValue(
      threadRef === null
        ? EMPTY_REQUESTS_ATOM
        : environmentThreadDetails.pendingRequestsAtom(threadRef),
    ) ?? EMPTY_REQUESTS;
  const checkpoints = useAtomValue(
    threadRef === null
      ? EMPTY_CHECKPOINTS_ATOM
      : environmentThreadDetails.checkpointSummariesAtom(threadRef),
  );
  const queue = useAtomValue(
    threadRef === null ? EMPTY_QUEUE_ATOM : environmentThreadDetails.queueWorkflowAtom(threadRef),
  );
  const queuedRuns = queue?.queuedRuns ?? [];
  const queuedCount = queuedRuns.length;
  const threadState = AsyncResult.getOrElse(threadResult, () => EMPTY_ENVIRONMENT_THREAD_STATE);
  const projection = Option.getOrNull(threadState.data);

  const draftProject =
    selection?.kind === "draft"
      ? (environments
          .find((environment) => environment.environmentId === selection.environmentId)
          ?.projects.find((project) => project.id === selection.projectId) ?? null)
      : null;
  const threadProject =
    shell === null
      ? null
      : (environments
          .find((environment) => environment.environmentId === shell.environmentId)
          ?.projects.find((project) => project.id === shell.projectId) ?? null);
  const settings: Actions.TurnSettings | null =
    selection?.kind === "thread"
      ? shell === null
        ? null
        : {
            modelSelection: shell.modelSelection,
            runtimeMode: shell.runtimeMode,
            interactionMode: shell.interactionMode,
          }
      : selection?.kind === "draft"
        ? (() => {
            const modelSelection =
              draft.modelSelection ?? defaultModelSelection(config, draftProject);
            return modelSelection === null
              ? null
              : {
                  modelSelection,
                  runtimeMode: draft.runtimeMode ?? defaultRuntimeMode(config),
                  interactionMode: draft.interactionMode,
                };
          })()
        : null;

  const running = shell !== null && isThreadRunning(shell);
  const now = useNow(running);
  const approval = requests.approvals[0] ?? null;
  const userInput = approval === null ? (requests.userInputs[0] ?? null) : null;
  const activeKey = threadRef ? `thread:${threadRef.environmentId}:${threadRef.threadId}` : null;

  const notify = (text: string, color: string = colors.danger) => {
    setFlash({ text, color });
    setTimeout(() => setFlash((current) => (current?.text === text ? null : current)), 6000);
  };

  // A turn that finishes while its thread is on screen has been read.
  const wasRunning = useRef(false);
  useEffect(() => {
    const ended = wasRunning.current && !running;
    wasRunning.current = running;
    if (ended && threadRef !== null) visit(threadRef, false);
  }, [running, threadRef]);

  const openRow = (row: SidebarRow | undefined) => {
    if (row === undefined) return;
    if (row.kind === "thread") {
      setSelection({ kind: "thread", environmentId: row.environmentId, threadId: row.threadId });
      visit(row, true);
      setFocus("composer");
    } else if (row.kind === "project") {
      const next = new Set(collapsed);
      if (next.has(row.key)) next.delete(row.key);
      else next.add(row.key);
      setCollapsed(next);
    }
  };

  const startDraft = (environmentIdForDraft: EnvironmentId, projectId: ProjectId) => {
    setSelection({ kind: "draft", environmentId: environmentIdForDraft, projectId });
    setDraft({ modelSelection: null, runtimeMode: null, interactionMode: "default" });
    setFocus("composer");
  };

  const currentProject = (): { environmentId: EnvironmentId; projectId: ProjectId } | null => {
    if (selection?.kind === "draft") return selection;
    if (shell !== null) return { environmentId: shell.environmentId, projectId: shell.projectId };
    const row = rows[cursor];
    if (row !== undefined && row.kind !== "environment") {
      return { environmentId: row.environmentId, projectId: row.projectId };
    }
    const first = rows.find((entry) => entry.kind === "project");
    return first?.kind === "project" ? first : null;
  };

  const send = async () => {
    const composer = composerRef.current;
    if (composer === null || sending) return;
    const text = composer.plainText.trim();
    if (text === "") return;
    if (settings === null) {
      notify("No model is available. Enable a provider on the server.");
      return;
    }
    setSending(true);
    if (selection?.kind === "draft") {
      const result = await Actions.startNewThread(
        selection.environmentId,
        selection.projectId,
        text,
        settings,
      );
      setSending(false);
      if (!result.ok) return notify(result.error);
      composer.clear();
      setSelection({
        kind: "thread",
        environmentId: selection.environmentId,
        threadId: result.value,
      });
      return;
    }
    if (threadRef === null) {
      setSending(false);
      return;
    }
    const result = await Actions.sendMessage(threadRef, text, settings);
    setSending(false);
    if (!result.ok) return notify(result.error);
    composer.clear();
    if (running) notify("Queued; it runs after the current turn.", colors.info);
  };

  const stop = async () => {
    if (threadRef === null || !running) return false;
    const result = await Actions.interrupt(threadRef);
    if (!result.ok) notify(result.error);
    else notify("Stopping…", colors.muted);
    return true;
  };

  const applyModel = async (modelSelection: ModelSelection) => {
    if (selection?.kind === "draft") return setDraft({ ...draft, modelSelection });
    if (threadRef === null) return;
    const result = await Actions.setModelSelection(threadRef, modelSelection);
    if (!result.ok) notify(result.error);
  };

  const applyRuntimeMode = async (runtimeMode: RuntimeMode) => {
    if (selection?.kind === "draft") return setDraft({ ...draft, runtimeMode });
    if (threadRef === null) return;
    const result = await Actions.setRuntimeMode(threadRef, runtimeMode);
    if (!result.ok) notify(result.error);
  };

  const toggleInteractionMode = async () => {
    if (settings === null) return;
    const next: ProviderInteractionMode = settings.interactionMode === "plan" ? "default" : "plan";
    if (selection?.kind === "draft") return setDraft({ ...draft, interactionMode: next });
    if (threadRef === null) return;
    const result = await Actions.setInteractionMode(threadRef, next);
    if (!result.ok) notify(result.error);
  };

  const quit = () => {
    renderer.destroy();
    process.exit(0);
  };

  useKeyboard((key: KeyEvent) => {
    if (overlay !== null) return;
    if (key.ctrl && key.name === "q") return quit();
    if (key.ctrl && key.name === "c") {
      key.preventDefault();
      void stop().then((stopped) => {
        if (stopped) return;
        if (Date.now() - quitArmedAt.current < 2000) return quit();
        quitArmedAt.current = Date.now();
        notify("Press Ctrl+C again to quit.", colors.muted);
      });
      return;
    }
    if (key.name === "f1" || (key.name === "?" && focus !== "composer")) {
      key.preventDefault();
      return setOverlay("help");
    }
    if (key.name === "tab" && !key.ctrl && userInput === null) {
      key.preventDefault();
      const index = FOCUS_ORDER.indexOf(focus);
      const step = key.shift ? -1 : 1;
      return setFocus(FOCUS_ORDER[(index + step + FOCUS_ORDER.length) % FOCUS_ORDER.length]!);
    }
    if (key.ctrl) {
      const handled = (() => {
        switch (key.name) {
          case "b":
            setFocus("sidebar");
            return true;
          case "l":
            setFocus("composer");
            return true;
          case "o":
            if (settings !== null || selection !== null) setOverlay("model");
            return true;
          case "k":
            if (settings !== null) setOverlay("traits");
            return true;
          case "a":
            if (settings !== null) setOverlay("access");
            return true;
          case "t":
            void toggleInteractionMode();
            return true;
          case "d":
            if (threadRef !== null) setOverlay("diff");
            return true;
          case "e":
            setExpandWork(!expandWork);
            return true;
          case "r":
            if (threadRef !== null && queuedCount > 0) {
              void Actions.resumeQueue(threadRef).then((result) => {
                if (!result.ok) notify(result.error);
              });
            }
            return true;
          case "x": {
            const lastQueued = queuedRuns.at(-1);
            if (threadRef !== null && lastQueued !== undefined) {
              void Actions.cancelQueuedRun(threadRef, lastQueued.run.id).then((result) => {
                if (!result.ok) notify(result.error);
              });
            }
            return true;
          }
          case "n": {
            const project = currentProject();
            if (project !== null) startDraft(project.environmentId, project.projectId);
            return true;
          }
          default:
            return false;
        }
      })();
      if (handled) {
        key.preventDefault();
        return;
      }
    }
    if (focus === "composer") {
      if (key.name === "escape") {
        key.preventDefault();
        void stop();
      }
      return;
    }
    if (focus === "sidebar") {
      key.preventDefault();
      switch (key.name) {
        case "j":
        case "down":
          return setCursor((current) => Math.min(rows.length - 1, current + 1));
        case "k":
        case "up":
          return setCursor((current) => Math.max(0, current - 1));
        case "g":
          return setCursor(key.shift ? rows.length - 1 : 0);
        case "return":
        case "l":
        case "right":
          return openRow(rows[cursor]);
        case "n": {
          const row = rows[cursor];
          if (row !== undefined && row.kind !== "environment")
            startDraft(row.environmentId, row.projectId);
          return;
        }
      }
      return;
    }
    if (focus === "timeline") {
      const scroll = timelineRef.current;
      if (scroll === null) return;
      if (key.name === "j") scroll.scrollBy(1);
      else if (key.name === "k") scroll.scrollBy(-1);
      else if (key.name === "g" && key.shift) scroll.scrollTo(scroll.scrollHeight);
      else if (key.name === "g") scroll.scrollTo(0);
      else if (key.name === "space") scroll.scrollBy(scroll.viewport.height - 2);
      else return;
      key.preventDefault();
    }
  });

  const sidebarWidth = Math.min(40, Math.max(26, Math.floor(width * 0.28)));
  const title =
    selection?.kind === "draft"
      ? `New thread · ${draftProject?.title ?? ""}`
      : (projection?.thread.title ?? shell?.title ?? APP_NAME);
  const statusText = running
    ? `● ${shell?.runtime?.status ?? "running"} ${elapsed(shell?.runtime?.activityStartedAt ?? shell?.latestRun?.startedAt, now)}`
    : shell?.runtime?.lastError
      ? "✗ error"
      : "";
  const lastError = shell?.runtime?.lastError ?? null;

  return (
    <box flexDirection="column" width="100%" height="100%" backgroundColor={colors.bg}>
      <box flexDirection="row" flexGrow={1}>
        <Sidebar
          rows={rows}
          cursor={cursor}
          activeKey={activeKey}
          focused={focus === "sidebar"}
          width={sidebarWidth}
        />
        <box flexDirection="column" flexGrow={1}>
          <box
            border
            borderStyle="rounded"
            borderColor={focus === "timeline" ? colors.borderFocused : colors.border}
            title={` ${title} `}
            flexDirection="column"
            flexGrow={1}
          >
            {selection === null ? (
              <box flexGrow={1} alignItems="center" justifyContent="center" flexDirection="column">
                <text fg={colors.accent}>
                  <b>{APP_NAME}</b>
                </text>
                <text fg={colors.muted}>Pick a thread on the left, or press n on a project.</text>
                <text fg={colors.dim}>F1 or ? for keys</text>
              </box>
            ) : selection.kind === "draft" ? (
              <box flexGrow={1} padding={1}>
                <text fg={colors.muted}>
                  {`The thread starts with your first message in ${draftProject?.workspaceRoot ?? "the project"}.`}
                </text>
              </box>
            ) : threadState.status === "empty" && projection === null ? (
              <box flexGrow={1} padding={1}>
                <text fg={colors.muted}>Loading thread…</text>
              </box>
            ) : (
              <Timeline
                visibleTurnItems={projection?.visibleTurnItems ?? []}
                expandWork={expandWork}
                workspaceRoot={shell?.worktreePath ?? threadProject?.workspaceRoot ?? null}
                focused={focus === "timeline"}
                scrollRef={timelineRef}
                footer={
                  lastError && !running ? (
                    <box marginTop={1}>
                      <text fg={colors.danger}>{`✗ ${lastError}`}</text>
                    </box>
                  ) : null
                }
              />
            )}
          </box>
          {approval !== null && threadRef !== null ? (
            <ApprovalPanel
              approval={approval}
              remaining={requests.approvals.length}
              active={overlay === null}
              onRespond={(decision) => {
                void Actions.respondToApproval(threadRef, approval.requestId, decision).then(
                  (result) => {
                    if (!result.ok) notify(result.error);
                  },
                );
              }}
            />
          ) : null}
          {userInput !== null && threadRef !== null ? (
            <UserInputPanel
              key={userInput.requestId}
              request={userInput}
              active={overlay === null}
              onSubmit={(answers) => {
                void Actions.respondToUserInput(threadRef, userInput.requestId, answers).then(
                  (result) => {
                    if (!result.ok) notify(result.error);
                  },
                );
              }}
              onDismiss={() => {
                void Actions.dismissUserInput(threadRef, userInput.requestId);
              }}
            />
          ) : null}
          {queuedCount > 0 ? (
            <box flexDirection="column" paddingLeft={1} paddingRight={1} flexShrink={0}>
              <text fg={colors.info}>
                {`Queued${queue?.isHeld ? " (held)" : ""} · Ctrl+R send now · Ctrl+X remove last`}
              </text>
              {queuedRuns.map((queued, index) => (
                <text key={queued.run.id} fg={colors.muted}>
                  {`  ${index + 1}. ${queued.text.split("\n")[0] ?? ""}`}
                </text>
              ))}
            </box>
          ) : null}
          <box
            border
            borderStyle="rounded"
            borderColor={focus === "composer" ? colors.borderFocused : colors.border}
            title={
              selection === null
                ? " Message "
                : ` ${settings ? modelLabel(config, settings.modelSelection) : "no model"} `
            }
            flexDirection="column"
            height={approval !== null || userInput !== null ? 3 : 7}
            flexShrink={0}
          >
            <textarea
              ref={composerRef}
              focused={
                focus === "composer" && overlay === null && approval === null && userInput === null
              }
              placeholder={
                approval !== null
                  ? "Answer the approval above first."
                  : userInput !== null
                    ? "Answer the question above first."
                    : running
                      ? "Type to queue a follow-up · Esc stops the turn"
                      : selection === null
                        ? "Select a thread first"
                        : "Message · Enter sends · Shift+Enter new line"
              }
              keyBindings={[
                { name: "return", action: "submit" },
                { name: "return", shift: true, action: "newline" },
                { name: "j", ctrl: true, action: "newline" },
              ]}
              onSubmit={() => void send()}
              textColor={colors.text}
              placeholderColor={colors.dim}
              flexGrow={1}
            />
          </box>
        </box>
      </box>
      <box flexDirection="row" height={1} paddingLeft={1} paddingRight={1}>
        <text flexGrow={1}>
          {settings ? (
            <span fg={settings.interactionMode === "plan" ? colors.user : colors.accent}>
              {`${interactionModeLabel(settings.interactionMode)} `}
            </span>
          ) : null}
          {settings ? (
            <span fg={colors.muted}>{`· ${runtimeModeLabel(settings.runtimeMode)} `}</span>
          ) : null}
          {queuedCount > 0 ? <span fg={colors.info}>{`· ${queuedCount} queued `}</span> : null}
          {statusText ? (
            <span fg={running ? colors.success : colors.danger}>{`· ${statusText} `}</span>
          ) : null}
          {sending ? <span fg={colors.muted}>· sending… </span> : null}
          {flash ? <span fg={flash.color}>{`· ${flash.text}`}</span> : null}
        </text>
        <text fg={colors.dim}>Ctrl+O model · Ctrl+T plan · Ctrl+D diff · F1 keys</text>
      </box>
      {overlay === "help" ? <HelpOverlay onClose={() => setOverlay(null)} /> : null}
      {overlay === "model" ? (
        <ModelPicker
          config={config}
          current={settings?.modelSelection ?? null}
          onClose={() => setOverlay(null)}
          onChoose={(modelSelection) => {
            setOverlay(null);
            void applyModel(modelSelection);
          }}
        />
      ) : null}
      {overlay === "traits" && settings !== null ? (
        <TraitsPicker
          config={config}
          current={settings.modelSelection}
          onClose={() => setOverlay(null)}
          onApply={(modelSelection) => {
            setOverlay(null);
            void applyModel(modelSelection);
          }}
        />
      ) : null}
      {overlay === "access" && settings !== null ? (
        <RuntimeModePicker
          current={settings.runtimeMode}
          onClose={() => setOverlay(null)}
          onChoose={(mode) => {
            setOverlay(null);
            void applyRuntimeMode(mode);
          }}
        />
      ) : null}
      {overlay === "diff" && threadRef !== null ? (
        <DiffViewer
          environmentId={threadRef.environmentId}
          threadId={threadRef.threadId}
          checkpoints={checkpoints}
          onClose={() => setOverlay(null)}
        />
      ) : null}
    </box>
  );
}
