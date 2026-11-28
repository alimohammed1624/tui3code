import type { KeyEvent } from "@opentui/core";
import { useKeyboard, useRenderer } from "@opentui/react";
import type { EnvironmentId, PlanId } from "@t3tools/contracts";
import { displayedPlanMarkdown, proposedPlanTitle } from "@t3tools/shared/proposedPlanText";
import { useState } from "react";

import { run } from "../state/actions.ts";
import { writeProjectFile } from "../state/workspace.ts";
import { Overlay } from "./Overlay.tsx";
import { FilterList, type ListEntry } from "./Pickers.tsx";
import { colors } from "./theme.ts";

/** The prefix web and mobile use, so every client recognizes an implementation turn. */
export const PLAN_IMPLEMENTATION_PROMPT_PREFIX = "PLEASE IMPLEMENT THIS PLAN:\n";

export interface ProposedPlan {
  readonly planId: PlanId;
  readonly markdown: string;
}

export function planImplementationPrompt(plan: ProposedPlan): string {
  return `${PLAN_IMPLEMENTATION_PROMPT_PREFIX}${plan.markdown.trim()}`;
}

/** The first lines of a plan, closing a fence the cut leaves open. */
export function collapsedPlanPreview(markdown: string, maxLines = 8): string {
  const lines = displayedPlanMarkdown(markdown).markdown.trimEnd().split(/\r?\n/);
  const preview: string[] = [];
  let visible = 0;
  let fence: string | null = null;
  for (const line of lines) {
    if (line.trim().length > 0 && visible >= maxLines) {
      if (fence !== null) preview.push(fence);
      preview.push("", "…");
      return preview.join("\n");
    }
    preview.push(line);
    if (line.trim().length > 0) visible += 1;
    const match = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (match) fence = fence === null ? (match[1] ?? null) : null;
  }
  return preview.join("\n");
}

function planFilename(markdown: string): string {
  const slug = (proposedPlanTitle(markdown) ?? "plan")
    .toLowerCase()
    .replace(/[`'".,!?()[\]{}]+/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${slug || "plan"}.md`;
}

type PlanAction = "implement" | "implement-new" | "feedback" | "copy" | "save";

export function PlanPanel(props: {
  readonly plan: ProposedPlan;
  readonly environmentId: EnvironmentId;
  readonly cwd: string | null;
  readonly onImplement: (inNewThread: boolean) => void;
  readonly onFeedback: () => void;
  readonly onClose: () => void;
  readonly notify: (text: string, color?: string) => void;
}) {
  const renderer = useRenderer();
  const [saving, setSaving] = useState(false);
  useKeyboard((key: KeyEvent) => {
    if (saving && key.name === "escape") {
      key.preventDefault();
      setSaving(false);
    }
  });
  const entries: Array<ListEntry<PlanAction>> = [
    {
      key: "implement",
      label: "Implement in this thread",
      hint: "switches to Build",
      value: "implement",
    },
    { key: "implement-new", label: "Implement in a new thread", value: "implement-new" },
    { key: "feedback", label: "Give feedback", hint: "stays in Plan", value: "feedback" },
    { key: "copy", label: "Copy to clipboard", value: "copy" },
    {
      key: "save",
      label: "Save to workspace…",
      disabled: props.cwd === null,
      value: "save",
    },
  ];
  const choose = (action: PlanAction) => {
    switch (action) {
      case "implement":
        return props.onImplement(false);
      case "implement-new":
        return props.onImplement(true);
      case "feedback":
        return props.onFeedback();
      case "copy": {
        const copied = renderer.copyToClipboardOSC52(`${props.plan.markdown.trimEnd()}\n`);
        props.notify(
          copied ? "Plan copied." : "This terminal does not support clipboard writes.",
          copied ? colors.success : colors.danger,
        );
        return props.onClose();
      }
      case "save":
        return setSaving(true);
    }
  };
  return (
    <Overlay
      title={proposedPlanTitle(props.plan.markdown) ?? "Proposed plan"}
      width={70}
      height={16}
      {...(saving ? {} : { footer: "↑↓ choose · Enter run · Esc close" })}
    >
      {saving && props.cwd !== null ? (
        <box flexDirection="column">
          <text fg={colors.muted}>{`Path inside ${props.cwd}`}</text>
          <box border borderStyle="rounded" borderColor={colors.borderFocused} height={3}>
            <input
              focused
              value={planFilename(props.plan.markdown)}
              textColor={colors.text}
              onSubmit={(value) => {
                const relativePath = String(value).trim();
                if (!relativePath || props.cwd === null) return;
                void run(writeProjectFile, {
                  environmentId: props.environmentId,
                  input: {
                    cwd: props.cwd,
                    relativePath,
                    contents: `${props.plan.markdown.trimEnd()}\n`,
                  },
                }).then((result) => {
                  if (result.ok)
                    props.notify(`Saved ${result.value.relativePath}.`, colors.success);
                  else props.notify(result.error);
                });
                props.onClose();
              }}
            />
          </box>
          <text fg={colors.dim}>Enter saves · Esc goes back</text>
        </box>
      ) : (
        <FilterList
          entries={entries}
          visibleRows={6}
          filterable={false}
          onChoose={choose}
          onClose={props.onClose}
        />
      )}
    </Overlay>
  );
}
