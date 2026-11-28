import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { sortThreads } from "@t3tools/client-runtime/state/thread-sort";
import { effectiveSnoozed, snoozeWakeLabel } from "@t3tools/client-runtime/state/thread-settled";
import type {
  EnvironmentId,
  ModelSelection,
  OrchestrationProjectShell,
  ProjectId,
  ProviderInteractionMode,
  RuntimeMode,
  ServerConfig,
  ServerProvider,
  ThreadId,
} from "@t3tools/contracts";

export type ThreadIndicator =
  | "approval"
  | "input"
  | "running"
  | "error"
  | "plan"
  | "unread"
  | "snoozed"
  | "settled"
  | "idle";

const RUNNING_STATUSES = new Set(["preparing", "queued", "starting", "running", "waiting"]);

export function isThreadRunning(thread: Pick<EnvironmentThreadShell, "runtime">): boolean {
  return thread.runtime !== null && RUNNING_STATUSES.has(thread.runtime.status);
}

export function threadIndicator(thread: EnvironmentThreadShell, nowIso: string): ThreadIndicator {
  if (effectiveSnoozed(thread, { now: nowIso })) return "snoozed";
  if (thread.hasPendingApprovals) return "approval";
  if (thread.hasPendingUserInput) return "input";
  if (isThreadRunning(thread)) return "running";
  if (thread.runtime?.lastError) return "error";
  if (thread.hasActionableProposedPlan) return "plan";
  if (thread.settledAt !== null && thread.settledOverride !== "active") return "settled";
  const lastActivity = thread.latestRun?.completedAt ?? null;
  if (
    lastActivity !== null &&
    thread.lastVisitedAt !== undefined &&
    (thread.lastVisitedAt === null || thread.lastVisitedAt < lastActivity)
  ) {
    return "unread";
  }
  return "idle";
}

export const INDICATOR_GLYPH: Record<
  ThreadIndicator,
  { readonly glyph: string; readonly color: string }
> = {
  approval: { glyph: "!", color: "#f2c46d" },
  input: { glyph: "?", color: "#f2c46d" },
  running: { glyph: "●", color: "#5fd38d" },
  error: { glyph: "✗", color: "#f2777a" },
  plan: { glyph: "◆", color: "#c3a6ff" },
  unread: { glyph: "•", color: "#5b8def" },
  snoozed: { glyph: "z", color: "#7a8191" },
  settled: { glyph: " ", color: "#555b68" },
  idle: { glyph: " ", color: "#555b68" },
};

export type SidebarRow =
  | {
      readonly kind: "environment";
      readonly key: string;
      readonly environmentId: EnvironmentId;
      readonly label: string;
      readonly phase: EnvironmentConnectionPhase;
      readonly error: string | null;
    }
  | {
      readonly kind: "project";
      readonly key: string;
      readonly environmentId: EnvironmentId;
      readonly projectId: ProjectId;
      readonly title: string;
      readonly collapsed: boolean;
      readonly threadCount: number;
      readonly pinned: boolean;
    }
  | {
      readonly kind: "thread";
      readonly key: string;
      readonly environmentId: EnvironmentId;
      readonly projectId: ProjectId;
      readonly threadId: ThreadId;
      readonly title: string;
      readonly indicator: ThreadIndicator;
      readonly pinned: boolean;
      /** "2h" until a snoozed thread wakes. */
      readonly snoozeLabel: string | null;
    };

export interface SidebarEnvironmentInput {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly phase: EnvironmentConnectionPhase;
  readonly error: string | null;
  readonly projects: ReadonlyArray<OrchestrationProjectShell>;
}

/**
 * Like the web sidebar's sections: pinned in pin order, active by recent activity, then snoozed,
 * then settled. A snoozed thread leaves the pinned and active sections until it wakes.
 */
export function orderProjectThreads(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  nowIso: string,
): ReadonlyArray<EnvironmentThreadShell> {
  const snoozed = (thread: EnvironmentThreadShell) => effectiveSnoozed(thread, { now: nowIso });
  const awake = threads.filter((thread) => !snoozed(thread));
  const pinned = awake
    .filter((thread) => thread.pinnedAt !== null)
    .toSorted((left, right) => (left.pinOrderKey ?? "").localeCompare(right.pinOrderKey ?? ""));
  const rest = awake.filter((thread) => thread.pinnedAt === null);
  const settled = (thread: EnvironmentThreadShell) =>
    thread.settledAt !== null && thread.settledOverride !== "active";
  return [
    ...pinned,
    ...sortThreads(
      rest.filter((thread) => !settled(thread)),
      "updated_at",
    ),
    ...threads
      .filter(snoozed)
      .toSorted((left, right) => (left.snoozedUntil ?? "").localeCompare(right.snoozedUntil ?? "")),
    ...sortThreads(rest.filter(settled), "updated_at"),
  ];
}

