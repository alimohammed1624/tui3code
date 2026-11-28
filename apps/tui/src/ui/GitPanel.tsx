import type { KeyEvent } from "@opentui/core";
import { useAtomValue } from "@effect/atom-react";
import { useKeyboard } from "@opentui/react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  buildMenuItems,
  changeRequestTerminologyFor,
  getGitActionDisabledReason,
  requiresDefaultBranchConfirmation,
  resolveQuickAction,
} from "@t3tools/client-runtime/state/vcs";
import type {
  EnvironmentId,
  GitStackedAction,
  ProjectId,
  ThreadId,
  VcsRef,
  VcsStatusResult,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useEffect, useState } from "react";

import { appAtomRegistry } from "../connection/runtime.ts";
import { run, type NewThreadWorkspace } from "../state/actions.ts";
import { vcsActionManager, vcsEnvironment } from "../state/workspace.ts";
import { Overlay } from "./Overlay.tsx";
import { FilterList, type ListEntry } from "./Pickers.tsx";
import { colors } from "./theme.ts";

export interface GitTarget {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly threadId?: ThreadId | undefined;
  readonly projectId?: ProjectId | undefined;
}

/** For a draft: where the new thread will work. */
export interface DraftWorkspaceControl {
  readonly workspace: NewThreadWorkspace;
  readonly onChange: (workspace: NewThreadWorkspace) => void;
}

type MenuValue =
  | { readonly kind: "stacked"; readonly action: GitStackedAction; readonly needsMessage: boolean }
  | { readonly kind: "pull" }
  | { readonly kind: "open_pr" }
  | { readonly kind: "switch_branch" }
  | { readonly kind: "new_branch" }
  | { readonly kind: "refresh" }
  | { readonly kind: "workspace_local" }
  | { readonly kind: "workspace_worktree" }
  | { readonly kind: "base_branch" }
  | { readonly kind: "worktree_branch" };

type Mode =
  | { readonly kind: "menu" }
  | { readonly kind: "message"; readonly action: GitStackedAction }
  | {
      readonly kind: "confirm-default";
      readonly action: GitStackedAction;
      readonly commitMessage: string;
    }
  | { readonly kind: "refs"; readonly purpose: "switch" | "base" }
  | { readonly kind: "name"; readonly purpose: "new_branch" | "worktree_branch" };

const STACKED_LABELS: Record<GitStackedAction, string> = {
  commit: "Commit",
  push: "Push",
  create_pr: "Push & create PR",
  commit_push: "Commit & push",
  commit_push_pr: "Commit, push & create PR",
};

let actionCounter = 0;

function nextActionId(): string {
  actionCounter += 1;
  return `tui-${Date.now()}-${actionCounter}`;
}

function StatusSummary(props: { readonly status: VcsStatusResult | null; readonly cwd: string }) {
  const { status } = props;
  if (status === null) return <text fg={colors.muted}>Reading status…</text>;
  if (!status.isRepo) return <text fg={colors.muted}>{`${props.cwd} is not a repository.`}</text>;
  const files = status.workingTree.files;
  const terminology = changeRequestTerminologyFor(status);
  return (
    <box flexDirection="column" flexShrink={0}>
      <text>
        <span fg={colors.accent}>{`⎇ ${status.refName ?? "(detached)"}`}</span>
        {status.isDefaultRef ? <span fg={colors.dim}> default</span> : null}
        {status.hasUpstream ? (
          <span fg={colors.muted}>{`  ↑${status.aheadCount} ↓${status.behindCount}`}</span>
        ) : (
          <span fg={colors.dim}> no upstream</span>
        )}
        {status.pr ? (
          <span fg={colors.info}>
            {`  ${terminology.shortLabel} #${status.pr.number} ${status.pr.state}`}
          </span>
        ) : null}
      </text>
      <text fg={colors.dim}>{props.cwd}</text>
      {files.length === 0 ? (
        <text fg={colors.muted}>Working tree clean.</text>
      ) : (
        <box flexDirection="column">
          <text fg={colors.muted}>
            {`${files.length} changed file${files.length === 1 ? "" : "s"} `}
            <span fg={colors.success}>{`+${status.workingTree.insertions}`}</span>
            <span fg={colors.danger}>{` -${status.workingTree.deletions}`}</span>
          </text>
          {files.slice(0, 6).map((file) => (
            <text key={file.path}>
              <span fg={colors.text}>{`  ${file.path}`}</span>
              <span fg={colors.success}>{` +${file.insertions}`}</span>
              <span fg={colors.danger}>{` -${file.deletions}`}</span>
            </text>
          ))}
          {files.length > 6 ? <text fg={colors.dim}>{`  … ${files.length - 6} more`}</text> : null}
        </box>
      )}
    </box>
  );
}

