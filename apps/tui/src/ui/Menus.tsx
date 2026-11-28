import type { KeyEvent } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  canSnooze,
  effectiveSnoozed,
  resolveSnoozePresets,
  type SnoozePreset,
  type SnoozePresetOptions,
} from "@t3tools/client-runtime/state/thread-settled";
import type { OrchestrationProjectShell, ProjectScript } from "@t3tools/contracts";
import { useState } from "react";

import { isThreadRunning } from "../state/selectors.ts";
import { Overlay } from "./Overlay.tsx";
import { FilterList, type ListEntry } from "./Pickers.tsx";
import { colors } from "./theme.ts";

export interface MenuItem {
  readonly id: string;
  readonly label: string;
  readonly hint?: string;
  readonly disabled?: boolean;
  readonly children?: ReadonlyArray<MenuItem>;
}

/** The web thread menu (threadActionMenu.logic.ts), minus what needs a browser. */
export function threadMenuItems(
  thread: EnvironmentThreadShell,
  snoozePresets: ReadonlyArray<Pick<SnoozePreset, "id" | "label" | "whenLabel">>,
  now: Date,
): ReadonlyArray<MenuItem> {
  const nowIso = now.toISOString();
  const running = isThreadRunning(thread);
  const latest = thread.latestRun;
  const canMarkUnread =
    latest?.completedAt != null && latest.status !== "interrupted" && latest.status !== "cancelled";
  return [
    thread.pinnedAt !== null
      ? { id: "unpin", label: "Unpin thread" }
      : { id: "pin", label: "Pin thread" },
    thread.settledOverride === "settled"
      ? { id: "unsettle", label: "Un-settle thread" }
      : { id: "settle", label: "Settle thread" },
    effectiveSnoozed(thread, { now: nowIso })
      ? { id: "unsnooze", label: "Wake thread" }
      : {
          id: "snooze",
          label: "Snooze",
          disabled: !canSnooze(thread, { now: nowIso }),
          children: [
            ...snoozePresets.map((preset) => ({
              id: `snooze:${preset.id}`,
              label: preset.label,
              ...(preset.whenLabel ? { hint: preset.whenLabel } : {}),
            })),
            { id: "snooze:custom", label: "Custom…", hint: "e.g. 45m, 3h, 2d" },
          ],
        },
    { id: "rename", label: "Rename thread" },
    {
      id: "regenerate-title",
      label: thread.titleRegeneration != null ? "Regenerating…" : "Regenerate title",
      disabled: thread.titleRegeneration != null,
    },
    ...(canMarkUnread && !running ? [{ id: "mark-unread", label: "Mark unread" }] : []),
    {
      id: "copy",
      label: "Copy",
      children: [
        { id: "copy-path", label: "Path" },
        ...(thread.branch ? [{ id: "copy-branch", label: "Branch" }] : []),
        { id: "copy-thread-id", label: "Thread ID" },
      ],
    },
    { id: "archive", label: "Archive thread", disabled: running },
    { id: "delete", label: "Delete thread" },
  ];
}

export function projectMenuItems(
  project: OrchestrationProjectShell,
  canRunScripts: boolean,
): ReadonlyArray<MenuItem> {
  const scripts = project.scripts ?? [];
  return [
    { id: "new-thread", label: "New thread" },
    project.pinnedAt !== null
      ? { id: "unpin", label: "Unpin project" }
      : { id: "pin", label: "Pin project" },
    { id: "rename", label: "Rename project" },
    {
      id: "scripts",
      label: "Scripts",
      hint: scripts.length === 0 ? "none yet" : `${scripts.length}`,
      children: [
        ...scripts.map((script) => ({
          id: `script:run:${script.id}`,
          label: `Run ${script.name}`,
          hint: script.command,
          disabled: !canRunScripts,
        })),
        { id: "script:add", label: "Add script…" },
        ...scripts.map((script) => ({
          id: `script:remove:${script.id}`,
          label: `Remove ${script.name}`,
        })),
      ],
    },
    { id: "copy-path", label: "Copy path", hint: project.workspaceRoot },
    project.archivedAt !== null
      ? { id: "unarchive", label: "Unarchive project" }
      : { id: "archive", label: "Archive project", hint: "hides it; threads and files stay" },
    { id: "remove", label: "Remove project", hint: "deletes its threads; files stay" },
  ];
}

