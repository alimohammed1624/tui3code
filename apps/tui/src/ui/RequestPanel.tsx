import type { KeyEvent } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import {
  buildPendingUserInputAnswers,
  isPendingUserInputOptionSelected,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import type {
  ThreadPendingApproval,
  ThreadPendingUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import type { ProviderApprovalDecision } from "@t3tools/contracts";
import { useState } from "react";

import { colors } from "./theme.ts";

const APPROVAL_CHOICES: ReadonlyArray<{
  readonly key: string;
  readonly decision: ProviderApprovalDecision;
  readonly label: string;
}> = [
  { key: "y", decision: "accept", label: "Approve" },
  { key: "s", decision: "acceptForSession", label: "Approve for session" },
  { key: "n", decision: "decline", label: "Decline" },
  { key: "c", decision: "cancel", label: "Cancel turn" },
];

export function ApprovalPanel(props: {
  readonly approval: ThreadPendingApproval;
  readonly remaining: number;
  readonly active: boolean;
  readonly onRespond: (decision: ProviderApprovalDecision) => void;
}) {
  const { approval } = props;
  useKeyboard((key) => {
    if (!props.active || key.ctrl || key.meta) return;
    const choice = APPROVAL_CHOICES.find((entry) => entry.key === key.name);
    if (choice === undefined) return;
    key.preventDefault();
    props.onRespond(choice.decision);
  });
  const title = approval.appName
    ? `${approval.appName} requests approval`
    : `Approval needed · ${approval.requestKind.replaceAll("_", " ")}`;
  return (
    <box
      border
      borderColor={colors.warning}
      title={` ${title}${props.remaining > 1 ? ` (1 of ${props.remaining})` : ""} `}
      paddingLeft={1}
      paddingRight={1}
      flexDirection="column"
      flexShrink={0}
    >
      {approval.detail ? <text fg={colors.text}>{approval.detail}</text> : null}
      {approval.reason ? <text fg={colors.muted}>{approval.reason}</text> : null}
      {approval.responseCapability === "not_resumable" ? (
        <text fg={colors.danger}>This request can no longer be answered; the session ended.</text>
      ) : null}
      <text>
        {APPROVAL_CHOICES.map((choice) => (
          <span key={choice.key} fg={colors.text}>
            <span fg={colors.warning}>{`[${choice.key}] `}</span>
            {`${choice.label}   `}
          </span>
        ))}
      </text>
    </box>
  );
}

export function UserInputPanel(props: {
  readonly request: ThreadPendingUserInput;
  readonly active: boolean;
  readonly onSubmit: (answers: Record<string, unknown>) => void;
  readonly onDismiss: () => void;
}) {
  const { request } = props;
  const [questionIndex, setQuestionIndex] = useState(0);
  const [optionIndex, setOptionIndex] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, PendingUserInputDraftAnswer>>({});
  const [typing, setTyping] = useState(false);
  const question = request.questions[Math.min(questionIndex, request.questions.length - 1)];

  const submitIfReady = (next: Record<string, PendingUserInputDraftAnswer>) => {
    const answers = buildPendingUserInputAnswers(request.questions, next);
    if (answers !== null) props.onSubmit(answers);
  };

  const advance = (next: Record<string, PendingUserInputDraftAnswer>) => {
    if (questionIndex < request.questions.length - 1) {
      setQuestionIndex(questionIndex + 1);
      setOptionIndex(0);
    } else {
      submitIfReady(next);
    }
  };

  useKeyboard((key: KeyEvent) => {
    if (!props.active || question === undefined) return;
    const draft = drafts[question.id];
    if (typing) {
      key.preventDefault();
      if (key.name === "escape") return setTyping(false);
      if (key.name === "return") {
        setTyping(false);
        return advance(drafts);
      }
      const typed = key.sequence;
      const erase = key.name === "backspace";
      if (!erase && (typed.length !== 1 || key.ctrl || key.meta)) return;
      // Keys can arrive faster than renders, so the answer updates from its latest value.
      setDrafts((current) => {
        const previous = current[question.id];
        const text = previous?.customAnswer ?? "";
        const nextText = erase ? text.slice(0, -1) : text + typed;
        return {
          ...current,
          [question.id]: setPendingUserInputCustomAnswer(question, previous, nextText),
        };
      });
      return;
    }
    if (key.ctrl || key.meta) return;
    const optionCount = question.options.length;
    switch (key.name) {
      case "up":
      case "k":
        key.preventDefault();
        return setOptionIndex((current) => Math.max(0, current - 1));
      case "down":
      case "j":
        key.preventDefault();
        return setOptionIndex((current) => Math.min(optionCount - 1, current + 1));
      case "space":
      case "return": {
        key.preventDefault();
        const option = question.options[optionIndex];
        if (option === undefined) return advance(drafts);
        // Enter submits a multi-select as it stands; Space is its toggle.
        if (key.name === "return" && question.multiSelect) return advance(drafts);
        const next = {
          ...drafts,
          [question.id]: togglePendingUserInputOptionSelection(
            question,
            draft,
            option.value ?? option.label,
          ),
        };
        setDrafts(next);
        if (key.name === "return") advance(next);
        return;
      }
      case "t":
        if (question.allowCustomAnswer === false) return;
        key.preventDefault();
        return setTyping(true);
      case "tab":
        key.preventDefault();
        return setQuestionIndex((questionIndex + 1) % request.questions.length);
      case "x":
        if (!request.dismissible) return;
        key.preventDefault();
        return props.onDismiss();
      default:
        if (/^[1-9]$/.test(key.name)) {
          key.preventDefault();
          const index = Number(key.name) - 1;
          const option = question.options[index];
          if (option === undefined) return;
          setOptionIndex(index);
          const next = {
            ...drafts,
            [question.id]: togglePendingUserInputOptionSelection(
              question,
              draft,
              option.value ?? option.label,
            ),
          };
          setDrafts(next);
          if (!question.multiSelect) advance(next);
        }
    }
  });

  if (question === undefined) return null;
  const draft = drafts[question.id];
  return (
    <box
      border
      borderColor={colors.warning}
      title={` ${question.header}${
        request.questions.length > 1 ? ` (${questionIndex + 1}/${request.questions.length})` : ""
      } `}
      paddingLeft={1}
      paddingRight={1}
      flexDirection="column"
      flexShrink={0}
    >
      <text fg={colors.text}>
        <b>{question.question}</b>
      </text>
      {question.options.map((option, index) => {
        const selected = isPendingUserInputOptionSelected(
          question,
          draft,
          option.value ?? option.label,
        );
        return (
          <text
            key={option.value ?? option.label}
            bg={index === optionIndex ? colors.selection : colors.panel}
          >
            <span fg={colors.warning}>{`${index + 1}. `}</span>
            <span fg={selected ? colors.success : colors.text}>
              {`${question.multiSelect ? (selected ? "[x] " : "[ ] ") : selected ? "● " : ""}${option.label}`}
            </span>
            {option.description !== option.label ? (
              <span fg={colors.muted}>{`  ${option.description}`}</span>
            ) : null}
          </text>
        );
      })}
      {question.allowCustomAnswer !== false ? (
        <text fg={typing ? colors.text : colors.muted}>
          {typing
            ? `› ${draft?.customAnswer ?? ""}▏`
            : `[t] type an answer${draft?.customAnswer ? `: ${draft.customAnswer}` : ""}`}
        </text>
      ) : null}
      <text fg={colors.dim}>
        {`1-9/↑↓ choose · Enter ${questionIndex < request.questions.length - 1 ? "next" : "submit"}${
          question.multiSelect ? " · Space toggle" : ""
        }${request.dismissible ? " · x dismiss" : ""}`}
      </text>
    </box>
  );
}
