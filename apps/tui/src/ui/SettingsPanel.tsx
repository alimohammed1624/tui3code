import { useAtomValue } from "@effect/atom-react";
import {
  type ClientServerSettingsPatch,
  DEFAULT_SERVER_SETTINGS,
  type EnvironmentId,
  type KeybindingCommand,
  type KeybindingShortcut,
  type KeybindingWhenNode,
  type ModelSelection,
  type ProviderInstanceConfig,
  type ServerConfig,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import { useTerminalDimensions } from "@opentui/react";
import { useState } from "react";

import { run } from "../state/actions.ts";
import { serverEnvironment } from "../state/atoms.ts";
import {
  type ActiveBinding,
  COMMAND_SPECS,
  commandKeyLabel,
  type TuiCommandId,
} from "../state/keymap.ts";
import { prefsAtom, type TuiPrefs, updatePrefs } from "../state/prefs.ts";
import { modelLabel, providerLabel, RUNTIME_MODES } from "../state/selectors.ts";
import { ActionMenu, TextPrompt } from "./Menus.tsx";
import { Overlay } from "./Overlay.tsx";
import { FilterList, type ListEntry, ModelPicker } from "./Pickers.tsx";
import { colors } from "./theme.ts";

type Patch = typeof ClientServerSettingsPatch.Type;

interface Choice {
  readonly value: string;
  readonly label: string;
}

type Control =
  | { readonly kind: "toggle"; readonly value: boolean; readonly set: (value: boolean) => void }
  | {
      readonly kind: "choice";
      readonly value: string;
      readonly options: ReadonlyArray<Choice>;
      readonly set: (value: string) => void;
    }
  | {
      readonly kind: "text";
      readonly value: string;
      readonly placeholder: string;
      readonly set: (value: string) => void;
    }
  | {
      readonly kind: "model";
      readonly value: ModelSelection | null;
      readonly set: (value: ModelSelection | null) => void;
      readonly clearable: boolean;
    }
  | { readonly kind: "provider"; readonly provider: ServerProvider }
  | { readonly kind: "binding"; readonly command: TuiCommandId; readonly title: string };

interface Row {
  readonly key: string;
  readonly section: string;
  readonly label: string;
  readonly hint: string;
  readonly control: Control;
}

type Mode =
  | { readonly kind: "list" }
  | { readonly kind: "choice"; readonly row: Row }
  | { readonly kind: "text"; readonly row: Row }
  | { readonly kind: "model"; readonly row: Row }
  | { readonly kind: "modelMenu"; readonly row: Row }
  | { readonly kind: "provider"; readonly provider: ServerProvider }
  | { readonly kind: "binaryPath"; readonly provider: ServerProvider }
  | { readonly kind: "binding"; readonly command: TuiCommandId; readonly title: string }
  | { readonly kind: "bindingKey"; readonly command: KeybindingCommand; readonly title: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** keybindings.json spelling of a shortcut, as the web keybindings page writes it. */
function shortcutToKey(shortcut: KeybindingShortcut): string {
  const parts: string[] = [];
  if (shortcut.modKey) parts.push("mod");
  if (shortcut.metaKey) parts.push("meta");
  if (shortcut.ctrlKey) parts.push("ctrl");
  if (shortcut.altKey) parts.push("alt");
  if (shortcut.shiftKey) parts.push("shift");
  parts.push(shortcut.key === " " ? "space" : shortcut.key === "escape" ? "esc" : shortcut.key);
  return parts.join("+");
}

function whenToExpression(node: KeybindingWhenNode | undefined): string {
  if (!node) return "";
  const wrap = (inner: KeybindingWhenNode) =>
    inner.type === "and" || inner.type === "or"
      ? `(${whenToExpression(inner)})`
      : whenToExpression(inner);
  switch (node.type) {
    case "identifier":
      return node.name;
    case "not":
      return `!${wrap(node.node)}`;
    case "and":
      return `${wrap(node.left)} && ${wrap(node.right)}`;
    case "or":
      return `${wrap(node.left)} || ${wrap(node.right)}`;
  }
}

function controlHint(control: Control, config: ServerConfig | null): string {
  switch (control.kind) {
    case "toggle":
      return control.value ? "on" : "off";
    case "choice":
      return control.options.find((option) => option.value === control.value)?.label ?? "";
    case "text":
      return control.value === "" ? "(not set)" : control.value;
    case "model":
      return control.value === null ? "(not set)" : modelLabel(config, control.value);
    default:
      return "";
  }
}

export function providerHint(provider: ServerProvider): string {
  const parts = [provider.enabled ? "enabled" : "disabled"];
  if (provider.enabled) {
    if (!provider.installed) parts.push("not installed");
    else if (provider.auth.status === "unauthenticated") parts.push("signed out");
    else parts.push(provider.status);
  }
  if (provider.version) parts.push(`v${provider.version}`);
  return parts.join(" · ");
}

function configuredBinaryPath(instance: ProviderInstanceConfig | undefined): string {
  return instance && isRecord(instance.config) && typeof instance.config.binaryPath === "string"
    ? instance.config.binaryPath
    : "";
}

function buildRows(input: {
  readonly settings: ServerSettings;
  readonly config: ServerConfig | null;
  readonly prefs: TuiPrefs;
  readonly bindings: ReadonlyArray<ActiveBinding>;
  readonly save: (patch: Patch) => void;
}): ReadonlyArray<Row> {
  const { settings, config, prefs, bindings, save } = input;
  const rows: Row[] = [];
  const add = (section: string, key: string, label: string, control: Control) =>
    rows.push({
      key: `${section}:${key}`,
      section,
      label,
      hint: controlHint(control, config),
      control,
    });
  const toggle = (
    section: string,
    key: {
      [K in keyof ServerSettings & keyof Patch]: ServerSettings[K] extends boolean ? K : never;
    }[keyof ServerSettings & keyof Patch],
    label: string,
  ) =>
    add(section, key, label, {
      kind: "toggle",
      value: settings[key],
      set: (value) => save({ [key]: value }),
    });

  add("General", "defaultModel", "Default model for new threads", {
    kind: "model",
    value: settings.defaultModelSelection,
    clearable: true,
    set: (value) => save({ defaultModelSelection: value }),
  });
  add("General", "textModel", "Model for titles, commit messages and PR text", {
    kind: "model",
    value: settings.textGenerationModelSelection,
    clearable: false,
    set: (value) => {
      if (value !== null) save({ textGenerationModelSelection: value });
    },
  });
  add("General", "runtimeMode", "Default access mode", {
    kind: "choice",
    value: settings.defaultRuntimeMode,
    options: RUNTIME_MODES.map((entry) => ({ value: entry.mode, label: entry.label })),
    set: (value) => {
      const mode = RUNTIME_MODES.find((entry) => entry.mode === value)?.mode;
      if (mode) save({ defaultRuntimeMode: mode });
    },
  });
  add("General", "streaming", "Response streaming", {
    kind: "choice",
    value: settings.responseStreamingMode,
    options: [
      { value: "paragraph", label: "By paragraph" },
      { value: "turn", label: "Whole turn at once" },
    ],
    set: (value) => save({ responseStreamingMode: value === "turn" ? "turn" : "paragraph" }),
  });
  toggle("General", "keepAwakeWhileAgentsWork", "Keep the machine awake while agents work");
  toggle("General", "enableProviderUpdateChecks", "Check for provider CLI updates");
  toggle("General", "continueThreadsAfterServerUpdate", "Continue threads after a server update");
  toggle("General", "promptSuggestionsEnabled", "Suggest the next prompt (beta)");

  for (const provider of config?.providers ?? []) {
    rows.push({
      key: `Providers:${provider.instanceId}`,
      section: "Providers",
      label: providerLabel(provider),
      hint: providerHint(provider),
      control: { kind: "provider", provider },
    });
  }

  add("Source control", "branchNamingMode", "Branch names", {
    kind: "choice",
    value: settings.branchNamingMode,
    options: [
      { value: "static", label: "Prefix + thread title" },
      { value: "semantic", label: "Generated from the task" },
      { value: "custom", label: "Custom instructions" },
    ],
    set: (value) =>
      save({
        branchNamingMode:
          value === "semantic" ? "semantic" : value === "custom" ? "custom" : "static",
      }),
  });
  add("Source control", "branchNamePrefix", "Branch name prefix", {
    kind: "text",
    value: settings.branchNamePrefix,
    placeholder: "t3",
    set: (value) => save({ branchNamePrefix: value }),
  });
  add("Source control", "mergeMethod", "Pull request merge method", {
    kind: "choice",
    value: settings.pullRequestMergeMethod ?? "",
    options: [
      { value: "", label: "Repository default" },
      { value: "merge", label: "Merge commit" },
      { value: "squash", label: "Squash" },
      { value: "rebase", label: "Rebase" },
    ],
    set: (value) =>
      save({
        pullRequestMergeMethod:
          value === "merge" || value === "squash" || value === "rebase" ? value : null,
      }),
  });
  toggle("Source control", "defaultAutoPull", "Pull before each turn");
  toggle("Source control", "removeAgentCreditsOnMerge", "Remove agent credits when merging");
  toggle("Source control", "reviewGuidesEnabled", "Review guides for pull requests");

  add("Worktrees", "defaultThreadEnvMode", "New threads start in", {
    kind: "choice",
    value: settings.defaultThreadEnvMode ?? "",
    options: [
      { value: "", label: "Project default (t3.json, else this folder)" },
      { value: "local", label: "This folder" },
      { value: "worktree", label: "A new worktree" },
    ],
    set: (value) =>
      save({
        defaultThreadEnvMode: value === "local" || value === "worktree" ? value : null,
      }),
  });
  toggle("Worktrees", "newWorktreesStartFromOrigin", "New worktrees start from origin");
  add("Worktrees", "worktreesDirectory", "Worktrees folder", {
    kind: "text",
    value: settings.worktreesDirectory,
    placeholder: "default under the T3 home",
    set: (value) => save({ worktreesDirectory: value }),
  });

  add("Threads", "autoSettle", "Settle idle threads after (days)", {
    kind: "text",
    value:
      settings.sidebarAutoSettleAfterDays === null
        ? ""
        : String(settings.sidebarAutoSettleAfterDays),
    placeholder: "empty = never",
    set: (value) => {
      const days = value === "" ? null : Number(value);
      if (days !== null && !Number.isFinite(days)) return;
      save({ sidebarAutoSettleAfterDays: days });
    },
  });
  toggle("Threads", "sidebarAutoSettleOnMerge", "Settle a thread when its PR merges");
  toggle("Threads", "sidebarAutoSettleKeepPullRequests", "Keep threads with open PRs unsettled");
  toggle("Threads", "snoozeLimitedThreads", "Snooze threads that hit a usage limit");
  toggle("Threads", "autoResumeLimitedThreads", "Resume them when the limit resets");
  toggle("Threads", "hideTaggedThreads", "Hide threads with hidden tags");

  add("Projects", "addProjectBaseDirectory", "Folder for cloned projects", {
    kind: "text",
    value: settings.addProjectBaseDirectory,
    placeholder: "~/code",
    set: (value) => save({ addProjectBaseDirectory: value }),
  });
  toggle("Projects", "ghqCloneLayout", "Clone into <host>/<owner>/<repo>");

  toggle("Beta", "workflowsEnabled", "Workflows");
  toggle("Beta", "linkedEnvironmentsEnabled", "Linked environments");
  toggle("Beta", "guestSharingEnabled", "Guest share links");

  const pref = (key: keyof TuiPrefs, label: string) =>
    add("This terminal", key, label, {
      kind: "toggle",
      value: prefs[key],
      set: (value) => updatePrefs({ [key]: value }),
    });
  pref("desktopNotifications", "Desktop notifications");
  pref("bell", "Terminal bell with notifications");
  pref("notices", "Notice line for other threads");

  for (const spec of COMMAND_SPECS) {
    if (/^thread\.jump\.[2-9]$/.test(spec.id)) continue;
    const keys = commandKeyLabel(bindings, spec.id);
    const custom = bindings.some(
      (binding) => binding.command === spec.id && binding.source === "server",
    );
    rows.push({
      key: `Keybindings:${spec.id}`,
      section: "Keybindings",
      label: spec.title,
      hint: `${keys || "(no key)"}${custom ? "  keybindings.json" : ""}`,
      control: { kind: "binding", command: spec.id, title: spec.title },
    });
  }
  return rows;
}

/** The web Settings pages that make sense in a terminal, saved to the server like the web app. */
export function SettingsPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly config: ServerConfig | null;
  readonly bindings: ReadonlyArray<ActiveBinding>;
  readonly onClose: () => void;
  readonly notify: (text: string, color?: string) => void;
}) {
  const { environmentId, config, notify } = props;
  const settings =
    useAtomValue(serverEnvironment.settingsValueAtom(environmentId)) ?? DEFAULT_SERVER_SETTINGS;
  const prefs = useAtomValue(prefsAtom);
  const [mode, setMode] = useState<Mode>({ kind: "list" });
  const [position, setPosition] = useState<{
    readonly key: string | null;
    readonly filter: string;
  }>({ key: null, filter: "" });
  const { height } = useTerminalDimensions();
  const back = () => setMode({ kind: "list" });

  const report = (
    result: { readonly ok: true } | { readonly ok: false; readonly error: string },
    done: string,
  ) => (result.ok ? notify(done, colors.success) : notify(result.error));

  const save = (patch: Patch) => {
    void run(serverEnvironment.updateSettings, { environmentId, input: { patch } }).then((result) =>
      report(result, "Saved."),
    );
  };

  const upsertProvider = (
    provider: ServerProvider,
    next: (base: ProviderInstanceConfig) => ProviderInstanceConfig,
  ) => {
    const base: ProviderInstanceConfig = settings.providerInstances[provider.instanceId] ?? {
      driver: provider.driver,
    };
    void run(serverEnvironment.updateSettings, {
      environmentId,
      input: {
        patch: {},
        providerInstanceMutation: {
          operation: "upsert",
          instanceId: provider.instanceId,
          instance: next(base),
        },
      },
    }).then((result) => report(result, "Provider saved."));
  };

  const choose = (row: Row) => {
    const control = row.control;
    switch (control.kind) {
      case "toggle":
        return control.set(!control.value);
      case "choice":
        return setMode({ kind: "choice", row });
      case "text":
        return setMode({ kind: "text", row });
      case "model":
        return setMode({ kind: control.clearable ? "modelMenu" : "model", row });
      case "provider":
        return setMode({ kind: "provider", provider: control.provider });
      case "binding":
        return setMode({ kind: "binding", command: control.command, title: control.title });
    }
  };

  if (mode.kind === "choice" && mode.row.control.kind === "choice") {
    const control = mode.row.control;
    return (
      <Overlay
        title={mode.row.label}
        width={64}
        height={14}
        footer="↑↓ move · Enter choose · Esc back"
      >
        <FilterList
          key={`choice:${mode.row.key}`}
          entries={control.options.map((option) => ({
            key: option.value || "(default)",
            label: option.label,
            current: option.value === control.value,
            value: option.value,
          }))}
          filterable={false}
          visibleRows={8}
          onClose={back}
          onChoose={(value) => {
            back();
            control.set(value);
          }}
        />
      </Overlay>
    );
  }
  if (mode.kind === "text" && mode.row.control.kind === "text") {
    const control = mode.row.control;
    return (
      <TextPrompt
        title={mode.row.label}
        label={mode.row.label}
        initial={control.value}
        placeholder={control.placeholder}
        allowEmpty
        onClose={back}
        onSubmit={(value) => {
          back();
          control.set(value.trim());
        }}
      />
    );
  }
  if (mode.kind === "modelMenu" && mode.row.control.kind === "model") {
    const control = mode.row.control;
    const row = mode.row;
    return (
      <ActionMenu
        title={`${row.label} · ${row.hint}`}
        items={[
          { id: "choose", label: "Choose a model…" },
          {
            id: "clear",
            label: "Clear (each provider's default)",
            disabled: control.value === null,
          },
        ]}
        onClose={back}
        onChoose={(id) => {
          if (id === "choose") return setMode({ kind: "model", row });
          back();
          control.set(null);
        }}
      />
    );
  }
  if (mode.kind === "model" && mode.row.control.kind === "model") {
    const control = mode.row.control;
    return (
      <ModelPicker
        config={config}
        current={control.value}
        onClose={back}
        onChoose={(selection) => {
          back();
          control.set(selection);
        }}
      />
    );
  }
  if (mode.kind === "provider") {
    const provider = mode.provider;
    const binaryPath = configuredBinaryPath(settings.providerInstances[provider.instanceId]);
    return (
      <ActionMenu
        title={`${providerLabel(provider)} · ${providerHint(provider)}`}
        items={[
          { id: "toggle", label: provider.enabled ? "Disable" : "Enable" },
          { id: "binary", label: "Binary path…", hint: binaryPath || "default (PATH)" },
          ...(binaryPath ? [{ id: "binary-reset", label: "Use the binary on PATH" }] : []),
          { id: "refresh", label: "Check status again" },
        ]}
        onClose={back}
        onChoose={(id) => {
          if (id === "binary") return setMode({ kind: "binaryPath", provider });
          back();
          if (id === "binary-reset") {
            upsertProvider(provider, (base) => {
              const { binaryPath: _previous, ...rest } = isRecord(base.config) ? base.config : {};
              return { ...base, config: rest };
            });
          } else if (id === "toggle") {
            upsertProvider(provider, (base) => ({ ...base, enabled: !provider.enabled }));
          } else if (id === "refresh") {
            void run(serverEnvironment.refreshProviders, {
              environmentId,
              input: { instanceId: provider.instanceId },
            }).then((result) => report(result, "Checked."));
          }
        }}
      />
    );
  }
  if (mode.kind === "binaryPath") {
    const provider = mode.provider;
    return (
      <TextPrompt
        title={`${providerLabel(provider)} binary`}
        label="Path to the CLI (empty uses the one on PATH)"
        allowEmpty
        initial={configuredBinaryPath(settings.providerInstances[provider.instanceId])}
        placeholder={provider.driver}
        onClose={back}
        onSubmit={(value) => {
          back();
          const path = value.trim();
          upsertProvider(provider, (base) => {
            const { binaryPath: _previous, ...rest } = isRecord(base.config) ? base.config : {};
            return { ...base, config: path === "" ? rest : { ...rest, binaryPath: path } };
          });
        }}
      />
    );
  }
  if (mode.kind === "binding") {
    const serverRules = props.bindings.filter(
      (binding) => binding.command === mode.command && binding.source === "server",
    );
    const isWebCommand = !mode.command.startsWith("tui.");
    return (
      <ActionMenu
        title={`${mode.title} · ${commandKeyLabel(props.bindings, mode.command) || "no key"}`}
        items={[
          {
            id: "add",
            label: "Add a key in keybindings.json…",
            disabled: !isWebCommand,
            ...(isWebCommand ? {} : { hint: "TUI-only command; its keys are built in" }),
          },
          ...serverRules.map((binding, index) => ({
            id: `remove:${index}`,
            label: `Remove ${shortcutToKey(binding.shortcut)}`,
            hint: "from keybindings.json",
          })),
        ]}
        onClose={back}
        onChoose={(id) => {
          if (id === "add") {
            return setMode({
              kind: "bindingKey",
              command: mode.command as KeybindingCommand,
              title: mode.title,
            });
          }
          const binding = serverRules[Number(id.slice("remove:".length))];
          back();
          if (binding === undefined) return;
          const when = whenToExpression(binding.whenAst);
          void run(serverEnvironment.removeKeybinding, {
            environmentId,
            input: {
              key: shortcutToKey(binding.shortcut),
              command: binding.command as KeybindingCommand,
              ...(when ? { when } : {}),
            },
          }).then((result) => report(result, "Key removed."));
        }}
      />
    );
  }
  if (mode.kind === "bindingKey") {
    return (
      <TextPrompt
        title={mode.title}
        label="Key, like alt+k (terminals send Ctrl only with letters)"
        placeholder="alt+k"
        onClose={back}
        onSubmit={(value) => {
          back();
          const key = value.trim().toLowerCase();
          if (key === "") return;
          void run(serverEnvironment.upsertKeybinding, {
            environmentId,
            input: { key, command: mode.command },
          }).then((result) => report(result, `Bound ${key}.`));
        }}
      />
    );
  }

  const rows = buildRows({ settings, config, prefs, bindings: props.bindings, save });
  const entries: Array<ListEntry<Row>> = rows.map((row) => ({
    key: row.key,
    group: row.section,
    label: row.label,
    hint: row.hint,
    value: row,
  }));
  return (
    <Overlay
      title={`Settings · ${props.environmentLabel}`}
      width={100}
      height="90%"
      footer="type to filter · ↑↓ move · Enter change · Esc close"
    >
      <FilterList
        key="settings"
        entries={entries}
        visibleRows={Math.max(6, Math.floor(height * 0.9) - 14)}
        onChoose={choose}
        onClose={props.onClose}
        initialKey={position.key}
        initialFilter={position.filter}
        onPosition={(key, filter) => setPosition({ key, filter })}
      />
    </Overlay>
  );
}