function NameInput(props: {
  readonly label: string;
  readonly placeholder: string;
  readonly initial?: string;
  readonly onSubmit: (value: string) => void;
  readonly onCancel: () => void;
}) {
  useKeyboard((key: KeyEvent) => {
    if (key.name === "escape") {
      key.preventDefault();
      props.onCancel();
    }
  });
  return (
    <box flexDirection="column" flexShrink={0}>
      <text fg={colors.muted}>{props.label}</text>
      <box border borderStyle="rounded" borderColor={colors.borderFocused} height={3}>
        <input
          focused
          value={props.initial ?? ""}
          placeholder={props.placeholder}
          textColor={colors.text}
          placeholderColor={colors.dim}
          onSubmit={(value) => props.onSubmit(String(value).trim())}
        />
      </box>
      <text fg={colors.dim}>Enter confirms · Esc goes back</text>
    </box>
  );
}

function RefPicker(props: {
  readonly target: GitTarget;
  readonly current: string | null;
  readonly onChoose: (ref: VcsRef) => void;
  readonly onClose: () => void;
}) {
  const [refs, setRefs] = useState<ReadonlyArray<VcsRef> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { environmentId, cwd } = props.target;
  useEffect(() => {
    let live = true;
    void run(vcsEnvironment.readRefs, {
      environmentId,
      input: { cwd, limit: 200, refKind: "all" },
    }).then((result) => {
      if (!live) return;
      if (result.ok) setRefs(result.value.refs);
      else setError(result.error);
    });
    return () => {
      live = false;
    };
  }, [environmentId, cwd]);
  if (error !== null) return <text fg={colors.danger}>{error}</text>;
  if (refs === null) return <text fg={colors.muted}>Reading branches…</text>;
  const entries: Array<ListEntry<VcsRef>> = refs.map((ref) => ({
    key: `${ref.isRemote ? "remote" : "local"}:${ref.name}`,
    group: ref.isRemote ? "Remote" : "Local",
    label: ref.name,
    ...(ref.isDefault
      ? { hint: "default" }
      : ref.worktreePath && ref.worktreePath !== cwd
        ? { hint: `in worktree ${ref.worktreePath}` }
        : {}),
    current: ref.name === props.current,
    value: ref,
  }));
  return (
    <FilterList
      entries={entries}
      visibleRows={14}
      onChoose={props.onChoose}
      onClose={props.onClose}
    />
  );
}

