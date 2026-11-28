import type { KeyEvent, ScrollBoxRenderable } from "@opentui/core";
import { useAtomValue } from "@effect/atom-react";
import { useKeyboard } from "@opentui/react";
import { readWorkflowQuestion } from "@t3tools/client-runtime/workflows";
import type {
  EnvironmentId,
  WorkflowQuestion,
  WorkflowRun,
  WorkflowRunDetail,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useEffect, useRef, useState } from "react";

import { run } from "../state/actions.ts";
import { serverEnvironment } from "../state/atoms.ts";
import { workflowRun } from "../state/integrations.ts";
import { ActionMenu, TextPrompt } from "./Menus.tsx";
import { Overlay } from "./Overlay.tsx";
import { FilterList, type ListEntry } from "./Pickers.tsx";
import { colors } from "./theme.ts";

const STATUS_COLOR: Record<string, string> = {
  running: colors.info,
  waiting: colors.warning,
  paused: colors.warning,
  completed: colors.success,
  stopped: colors.danger,
  cancelled: colors.dim,
  skipped: colors.dim,
};

const STEP_GLYPH: Record<string, string> = { running: "◌", completed: "✓", failed: "✗" };

function isLive(status: WorkflowRun["status"]): boolean {
  return status === "running" || status === "waiting" || status === "paused";
}

