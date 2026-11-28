import {
  type AtomCommand,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  type EnvironmentId,
  MessageId,
  type ModelSelection,
  type ProjectId,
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
import { threadEnvironment } from "./atoms.ts";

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

export function sendMessage(target: ThreadTarget, text: string, settings: TurnSettings) {
  return run(threadEnvironment.startTurn, {
    environmentId: target.environmentId,
    input: {
      threadId: target.threadId,
      message: { messageId: MessageId.make(newId()), role: "user", text, attachments: [] },
      modelSelection: settings.modelSelection,
      runtimeMode: settings.runtimeMode,
      interactionMode: settings.interactionMode,
      dispatchMode: "auto",
    },
  });
}

/** A draft becomes a thread with its first message, so empty threads are never created. */
export async function startNewThread(
  environmentId: EnvironmentId,
  projectId: ProjectId,
  text: string,
  settings: TurnSettings,
): Promise<ActionResult<ThreadId>> {
  const threadId = ThreadId.make(newId());
  const title = titleFromPrompt(text);
  const result = await run(threadEnvironment.startTurn, {
    environmentId,
    input: {
      threadId,
      message: { messageId: MessageId.make(newId()), role: "user", text, attachments: [] },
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
