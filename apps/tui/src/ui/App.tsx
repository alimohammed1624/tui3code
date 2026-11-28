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
  ProjectEntry,
  ProjectId,
  RunId,
  ProviderInteractionMode,
  RuntimeMode,
  ServerConfig,
  ThreadId,
  VcsStatusResult,
} from "@t3tools/contracts";
import { detectComposerTrigger, type ComposerTrigger } from "@t3tools/shared/composerTrigger";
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
import {
  prepareAttachment,
  searchProjectEntries,
  terminalEnvironment,
  vcsEnvironment,
  type TurnAttachment,
} from "../state/workspace.ts";
import { CheckpointsPanel } from "./CheckpointsPanel.tsx";
import {
  applyReplacement,
  MAX_MENU_ITEMS,
  pathMenuItems,
  skillMenuItems,
  slashMenuItems,
  type ComposerMenuItem,
} from "./composerMenu.ts";
import { DiffViewer } from "./DiffViewer.tsx";
import { GitPanel } from "./GitPanel.tsx";
import { PlanPanel, planImplementationPrompt, type ProposedPlan } from "./PlanPanel.tsx";
import { nextTerminalId, TerminalDrawer, useThreadTerminals } from "./TerminalDrawer.tsx";
import { HelpOverlay } from "./HelpOverlay.tsx";
import { Overlay } from "./Overlay.tsx";
import { ModelPicker, RuntimeModePicker, TraitsPicker } from "./Pickers.tsx";
import { ApprovalPanel, UserInputPanel } from "./RequestPanel.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { colors } from "./theme.ts";
import { Timeline } from "./Timeline.tsx";

type Focus = "sidebar" | "timeline" | "composer" | "terminal";
type OverlayKind =
  | "help"
  | "model"
  | "traits"
  | "access"
  | "diff"
  | "git"
  | "checkpoints"
  | "plan"
  | "attach";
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
  readonly workspace: Actions.NewThreadWorkspace;
}

interface PendingAttachment {
  readonly path: string;
  readonly attachment: TurnAttachment;
}

const EMPTY_DRAFT: DraftSettings = {
  modelSelection: null,
  runtimeMode: null,
  interactionMode: "default",
  workspace: { kind: "local" },
};

const EMPTY_SHELL_ATOM = Atom.make<EnvironmentThreadShell | null>(null);
const EMPTY_THREAD_ATOM = Atom.make(
  AsyncResult.success<EnvironmentThreadState>(EMPTY_ENVIRONMENT_THREAD_STATE),
);
const EMPTY_REQUESTS: PendingThreadRequests = { approvals: [], userInputs: [] };
const EMPTY_REQUESTS_ATOM = Atom.make<PendingThreadRequests | null>(EMPTY_REQUESTS);
const EMPTY_CHECKPOINTS_ATOM = Atom.make<ReadonlyArray<ThreadCheckpointSummary>>([]);
const EMPTY_CONFIG_ATOM = Atom.make<ServerConfig | null>(null);
const EMPTY_QUEUE_ATOM = Atom.make<ThreadQueueWorkflowState | null>(null);
const NO_BRANCH_ATOM = Atom.make<AsyncResult.AsyncResult<VcsStatusResult, never>>(
  AsyncResult.initial(),
);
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