export function buildSidebarRows(
  environments: ReadonlyArray<SidebarEnvironmentInput>,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  collapsedProjects: ReadonlySet<string>,
  now: Date = new Date(),
): ReadonlyArray<SidebarRow> {
  const nowIso = now.toISOString();
  const rows: SidebarRow[] = [];
  const showEnvironments = environments.length > 1;
  for (const environment of environments) {
    if (showEnvironments || environment.phase !== "connected") {
      rows.push({
        kind: "environment",
        key: `env:${environment.environmentId}`,
        environmentId: environment.environmentId,
        label: environment.label,
        phase: environment.phase,
        error: environment.error,
      });
    }
    const projects = environment.projects
      .filter((project) => project.archivedAt === null)
      .toSorted((left, right) => {
        if ((left.pinnedAt === null) !== (right.pinnedAt === null)) {
          return left.pinnedAt === null ? 1 : -1;
        }
        return left.title.localeCompare(right.title);
      });
    for (const project of projects) {
      const key = `project:${environment.environmentId}:${project.id}`;
      const projectThreads = orderProjectThreads(
        threads.filter(
          (thread) =>
            thread.environmentId === environment.environmentId && thread.projectId === project.id,
        ),
        nowIso,
      );
      const collapsed = collapsedProjects.has(key);
      rows.push({
        kind: "project",
        key,
        environmentId: environment.environmentId,
        projectId: project.id,
        title: project.title,
        collapsed,
        threadCount: projectThreads.length,
        pinned: project.pinnedAt !== null,
      });
      if (collapsed) continue;
      for (const thread of projectThreads) {
        rows.push({
          kind: "thread",
          key: `thread:${environment.environmentId}:${thread.id}`,
          environmentId: environment.environmentId,
          projectId: project.id,
          threadId: thread.id,
          title: thread.title,
          indicator: threadIndicator(thread, nowIso),
          pinned: thread.pinnedAt !== null,
          snoozeLabel:
            thread.snoozedUntil !== null && effectiveSnoozed(thread, { now: nowIso })
              ? snoozeWakeLabel(thread.snoozedUntil, { now: nowIso })
              : null,
        });
      }
    }
  }
  return rows;
}

export function providerLabel(provider: ServerProvider): string {
  return provider.displayName ?? provider.driver;
}

export function providerUsable(provider: ServerProvider): boolean {
  return (
    provider.enabled &&
    provider.installed &&
    provider.status !== "error" &&
    provider.auth.status !== "unauthenticated" &&
    provider.models.length > 0
  );
}

export function modelLabel(config: ServerConfig | null, selection: ModelSelection | null): string {
  if (selection === null) return "no model";
  const provider = config?.providers.find((entry) => entry.instanceId === selection.instanceId);
  const model = provider?.models.find((entry) => entry.slug === selection.model);
  const name = model?.shortName ?? model?.name ?? selection.model;
  return provider ? `${providerLabel(provider)} · ${name}` : name;
}

/** The project's default, then the server's, then the first ready provider's default model. */
export function defaultModelSelection(
  config: ServerConfig | null,
  project: Pick<OrchestrationProjectShell, "defaultModelSelection"> | null,
): ModelSelection | null {
  if (project?.defaultModelSelection) return project.defaultModelSelection;
  const settingsDefault = config?.settings.defaultModelSelection;
  if (settingsDefault) return settingsDefault;
  const provider = config?.providers.find(providerUsable);
  if (provider === undefined) return null;
  const model = provider.models.find((entry) => entry.isDefault) ?? provider.models[0]!;
  return { instanceId: provider.instanceId, model: model.slug };
}

export function defaultRuntimeMode(config: ServerConfig | null): RuntimeMode {
  return config?.settings.defaultRuntimeMode ?? "full-access";
}

export const RUNTIME_MODES: ReadonlyArray<{ readonly mode: RuntimeMode; readonly label: string }> =
  [
    { mode: "approval-required", label: "Ask for approval" },
    { mode: "auto-accept-edits", label: "Auto-accept edits" },
    { mode: "auto", label: "Auto" },
    { mode: "full-access", label: "Full access" },
  ];

export function runtimeModeLabel(mode: RuntimeMode): string {
  return RUNTIME_MODES.find((entry) => entry.mode === mode)?.label ?? mode;
}

export function interactionModeLabel(mode: ProviderInteractionMode): string {
  return mode === "plan" ? "Plan" : "Build";
}
