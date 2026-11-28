import {
  type AtomCommand,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  type EnvironmentId,
  MessageId,
  ProjectId,
  type ProjectScript,
  type PlanId,
  type ModelSelection,
  type ProviderApprovalDecision,
  type ProviderInteractionMode,
  type ProviderUserInputAnswers,
  type RunId,
  type RuntimeMode,
  type RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts";
import type * as Cause from "effect/Cause";

import { appAtomRegistry } from "../connection/runtime.ts";
import { fileReporter } from "../log.ts";
import { projectEnvironment, threadEnvironment } from "./atoms.ts";
import type { TurnAttachment } from "./workspace.ts";

export type ActionResult<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly error: string };

function describeFailure(cause: Cause.Cause<unknown>): string {
  const error = squashAtomCommandFailure({ cause });
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null && "message" in error) {
    return String(error.message);
  }
  return String(error);
}

export async function run<W, A, E>(
  command: AtomCommand<W, A, E>,
  input: W,
): Promise<ActionResult<A>> {
  const result = await runAtomCommand(appAtomRegistry, command, input, {}, fileReporter);
  return result._tag === "Success"
    ? { ok: true, value: result.value }
    : { ok: false, error: describeFailure(result.cause) };
}

export interface ThreadTarget {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}

export interface TurnSettings {
  readonly modelSelection: ModelSelection;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
}

const newId = () => crypto.randomUUID();

function titleFromPrompt(text: string): string {
  const firstLine = text.trim().split("\n")[0] ?? "";
  return firstLine.length > 60 ? `${firstLine.slice(0, 57)}...` : firstLine || "New thread";
}

export interface MessageExtras {
  readonly attachments?: ReadonlyArray<TurnAttachment>;
  /** Start a new provider session (`/clear`). */
  readonly freshContext?: boolean;
  /** Implements a proposed plan from this thread. */
  readonly sourceProposedPlan?: { readonly threadId: ThreadId; readonly planId: PlanId };
}

export function sendMessage(
  target: ThreadTarget,
  text: string,
  settings: TurnSettings,
  extras: MessageExtras = {},
) {
  return run(threadEnvironment.startTurn, {
    environmentId: target.environmentId,
    input: {
      threadId: target.threadId,
      message: {
        messageId: MessageId.make(newId()),
        role: "user",
        text,
        attachments: extras.attachments ?? [],
      },
      modelSelection: settings.modelSelection,
      runtimeMode: settings.runtimeMode,
      interactionMode: settings.interactionMode,
      dispatchMode: "auto",
      ...(extras.freshContext ? { freshContext: true } : {}),
      ...(extras.sourceProposedPlan ? { sourceProposedPlan: extras.sourceProposedPlan } : {}),
    },
  });
}

/** Where a new thread works: the project folder, or a new worktree branched from `baseBranch`. */
export type NewThreadWorkspace =
  | { readonly kind: "local" }
  | {
      readonly kind: "worktree";
      readonly projectCwd: string;
      readonly baseBranch: string;
      readonly branch?: string;
    };

/** A draft becomes a thread with its first message, so empty threads are never created. */
export async function startNewThread(
  environmentId: EnvironmentId,
  projectId: ProjectId,
  text: string,
  settings: TurnSettings,
  workspace: NewThreadWorkspace = { kind: "local" },
  extras: MessageExtras = {},
): Promise<ActionResult<ThreadId>> {
  const threadId = ThreadId.make(newId());
  const title = titleFromPrompt(text);
  const result = await run(threadEnvironment.startTurn, {
    environmentId,
    input: {
      threadId,
      message: {
        messageId: MessageId.make(newId()),
        role: "user",
        text,
        attachments: extras.attachments ?? [],
      },
      modelSelection: settings.modelSelection,
      titleSeed: title,
      runtimeMode: settings.runtimeMode,
      interactionMode: settings.interactionMode,
      bootstrap: {
        createThread: {
          projectId,
          title,
          modelSelection: settings.modelSelection,
          runtimeMode: settings.runtimeMode,
          interactionMode: settings.interactionMode,
          branch: null,
          worktreePath: null,
          createdAt: new Date().toISOString(),
        },
        ...(workspace.kind === "worktree"
          ? {
              prepareWorktree: {
                projectCwd: workspace.projectCwd,
                baseBranch: workspace.baseBranch,
                ...(workspace.branch ? { branch: workspace.branch } : {}),
              },
            }
          : {}),
      },
    },
  });
  return result.ok ? { ok: true, value: threadId } : result;
}