/** Branch, status and the web app's git quick actions for a checkout. */
export function GitPanel(props: {
  readonly target: GitTarget;
  readonly draft?: DraftWorkspaceControl | undefined;
  readonly onClose: () => void;
  readonly notify: (text: string, color?: string) => void;
}) {
  const { target, draft } = props;
  const [mode, setMode] = useState<Mode>({ kind: "menu" });
  const statusResult = useAtomValue(
    vcsEnvironment.status({ environmentId: target.environmentId, input: { cwd: target.cwd } }),
  );
  const status = AsyncResult.getOrElse(statusResult, () => null);
  const actionTarget = { environmentId: target.environmentId, cwd: target.cwd };
  const actionState = useAtomValue(vcsActionManager.stateAtom(actionTarget));
  const busy = actionState.isRunning;
  // An old action's error is dropped when the panel reopens, like the web menu.
  useEffect(() => {
    vcsActionManager.resetError(
      appAtomRegistry,
      { environmentId: target.environmentId, cwd: target.cwd },
      "run_change_request",
    );
  }, [target.environmentId, target.cwd]);
  const hasOrigin = status?.hasPrimaryRemote ?? false;

  const refresh = () =>
    void run(vcsEnvironment.refreshStatus, {
      environmentId: target.environmentId,
      input: { cwd: target.cwd },
    });

  const runStacked = async (
    action: GitStackedAction,
    commitMessage: string,
    featureBranch: boolean,
  ) => {
    setMode({ kind: "menu" });
    const result = await run(vcsActionManager.runStackedAction(actionTarget), {
      actionId: nextActionId(),
      action,
      ...(commitMessage ? { commitMessage } : {}),
      ...(featureBranch ? { featureBranch: true } : {}),
      ...(target.threadId ? { threadId: target.threadId } : {}),
      ...(target.projectId ? { projectId: target.projectId } : {}),
    });
    if (!result.ok) return props.notify(result.error);
    const url = result.value.pr.url;
    props.notify(
      url ? `${STACKED_LABELS[action]} done · ${url}` : `${STACKED_LABELS[action]} done.`,
      colors.success,
    );
  };

  const startStacked = (action: GitStackedAction, commitMessage: string) => {
    if (requiresDefaultBranchConfirmation(action, status?.isDefaultRef ?? false)) {
      setMode({ kind: "confirm-default", action, commitMessage });
      return;
    }
    void runStacked(action, commitMessage, false);
  };

  const pull = async () => {
    const result = await vcsActionManager.track(
      appAtomRegistry,
      actionTarget,
      { operation: "pull", label: "Pulling" },
      () =>
        runAtomCommand(appAtomRegistry, vcsEnvironment.pull, {
          environmentId: target.environmentId,
          input: { cwd: target.cwd },
        }),
    );
    if (result._tag === "Success") props.notify("Pulled.", colors.success);
  };

  const choose = (value: MenuValue) => {
    switch (value.kind) {
      case "stacked":
        if (value.needsMessage) setMode({ kind: "message", action: value.action });
        else startStacked(value.action, "");
        return;
      case "pull":
        void pull();
        return;
      case "open_pr":
        if (status?.pr?.url) props.notify(status.pr.url, colors.info);
        return;
      case "switch_branch":
        setMode({ kind: "refs", purpose: "switch" });
        return;
      case "base_branch":
        setMode({ kind: "refs", purpose: "base" });
        return;
      case "new_branch":
        setMode({ kind: "name", purpose: "new_branch" });
        return;
      case "worktree_branch":
        setMode({ kind: "name", purpose: "worktree_branch" });
        return;
      case "refresh":
        refresh();
        return;
      case "workspace_local":
        draft?.onChange({ kind: "local" });
        return;
      case "workspace_worktree":
        draft?.onChange({
          kind: "worktree",
          projectCwd: target.cwd,
          baseBranch: status?.refName ?? "main",
        });
        return;
    }
  };

  useKeyboard((key: KeyEvent) => {
    if (mode.kind === "confirm-default") {
      key.preventDefault();
      if (key.name === "escape") return setMode({ kind: "menu" });
      if (key.name === "f") return void runStacked(mode.action, mode.commitMessage, true);
      if (key.name === "c") return void runStacked(mode.action, mode.commitMessage, false);
      return;
    }
    if (mode.kind === "menu" && key.ctrl && key.name === "r") {
      key.preventDefault();
      refresh();
    }
  });

  const worktree = draft?.workspace.kind === "worktree" ? draft.workspace : null;
  const entries: Array<ListEntry<MenuValue>> = [];
  if (draft !== undefined) {
    const group = "New thread works in";
    entries.push(
      {
        key: "ws-local",
        group,
        label: "This folder",
        current: worktree === null,
        value: { kind: "workspace_local" },
      },
      {
        key: "ws-worktree",
        group,
        label: "A new worktree",
        current: worktree !== null,
        disabled: status?.isRepo !== true,
        value: { kind: "workspace_worktree" },
      },
    );
    if (worktree !== null) {
      entries.push(
        {
          key: "ws-base",
          group,
          label: `Base branch: ${worktree.baseBranch}`,
          value: { kind: "base_branch" },
        },
        {
          key: "ws-branch",
          group,
          label: `Branch name: ${worktree.branch ?? "(generated)"}`,
          value: { kind: "worktree_branch" },
        },
      );
    }
  }
  if (status?.isRepo) {
    const quick = resolveQuickAction(status, busy, status.isDefaultRef, hasOrigin);
    if (quick.kind === "run_action" && quick.action) {
      entries.push({
        key: "quick",
        group: "Suggested",
        label: quick.label,
        disabled: quick.disabled,
        value: {
          kind: "stacked",
          action: quick.action,
          needsMessage: quick.action.startsWith("commit"),
        },
      });
    } else if (quick.kind === "run_pull") {
      entries.push({
        key: "quick",
        group: "Suggested",
        label: quick.label,
        disabled: quick.disabled,
        value: { kind: "pull" },
      });
    } else if (quick.hint) {
      entries.push({
        key: "quick",
        group: "Suggested",
        label: quick.label,
        hint: quick.hint,
        disabled: true,
        value: { kind: "refresh" },
      });
    }
    for (const item of buildMenuItems(status, busy, hasOrigin)) {
      const reason = getGitActionDisabledReason({
        item,
        gitStatus: status,
        isBusy: busy,
        hasOriginRemote: hasOrigin,
      });
      entries.push({
        key: `menu-${item.id}`,
        group: "Actions",
        label: item.label,
        ...(reason ? { hint: reason } : {}),
        disabled: item.disabled,
        value:
          item.kind === "open_pr"
            ? { kind: "open_pr" }
            : item.dialogAction === "commit"
              ? { kind: "stacked", action: "commit", needsMessage: true }
              : item.dialogAction === "push"
                ? { kind: "stacked", action: "push", needsMessage: false }
                : { kind: "stacked", action: "create_pr", needsMessage: false },
      });
    }
    if (draft === undefined) {
      entries.push(
        {
          key: "pull",
          group: "Branch",
          label: "Pull",
          disabled: busy || !status.hasUpstream,
          value: { kind: "pull" },
        },
        {
          key: "switch",
          group: "Branch",
          label: "Switch branch…",
          disabled: busy,
          value: { kind: "switch_branch" },
        },
        {
          key: "new",
          group: "Branch",
          label: "New branch…",
          disabled: busy,
          value: { kind: "new_branch" },
        },
      );
    }
  }
  entries.push({
    key: "refresh",
    group: "Branch",
    label: "Refresh status",
    value: { kind: "refresh" },
  });

  return (
    <Overlay
      title="Git"
      width={90}
      height={34}
      {...(mode.kind === "menu"
        ? { footer: "↑↓ choose · Enter run · type to filter · Ctrl+R refresh · Esc close" }
        : {})}
    >
      <StatusSummary status={status} cwd={target.cwd} />
      {actionState.isRunning || actionState.error ? (
        <box flexDirection="column" flexShrink={0} marginTop={1}>
          {actionState.isRunning ? (
            <text fg={colors.warning}>
              {`● ${actionState.currentPhaseLabel ?? actionState.currentLabel ?? "Working"}${actionState.hookName ? ` · ${actionState.hookName}` : ""}`}
            </text>
          ) : null}
          {actionState.lastOutputLine ? (
            <text fg={colors.dim}>{actionState.lastOutputLine}</text>
          ) : null}
          {actionState.error ? <text fg={colors.danger}>{actionState.error}</text> : null}
        </box>
      ) : null}
      <box flexDirection="column" flexGrow={1} marginTop={1}>
        {mode.kind === "menu" ? (
          <FilterList
            entries={entries}
            visibleRows={14}
            onChoose={choose}
            onClose={props.onClose}
          />
        ) : mode.kind === "message" ? (
          <NameInput
            label={`${STACKED_LABELS[mode.action]}: commit message`}
            placeholder="Leave empty to have one written for you"
            onSubmit={(message) => startStacked(mode.action, message)}
            onCancel={() => setMode({ kind: "menu" })}
          />
        ) : mode.kind === "confirm-default" ? (
          <box flexDirection="column">
            <text fg={colors.warning}>{`${status?.refName ?? "This"} is the default branch.`}</text>
            <text fg={colors.text}>f Create a feature branch first (recommended)</text>
            <text fg={colors.text}>
              {`c ${STACKED_LABELS[mode.action]} on ${status?.refName ?? "it"} anyway`}
            </text>
            <text fg={colors.dim}>Esc goes back</text>
          </box>
        ) : mode.kind === "refs" ? (
          <RefPicker
            target={target}
            current={
              mode.purpose === "base" ? (worktree?.baseBranch ?? null) : (status?.refName ?? null)
            }
            onClose={() => setMode({ kind: "menu" })}
            onChoose={(ref) => {
              setMode({ kind: "menu" });
              if (mode.purpose === "base") {
                if (worktree !== null) draft?.onChange({ ...worktree, baseBranch: ref.name });
                return;
              }
              void run(vcsEnvironment.switchRef, {
                environmentId: target.environmentId,
                input: { cwd: target.cwd, refName: ref.name },
              }).then((result) =>
                result.ok
                  ? props.notify(`Switched to ${ref.name}.`, colors.success)
                  : props.notify(result.error),
              );
            }}
          />
        ) : (
          <NameInput
            label={mode.purpose === "new_branch" ? "New branch name" : "Worktree branch name"}
            placeholder={
              mode.purpose === "new_branch" ? "feature/my-change" : "Leave empty to generate one"
            }
            {...(mode.purpose === "worktree_branch" && worktree?.branch
              ? { initial: worktree.branch }
              : {})}
            onCancel={() => setMode({ kind: "menu" })}
            onSubmit={(name) => {
              setMode({ kind: "menu" });
              if (mode.purpose === "worktree_branch") {
                if (worktree === null) return;
                draft?.onChange({
                  kind: "worktree",
                  projectCwd: worktree.projectCwd,
                  baseBranch: worktree.baseBranch,
                  ...(name ? { branch: name } : {}),
                });
                return;
              }
              if (!name) return;
              void run(vcsEnvironment.createRef, {
                environmentId: target.environmentId,
                input: { cwd: target.cwd, refName: name, switchRef: true },
              }).then((result) =>
                result.ok
                  ? props.notify(`Created and switched to ${name}.`, colors.success)
                  : props.notify(result.error),
              );
            }}
          />
        )}
      </box>
    </Overlay>
  );
}
