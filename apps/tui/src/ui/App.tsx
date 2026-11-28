import type { KeyEvent, ScrollBoxRenderable, TextareaRenderable } from "@opentui/core";
import { useAtomValue } from "@effect/atom-react";
import { useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/react";
import { inferProjectTitleFromPath } from "@t3tools/client-runtime/state/projects";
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
  OrchestrationProjectShell,
  ProjectEntry,
  ProjectId,
  ProjectScript,
  PullRequestListEntry,
  RunId,
  ProviderInteractionMode,
  RuntimeMode,
  ServerConfig,
  ThreadId,
  VcsStatusResult,
} from "@t3tools/contracts";
import { detectComposerTrigger, type ComposerTrigger } from "@t3tools/shared/composerTrigger";
import { projectScriptTerminalInput } from "@t3tools/shared/projectScripts";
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
  COMMAND_SPECS,
  commandKeyLabel,
  type KeyContext,
  matchCommand,
  resolveBindings,
  type TuiCommandId,
} from "../state/keymap.ts";
import { listPullRequests } from "../state/integrations.ts";
import { startThreadNotifications } from "../state/notifications.ts";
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
import { ArchivedPanel, type ArchivedAction } from "./ArchivedPanel.tsx";
import { CheckpointsPanel } from "./CheckpointsPanel.tsx";
import { CommandPalette, type PaletteAction } from "./CommandPalette.tsx";
import { ContentSearch, FileBrowser, FilePicker, FileViewer, type OpenFile } from "./Files.tsx";
import {
  ActionMenu,
  ConfirmPrompt,
  type MenuItem,
  newScriptId,
  parseSnoozeDuration,
  projectMenuItems,
  snoozePresetsFor,
  TextPrompt,
  threadMenuItems,
} from "./Menus.tsx";
import {
  applyReplacement,
  MAX_MENU_ITEMS,
  pathMenuItems,
  pullRequestMenuItems,
  skillMenuItems,
  slashMenuItems,
  type ComposerMenuItem,
} from "./composerMenu.ts";
import { DiffViewer } from "./DiffViewer.tsx";
import { GitPanel } from "./GitPanel.tsx";
import { PlanPanel, planImplementationPrompt, type ProposedPlan } from "./PlanPanel.tsx";
import { nextTerminalId, TerminalDrawer, useThreadTerminals } from "./TerminalDrawer.tsx";
import { HelpOverlay } from "./HelpOverlay.tsx";
import { IntegrationsPanel } from "./IntegrationsPanel.tsx";
import { IssuesPanel } from "./IssuesPanel.tsx";
import { PullRequestsPanel } from "./PullRequestsPanel.tsx";
import { ScheduledTasksPanel } from "./ScheduledTasksPanel.tsx";
import { ServersPanel } from "./ServersPanel.tsx";
import { SettingsPanel } from "./SettingsPanel.tsx";
import { UsagePanel } from "./UsagePanel.tsx";
import { WorkflowsPanel } from "./WorkflowsPanel.tsx";
import { Overlay } from "./Overlay.tsx";
import { ModelPicker, RuntimeModePicker, TraitsPicker } from "./Pickers.tsx";
import { ApprovalPanel, UserInputPanel } from "./RequestPanel.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { colors } from "./theme.ts";
import { Timeline } from "./Timeline.tsx";
import { blockElementId, buildTimelineBlocks, findInBlocks } from "./timelineModel.ts";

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
  | "attach"
  | "palette"
  | "filePicker"
  | "files"
  | "contentSearch"
  | "viewer"
  | "menu"
  | "prompt"
  | "confirm"
  | "archived"
  | "settings"
  | "pullRequests"
  | "issues"
  | "scheduled"
  | "workflows"
  | "usage"
  | "integrations"
  | "servers";

interface MenuState {
  readonly title: string;
  readonly items: ReadonlyArray<MenuItem>;
  readonly onChoose: (id: string) => void;
}

interface PromptState {
  readonly title: string;
  readonly label: string;
  readonly initial?: string;
  readonly placeholder?: string;
  readonly onSubmit: (value: string) => void;
}

interface ConfirmState {
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
  readonly onConfirm: () => void;
}

interface ProjectRef {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}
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