export function interrupt(target: ThreadTarget) {
  return run(threadEnvironment.interruptTurn, {
    environmentId: target.environmentId,
    input: { threadId: target.threadId },
  });
}

export function respondToApproval(
  target: ThreadTarget,
  requestId: RuntimeRequestId,
  decision: ProviderApprovalDecision,
) {
  return run(threadEnvironment.respondToApproval, {
    environmentId: target.environmentId,
    input: { threadId: target.threadId, requestId, decision },
  });
}

export function respondToUserInput(
  target: ThreadTarget,
  requestId: RuntimeRequestId,
  answers: ProviderUserInputAnswers,
) {
  return run(threadEnvironment.respondToUserInput, {
    environmentId: target.environmentId,
    input: { threadId: target.threadId, requestId, answers },
  });
}

export function dismissUserInput(target: ThreadTarget, requestId: RuntimeRequestId) {
  return run(threadEnvironment.dismissUserInput, {
    environmentId: target.environmentId,
    input: { threadId: target.threadId, requestId },
  });
}

export function setModelSelection(target: ThreadTarget, modelSelection: ModelSelection) {
  return run(threadEnvironment.setModelSelection, {
    environmentId: target.environmentId,
    input: { threadId: target.threadId, modelSelection },
  });
}

export function setRuntimeMode(target: ThreadTarget, runtimeMode: RuntimeMode) {
  return run(threadEnvironment.setRuntimeMode, {
    environmentId: target.environmentId,
    input: { threadId: target.threadId, runtimeMode },
  });
}

export function setInteractionMode(target: ThreadTarget, interactionMode: ProviderInteractionMode) {
  return run(threadEnvironment.setInteractionMode, {
    environmentId: target.environmentId,
    input: { threadId: target.threadId, interactionMode },
  });
}

export function cancelQueuedRun(target: ThreadTarget, runId: RunId) {
  return run(threadEnvironment.cancelQueuedRun, {
    environmentId: target.environmentId,
    input: { threadId: target.threadId, runId },
  });
}

export function resumeQueue(target: ThreadTarget) {
  return run(threadEnvironment.resumeThreadQueue, {
    environmentId: target.environmentId,
    input: { threadId: target.threadId },
  });
}

export function revertCheckpoint(
  target: ThreadTarget,
  input: {
    readonly turnCount: number;
    readonly restoreFiles: boolean;
    readonly checkpointId?: string | undefined;
    readonly scopeId?: string | undefined;
  },
) {
  return run(threadEnvironment.revertCheckpoint, {
    environmentId: target.environmentId,
    input: {
      threadId: target.threadId,
      turnCount: input.turnCount,
      restoreFiles: input.restoreFiles,
      ...(input.checkpointId !== undefined && input.scopeId !== undefined
        ? { checkpointId: input.checkpointId, scopeId: input.scopeId }
        : {}),
    },
  });
}

export async function forkFromRun(
  target: ThreadTarget,
  runId: RunId,
  title: string,
): Promise<ActionResult<ThreadId>> {
  const targetThreadId = ThreadId.make(newId());
  const result = await run(threadEnvironment.forkFromRun, {
    environmentId: target.environmentId,
    input: { sourceThreadId: target.threadId, targetThreadId, runId, title },
  });
  return result.ok ? { ok: true, value: targetThreadId } : result;
}