function RunView(props: {
  readonly environmentId: EnvironmentId;
  readonly run: WorkflowRun;
  readonly question: WorkflowQuestion | null;
  readonly onBack: () => void;
  readonly onAnswer: (question: WorkflowQuestion) => void;
  readonly onOpenThread: (threadId: string) => void;
  readonly notify: (text: string, color?: string) => void;
}) {
  const scrollRef = useRef<ScrollBoxRenderable | null>(null);
  const [detail, setDetail] = useState<WorkflowRunDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const runId = props.run.runId;
  const refreshKey = `${props.run.status}:${props.run.detail ?? ""}`;
  useEffect(() => {
    let live = true;
    void run(workflowRun, { environmentId: props.environmentId, input: { runId } }).then(
      (result) => {
        if (!live) return;
        if (result.ok) setDetail(result.value);
        else setError(result.error);
      },
    );
    return () => {
      live = false;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- steps are read again when the run's status or detail changes
  }, [props.environmentId, runId, refreshKey]);

  const threadStep = detail?.steps.findLast(
    (step) => step.threadId !== null && step.environmentId === null,
  );
  useKeyboard((event: KeyEvent) => {
    event.preventDefault();
    if (event.name === "escape" || event.name === "q") return props.onBack();
    if (event.name === "x" && isLive(props.run.status)) {
      void run(serverEnvironment.cancelWorkflowRun, {
        environmentId: props.environmentId,
        input: { runId },
      }).then((result) =>
        result.ok ? props.notify("Cancelled.", colors.success) : props.notify(result.error),
      );
      return;
    }
    if (event.name === "r" && props.run.status === "paused") {
      void run(serverEnvironment.resumeWorkflowRun, {
        environmentId: props.environmentId,
        input: { runId },
      }).then((result) =>
        result.ok ? props.notify("Resumed.", colors.success) : props.notify(result.error),
      );
      return;
    }
    if (event.name === "a" && props.question !== null) return props.onAnswer(props.question);
    if (event.name === "t" && threadStep?.threadId) return props.onOpenThread(threadStep.threadId);
    const scroll = scrollRef.current;
    if (scroll === null) return;
    if (event.name === "down" || event.name === "j") scroll.scrollBy(1);
    else if (event.name === "up" || event.name === "k") scroll.scrollBy(-1);
    else if (event.name === "pagedown" || event.name === "space") scroll.scrollBy(15);
    else if (event.name === "pageup") scroll.scrollBy(-15);
  });

  const keys = [
    props.question !== null ? "a answer" : null,
    isLive(props.run.status) ? "x cancel" : null,
    props.run.status === "paused" ? "r resume" : null,
    threadStep ? "t open its thread" : null,
    "Esc back",
  ].filter((key) => key !== null);
  return (
    <Overlay
      title={`${props.run.workflow}@${props.run.version}`}
      width="90%"
      height="90%"
      footer={keys.join(" · ")}
    >
      <text>
        <b fg={colors.text}>{props.run.title}</b>
      </text>
      <text>
        <span fg={STATUS_COLOR[props.run.status] ?? colors.muted}>{props.run.status}</span>
        {props.run.detail ? <span fg={colors.muted}>{`  ${props.run.detail}`}</span> : null}
      </text>
      {props.question !== null ? (
        <text fg={colors.warning}>{`Asks: ${readWorkflowQuestion(props.question).title}`}</text>
      ) : null}
      <scrollbox ref={scrollRef} flexGrow={1} marginTop={1}>
        {error !== null ? <text fg={colors.danger}>{error}</text> : null}
        {detail === null && error === null ? <text fg={colors.muted}>Reading…</text> : null}
        {detail?.steps.map((step) => (
          <box key={`${step.name}:${step.startedAt}`} flexDirection="column">
            <text>
              <span
                fg={
                  step.status === "failed"
                    ? colors.danger
                    : step.status === "completed"
                      ? colors.success
                      : colors.info
                }
              >
                {`${STEP_GLYPH[step.status] ?? "·"} `}
              </span>
              <span fg={colors.text}>{step.name}</span>
              <span
                fg={colors.dim}
              >{`  ${step.kind}${step.attempts > 1 ? ` ×${step.attempts}` : ""}`}</span>
            </text>
            {step.detail ? <text fg={colors.muted}>{`    ${step.detail}`}</text> : null}
            {step.said ? <text fg={colors.muted}>{`    ${step.said.slice(0, 400)}`}</text> : null}
          </box>
        ))}
        {detail !== null && detail.steps.length === 0 ? (
          <text fg={colors.dim}>No steps yet.</text>
        ) : null}
      </scrollbox>
    </Overlay>
  );
}

type Mode =
  | { readonly kind: "list" }
  | { readonly kind: "run"; readonly runId: string }
  | { readonly kind: "answer"; readonly question: WorkflowQuestion; readonly runId: string }
  | {
      readonly kind: "reason";
      readonly question: WorkflowQuestion;
      readonly choice: string;
      readonly runId: string;
    };

/** The web Workflows page: definitions, runs, questions waiting on you. */
export function WorkflowsPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly enabled: boolean;
  readonly onClose: () => void;
  readonly onOpenThread: (threadId: string) => void;
  readonly notify: (text: string, color?: string) => void;
}) {
  const { environmentId, notify } = props;
  const live = useAtomValue(serverEnvironment.workflowsLive({ environmentId, input: {} }));
  const [mode, setMode] = useState<Mode>({ kind: "list" });
  const snapshot = AsyncResult.isSuccess(live) ? live.value : null;
  const questionFor = (runId: string) =>
    snapshot?.questions.find((question) => question.runId === runId) ?? null;

  const answer = (question: WorkflowQuestion, choice: string, reason?: string) => {
    setMode({ kind: "run", runId: question.runId });
    void run(serverEnvironment.answerWorkflowQuestion, {
      environmentId,
      input: {
        runId: question.runId,
        name: question.name,
        choice,
        ...(reason ? { reason } : {}),
      },
    }).then((result) => (result.ok ? notify("Answered.", colors.success) : notify(result.error)));
  };

  if (mode.kind === "answer") {
    const view = readWorkflowQuestion(mode.question);
    return (
      <ActionMenu
        title={view.title}
        items={view.choices.map((choice) => ({
          id: choice.value,
          label: choice.value,
          ...(choice.description ? { hint: choice.description } : {}),
        }))}
        onClose={() => setMode({ kind: "run", runId: mode.runId })}
        onChoose={(value) => {
          const choice = view.choices.find((entry) => entry.value === value);
          if (choice?.requireReason) {
            return setMode({
              kind: "reason",
              question: mode.question,
              choice: value,
              runId: mode.runId,
            });
          }
          answer(mode.question, value);
        }}
      />
    );
  }
  if (mode.kind === "reason") {
    return (
      <TextPrompt
        title={mode.choice}
        label="Why (the workflow asks for a reason)"
        onClose={() => setMode({ kind: "answer", question: mode.question, runId: mode.runId })}
        onSubmit={(reason) => {
          if (reason.trim() !== "") answer(mode.question, mode.choice, reason.trim());
        }}
      />
    );
  }
  if (mode.kind === "run") {
    const selected = snapshot?.runs.find((entry) => entry.runId === mode.runId);
    if (selected) {
      return (
        <RunView
          environmentId={environmentId}
          run={selected}
          question={questionFor(selected.runId)}
          onBack={() => setMode({ kind: "list" })}
          onAnswer={(question) => setMode({ kind: "answer", question, runId: selected.runId })}
          onOpenThread={props.onOpenThread}
          notify={notify}
        />
      );
    }
  }

  const runs = (snapshot?.runs ?? []).filter((entry) => entry.status !== "skipped");
  const entries: Array<ListEntry<string>> = runs
    .map((entry) => ({
      key: entry.runId,
      group: isLive(entry.status) ? "Active" : "Finished",
      label: `${questionFor(entry.runId) ? "? " : ""}${entry.title}`,
      hint: `${entry.workflow} · ${entry.status}${entry.detail ? ` · ${entry.detail}` : ""}`,
      current: entry.status === "running",
      value: entry.runId,
    }))
    .sort((left, right) => (left.group === right.group ? 0 : left.group === "Active" ? -1 : 1));
  const workflows = snapshot?.workflows ?? [];
  return (
    <Overlay
      title="Workflows"
      width="90%"
      height="85%"
      footer="type to filter · Enter open run · Esc close"
    >
      {!props.enabled ? (
        <text fg={colors.warning}>
          Workflows are off on this server. Turn them on in Settings → Beta → Workflows.
        </text>
      ) : null}
      {snapshot?.definition?.problem ? (
        <text fg={colors.danger}>{`Definitions: ${snapshot.definition.problem}`}</text>
      ) : null}
      {AsyncResult.isFailure(live) ? (
        <text fg={colors.danger}>Could not read workflows.</text>
      ) : snapshot === null ? (
        <text fg={colors.muted}>Reading…</text>
      ) : (
        <box flexDirection="column" flexShrink={0} marginBottom={1}>
          {workflows.length === 0 ? (
            <text fg={colors.muted}>
              No workflows defined. They live in the workflows folder of the server's T3 home.
            </text>
          ) : (
            workflows.map((workflow) => (
              <text key={`${workflow.name}@${workflow.version}`}>
                <span fg={colors.accent}>{`${workflow.name}@${workflow.version}`}</span>
                <span fg={colors.dim}>
                  {`  ${workflow.triggers.length > 0 ? workflow.triggers.join(", ") : "started by hand"}`}
                </span>
              </text>
            ))
          )}
          {snapshot.questions.length > 0 ? (
            <text
              fg={colors.warning}
            >{`${snapshot.questions.length} question(s) wait for you (marked ?).`}</text>
          ) : null}
        </box>
      )}
      {snapshot !== null && runs.length === 0 ? <text fg={colors.dim}>No runs yet.</text> : null}
      <FilterList
        entries={entries}
        visibleRows={14}
        onClose={props.onClose}
        onChoose={(runId) => setMode({ kind: "run", runId })}
      />
    </Overlay>
  );
}
