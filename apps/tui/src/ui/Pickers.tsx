import type { KeyEvent } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import type {
  ModelSelection,
  ProviderOptionDescriptor,
  ProviderOptionSelection,
  RuntimeMode,
  ServerConfig,
} from "@t3tools/contracts";
import { useState } from "react";

import { providerLabel, providerUsable, RUNTIME_MODES } from "../state/selectors.ts";
import { Overlay } from "./Overlay.tsx";
import { colors } from "./theme.ts";

export interface ListEntry<T> {
  readonly key: string;
  readonly label: string;
  readonly hint?: string;
  readonly group?: string;
  readonly current?: boolean;
  readonly disabled?: boolean;
  readonly value: T;
}

/** Filterable list: type to filter, ↑↓ to move, Enter to choose, Esc to close. */
export function FilterList<T>(props: {
  readonly entries: ReadonlyArray<ListEntry<T>>;
  readonly onChoose: (value: T) => void;
  readonly onClose: () => void;
  readonly filterable?: boolean;
  readonly visibleRows: number;
  /** Extra Ctrl+key actions on the highlighted row. */
  readonly ctrlActions?: Readonly<Record<string, (value: T) => void>>;
  /** Ctrl+key actions that do not need a row, such as changing what the list shows. */
  readonly ctrlCommands?: Readonly<Record<string, () => void>>;
  /** Reopen on this row and filter, so a list that hides behind a dialog comes back as it was. */
  readonly initialKey?: string | null;
  readonly initialFilter?: string;
  readonly onPosition?: (key: string | null, filter: string) => void;
}) {
  const [filter, setFilter] = useState(props.initialFilter ?? "");
  const [cursor, setCursor] = useState(() => {
    const start = props.initialFilter?.trim().toLowerCase() ?? "";
    const visible =
      start === ""
        ? props.entries
        : props.entries.filter((entry) =>
            `${entry.group ?? ""} ${entry.label} ${entry.hint ?? ""}`.toLowerCase().includes(start),
          );
    const keyed =
      props.initialKey == null ? -1 : visible.findIndex((entry) => entry.key === props.initialKey);
    return Math.max(0, keyed !== -1 ? keyed : visible.findIndex((entry) => entry.current));
  });
  const needle = filter.trim().toLowerCase();
  const filtered =
    needle === ""
      ? props.entries
      : props.entries.filter((entry) =>
          `${entry.group ?? ""} ${entry.label} ${entry.hint ?? ""}`.toLowerCase().includes(needle),
        );
  const index = Math.min(cursor, Math.max(0, filtered.length - 1));

  const last = Math.max(0, filtered.length - 1);
  const move = (delta: number) =>
    setCursor((current) => Math.max(0, Math.min(last, Math.min(current, last) + delta)));

  useKeyboard((key: KeyEvent) => {
    key.preventDefault();
    if (key.name === "escape") return props.onClose();
    const ctrlCommand = key.ctrl ? props.ctrlCommands?.[key.name] : undefined;
    if (ctrlCommand !== undefined) return ctrlCommand();
    const ctrlAction = key.ctrl ? props.ctrlActions?.[key.name] : undefined;
    if (ctrlAction !== undefined) {
      const entry = filtered[index];
      if (entry !== undefined && !entry.disabled) ctrlAction(entry.value);
      return;
    }
    if (key.name === "up" || (key.ctrl && key.name === "p")) return move(-1);
    if (key.name === "down" || (key.ctrl && key.name === "n")) return move(1);
    if (key.name === "pageup") return move(-props.visibleRows);
    if (key.name === "pagedown") return move(props.visibleRows);
    if (key.name === "return") {
      const entry = filtered[index];
      if (entry !== undefined && !entry.disabled) {
        props.onPosition?.(entry.key, filter);
        props.onChoose(entry.value);
      }
      return;
    }
    if (props.filterable === false) {
      if (key.name === "k") return move(-1);
      if (key.name === "j") return move(1);
      return;
    }
    // Keys can arrive faster than renders, so the filter updates from its latest value.
    if (key.name === "backspace") {
      setFilter((current) => current.slice(0, -1));
      return setCursor(0);
    }
    if (key.sequence.length === 1 && !key.ctrl && !key.meta && key.sequence >= " ") {
      const typed = key.sequence;
      setFilter((current) => current + typed);
      setCursor(0);
    }
  });

  const start = Math.max(
    0,
    Math.min(index - Math.floor(props.visibleRows / 2), filtered.length - props.visibleRows),
  );
  const shown = filtered.slice(start, start + props.visibleRows);
  return (
    <box flexDirection="column" flexGrow={1}>
      {props.filterable === false ? null : (
        <text fg={filter ? colors.text : colors.dim}>{`› ${filter || "type to filter"}`}</text>
      )}
      {shown.map((entry, offset) => {
        const selected = start + offset === index;
        const previous = start + offset > 0 ? filtered[start + offset - 1] : undefined;
        const showGroup = entry.group !== undefined && entry.group !== previous?.group;
        return (
          <box key={entry.key} flexDirection="column">
            {showGroup ? <text fg={colors.muted}>{entry.group}</text> : null}
            <text bg={selected ? colors.selection : colors.panel}>
              <span fg={entry.current ? colors.success : colors.dim}>
                {entry.current ? " ● " : "   "}
              </span>
              <span fg={entry.disabled ? colors.dim : colors.text}>{entry.label}</span>
              {entry.hint ? <span fg={colors.dim}>{`  ${entry.hint}`}</span> : null}
            </text>
          </box>
        );
      })}
      {filtered.length === 0 ? <text fg={colors.dim}>No matches.</text> : null}
    </box>
  );
}