/** Snooze labels and wake-ups move by the minute. */
function useMinuteTick() {
  const [now, setNow] = useState(() => Date.now());
  // A clock outside React.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** Items with submenus become "Parent: child" rows, for the palette. */
function flattenMenu(items: ReadonlyArray<MenuItem>): ReadonlyArray<MenuItem> {
  return items.flatMap((item) =>
    item.children
      ? item.children.map((child) => ({
          ...child,
          label: `${item.label}: ${child.label}`,
          ...(item.disabled ? { disabled: true } : {}),
        }))
      : [item],
  );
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
  // The cursor follows its row by key, so pinning or snoozing a thread keeps it selected.
  const [cursorAt, setCursorAt] = useState<{ readonly key: string | null; readonly index: number }>(
    {
      key: null,
      index: 0,
    },
  );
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
  const [pullRequestEntries, setPullRequestEntries] = useState<ReadonlyArray<PullRequestListEntry>>(
    [],
  );
  const [attachments, setAttachments] = useState<ReadonlyArray<PendingAttachment>>([]);
  const [freshArmed, setFreshArmed] = useState(false);
  const [flash, setFlash] = useState<{ readonly text: string; readonly color: string } | null>(
    null,
  );
  const [sending, setSending] = useState(false);
  const [viewerFile, setViewerFile] = useState<OpenFile | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [prompt, setPrompt] = useState<PromptState | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findIndex, setFindIndex] = useState(0);
  const [pendingInputs, setPendingInputs] = useState<
    Record<string, Readonly<Record<string, string>>>
  >({});
  const minuteNow = useMinuteTick();
  const quitArmedAt = useRef(0);
  const composerRef = useRef<TextareaRenderable | null>(null);
  const timelineRef = useRef<ScrollBoxRenderable | null>(null);

  const environments = useAtomValue(sidebarEnvironmentsAtom);
  const threads = useAtomValue(environmentThreadShells.navigationThreadShellsAtom);
  const rows = buildSidebarRows(environments, threads, collapsed, new Date(minuteNow));
  const keyedCursor =
    cursorAt.key === null ? -1 : rows.findIndex((row) => row.key === cursorAt.key);
  const cursor =
    keyedCursor !== -1 ? keyedCursor : Math.min(cursorAt.index, Math.max(0, rows.length - 1));
  const setCursor = (next: number | ((current: number) => number)) => {
    const index = typeof next === "function" ? next(cursor) : next;
    setCursorAt({ key: rows[index]?.key ?? null, index });
  };

  // The selection is state, so this reference stays stable between renders.
  const threadRef = selection?.kind === "thread" ? selection : null;
  // With nothing selected, pages open on a server that is up rather than the first one saved.
  const environmentId =
    selection?.environmentId ??
    (environments.find((environment) => environment.phase === "connected") ?? environments[0])
      ?.environmentId ??
    null;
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
  const bindings = resolveBindings(config?.keybindings);

  const notifyRef = useRef(notify);
  const activeKeyRef = useRef(activeKey);
  // Notifications read the open thread and the latest notify from outside React.
  useEffect(() => {
    notifyRef.current = notify;
    activeKeyRef.current = activeKey;
  });
  // Thread events reach the desktop through the renderer for as long as the app runs.
  useEffect(
    () =>
      startThreadNotifications(renderer, {
        activeThreadKey: () => activeKeyRef.current,
        onNotice: (text) => notifyRef.current(text, colors.info),
      }),
    [renderer],
  );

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
            : trigger.kind === "pull-request"
              ? pullRequestMenuItems(pullRequestEntries)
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

  const searchPullRequests = (query: string) => {
    if (pathSearchTimer.current !== null) clearTimeout(pathSearchTimer.current);
    const project = currentProject();
    if (project === null) return;
    pathSearchTimer.current = setTimeout(() => {
      const trimmed = query.trim().slice(0, 200);
      void Actions.run(listPullRequests, {
        environmentId: project.environmentId,
        input: {
          state: "all",
          projectId: project.projectId,
          limit: 20,
          ...(trimmed === "" ? {} : { query: trimmed }),
        },
      }).then((result) => {
        if (result.ok) setPullRequestEntries(result.value.entries);
      });
    }, 200);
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
    if (next?.kind === "pull-request") searchPullRequests(next.query);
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

  const copy = (text: string, what: string) => {
    const copied = renderer.copyToClipboardOSC52(text);
    notify(
      copied ? `Copied ${what}.` : "This terminal does not support clipboard writes.",
      copied ? colors.success : colors.muted,
    );
  };

  const report = (result: Actions.ActionResult<unknown>, success?: string) => {
    if (!result.ok) notify(result.error);
    else if (success) notify(success, colors.success);
  };

  const ask = (next: PromptState) => {
    setPrompt(next);
    setOverlay("prompt");
  };
  const confirmThen = (next: ConfirmState) => {
    setConfirm(next);
    setOverlay("confirm");
  };
  const openMenu = (next: MenuState) => {
    setMenu(next);
    setOverlay("menu");
  };

  const shellFor = (target: Actions.ThreadTarget) =>
    threads.find(
      (thread) => thread.environmentId === target.environmentId && thread.id === target.threadId,
    ) ?? null;
  const projectFor = (target: ProjectRef): OrchestrationProjectShell | null =>
    environments
      .find((environment) => environment.environmentId === target.environmentId)
      ?.projects.find((project) => project.id === target.projectId) ?? null;

  const openThread = (target: Actions.ThreadTarget, searchQuery?: string) => {
    setSelection({
      kind: "thread",
      environmentId: target.environmentId,
      threadId: target.threadId,
    });
    resetComposerExtras();
    setFindOpen(false);
    void Actions.run(threadEnvironment.visit, {
      environmentId: target.environmentId,
      input: {
        threadId: target.threadId,
        visitedAt: new Date().toISOString(),
        opened: true,
        ...(searchQuery ? { searchQuery } : {}),
      },
    });
    const index = rows.findIndex(
      (row) =>
        row.kind === "thread" &&
        row.environmentId === target.environmentId &&
        row.threadId === target.threadId,
    );
    if (index !== -1) setCursor(index);
    setFocus("composer");
  };

  const runScript = (project: OrchestrationProjectShell, script: ProjectScript) => {
    if (
      terminalKey === null ||
      workspaceCwd === null ||
      shell === null ||
      shell.projectId !== project.id
    ) {
      notify(`Open a thread in ${project.title} to run its scripts.`, colors.muted);
      return;
    }
    const id = nextTerminalId(shownTerminalIds);
    setExtraTerminals((current) => ({
      ...current,
      [terminalKey]: [...(current[terminalKey] ?? []), id],
    }));
    setActiveTerminals((current) => ({ ...current, [terminalKey]: id }));
    setPendingInputs((current) => ({
      ...current,
      [terminalKey]: { ...current[terminalKey], [id]: projectScriptTerminalInput(script.command) },
    }));
    setTerminalOpen(true);
    setFocus("terminal");
  };

  const runThreadAction = (id: string, target: Actions.ThreadTarget) => {
    setOverlay(null);
    const thread = shellFor(target);
    if (thread === null) return notify("That thread is not loaded.");
    const project = projectFor({
      environmentId: target.environmentId,
      projectId: thread.projectId,
    });
    switch (id) {
      case "pin":
        return void Actions.pinThread(target).then((result) => report(result, "Pinned."));
      case "unpin":
        return void Actions.unpinThread(target).then((result) => report(result, "Unpinned."));
      case "settle":
        return void Actions.settleThread(target).then((result) => report(result, "Settled."));
      case "unsettle":
        return void Actions.unsettleThread(target).then((result) =>
          report(result, "Back in the active list."),
        );
      case "unsnooze":
        return void Actions.unsnoozeThread(target).then((result) => report(result, "Woken."));
      case "mark-unread":
        return void Actions.markThreadUnread(target).then((result) =>
          report(result, "Marked unread."),
        );
      case "regenerate-title":
        return void Actions.regenerateThreadTitle(target).then((result) =>
          report(result, "Regenerating the title…"),
        );
      case "archive":
        return void Actions.archiveThread(target).then((result) =>
          report(result, "Archived. Shift+A in the thread list shows archived threads."),
        );
      case "rename":
        return ask({
          title: "Rename thread",
          label: "Title",
          initial: thread.title,
          onSubmit: (title) => {
            setOverlay(null);
            void Actions.renameThread(target, title).then((result) => report(result, "Renamed."));
          },
        });
      case "delete":
        return confirmThen({
          title: "Delete thread",
          message: `Delete "${thread.title}" and its messages? This cannot be undone.`,
          confirmLabel: "delete",
          onConfirm: () => {
            setOverlay(null);
            if (threadRef?.threadId === target.threadId) setSelection(null);
            void Actions.deleteThread(target).then((result) => report(result, "Deleted."));
          },
        });
      case "copy-path":
        return copy(thread.worktreePath ?? project?.workspaceRoot ?? "", "the path");
      case "copy-branch":
        return copy(thread.branch ?? "", "the branch");
      case "copy-thread-id":
        return copy(thread.id, "the thread ID");
      case "snooze:custom":
        return ask({
          title: "Snooze until",
          label: "How long: 45m, 3h, 2d, 1h30m",
          placeholder: "3h",
          onSubmit: (text) => {
            const until = parseSnoozeDuration(text, new Date());
            if (until === null) return notify(`"${text}" is not a duration like 45m, 3h or 2d.`);
            setOverlay(null);
            void Actions.snoozeThread(target, until).then((result) => report(result, "Snoozed."));
          },
        });
      default: {
        if (!id.startsWith("snooze:")) return;
        const preset = snoozePresetsFor(config?.settings ?? null, new Date()).find(
          (entry) => `snooze:${entry.id}` === id,
        );
        if (preset === undefined) return notify("That snooze time has passed. Choose another.");
        return void Actions.snoozeThread(target, preset.snoozedUntil).then((result) =>
          report(result, `Snoozed${preset.whenLabel ? ` until ${preset.whenLabel}` : ""}.`),
        );
      }
    }
  };

  const runProjectAction = (id: string, target: ProjectRef) => {
    setOverlay(null);
    const project = projectFor(target);
    if (project === null) return notify("That project is not loaded.");
    const scripts = project.scripts ?? [];
    switch (id) {
      case "new-thread":
        return startDraft(target.environmentId, target.projectId);
      case "pin":
      case "unpin":
        return void Actions.updateProject(target, { pinned: id === "pin" }).then((result) =>
          report(result, id === "pin" ? "Project pinned." : "Project unpinned."),
        );
      case "archive":
      case "unarchive":
        return void Actions.updateProject(target, { archived: id === "archive" }).then((result) =>
          report(
            result,
            id === "archive"
              ? "Project archived. Shift+A in the thread list shows it."
              : "Project restored.",
          ),
        );
      case "rename":
        return ask({
          title: "Rename project",
          label: "Title",
          initial: project.title,
          onSubmit: (title) => {
            setOverlay(null);
            void Actions.updateProject(target, { title }).then((result) =>
              report(result, "Renamed."),
            );
          },
        });
      case "copy-path":
        return copy(project.workspaceRoot, "the path");
      case "remove":
        return confirmThen({
          title: "Remove project",
          message: `Remove "${project.title}" and its threads? Files on disk are not touched.`,
          confirmLabel: "remove",
          onConfirm: () => {
            setOverlay(null);
            if (selection !== null && currentProject()?.projectId === target.projectId) {
              setSelection(null);
            }
            void Actions.removeProject(target).then((result) => report(result, "Removed."));
          },
        });
      case "script:add":
        return ask({
          title: "Add script",
          label: "Name",
          placeholder: "Dev server",
          onSubmit: (name) =>
            ask({
              title: `Add script · ${name}`,
              label: "Command (runs in the thread's terminal)",
              placeholder: "bun run dev",
              onSubmit: (command) => {
                setOverlay(null);
                const script: ProjectScript = {
                  id: newScriptId(name, scripts),
                  name,
                  command,
                  icon: "play",
                  runOnWorktreeCreate: false,
                };
                void Actions.updateProject(target, { scripts: [...scripts, script] }).then(
                  (result) => report(result, `Added ${name}.`),
                );
              },
            }),
        });
      default: {
        const run = /^script:run:(.+)$/.exec(id);
        const remove = /^script:remove:(.+)$/.exec(id);
        const script = scripts.find((entry) => entry.id === (run ?? remove)?.[1]);
        if (script === undefined) return;
        if (run) return runScript(project, script);
        return void Actions.updateProject(target, {
          scripts: scripts.filter((entry) => entry.id !== script.id),
        }).then((result) => report(result, `Removed ${script.name}.`));
      }
    }
  };

  const threadMenuFor = (target: Actions.ThreadTarget) => {
    const thread = shellFor(target);
    if (thread === null) return null;
    return threadMenuItems(
      thread,
      snoozePresetsFor(config?.settings ?? null, new Date()),
      new Date(),
    );
  };

  const openThreadMenu = (target: Actions.ThreadTarget) => {
    const items = threadMenuFor(target);
    if (items === null) return;
    openMenu({
      title: shellFor(target)?.title ?? "Thread",
      items,
      onChoose: (id) => runThreadAction(id, target),
    });
  };

  const projectMenuFor = (target: ProjectRef) => {
    const project = projectFor(target);
    if (project === null) return null;
    return projectMenuItems(project, shell?.projectId === project.id && workspaceCwd !== null);
  };

  const openProjectMenu = (target: ProjectRef) => {
    const items = projectMenuFor(target);
    if (items === null) return;
    openMenu({
      title: projectFor(target)?.title ?? "Project",
      items,
      onChoose: (id) => runProjectAction(id, target),
    });
  };

  const addProject = () => {
    const environmentForProject = environmentId;
    if (environmentForProject === null) return notify("Connect to a server first.");
    ask({
      title: "Add project",
      label: "Folder on the server's machine (created if missing)",
      placeholder: "/home/me/code/my-app",
      onSubmit: (path) => {
        setOverlay(null);
        void Actions.addProject(environmentForProject, path, inferProjectTitleFromPath(path)).then(
          (result) => report(result, `Added ${inferProjectTitleFromPath(path)}.`),
        );
      },
    });
  };

  const onArchivedAction = async (action: ArchivedAction) => {
    if (environmentId === null) return;
    switch (action.kind) {
      case "unarchive-project":
        return report(
          await Actions.updateProject(
            { environmentId, projectId: action.projectId },
            { archived: false },
          ),
          "Project restored.",
        );
      case "remove-project":
        return report(
          await Actions.removeProject({ environmentId, projectId: action.projectId }),
          "Project removed.",
        );
      case "unarchive-thread":
        return report(
          await Actions.unarchiveThread({ environmentId, threadId: action.threadId }),
          "Thread restored.",
        );
      case "delete-thread":
        return report(
          await Actions.deleteThread({ environmentId, threadId: action.threadId }),
          "Thread deleted.",
        );
      case "open-thread":
        setOverlay(null);
        setSelection({ kind: "thread", environmentId, threadId: action.threadId });
        setFocus("timeline");
        notify("Archived thread. u in Shift+A restores it.", colors.muted);
        return;
    }
  };

  const threadRows = rows.filter((row) => row.kind === "thread");
  const goToThreadRow = (index: number) => {
    const row = threadRows[index];
    if (row?.kind === "thread") openThread(row);
  };
  const stepThread = (step: number) => {
    if (threadRows.length === 0) return;
    const index = threadRows.findIndex((row) => row.key === activeKey);
    goToThreadRow(index === -1 ? 0 : (index + step + threadRows.length) % threadRows.length);
  };

  const workspaceTarget =
    cwdEnvironmentId !== null && workspaceCwd !== null
      ? { environmentId: cwdEnvironmentId, cwd: workspaceCwd }
      : null;
  const needWorkspace = (next: OverlayKind) => {
    if (workspaceTarget === null) notify("Select a thread or project first.", colors.muted);
    else setOverlay(next);
  };

  const sidebarTarget = () => {
    const row = rows[cursor];
    if (focus === "sidebar" && row?.kind === "thread") return { thread: row } as const;
    if (focus === "sidebar" && row?.kind === "project") return { project: row } as const;
    if (threadRef !== null) return { thread: threadRef } as const;
    return null;
  };

  const runCommand = (command: TuiCommandId) => {
    switch (command) {
      case "commandPalette.toggle":
        return setOverlay("palette");
      case "filePicker.toggle":
        return needWorkspace("filePicker");
      case "projectSearch.toggle":
        return needWorkspace("contentSearch");
      case "tui.files.browse":
        return needWorkspace("files");
      case "chat.find":
        if (threadRef === null) return notify("Open a thread to find in it.", colors.muted);
        setFindOpen(true);
        setFindQuery("");
        setFindIndex(0);
        return setFocus("composer");
      case "chat.new": {
        const project = currentProject();
        if (project !== null) startDraft(project.environmentId, project.projectId);
        return;
      }
      case "sidebar.toggle":
        return setFocus(focus === "sidebar" ? "composer" : "sidebar");
      case "tui.focus.composer":
        return setFocus("composer");
      case "workspace.focusNext":
      case "workspace.focusPrevious": {
        const order = terminalVisible ? [...FOCUS_ORDER, "terminal" as const] : FOCUS_ORDER;
        const step = command === "workspace.focusNext" ? 1 : -1;
        return setFocus(order[(order.indexOf(focus) + step + order.length) % order.length]!);
      }
      case "modelPicker.toggle":
        if (settings !== null || selection !== null) setOverlay("model");
        return;
      case "composer.effort":
        if (settings !== null) setOverlay("traits");
        return;
      case "tui.accessMode":
        if (settings !== null) setOverlay("access");
        return;
      case "tui.togglePlanMode":
        return void toggleInteractionMode();
      case "diff.toggle":
        if (threadRef !== null) setOverlay("diff");
        return;
      case "tui.expandWork":
        return setExpandWork(!expandWork);
      case "tui.git":
        return needWorkspace("git");
      case "terminal.toggle":
        if (terminalVisible && focus === "terminal") {
          setTerminalOpen(false);
          return setFocus("composer");
        }
        if (terminalVisible) return setFocus("terminal");
        return openTerminal(false);
      case "terminal.new":
        return openTerminal(true);
      case "terminal.close":
        if (activeTerminalId !== null && terminalVisible) closeTerminal(activeTerminalId);
        return;
      case "terminal.previous":
        return cycleTerminal(-1);
      case "terminal.next":
        return cycleTerminal(1);
      case "tui.terminal.leave":
        return setFocus("composer");
      case "tui.checkpoints":
        if (threadRef !== null) setOverlay("checkpoints");
        return;
      case "tui.plan":
        if (latestPlan !== null) setOverlay("plan");
        else notify("This thread has no proposed plan yet.", colors.muted);
        return;
      case "tui.attach":
        if (selection !== null) setOverlay("attach");
        return;
      case "thread.steerQueuedMessage":
        if (threadRef !== null && queuedCount > 0) {
          void Actions.resumeQueue(threadRef).then((result) => report(result));
        }
        return;
      case "tui.queue.removeLast": {
        const lastQueued = queuedRuns.at(-1);
        if (threadRef !== null && lastQueued !== undefined) {
          void Actions.cancelQueuedRun(threadRef, lastQueued.run.id).then((result) =>
            report(result),
          );
        }
        return;
      }
      case "thread.previous":
        return stepThread(-1);
      case "thread.next":
        return stepThread(1);
      case "thread.pin":
      case "thread.settle":
      case "thread.copyReference": {
        const target = sidebarTarget();
        if (target === null || !("thread" in target)) return;
        const thread = shellFor(target.thread);
        if (thread === null) return;
        if (command === "thread.copyReference") return copy(thread.id, "the thread ID");
        if (command === "thread.pin") {
          return runThreadAction(thread.pinnedAt === null ? "pin" : "unpin", target.thread);
        }
        return runThreadAction(
          thread.settledOverride === "settled" ? "unsettle" : "settle",
          target.thread,
        );
      }
      case "tui.thread.actions": {
        const target = sidebarTarget();
        if (target === null) return notify("Select a thread first.", colors.muted);
        if ("thread" in target) return openThreadMenu(target.thread);
        return openProjectMenu(target.project);
      }
      case "tui.archived":
        return setOverlay("archived");
      case "tui.settings":
        return environmentId === null ? notify("No server yet.") : setOverlay("settings");
      case "tui.pullRequests":
        return environmentId === null ? notify("No server yet.") : setOverlay("pullRequests");
      case "tui.issues":
        return environmentId === null ? notify("No server yet.") : setOverlay("issues");
      case "tui.scheduledTasks":
        return environmentId === null ? notify("No server yet.") : setOverlay("scheduled");
      case "tui.workflows":
        return environmentId === null ? notify("No server yet.") : setOverlay("workflows");
      case "usage.open":
        return environmentId === null ? notify("No server yet.") : setOverlay("usage");
      case "tui.integrations":
        return environmentId === null ? notify("No server yet.") : setOverlay("integrations");
      case "tui.servers":
        return setOverlay("servers");
      case "tui.project.add":
        return addProject();
      case "tui.help":
        return setOverlay("help");
      case "tui.quit":
        return quit();
      default: {
        const jump = /^thread\.jump\.([1-9])$/.exec(command);
        if (jump) return goToThreadRow(Number(jump[1]) - 1);
        const script = /^script\.(.+)\.run$/.exec(command);
        if (script && threadProject !== null) {
          const entry = (threadProject.scripts ?? []).find((item) => item.id === script[1]);
          if (entry) runScript(threadProject, entry);
        }
      }
    }
  };

  const findMatches =
    findOpen && projection !== null
      ? findInBlocks(
          buildTimelineBlocks(projection.visibleTurnItems),
          findQuery,
          shell?.worktreePath ?? threadProject?.workspaceRoot ?? null,
        )
      : [];
  const findCurrent =
    findMatches.length === 0 ? null : findMatches[Math.min(findIndex, findMatches.length - 1)]!;
  const stepFind = (step: number) => {
    if (findMatches.length === 0) return;
    setFindIndex(
      (Math.min(findIndex, findMatches.length - 1) + step + findMatches.length) %
        findMatches.length,
    );
  };
  const findBlockKey = findCurrent?.blockKey ?? null;
  // The timeline is a native scroll box; the match scrolls it.
  useEffect(() => {
    if (findBlockKey !== null) {
      timelineRef.current?.scrollChildIntoView(blockElementId(findBlockKey), {
        align: "start",
        inset: 1,
      });
    }
  }, [findBlockKey, timelineRef]);

  useKeyboard((key: KeyEvent) => {
    if (overlay !== null) return;
    const terminalFocused = focus === "terminal" && terminalVisible;
    const context: KeyContext = {
      terminalFocus: terminalFocused,
      composerFocus: focus === "composer",
      sidebarFocus: focus === "sidebar",
      timelineFocus: focus === "timeline",
      turnRunning: running,
      typing: focus === "composer" || findOpen,
    };
    if (terminalFocused) {
      const command = matchCommand(bindings, key, context);
      if (command !== null) {
        key.preventDefault();
        return runCommand(command);
      }
      const slot =
        key.meta && /^[1-9]$/.test(key.name) ? shownTerminalIds[Number(key.name) - 1] : undefined;
      if (slot !== undefined && terminalKey !== null) {
        key.preventDefault();
        setActiveTerminals((current) => ({ ...current, [terminalKey]: slot }));
      }
      return;
    }
    if (findOpen) {
      if (key.name === "escape") {
        key.preventDefault();
        return setFindOpen(false);
      }
      if (key.name === "down" || (key.name === "return" && !key.shift)) {
        key.preventDefault();
        return stepFind(1);
      }
      if (key.name === "up" || (key.name === "return" && key.shift)) {
        key.preventDefault();
        return stepFind(-1);
      }
    }
    if (focus === "composer" && menuActive && !findOpen) {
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
    if (key.name === "?" && focus !== "composer") {
      key.preventDefault();
      return setOverlay("help");
    }
    if (key.name === "tab" && !key.ctrl && userInput === null) {
      key.preventDefault();
      return runCommand(key.shift ? "workspace.focusPrevious" : "workspace.focusNext");
    }
    const command = matchCommand(bindings, key, context);
    if (command !== null) {
      key.preventDefault();
      return runCommand(command);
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
      const row = rows[cursor];
      const threadRow = row?.kind === "thread" ? row : null;
      const projectRow = row?.kind === "project" ? row : null;
      const thread = threadRow === null ? null : shellFor(threadRow);
      if (key.sequence === "+") return addProject();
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
          return openRow(row);
        case "n":
          if (row !== undefined && row.kind !== "environment") {
            startDraft(row.environmentId, row.projectId);
          }
          return;
        case "m":
        case ".":
          if (threadRow !== null) return openThreadMenu(threadRow);
          if (projectRow !== null) return openProjectMenu(projectRow);
          return;
        case "p":
          if (thread !== null && threadRow !== null) {
            return runThreadAction(thread.pinnedAt === null ? "pin" : "unpin", threadRow);
          }
          if (projectRow !== null) {
            return runProjectAction(projectRow.pinned ? "unpin" : "pin", projectRow);
          }
          return;
        case "r":
          if (threadRow !== null) return runThreadAction("rename", threadRow);
          if (projectRow !== null) return runProjectAction("rename", projectRow);
          return;
        case "s":
          if (thread !== null && threadRow !== null) {
            runThreadAction(
              thread.settledOverride === "settled" ? "unsettle" : "settle",
              threadRow,
            );
          }
          return;
        case "z": {
          if (threadRow === null) return;
          if (row?.kind === "thread" && row.indicator === "snoozed") {
            return runThreadAction("unsnooze", threadRow);
          }
          const snooze = threadMenuFor(threadRow)?.find((item) => item.id === "snooze");
          if (snooze?.disabled) return notify("This thread needs you first; it cannot snooze.");
          if (snooze?.children) {
            openMenu({
              title: "Snooze until",
              items: snooze.children,
              onChoose: (id) => runThreadAction(id, threadRow),
            });
          }
          return;
        }
        case "u":
          if (threadRow !== null) runThreadAction("mark-unread", threadRow);
          return;
        case "a":
          if (key.shift) return setOverlay("archived");
          if (threadRow !== null) return runThreadAction("archive", threadRow);
          if (projectRow !== null) return runProjectAction("archive", projectRow);
          return;
        case "x":
        case "delete":
          if (threadRow !== null) return runThreadAction("delete", threadRow);
          if (projectRow !== null) return runProjectAction("remove", projectRow);
          return;
      }
      return;
    }
    if (focus === "timeline") {
      const scroll = timelineRef.current;
      if (scroll === null) return;
      if (key.name === "j" || key.name === "down") scroll.scrollBy(1);
      else if (key.name === "k" || key.name === "up") scroll.scrollBy(-1);
      else if (key.name === "g" && key.shift) scroll.scrollTo(scroll.scrollHeight);
      else if (key.name === "g") scroll.scrollTo(0);
      else if (key.name === "space" || key.name === "pagedown") {
        scroll.scrollBy(scroll.viewport.height - 2);
      } else if (key.name === "pageup") scroll.scrollBy(-(scroll.viewport.height - 2));
      else return;
      key.preventDefault();
    }
  });

  const paletteActions: PaletteAction[] = [];
  if (threadRef !== null) {
    for (const item of flattenMenu(threadMenuFor(threadRef) ?? [])) {
      paletteActions.push({
        id: `thread:${item.id}`,
        title: item.label,
        group: "Thread",
        ...(item.disabled ? { disabled: true } : {}),
      });
    }
  }
  const paletteProject = currentProject();
  if (paletteProject !== null) {
    for (const item of flattenMenu(projectMenuFor(paletteProject) ?? [])) {
      if (item.id === "new-thread") continue;
      paletteActions.push({
        id: `project:${item.id}`,
        title: item.label.startsWith("Scripts: ") ? item.label.slice(9) : item.label,
        group: "Project",
        keywords: item.label.startsWith("Scripts: ") ? ["script", "scripts"] : [],
        ...(item.disabled ? { disabled: true } : {}),
      });
    }
  }
  for (const spec of COMMAND_SPECS) {
    if (/^thread\.jump\./.test(spec.id) || spec.id === "commandPalette.toggle") continue;
    if (spec.inTerminal && spec.id !== "terminal.toggle" && spec.id !== "terminal.new") continue;
    paletteActions.push({
      id: `cmd:${spec.id}`,
      title: spec.title,
      group: "Commands",
      keyLabel: commandKeyLabel(bindings, spec.id),
    });
  }

  const panelProject = currentProject();
  const panelProjectShell =
    panelProject === null
      ? null
      : (environments
          .find((environment) => environment.environmentId === panelProject.environmentId)
          ?.projects.find((project) => project.id === panelProject.projectId) ?? null);
  const panelEnvironment =
    environments.find((environment) => environment.environmentId === environmentId) ?? null;

  /** Puts a reference into the composer, as the web composer's mention chips do. */
  const insertIntoComposer = (text: string) => {
    const composer = composerRef.current;
    if (composer === null || selection === null) {
      return notify("Open a thread or start one first, then mention it.", colors.muted);
    }
    const current = composer.plainText;
    const next =
      current === "" || /\s$/.test(current) ? `${current}${text} ` : `${current} ${text} `;
    composer.setText(next);
    composer.cursorOffset = next.length;
    setOverlay(null);
    setFocus("composer");
  };

  const startThreadWithText = (projectId: ProjectId, text: string) => {
    if (environmentId === null) return;
    startDraft(environmentId, projectId);
    setOverlay(null);
    // The composer keeps its text across the selection change; set it once the draft shows.
    setTimeout(() => {
      const composer = composerRef.current;
      if (composer === null) return;
      composer.setText(text);
      composer.cursorOffset = text.length;
    }, 0);
    notify("Review the prompt, then Enter starts the thread.", colors.info);
  };

  const switchEnvironment = (target: EnvironmentId) => {
    setOverlay(null);
    const index = rows.findIndex((row) => row.environmentId === target);
    if (index !== -1) setCursor(index);
    setFocus("sidebar");
  };

  const runPaletteAction = (id: string) => {
    setOverlay(null);
    if (id.startsWith("cmd:")) return runCommand(id.slice(4) as TuiCommandId);
    if (id.startsWith("thread:") && threadRef !== null) {
      return runThreadAction(id.slice(7), threadRef);
    }
    if (id.startsWith("project:") && paletteProject !== null) {
      return runProjectAction(id.slice(8), paletteProject);
    }
  };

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
                <text fg={colors.muted}>
                  Pick a thread on the left, press n on a project, or Ctrl+K for commands.
                </text>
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
                highlightKey={findOpen ? findBlockKey : null}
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
          {findOpen ? (
            <box
              border
              borderStyle="rounded"
              borderColor={colors.warning}
              title=" Find in thread "
              bottomTitle=" Enter/↓ next · Shift+Enter/↑ previous · Esc close "
              flexDirection="row"
              height={3}
              flexShrink={0}
            >
              <input
                focused={overlay === null}
                placeholder="text to find"
                textColor={colors.text}
                placeholderColor={colors.dim}
                onInput={(value) => {
                  setFindQuery(String(value));
                  setFindIndex(0);
                }}
                flexGrow={1}
              />
              <text fg={findQuery && findMatches.length === 0 ? colors.danger : colors.muted}>
                {findQuery === ""
                  ? ""
                  : findMatches.length === 0
                    ? " no matches "
                    : ` ${Math.min(findIndex, findMatches.length - 1) + 1}/${findMatches.length}  ${truncate(findCurrent?.line ?? "", 40)} `}
              </text>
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
                {attachments.length > 0 ? <span fg={colors.dim}>Alt+F attach more</span> : null}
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
                focus === "composer" &&
                overlay === null &&
                approval === null &&
                userInput === null &&
                !findOpen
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
              {...(terminalKey === null || pendingInputs[terminalKey] === undefined
                ? {}
                : { pendingInputs: pendingInputs[terminalKey] })}
              onInputSent={(terminalId) => {
                if (terminalKey === null) return;
                setPendingInputs((current) => {
                  const { [terminalId]: _sent, ...rest } = current[terminalKey] ?? {};
                  return { ...current, [terminalKey]: rest };
                });
              }}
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
        <text fg={colors.dim}>
          {`${commandKeyLabel(bindings, "commandPalette.toggle")} commands · ${commandKeyLabel(bindings, "modelPicker.toggle")} model · ${commandKeyLabel(bindings, "tui.git")} git · F1 keys`}
        </text>
      </box>
      {overlay === "help" ? (
        <HelpOverlay bindings={bindings} onClose={() => setOverlay(null)} />
      ) : null}
      {overlay === "palette" ? (
        <CommandPalette
          actions={paletteActions}
          threads={threads}
          projects={environments.flatMap((environment) =>
            environment.projects
              .filter((project) => project.archivedAt === null)
              .map((project) => ({
                environmentId: environment.environmentId,
                projectId: project.id,
                title: project.title,
              })),
          )}
          environmentIds={environments
            .filter((environment) => environment.phase === "connected")
            .map((environment) => environment.environmentId)}
          height={Math.max(12, height - 4)}
          onAction={runPaletteAction}
          onOpenThread={(target, query) => {
            setOverlay(null);
            openThread(target, query);
          }}
          onNewThread={(environmentForThread, projectId) => {
            setOverlay(null);
            startDraft(environmentForThread, projectId);
          }}
          onClose={() => setOverlay(null)}
        />
      ) : null}
      {overlay === "filePicker" && workspaceTarget !== null ? (
        <FilePicker
          target={workspaceTarget}
          height={Math.max(12, height - 4)}
          onOpen={(file) => {
            setViewerFile(file);
            setOverlay("viewer");
          }}
          onClose={() => setOverlay(null)}
        />
      ) : null}
      {overlay === "files" && workspaceTarget !== null ? (
        <FileBrowser
          target={workspaceTarget}
          height={Math.max(12, height - 4)}
          onOpen={(file) => {
            setViewerFile(file);
            setOverlay("viewer");
          }}
          onClose={() => setOverlay(null)}
        />
      ) : null}
      {overlay === "contentSearch" && workspaceTarget !== null ? (
        <ContentSearch
          target={workspaceTarget}
          height={Math.max(12, height - 4)}
          onOpen={(file) => {
            setViewerFile(file);
            setOverlay("viewer");
          }}
          onClose={() => setOverlay(null)}
        />
      ) : null}
      {overlay === "viewer" && workspaceTarget !== null && viewerFile !== null ? (
        <FileViewer target={workspaceTarget} file={viewerFile} onClose={() => setOverlay(null)} />
      ) : null}
      {overlay === "menu" && menu !== null ? (
        <ActionMenu
          title={menu.title}
          items={menu.items}
          onChoose={menu.onChoose}
          onClose={() => setOverlay(null)}
        />
      ) : null}
      {overlay === "prompt" && prompt !== null ? (
        <TextPrompt
          key={prompt.title}
          title={prompt.title}
          label={prompt.label}
          {...(prompt.initial === undefined ? {} : { initial: prompt.initial })}
          {...(prompt.placeholder === undefined ? {} : { placeholder: prompt.placeholder })}
          onSubmit={prompt.onSubmit}
          onClose={() => setOverlay(null)}
        />
      ) : null}
      {overlay === "confirm" && confirm !== null ? (
        <ConfirmPrompt
          title={confirm.title}
          message={confirm.message}
          confirmLabel={confirm.confirmLabel}
          onConfirm={confirm.onConfirm}
          onClose={() => setOverlay(null)}
        />
      ) : null}
      {overlay === "archived" && environmentId !== null ? (
        <ArchivedPanel
          environmentId={environmentId}
          projects={
            environments.find((environment) => environment.environmentId === environmentId)
              ?.projects ?? []
          }
          height={Math.max(12, height - 4)}
          onAction={onArchivedAction}
          onClose={() => setOverlay(null)}
        />
      ) : null}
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
      {overlay === "settings" && environmentId !== null ? (
        <SettingsPanel
          environmentId={environmentId}
          environmentLabel={panelEnvironment?.label ?? environmentId}
          config={config}
          bindings={bindings}
          onClose={() => setOverlay(null)}
          notify={notify}
        />
      ) : null}
      {overlay === "pullRequests" && environmentId !== null ? (
        <PullRequestsPanel
          environmentId={environmentId}
          projectId={panelProject?.environmentId === environmentId ? panelProject.projectId : null}
          projectTitle={panelProjectShell?.title ?? null}
          onClose={() => setOverlay(null)}
          onMention={insertIntoComposer}
          notify={notify}
        />
      ) : null}
      {overlay === "issues" && environmentId !== null ? (
        <IssuesPanel
          environmentId={environmentId}
          projectId={panelProject?.environmentId === environmentId ? panelProject.projectId : null}
          projectTitle={panelProjectShell?.title ?? null}
          onClose={() => setOverlay(null)}
          onMention={insertIntoComposer}
          onStartThread={startThreadWithText}
          notify={notify}
        />
      ) : null}
      {overlay === "scheduled" && environmentId !== null ? (
        <ScheduledTasksPanel
          environmentId={environmentId}
          config={config}
          projects={panelEnvironment?.projects ?? []}
          projectId={panelProject?.environmentId === environmentId ? panelProject.projectId : null}
          onClose={() => setOverlay(null)}
          notify={notify}
        />
      ) : null}
      {overlay === "workflows" && environmentId !== null ? (
        <WorkflowsPanel
          environmentId={environmentId}
          enabled={config?.settings.workflowsEnabled ?? false}
          onClose={() => setOverlay(null)}
          onOpenThread={(threadId) => {
            setOverlay(null);
            setSelection({ kind: "thread", environmentId, threadId: threadId as ThreadId });
            setFocus("timeline");
          }}
          notify={notify}
        />
      ) : null}
      {overlay === "usage" && environmentId !== null ? (
        <UsagePanel
          environmentId={environmentId}
          config={config}
          onClose={() => setOverlay(null)}
          notify={notify}
        />
      ) : null}
      {overlay === "integrations" && environmentId !== null ? (
        <IntegrationsPanel
          environmentId={environmentId}
          onClose={() => setOverlay(null)}
          notify={notify}
        />
      ) : null}
      {overlay === "servers" ? (
        <ServersPanel
          activeEnvironmentId={environmentId}
          onSwitch={switchEnvironment}
          onClose={() => setOverlay(null)}
          notify={notify}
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