export function snoozePresetsFor(
  settings: { readonly snoozePresets?: SnoozePresetOptions["presets"] } | null,
  now: Date,
): ReadonlyArray<SnoozePreset> {
  return resolveSnoozePresets(
    now,
    settings?.snoozePresets ? { presets: settings.snoozePresets } : {},
  );
}

/** "45m", "3h", "2d", "1h30m" from now, as an ISO time. */
export function parseSnoozeDuration(text: string, now: Date): string | null {
  const units: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };
  const parts = [
    ...text
      .trim()
      .toLowerCase()
      .matchAll(/(\d+(?:\.\d+)?)\s*([mhdw])/g),
  ];
  if (
    parts.length === 0 ||
    parts.map((part) => part[0]).join("") !== text.replace(/\s+/g, "").toLowerCase()
  ) {
    return null;
  }
  const ms = parts.reduce((sum, part) => sum + Number(part[1]) * units[part[2]!]!, 0);
  return ms > 0 ? new Date(now.getTime() + ms).toISOString() : null;
}

export function newScriptId(name: string, existing: ReadonlyArray<ProjectScript>): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 20) || "script";
  let id = base;
  for (let index = 2; existing.some((script) => script.id === id); index += 1) {
    id = `${base.slice(0, 20)}-${index}`;
  }
  return id;
}

/** A menu whose items can open a submenu; Esc goes back a level, then closes. */
export function ActionMenu(props: {
  readonly title: string;
  readonly items: ReadonlyArray<MenuItem>;
  readonly onChoose: (id: string) => void;
  readonly onClose: () => void;
}) {
  const [path, setPath] = useState<ReadonlyArray<MenuItem>>([]);
  const parent = path.at(-1);
  const items = parent?.children ?? props.items;
  const entries: Array<ListEntry<MenuItem>> = items.map((item) => ({
    key: item.id,
    label: item.children ? `${item.label} ›` : item.label,
    ...(item.hint ? { hint: item.hint } : {}),
    ...(item.disabled ? { disabled: true } : {}),
    value: item,
  }));
  return (
    <Overlay
      title={parent ? `${props.title} › ${parent.label}` : props.title}
      width={64}
      height={Math.min(items.length + 5, 24)}
      footer="Enter choose · Esc back"
    >
      <FilterList
        key={parent?.id ?? "root"}
        entries={entries}
        visibleRows={Math.min(items.length, 18)}
        onClose={() => (path.length > 0 ? setPath(path.slice(0, -1)) : props.onClose())}
        onChoose={(item) => {
          if (item.children) setPath([...path, item]);
          else props.onChoose(item.id);
        }}
      />
    </Overlay>
  );
}

export function TextPrompt(props: {
  readonly title: string;
  readonly label: string;
  readonly initial?: string;
  readonly placeholder?: string;
  /** Enter on an empty field submits "" (to clear a setting). */
  readonly allowEmpty?: boolean;
  readonly onSubmit: (value: string) => void;
  readonly onClose: () => void;
}) {
  useKeyboard((key: KeyEvent) => {
    if (key.name === "escape") {
      key.preventDefault();
      props.onClose();
    }
  });
  return (
    <Overlay
      title={props.title}
      width={80}
      height={8}
      footer={
        props.allowEmpty ? "Enter save (empty clears) · Esc cancel" : "Enter save · Esc cancel"
      }
    >
      <text fg={colors.muted}>{props.label}</text>
      <box border borderStyle="rounded" borderColor={colors.borderFocused} height={3}>
        <input
          // A prompt that replaces another in place must not inherit its text.
          key={`${props.title}\u0000${props.label}`}
          focused
          value={props.initial ?? ""}
          placeholder={props.placeholder ?? ""}
          textColor={colors.text}
          placeholderColor={colors.dim}
          onSubmit={(value) => {
            const text = String(value).trim();
            if (text || props.allowEmpty) props.onSubmit(text);
          }}
        />
      </box>
    </Overlay>
  );
}

export function ConfirmPrompt(props: {
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
}) {
  useKeyboard((key: KeyEvent) => {
    key.preventDefault();
    if (key.name === "y" || key.name === "return") props.onConfirm();
    else if (key.name === "n" || key.name === "escape") props.onClose();
  });
  return (
    <Overlay
      title={props.title}
      width={70}
      height={7}
      footer={`y / Enter ${props.confirmLabel} · n / Esc cancel`}
    >
      <text fg={colors.text}>{props.message}</text>
    </Overlay>
  );
}