function truncate(text: string, max: number): string {
  const line = text.split("\n")[0] ?? "";
  if (max < 2) return "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

function elapsed(fromIso: string | null | undefined, now: number): string {
  if (!fromIso) return "";
  const seconds = Math.max(0, Math.floor((now - Date.parse(fromIso)) / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export function App() {
  const renderer = useRenderer();
  const { width, height } = useTerminalDimensions();
  const [focus, setFocus] = useState<Focus>("sidebar");
  const [overlay, setOverlay] = useState<OverlayKind | null>(null);
  const [cursor, setCursor] = useState(0);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [expandWork, setExpandWork] = useState(false);
  const [draft, setDraft] = useState<DraftSettings>(EMPTY_DRAFT);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [extraTerminals, setExtraTerminals] = useState<Record<string, ReadonlyArray<string>>>({});
  const [activeTerminals, setActiveTerminals] = useState<Record<string, string>>({});
  const [trigger, setTrigger] = useState<ComposerTrigger | null>(null);
  const [menuIndex, setMenuIndex] = useState(0);
  const [menuDismissed, setMenuDismissed] = useState<string | null>(null);
  const [pathEntries, setPathEntries] = useState<ReadonlyArray<ProjectEntry>>([]);
  const pathSearchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [attachments, setAttachments] = useState<ReadonlyArray<PendingAttachment>>([]);
  const [freshArmed, setFreshArmed] = useState(false);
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

  const workspaceCwd =
    shell?.worktreePath ?? threadProject?.workspaceRoot ?? draftProject?.workspaceRoot ?? null;
  const cwdEnvironmentId = threadRef?.environmentId ?? selection?.environmentId ?? null;
  const branchResult = useAtomValue(
    cwdEnvironmentId === null || workspaceCwd === null
      ? NO_BRANCH_ATOM
      : vcsEnvironment.status({ environmentId: cwdEnvironmentId, input: { cwd: workspaceCwd } }),
  );
  const branchStatus = AsyncResult.getOrElse(branchResult, () => null);

  const terminalKey = threadRef ? `${threadRef.environmentId}:${threadRef.threadId}` : null;
  const serverTerminals = useThreadTerminals(
    threadRef?.environmentId ?? null,
    threadRef?.threadId ?? null,
  );
  const terminalIds = (() => {
    const ids = serverTerminals.map((terminal) => terminal.terminalId);
    for (const id of terminalKey === null ? [] : (extraTerminals[terminalKey] ?? [])) {
      if (!ids.includes(id)) ids.push(id);
    }
    return ids.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  })();
  const activeTerminalId =
    terminalKey === null
      ? null
      : (activeTerminals[terminalKey] ?? terminalIds[0] ?? nextTerminalId([]));
  const shownTerminalIds =
    activeTerminalId === null || terminalIds.includes(activeTerminalId)
      ? terminalIds
      : [...terminalIds, activeTerminalId];
  const terminalVisible =
    terminalOpen && threadRef !== null && workspaceCwd !== null && activeTerminalId !== null;

  const latestPlan: ProposedPlan | null = (() => {
    const items = projection?.visibleTurnItems ?? [];
    for (let index = items.length - 1; index >= 0; index -= 1) {
      const item = items[index]!.item;
      if (item.type === "proposed_plan" && !item.streaming) {
        return { planId: item.planId, markdown: item.markdown };
      }
    }
    return null;
  })();
  const promptForRun = (runId: RunId): string | null => {
    for (const entry of projection?.visibleTurnItems ?? []) {
      const item = entry.item;
      if (item.type === "user_message" && item.runId === runId) return item.text;
    }
    return null;
  };

  const selectedProvider =
    config?.providers.find(
      (provider) => provider.instanceId === settings?.modelSelection.instanceId,
    ) ?? null;
  const hasMessages = (projection?.visibleTurnItems.length ?? 0) > 0;
  const freshSessionAvailable =
    threadRef !== null && hasMessages && config?.environment.capabilities.freshContext === true;
  const triggerKey =
    trigger === null ? null : `${trigger.kind}:${trigger.rangeStart}:${trigger.query}`;
  const menuItems: ReadonlyArray<ComposerMenuItem> =
    trigger === null || focus !== "composer" || triggerKey === menuDismissed
      ? []
      : trigger.kind === "slash-command"
        ? slashMenuItems({
            trigger,
            provider: selectedProvider,
            cwd: workspaceCwd,
            sideChatAvailable: threadRef !== null,
            freshSessionAvailable,
          })
        : trigger.kind === "path"
          ? pathMenuItems(pathEntries)
          : trigger.kind === "skill"
            ? skillMenuItems(trigger, selectedProvider, workspaceCwd)
            : [];
  const menuActive = menuItems.length > 0;
  const menuSelected = Math.min(menuIndex, Math.max(0, menuItems.length - 1));

  const searchPaths = (query: string) => {
    if (pathSearchTimer.current !== null) clearTimeout(pathSearchTimer.current);
    if (cwdEnvironmentId === null || workspaceCwd === null) return;
    const environmentForSearch = cwdEnvironmentId;
    const cwd = workspaceCwd;
    pathSearchTimer.current = setTimeout(() => {
      void Actions.run(searchProjectEntries, {
        environmentId: environmentForSearch,
        input: { cwd, query: query.slice(0, 256).trim(), limit: 20 },
      }).then((result) => {
        if (result.ok) setPathEntries(result.value.entries);
      });
    }, 120);
  };

  const syncTrigger = () => {
    const composer = composerRef.current;
    if (composer === null) return;
    const next = detectComposerTrigger(composer.plainText, composer.cursorOffset);
    if (
      trigger?.kind !== next?.kind ||
      trigger?.query !== next?.query ||
      trigger?.rangeStart !== next?.rangeStart
    ) {
      setMenuIndex(0);
    }
    setTrigger(next);
    if (next?.kind === "path") searchPaths(next.query);
  };

  const chooseMenuItem = (item: ComposerMenuItem) => {
    const composer = composerRef.current;
    if (composer === null || trigger === null) return;
    const replacement = item.action.kind === "replace" ? item.action.text : "";
    const next = applyReplacement(composer.plainText, trigger, replacement);
    composer.setText(next.text);
    composer.cursorOffset = next.cursor;
    setTrigger(null);
    if (item.action.kind === "model") setOverlay("model");
    if (item.action.kind === "clear") {
      setFreshArmed(true);
      notify("The next message starts a fresh session.", colors.info);
    }
  };

  const resetComposerExtras = () => {
    setAttachments([]);
    setFreshArmed(false);
    setTrigger(null);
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
      resetComposerExtras();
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
    setDraft(EMPTY_DRAFT);
    resetComposerExtras();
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
    if (text === "" && attachments.length === 0) return;
    if (settings === null) {
      notify("No model is available. Enable a provider on the server.");
      return;
    }
    const extras: Actions.MessageExtras = {
      attachments: attachments.map((entry) => entry.attachment),
      ...(freshArmed ? { freshContext: true } : {}),
    };
    setSending(true);
    if (selection?.kind === "draft") {
      const result = await Actions.startNewThread(
        selection.environmentId,
        selection.projectId,
        text,
        settings,
        draft.workspace,
        extras,
      );
      setSending(false);
      if (!result.ok) return notify(result.error);
      composer.clear();
      resetComposerExtras();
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
    const side = /^\/(?:side|btw)\s+([\s\S]+)$/.exec(text);
    if (side !== null) {
      const fork = await Actions.forkSideChat(threadRef, "Side chat");
      if (!fork.ok) {
        setSending(false);
        return notify(fork.error);
      }
      const sideRef = { environmentId: threadRef.environmentId, threadId: fork.value };
      const result = await Actions.sendMessage(
        sideRef,
        side[1]!.trim(),
        { ...settings, interactionMode: "default" },
        { attachments: extras.attachments ?? [] },
      );
      setSending(false);
      if (!result.ok) return notify(result.error);
      composer.clear();
      resetComposerExtras();
      setSelection({ kind: "thread", ...sideRef });
      notify("Side chat started. Ctrl+B to go back to the thread list.", colors.info);
      return;
    }
    const result = await Actions.sendMessage(threadRef, text, settings, extras);
    setSending(false);
    if (!result.ok) return notify(result.error);
    composer.clear();
    resetComposerExtras();
    if (running) notify("Queued; it runs after the current turn.", colors.info);
  };

  const implementPlan = async (plan: ProposedPlan, inNewThread: boolean) => {
    if (threadRef === null || settings === null || shell === null) return;
    const prompt = planImplementationPrompt(plan);
    const buildSettings = { ...settings, interactionMode: "default" as const };
    const sourceProposedPlan = { threadId: threadRef.threadId, planId: plan.planId };
    if (inNewThread) {
      const result = await Actions.startNewThread(
        threadRef.environmentId,
        shell.projectId,
        prompt,
        buildSettings,
        { kind: "local" },
        { sourceProposedPlan },
      );
      if (!result.ok) return notify(result.error);
      setSelection({
        kind: "thread",
        environmentId: threadRef.environmentId,
        threadId: result.value,
      });
      return;
    }
    if (settings.interactionMode !== "default") {
      const mode = await Actions.setInteractionMode(threadRef, "default");
      if (!mode.ok) return notify(mode.error);
    }
    const result = await Actions.sendMessage(threadRef, prompt, buildSettings, {
      sourceProposedPlan,
    });
    if (!result.ok) notify(result.error);
  };

  const attachPath = async (path: string) => {
    if (cwdEnvironmentId === null) return;
    const resolved = path.startsWith("~/") ? `${process.env.HOME ?? ""}${path.slice(1)}` : path;
    const result = await prepareAttachment(cwdEnvironmentId, resolved);
    if (!result.ok) return notify(result.error);
    setAttachments((current) => [...current, { path: resolved, attachment: result.value }]);
    notify(`Attached ${result.value.name}.`, colors.success);
  };

  const openTerminal = (create: boolean) => {
    if (terminalKey === null || workspaceCwd === null) {
      notify("Open a thread to use its terminal.", colors.muted);
      return;
    }
    if (create) {
      const id = nextTerminalId(shownTerminalIds);
      setExtraTerminals((current) => ({
        ...current,
        [terminalKey]: [...(current[terminalKey] ?? []), id],
      }));
      setActiveTerminals((current) => ({ ...current, [terminalKey]: id }));
    }
    setTerminalOpen(true);
    setFocus("terminal");
  };

  const cycleTerminal = (step: number) => {
    if (terminalKey === null || activeTerminalId === null || shownTerminalIds.length < 2) return;
    const index = shownTerminalIds.indexOf(activeTerminalId);
    const next =
      shownTerminalIds[(index + step + shownTerminalIds.length) % shownTerminalIds.length]!;
    setActiveTerminals((current) => ({ ...current, [terminalKey]: next }));
  };

  const closeTerminal = (terminalId: string) => {
    if (terminalKey === null || threadRef === null) return;
    void Actions.run(terminalEnvironment.close, {
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, terminalId },
    });
    const remaining = shownTerminalIds.filter((id) => id !== terminalId);
    setExtraTerminals((current) => ({
      ...current,
      [terminalKey]: (current[terminalKey] ?? []).filter((id) => id !== terminalId),
    }));
    if (remaining.length === 0) {
      setActiveTerminals((current) => {
        const { [terminalKey]: _closed, ...rest } = current;
        return rest;
      });
      setTerminalOpen(false);
      setFocus("composer");
      return;
    }
    setActiveTerminals((current) => ({ ...current, [terminalKey]: remaining[0]! }));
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
    // Terminals send Ctrl+` as NUL, which arrives as Ctrl+Space.
    if (key.ctrl && (key.name === "space" || key.name === "`" || key.sequence === "\u0000")) {
      key.preventDefault();
      if (terminalVisible && focus === "terminal") {
        setTerminalOpen(false);
        setFocus("composer");
      } else if (terminalVisible) {
        setFocus("terminal");
      } else {
        openTerminal(false);
      }
      return;
    }
    if (focus === "terminal" && terminalVisible) {
      if (!key.meta) return;
      const handled = (() => {
        switch (key.name) {
          case "up":
            setFocus("composer");
            return true;
          case "t":
            openTerminal(true);
            return true;
          case "left":
            cycleTerminal(-1);
            return true;
          case "right":
            cycleTerminal(1);
            return true;
          case "w":
            if (activeTerminalId !== null) closeTerminal(activeTerminalId);
            return true;
          default: {
            const slot = /^[1-9]$/.test(key.name)
              ? shownTerminalIds[Number(key.name) - 1]
              : undefined;
            if (slot === undefined || terminalKey === null) return false;
            setActiveTerminals((current) => ({ ...current, [terminalKey]: slot }));
            return true;
          }
        }
      })();
      if (handled) key.preventDefault();
      return;
    }
    if (focus === "composer" && menuActive) {
      const choose = () => {
        const item = menuItems[menuSelected];
        if (item !== undefined) chooseMenuItem(item);
      };
      switch (key.name) {
        case "up":
          key.preventDefault();
          return setMenuIndex(Math.max(0, menuSelected - 1));
        case "down":
          key.preventDefault();
          return setMenuIndex(Math.min(menuItems.length - 1, menuSelected + 1));
        case "tab":
          key.preventDefault();
          return choose();
        case "return":
          if (key.shift) break;
          key.preventDefault();
          return choose();
        case "escape":
          key.preventDefault();
          return setMenuDismissed(triggerKey);
      }
    }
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
      const order = terminalVisible ? [...FOCUS_ORDER, "terminal" as const] : FOCUS_ORDER;
      const index = order.indexOf(focus);
      const step = key.shift ? -1 : 1;
      return setFocus(order[(index + step + order.length) % order.length]!);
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
          case "g":
            if (cwdEnvironmentId !== null && workspaceCwd !== null) setOverlay("git");
            else notify("Select a thread or project first.", colors.muted);
            return true;
          case "y":
            if (threadRef !== null) setOverlay("checkpoints");
            return true;
          case "p":
            if (latestPlan !== null) setOverlay("plan");
            else notify("This thread has no proposed plan yet.", colors.muted);
            return true;
          case "f":
            if (selection !== null) setOverlay("attach");
            return true;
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
              <box flexGrow={1} padding={1} flexDirection="column">
                <text fg={colors.muted}>
                  {draft.workspace.kind === "worktree"
                    ? `The thread starts with your first message in a new worktree from ${draft.workspace.baseBranch}${draft.workspace.branch ? ` on ${draft.workspace.branch}` : ""}.`
                    : `The thread starts with your first message in ${draftProject?.workspaceRoot ?? "the project"}.`}
                </text>
                <text fg={colors.dim}>Ctrl+G picks a worktree or branch.</text>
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
          {menuActive ? (
            <box
              border
              borderStyle="rounded"
              borderColor={colors.border}
              flexDirection="column"
              flexShrink={0}
              backgroundColor={colors.panel}
            >
              {menuItems
                .slice(
                  Math.max(
                    0,
                    Math.min(menuSelected - MAX_MENU_ITEMS + 1, menuItems.length - MAX_MENU_ITEMS),
                  ),
                )
                .slice(0, MAX_MENU_ITEMS)
                .map((item) => (
                  <text
                    key={item.id}
                    bg={item.id === menuItems[menuSelected]?.id ? colors.selection : colors.panel}
                  >
                    <span fg={colors.text}>{` ${item.label}`}</span>
                    {item.description ? (
                      <span fg={colors.dim}>
                        {`  ${truncate(item.description, width - sidebarWidth - item.label.length - 8)}`}
                      </span>
                    ) : null}
                  </text>
                ))}
              <text fg={colors.dim}> ↑↓ choose · Tab/Enter insert · Esc dismiss</text>
            </box>
          ) : null}
          {attachments.length > 0 || freshArmed ? (
            <box flexDirection="row" paddingLeft={1} paddingRight={1} flexShrink={0}>
              <text>
                {freshArmed ? <span fg={colors.info}>[fresh session] </span> : null}
                {attachments.map((entry) => (
                  <span
                    key={entry.path}
                    fg={colors.accent}
                  >{`[📎 ${entry.attachment.name}] `}</span>
                ))}
                {attachments.length > 0 ? <span fg={colors.dim}>Ctrl+F attach more</span> : null}
              </text>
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
              onContentChange={syncTrigger}
              onCursorChange={syncTrigger}
              textColor={colors.text}
              placeholderColor={colors.dim}
              flexGrow={1}
            />
          </box>
          {terminalVisible &&
          threadRef !== null &&
          workspaceCwd !== null &&
          activeTerminalId !== null ? (
            <TerminalDrawer
              target={{
                environmentId: threadRef.environmentId,
                threadId: threadRef.threadId,
                cwd: workspaceCwd,
                worktreePath: shell?.worktreePath ?? null,
              }}
              terminalIds={shownTerminalIds}
              activeId={activeTerminalId}
              focused={focus === "terminal" && overlay === null}
              height={Math.max(8, Math.floor(height * 0.4))}
              onExit={closeTerminal}
            />
          ) : null}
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
          {branchStatus?.isRepo ? (
            <span fg={colors.muted}>
              {`· ⎇ ${branchStatus.refName ?? "detached"}${branchStatus.hasWorkingTreeChanges ? "*" : ""} `}
            </span>
          ) : null}
          {sending ? <span fg={colors.muted}>· sending… </span> : null}
          {flash ? <span fg={flash.color}>{`· ${flash.text}`}</span> : null}
        </text>
        <text fg={colors.dim}>Ctrl+O model · Ctrl+G git · Ctrl+` terminal · F1 keys</text>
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
      {overlay === "git" && cwdEnvironmentId !== null && workspaceCwd !== null ? (
        <GitPanel
          target={{
            environmentId: cwdEnvironmentId,
            cwd:
              selection?.kind === "draft"
                ? (draftProject?.workspaceRoot ?? workspaceCwd)
                : workspaceCwd,
            threadId: threadRef?.threadId,
            projectId:
              shell?.projectId ?? (selection?.kind === "draft" ? selection.projectId : undefined),
          }}
          draft={
            selection?.kind === "draft"
              ? {
                  workspace: draft.workspace,
                  onChange: (workspace) => setDraft({ ...draft, workspace }),
                }
              : undefined
          }
          onClose={() => setOverlay(null)}
          notify={notify}
        />
      ) : null}
      {overlay === "checkpoints" && threadRef !== null ? (
        <CheckpointsPanel
          checkpoints={checkpoints}
          promptForRun={promptForRun}
          running={running}
          onClose={() => setOverlay(null)}
          onRevert={(target, restoreFiles) => {
            void Actions.revertCheckpoint(threadRef, { ...target, restoreFiles }).then((result) =>
              result.ok
                ? notify(
                    restoreFiles ? "Rewound; files restored." : "Rewound the conversation.",
                    colors.success,
                  )
                : notify(result.error),
            );
          }}
          onFork={(runId) => {
            void Actions.forkFromRun(threadRef, runId, `${title} fork`).then((result) => {
              if (!result.ok) return notify(result.error);
              setSelection({
                kind: "thread",
                environmentId: threadRef.environmentId,
                threadId: result.value,
              });
              notify("Forked into a new thread.", colors.success);
            });
          }}
        />
      ) : null}
      {overlay === "plan" && latestPlan !== null && threadRef !== null ? (
        <PlanPanel
          plan={latestPlan}
          environmentId={threadRef.environmentId}
          cwd={workspaceCwd}
          onClose={() => setOverlay(null)}
          notify={notify}
          onImplement={(inNewThread) => {
            setOverlay(null);
            void implementPlan(latestPlan, inNewThread);
          }}
          onFeedback={() => {
            setOverlay(null);
            setFocus("composer");
            if (settings?.interactionMode !== "plan") void toggleInteractionMode();
            notify("Type your feedback; the agent revises the plan.", colors.info);
          }}
        />
      ) : null}
      {overlay === "attach" ? (
        <AttachOverlay
          onClose={() => setOverlay(null)}
          onAttach={(path) => {
            setOverlay(null);
            void attachPath(path);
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

function AttachOverlay(props: {
  readonly onAttach: (path: string) => void;
  readonly onClose: () => void;
}) {
  useKeyboard((key: KeyEvent) => {
    if (key.name === "escape") {
      key.preventDefault();
      props.onClose();
    }
  });
  return (
    <Overlay title="Attach a file" width={80} height={8} footer="Enter attaches · Esc cancels">
      <text fg={colors.muted}>Path on this machine (images go inline; other files upload)</text>
      <box border borderStyle="rounded" borderColor={colors.borderFocused} height={3}>
        <input
          focused
          placeholder="~/Pictures/screenshot.png"
          textColor={colors.text}
          placeholderColor={colors.dim}
          onSubmit={(value) => {
            const path = String(value).trim();
            if (path) props.onAttach(path);
          }}
        />
      </box>
    </Overlay>
  );
}