export async function forkSideChat(
  target: ThreadTarget,
  title: string,
): Promise<ActionResult<ThreadId>> {
  const targetThreadId = ThreadId.make(newId());
  const result = await run(threadEnvironment.forkSideChat, {
    environmentId: target.environmentId,
    input: { sourceThreadId: target.threadId, targetThreadId, title },
  });
  return result.ok ? { ok: true, value: targetThreadId } : result;
}

function threadCommand<W>(
  command: AtomCommandFor<W>,
  target: ThreadTarget,
  extra: Omit<W, "threadId"> = {} as Omit<W, "threadId">,
) {
  return run(command, {
    environmentId: target.environmentId,
    input: { threadId: target.threadId, ...extra } as W,
  });
}

type AtomCommandFor<W> = AtomCommand<
  { readonly environmentId: EnvironmentId; readonly input: W },
  unknown,
  unknown
>;

export const renameThread = (target: ThreadTarget, title: string) =>
  run(threadEnvironment.updateMetadata, {
    environmentId: target.environmentId,
    input: { threadId: target.threadId, title },
  });

export const regenerateThreadTitle = (target: ThreadTarget) =>
  run(threadEnvironment.updateMetadata, {
    environmentId: target.environmentId,
    input: { threadId: target.threadId, regenerateTitle: true },
  });

export const deleteThread = (target: ThreadTarget) =>
  threadCommand(threadEnvironment.delete, target);
export const archiveThread = (target: ThreadTarget) =>
  threadCommand(threadEnvironment.archive, target);
export const unarchiveThread = (target: ThreadTarget) =>
  threadCommand(threadEnvironment.unarchive, target);
export const pinThread = (target: ThreadTarget) => threadCommand(threadEnvironment.pin, target);
export const unpinThread = (target: ThreadTarget) => threadCommand(threadEnvironment.unpin, target);
export const settleThread = (target: ThreadTarget) =>
  threadCommand(threadEnvironment.settle, target);
export const unsettleThread = (target: ThreadTarget) =>
  run(threadEnvironment.unsettle, {
    environmentId: target.environmentId,
    input: { threadId: target.threadId, reason: "user" as const },
  });
export const snoozeThread = (target: ThreadTarget, snoozedUntil: string) =>
  run(threadEnvironment.snooze, {
    environmentId: target.environmentId,
    input: { threadId: target.threadId, snoozedUntil },
  });
export const unsnoozeThread = (target: ThreadTarget) =>
  run(threadEnvironment.unsnooze, {
    environmentId: target.environmentId,
    input: { threadId: target.threadId, reason: "user" as const },
  });
export const markThreadUnread = (target: ThreadTarget) =>
  threadCommand(threadEnvironment.markUnread, target);

export interface ProjectTarget {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}

/** Adds a folder on the server's machine as a project, like the web palette's Add project. */
export async function addProject(
  environmentId: EnvironmentId,
  workspaceRoot: string,
  title: string,
): Promise<ActionResult<ProjectId>> {
  const projectId = ProjectId.make(newId());
  const result = await run(projectEnvironment.create, {
    environmentId,
    input: {
      projectId,
      title,
      workspaceRoot,
      createWorkspaceRootIfMissing: true,
      defaultModelSelection: null,
    },
  });
  return result.ok ? { ok: true, value: projectId } : result;
}

export const updateProject = (
  target: ProjectTarget,
  patch: {
    readonly title?: string;
    readonly pinned?: boolean;
    readonly archived?: boolean;
    readonly scripts?: ReadonlyArray<ProjectScript>;
  },
) =>
  run(projectEnvironment.update, {
    environmentId: target.environmentId,
    input: { projectId: target.projectId, ...patch },
  });

/** Removes the project entry and its threads; files on disk stay. */
export const removeProject = (target: ProjectTarget) =>
  run(projectEnvironment.delete, {
    environmentId: target.environmentId,
    input: { projectId: target.projectId, force: true },
  });