export function ModelPicker(props: {
  readonly config: ServerConfig | null;
  readonly current: ModelSelection | null;
  readonly onChoose: (selection: ModelSelection) => void;
  readonly onClose: () => void;
}) {
  const entries: Array<ListEntry<ModelSelection>> = [];
  for (const provider of props.config?.providers ?? []) {
    if (!provider.enabled) continue;
    const usable = providerUsable(provider);
    for (const model of provider.models) {
      entries.push({
        key: `${provider.instanceId}:${model.slug}`,
        group: `${providerLabel(provider)}${usable ? "" : ` (${provider.auth.status === "unauthenticated" ? "signed out" : provider.status})`}`,
        label: model.name,
        ...(model.isDefault ? { hint: "default" } : {}),
        current:
          props.current?.instanceId === provider.instanceId && props.current.model === model.slug,
        disabled: !usable,
        value: { instanceId: provider.instanceId, model: model.slug },
      });
    }
  }
  return (
    <Overlay
      title="Model"
      width={70}
      height="80%"
      footer="type to filter · ↑↓ move · Enter select · Esc close"
    >
      {entries.length === 0 ? (
        <text fg={colors.muted}>No enabled providers report models.</text>
      ) : (
        <FilterList
          entries={entries}
          onChoose={props.onChoose}
          onClose={props.onClose}
          visibleRows={18}
        />
      )}
    </Overlay>
  );
}

export function RuntimeModePicker(props: {
  readonly current: RuntimeMode;
  readonly onChoose: (mode: RuntimeMode) => void;
  readonly onClose: () => void;
}) {
  const hints: Record<RuntimeMode, string> = {
    "approval-required": "ask before edits and commands",
    "auto-accept-edits": "edit files freely, ask for commands",
    auto: "the provider decides what to ask",
    "full-access": "never ask",
  };
  return (
    <Overlay title="Access" width={60} height={10} footer="↑↓ move · Enter select · Esc close">
      <FilterList
        filterable={false}
        visibleRows={6}
        entries={RUNTIME_MODES.map((entry) => ({
          key: entry.mode,
          label: entry.label,
          hint: hints[entry.mode],
          current: entry.mode === props.current,
          value: entry.mode,
        }))}
        onChoose={props.onChoose}
        onClose={props.onClose}
      />
    </Overlay>
  );
}

function descriptorValue(
  descriptor: ProviderOptionDescriptor,
  options: ReadonlyArray<ProviderOptionSelection>,
): string | boolean | undefined {
  const selected = options.find((option) => option.id === descriptor.id)?.value;
  if (selected !== undefined) return selected;
  if (descriptor.type === "boolean") return descriptor.currentValue;
  return descriptor.currentValue ?? descriptor.options.find((option) => option.isDefault)?.id;
}

/** Per-model options such as reasoning effort, as the model's provider describes them. */
export function TraitsPicker(props: {
  readonly config: ServerConfig | null;
  readonly current: ModelSelection;
  readonly onApply: (selection: ModelSelection) => void;
  readonly onClose: () => void;
}) {
  const provider = props.config?.providers.find(
    (entry) => entry.instanceId === props.current.instanceId,
  );
  const model = provider?.models.find((entry) => entry.slug === props.current.model);
  const descriptors = model?.capabilities?.optionDescriptors ?? [];
  const initial = Array.isArray(props.current.options) ? props.current.options : [];
  const [options, setOptions] = useState<ReadonlyArray<ProviderOptionSelection>>(initial);
  const [cursor, setCursor] = useState(0);

  const setValue = (id: string, value: string | boolean) =>
    setOptions([...options.filter((option) => option.id !== id), { id, value }]);

  useKeyboard((key: KeyEvent) => {
    key.preventDefault();
    if (key.name === "escape") return props.onClose();
    if (key.name === "return") return props.onApply({ ...props.current, options });
    if (key.name === "up" || key.name === "k")
      return setCursor((current) => Math.max(0, current - 1));
    if (key.name === "down" || key.name === "j") {
      return setCursor((current) => Math.min(descriptors.length - 1, current + 1));
    }
    const descriptor = descriptors[cursor];
    if (descriptor === undefined) return;
    if (
      descriptor.type === "boolean" &&
      (key.name === "space" || key.name === "left" || key.name === "right")
    ) {
      return setValue(descriptor.id, !(descriptorValue(descriptor, options) === true));
    }
    if (
      descriptor.type === "select" &&
      (key.name === "left" || key.name === "right" || key.name === "space")
    ) {
      const choices = descriptor.options;
      const currentIndex = choices.findIndex(
        (choice) => choice.id === descriptorValue(descriptor, options),
      );
      const step = key.name === "left" ? -1 : 1;
      const next = choices[(currentIndex + step + choices.length) % choices.length];
      if (next !== undefined) setValue(descriptor.id, next.id);
    }
  });

  return (
    <Overlay
      title={`Options · ${model?.name ?? props.current.model}`}
      width={70}
      height={Math.max(8, descriptors.length + 5)}
      footer="↑↓ move · ←→/Space change · Enter apply · Esc close"
    >
      {descriptors.length === 0 ? (
        <text fg={colors.muted}>This model has no options.</text>
      ) : (
        descriptors.map((descriptor, index) => {
          const value = descriptorValue(descriptor, options);
          const shown =
            descriptor.type === "boolean"
              ? value === true
                ? "on"
                : "off"
              : (descriptor.options.find((choice) => choice.id === value)?.label ??
                String(value ?? "default"));
          return (
            <text key={descriptor.id} bg={index === cursor ? colors.selection : colors.panel}>
              <span fg={colors.text}>{descriptor.label.padEnd(24)}</span>
              <span fg={colors.accent}>{`‹ ${shown} ›`}</span>
            </text>
          );
        })
      )}
    </Overlay>
  );
}
