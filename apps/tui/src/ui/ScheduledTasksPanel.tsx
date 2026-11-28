import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  ModelSelection,
  OrchestrationProjectShell,
  ProjectId,
  ScheduledTask,
  ScheduledTaskUpsertInput,
  ServerConfig,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";

import { run } from "../state/actions.ts";
import { serverEnvironment } from "../state/atoms.ts";
import { defaultModelSelection, defaultRuntimeMode, modelLabel } from "../state/selectors.ts";
import { ActionMenu, ConfirmPrompt, TextPrompt } from "./Menus.tsx";
import { Overlay } from "./Overlay.tsx";
import { FilterList, type ListEntry, ModelPicker } from "./Pickers.tsx";
import { colors } from "./theme.ts";

type Schedule = ScheduledTaskUpsertInput["schedule"];

interface Draft {
  readonly id?: ScheduledTask["id"];
  readonly title: string;
  readonly prompt: string;
  readonly schedule: Schedule | null;
  readonly projectId: ProjectId | null;
  readonly modelSelection: ModelSelection | null;
  readonly enabled: boolean;
  readonly base?: ScheduledTask;
}

type Mode =
  | { readonly kind: "list" }
  | { readonly kind: "actions"; readonly task: ScheduledTask }
  | { readonly kind: "delete"; readonly task: ScheduledTask }
  | { readonly kind: "form"; readonly draft: Draft; readonly step: Step };

type Step =
  | "title"
  | "prompt"
  | "scheduleKind"
  | "every"
  | "daily"
  | "once"
  | "project"
  | "model"
  | "review";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function describeSchedule(schedule: ScheduledTask["schedule"] | Schedule): string {
  switch (schedule.type) {
    case "interval": {
      const minutes = Math.round(schedule.everyMs / 60_000);
      return minutes % 60 === 0 ? `every ${minutes / 60}h` : `every ${minutes}m`;
    }
    case "fixed_time":
      return schedule.weekdays && schedule.weekdays.length > 0 && schedule.weekdays.length < 7
        ? `${schedule.weekdays.map((day) => WEEKDAYS[day]).join(",")} at ${schedule.timeOfDay}`
        : `daily at ${schedule.timeOfDay}`;
    case "once":
      return `once at ${schedule.runAt}`;
    case "webhook":
      return "on webhook";
  }
}

function parseEvery(value: string): number | null {
  const match = /^(\d+(?:\.\d+)?)\s*(m|min|mins|minutes?|h|hr|hours?|d|days?)?$/i.exec(
    value.trim(),
  );
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = (match[2] ?? "m").toLowerCase();
  const minutes = unit.startsWith("h")
    ? amount * 60
    : unit.startsWith("d")
      ? amount * 1440
      : amount;
  const ms = Math.round(minutes * 60_000);
  return ms >= 60_000 ? ms : null;
}

