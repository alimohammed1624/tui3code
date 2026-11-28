import type { KeyEvent } from "@opentui/core";
import { useAtomValue } from "@effect/atom-react";
import { useKeyboard } from "@opentui/react";
import type {
  EnvironmentId,
  OrchestrationProjectShell,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";

import { appAtomRegistry } from "../connection/runtime.ts";
import { orchestration } from "../state/atoms.ts";
import { Overlay } from "./Overlay.tsx";
import { colors } from "./theme.ts";

type ArchivedRow =
  | {
      readonly kind: "project";
      readonly key: string;
      readonly projectId: ProjectId;
      readonly title: string;
    }
  | {
      readonly kind: "thread";
      readonly key: string;
      readonly threadId: ThreadId;
      readonly title: string;
      readonly project: string;
      readonly archivedAt: string;
    };

export type ArchivedAction =
  | { readonly kind: "unarchive-project" | "remove-project"; readonly projectId: ProjectId }
  | {
      readonly kind: "unarchive-thread" | "delete-thread" | "open-thread";
      readonly threadId: ThreadId;
    };

/** The reverse of archiving: archived projects and threads, to restore, open or delete. */
export function ArchivedPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly projects: ReadonlyArray<OrchestrationProjectShell>;
  readonly height: number;
  readonly onAction: (action: ArchivedAction) => Promise<void>;
  readonly onClose: () => void;
}) {
  const snapshotAtom = orchestration.archivedShellSnapshot({
    environmentId: props.environmentId,
    input: {},
  });
  const result = useAtomValue(snapshotAtom);
  const [cursor, setCursor] = useState(0);
  const snapshot = AsyncResult.getOrElse(result, () => null);
  const titles = new Map(
    [...props.projects, ...(snapshot?.projects ?? [])].map((project) => [
      project.id,
      project.title,
    ]),
  );
  const rows: ArchivedRow[] = [
    ...props.projects
      .filter((project) => project.archivedAt !== null)
      .map((project) => ({
        kind: "project" as const,
        key: `project:${project.id}`,
        projectId: project.id,
        title: project.title,
      })),
    ...(snapshot?.threads ?? [])
      .flatMap((thread) => (thread.archivedAt === null ? [] : [{ thread, at: thread.archivedAt }]))
      .toSorted((left, right) => DateTime.toEpochMillis(right.at) - DateTime.toEpochMillis(left.at))
      .map(({ thread, at }) => ({
        kind: "thread" as const,
        key: `thread:${thread.id}`,
        threadId: thread.id,
        title: thread.title,
        project: titles.get(thread.projectId) ?? "",
        archivedAt: DateTime.formatIso(at).slice(0, 10),
      })),
  ];
  const index = Math.min(cursor, Math.max(0, rows.length - 1));
  const act = (action: ArchivedAction) =>
    void props.onAction(action).then(() => appAtomRegistry.refresh(snapshotAtom));
  useKeyboard((key: KeyEvent) => {
    key.preventDefault();
    if (key.name === "escape" || key.name === "q") return props.onClose();
    if (key.name === "up" || key.name === "k") return setCursor(Math.max(0, index - 1));
    if (key.name === "down" || key.name === "j")
      return setCursor(Math.min(rows.length - 1, index + 1));
    if (key.name === "r" && !key.shift) return appAtomRegistry.refresh(snapshotAtom);
    const row = rows[index];
    if (row === undefined) return;
    if (row.kind === "project") {
      if (key.name === "u" || key.name === "return")
        act({ kind: "unarchive-project", projectId: row.projectId });
      else if (key.name === "d" || key.name === "x")
        act({ kind: "remove-project", projectId: row.projectId });
      return;
    }
    if (key.name === "u") act({ kind: "unarchive-thread", threadId: row.threadId });
    else if (key.name === "return") act({ kind: "open-thread", threadId: row.threadId });
    else if (key.name === "d" || key.name === "x")
      act({ kind: "delete-thread", threadId: row.threadId });
  });
  const visibleRows = Math.max(4, props.height - 6);
  const start = Math.max(
    0,
    Math.min(index - Math.floor(visibleRows / 2), rows.length - visibleRows),
  );
  return (
    <Overlay
      title="Archived"
      width={96}
      height={props.height}
      footer="u unarchive · Enter open thread / unarchive project · d delete · r refresh · Esc close"
    >
      {AsyncResult.isFailure(result) ? (
        <text fg={colors.danger}>Could not load archived threads.</text>
      ) : snapshot === null ? (
        <text fg={colors.muted}>Loading…</text>
      ) : rows.length === 0 ? (
        <text fg={colors.dim}>Nothing is archived.</text>
      ) : null}
      {rows.slice(start, start + visibleRows).map((row, offset) => {
        const previous = start + offset > 0 ? rows[start + offset - 1] : undefined;
        return (
          <box key={row.key} flexDirection="column">
            {row.kind !== previous?.kind ? (
              <text fg={colors.muted}>{row.kind === "project" ? "Projects" : "Threads"}</text>
            ) : null}
            <text wrapMode="none" bg={start + offset === index ? colors.selection : colors.panel}>
              <span fg={colors.text}>{`  ${row.title}`}</span>
              {row.kind === "thread" ? (
                <span fg={colors.dim}>{`  ${row.project} · archived ${row.archivedAt}`}</span>
              ) : null}
            </text>
          </box>
        );
      })}
    </Overlay>
  );
}