function localOffsetIso(value: string): string | null {
  const date = new Date(value.trim().replace(" ", "T"));
  if (Number.isNaN(date.getTime())) return null;
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  const pad = (n: number) => String(Math.trunc(Math.abs(n))).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:00${sign}${pad(offset / 60)}:${pad(offset % 60)}`;
}

function when(iso: string | null): string {
  if (iso === null) return "never";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

/** The web Settings → Scheduled tasks page: list, run now, pause, edit, delete, create. */
export function ScheduledTasksPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly config: ServerConfig | null;
  readonly projects: ReadonlyArray<OrchestrationProjectShell>;
  readonly projectId: ProjectId | null;
  readonly onClose: () => void;
  readonly notify: (text: string, color?: string) => void;
}) {
  const { environmentId, config, notify } = props;
  const live = useAtomValue(serverEnvironment.scheduledTasksLive({ environmentId, input: {} }));
  const [mode, setMode] = useState<Mode>({ kind: "list" });
  const back = () => setMode({ kind: "list" });
  const report = (
    result: { readonly ok: true } | { readonly ok: false; readonly error: string },
    done: string,
  ) => (result.ok ? notify(done, colors.success) : notify(result.error));

  const projectTitle = (projectId: ProjectId | null) =>
    props.projects.find((project) => project.id === projectId)?.title ?? "no project";

  const step = (draft: Draft, next: Step) => setMode({ kind: "form", draft, step: next });

  const save = (draft: Draft) => {
    if (draft.schedule === null || draft.projectId === null || draft.modelSelection === null) {
      return notify("The task needs a schedule, a project and a model.");
    }
    const base = draft.base;
    const input: ScheduledTaskUpsertInput = {
      ...(draft.id ? { id: draft.id, requireExisting: true } : {}),
      title: draft.title,
      prompt: draft.prompt,
      enabled: draft.enabled,
      schedule: draft.schedule,
      projectId: draft.projectId,
      workspaceStrategy: base?.workspaceStrategy ?? { type: "root" },
      modelSelection: draft.modelSelection,
      runtimeMode: base?.runtimeMode ?? defaultRuntimeMode(config),
      interactionMode: base?.interactionMode ?? "default",
    };
    back();
    void run(serverEnvironment.upsertScheduledTask, { environmentId, input }).then((result) =>
      report(result, draft.id ? "Task saved." : "Task created."),
    );
  };

  if (mode.kind === "actions") {
    const task = mode.task;
    return (
      <ActionMenu
        title={task.title}
        items={[
          { id: "run", label: "Run now" },
          { id: "toggle", label: task.enabled ? "Pause" : "Resume" },
          { id: "edit", label: "Edit…" },
          { id: "delete", label: "Delete…" },
        ]}
        onClose={back}
        onChoose={(id) => {
          if (id === "delete") return setMode({ kind: "delete", task });
          if (id === "edit") {
            return step(
              {
                id: task.id,
                title: task.title,
                prompt: task.prompt,
                schedule: task.schedule.type === "webhook" ? null : task.schedule,
                projectId: task.projectId,
                modelSelection: task.modelSelection,
                enabled: task.enabled,
                base: task,
              },
              "title",
            );
          }
          back();
          if (id === "run") {
            void run(serverEnvironment.runScheduledTaskNow, {
              environmentId,
              input: { id: task.id },
            }).then((result) => report(result, "Started."));
          } else if (id === "toggle") {
            void run(serverEnvironment.setScheduledTaskEnabled, {
              environmentId,
              input: { id: task.id, enabled: !task.enabled },
            }).then((result) => report(result, task.enabled ? "Paused." : "Resumed."));
          }
        }}
      />
    );
  }
  if (mode.kind === "delete") {
    const task = mode.task;
    return (
      <ConfirmPrompt
        title="Delete task"
        message={`Delete "${task.title}"? Threads it started stay.`}
        confirmLabel="Delete"
        onClose={back}
        onConfirm={() => {
          back();
          void run(serverEnvironment.deleteScheduledTask, {
            environmentId,
            input: { id: task.id },
          }).then((result) => report(result, "Deleted."));
        }}
      />
    );
  }
  if (mode.kind === "form") {
    const { draft } = mode;
    switch (mode.step) {
      case "title":
        return (
          <TextPrompt
            title={draft.id ? "Edit task" : "New scheduled task"}
            label="Title"
            initial={draft.title}
            placeholder="Morning triage"
            onClose={back}
            onSubmit={(value) => {
              if (value.trim() === "") return;
              step({ ...draft, title: value.trim() }, "prompt");
            }}
          />
        );
      case "prompt":
        return (
          <TextPrompt
            title={draft.title}
            label="Prompt the agent gets each run"
            initial={draft.prompt}
            placeholder="Summarize new issues and open PRs"
            onClose={back}
            onSubmit={(value) => {
              if (value.trim() === "") return;
              step({ ...draft, prompt: value.trim() }, "scheduleKind");
            }}
          />
        );
      case "scheduleKind":
        return (
          <ActionMenu
            title={`When · now ${draft.schedule ? describeSchedule(draft.schedule) : "not set"}`}
            items={[
              ...(draft.schedule ? [{ id: "keep", label: "Keep this schedule" }] : []),
              { id: "every", label: "Every… (minutes or hours)" },
              { id: "daily", label: "Daily at…" },
              { id: "once", label: "Once at…" },
            ]}
            onClose={back}
            onChoose={(id) =>
              id === "keep"
                ? step(draft, "project")
                : step(draft, id === "every" ? "every" : id === "daily" ? "daily" : "once")
            }
          />
        );
      case "every":
        return (
          <TextPrompt
            title="Every"
            label="How often, like 30m, 2h or 1d (at least 1m)"
            placeholder="1h"
            onClose={back}
            onSubmit={(value) => {
              const everyMs = parseEvery(value);
              if (everyMs === null) return notify("Use a number with m, h or d, at least 1m.");
              step({ ...draft, schedule: { type: "interval", everyMs } }, "project");
            }}
          />
        );
      case "daily":
        return (
          <TextPrompt
            title="Daily at"
            label="Time on the server's clock, HH:MM"
            placeholder="09:00"
            onClose={back}
            onSubmit={(value) => {
              const time = value.trim();
              if (!/^([01]?\d|2[0-3]):([0-5]\d)$/.test(time))
                return notify("Use HH:MM, like 09:30.");
              step({ ...draft, schedule: { type: "fixed_time", timeOfDay: time } }, "project");
            }}
          />
        );
      case "once":
        return (
          <TextPrompt
            title="Once at"
            label="Date and time on this machine's clock, YYYY-MM-DD HH:MM"
            placeholder="2026-12-01 09:00"
            onClose={back}
            onSubmit={(value) => {
              const runAt = localOffsetIso(value);
              if (runAt === null) return notify("Use YYYY-MM-DD HH:MM.");
              step({ ...draft, schedule: { type: "once", runAt } }, "project");
            }}
          />
        );
      case "project":
        return (
          <Overlay
            title="Project"
            width={70}
            height={18}
            footer="↑↓ move · Enter choose · Esc cancel"
          >
            <FilterList
              key="project"
              entries={props.projects.map((project) => ({
                key: project.id,
                label: project.title,
                hint: project.workspaceRoot,
                current: project.id === draft.projectId,
                value: project,
              }))}
              visibleRows={12}
              onClose={back}
              onChoose={(project) =>
                step(
                  {
                    ...draft,
                    projectId: project.id,
                    modelSelection: draft.modelSelection ?? defaultModelSelection(config, project),
                  },
                  "model",
                )
              }
            />
          </Overlay>
        );
      case "model":
        return (
          <ModelPicker
            config={config}
            current={draft.modelSelection}
            onClose={() => step(draft, "review")}
            onChoose={(modelSelection) => step({ ...draft, modelSelection }, "review")}
          />
        );
      case "review":
        return (
          <ActionMenu
            title={`${draft.title} · ${draft.schedule ? describeSchedule(draft.schedule) : "no schedule"} · ${projectTitle(draft.projectId)} · ${modelLabel(config, draft.modelSelection)}`}
            items={[
              { id: "save", label: draft.id ? "Save" : "Create" },
              { id: "model", label: "Change the model…" },
              { id: "cancel", label: "Cancel" },
            ]}
            onClose={back}
            onChoose={(id) =>
              id === "save" ? save(draft) : id === "model" ? step(draft, "model") : back()
            }
          />
        );
    }
  }

  const value = AsyncResult.isSuccess(live) ? live.value : null;
  const tasks = value?.tasks ?? [];
  const entries: Array<ListEntry<ScheduledTask>> = tasks.map((task) => ({
    key: task.id,
    label: `${task.enabled ? "" : "⏸ "}${task.title}`,
    hint: `${describeSchedule(task.schedule)} · ${projectTitle(task.projectId)} · next ${task.enabled ? when(task.nextRunAt) : "paused"} · last ${task.lastRunStatus}${task.runCount > 0 ? ` (${task.runCount} runs)` : ""}`,
    current: task.lastRunStatus === "running",
    value: task,
  }));
  const failed = tasks.filter((task) => task.lastRunStatus === "failed" && task.lastRunError);
  return (
    <Overlay
      title={`Scheduled tasks${value?.timeZone ? ` · server time ${value.timeZone}` : ""}`}
      width="90%"
      height="80%"
      footer="type to filter · Enter actions · Ctrl+N new task · Esc close"
    >
      {AsyncResult.isFailure(live) ? (
        <text fg={colors.danger}>Could not read scheduled tasks.</text>
      ) : value === null ? (
        <text fg={colors.muted}>Reading…</text>
      ) : tasks.length === 0 ? (
        <text fg={colors.muted}>
          No scheduled tasks. Ctrl+N makes one: a prompt that runs on a schedule in a project.
        </text>
      ) : null}
      {failed.map((task) => (
        <text key={`failed:${task.id}`} fg={colors.danger}>
          {`${task.title}: ${task.lastRunError}`}
        </text>
      ))}
      <FilterList
        key="tasks"
        entries={entries}
        visibleRows={16}
        onClose={props.onClose}
        onChoose={(task) => setMode({ kind: "actions", task })}
        ctrlCommands={{
          n: () =>
            step(
              {
                title: "",
                prompt: "",
                schedule: null,
                projectId: props.projectId,
                modelSelection: null,
                enabled: true,
              },
              "title",
            ),
        }}
      />
    </Overlay>
  );
}
