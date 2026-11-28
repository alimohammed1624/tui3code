import type { KeyEvent } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import {
  foldSearchQuery,
  scoreSearchTerms,
  scoreThreadSearch,
  threadRecentUse,
} from "@t3tools/shared/paletteSearch";
import { useEffect, useRef, useState } from "react";

import * as Actions from "../state/actions.ts";
import { searchThreads } from "../state/workspace.ts";
import { Overlay } from "./Overlay.tsx";
import { colors } from "./theme.ts";

export interface PaletteAction {
  readonly id: string;
  readonly title: string;
  readonly group: string;
  readonly keyLabel?: string;
  readonly keywords?: ReadonlyArray<string>;
  readonly disabled?: boolean;
}

export interface PaletteProject {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly title: string;
}

type PaletteChoice =
  | { readonly kind: "action"; readonly id: string }
  | { readonly kind: "thread"; readonly environmentId: EnvironmentId; readonly threadId: ThreadId }
  | {
      readonly kind: "new-thread";
      readonly environmentId: EnvironmentId;
      readonly projectId: ProjectId;
    };

interface Row {
  readonly key: string;
  readonly group: string;
  readonly label: string;
  readonly hint?: string;
  readonly keyLabel?: string;
  readonly disabled?: boolean;
  readonly score: number;
  readonly choice: PaletteChoice;
}

interface MessageHit {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly snippet: string;
}

const RECENT_THREADS = 8;
const THREAD_LIMIT = 20;

function threadRows(
  query: string,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  projectTitles: ReadonlyMap<string, string>,
  now: number,
): ReadonlyArray<Row> {
  const rows: Row[] = [];
  for (const thread of threads) {
    const projectTitle = projectTitles.get(`${thread.environmentId}:${thread.projectId}`) ?? null;
    const subject = {
      id: thread.id,
      title: thread.title,
      branch: thread.branch,
      projectTitle,
      activityAt: thread.latestUserMessageAt ? Date.parse(thread.latestUserMessageAt) : null,
      opens: thread.opens ?? null,
    };
    const match = query === "" ? null : scoreThreadSearch(query, subject, now, { picks: false });
    if (query !== "" && match === null) continue;
    rows.push({
      key: `thread:${thread.environmentId}:${thread.id}`,
      group: "Threads",
      label: thread.title,
      ...(projectTitle ? { hint: projectTitle } : {}),
      score: match?.score ?? threadRecentUse(subject),
      choice: { kind: "thread", environmentId: thread.environmentId, threadId: thread.id },
    });
  }
  return rows
    .toSorted((left, right) => right.score - left.score)
    .slice(0, query === "" ? RECENT_THREADS : THREAD_LIMIT);
}

/** Commands, threads (by title, then by message through the server), and new-thread targets. */
export function CommandPalette(props: {
  readonly actions: ReadonlyArray<PaletteAction>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly projects: ReadonlyArray<PaletteProject>;
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
  readonly onAction: (id: string) => void;
  readonly onOpenThread: (target: Actions.ThreadTarget, query: string) => void;
  readonly onNewThread: (environmentId: EnvironmentId, projectId: ProjectId) => void;
  readonly onClose: () => void;
  readonly height: number;
}) {
  const [filter, setFilter] = useState("");
  const [cursor, setCursor] = useState(0);
  const [messageResult, setMessageResult] = useState<{
    readonly query: string;
    readonly hits: ReadonlyArray<MessageHit>;
  } | null>(null);
  const [now] = useState(() => Date.now());
  const searchSerial = useRef(0);
  const query = foldSearchQuery(filter.trim());

  // Message search runs on the server; a newer query drops older answers.
  useEffect(() => {
    const serial = ++searchSerial.current;
    if (query.length < 2) return;
    const timer = setTimeout(() => {
      void Promise.all(
        props.environmentIds.map((environmentId) =>
          Actions.run(searchThreads, { environmentId, input: { query, limit: 10 } }).then(
            (result) =>
              result.ok
                ? result.value.matches.map((match) => ({
                    environmentId,
                    threadId: match.threadId,
                    snippet: `${match.source === "user" ? "you: " : ""}${match.snippet}`,
                  }))
                : [],
          ),
        ),
      ).then((hits) => {
        if (serial === searchSerial.current) setMessageResult({ query, hits: hits.flat() });
      });
    }, 150);
    return () => clearTimeout(timer);
  }, [query, props.environmentIds]);

  const projectTitles = new Map(
    props.projects.map((project) => [
      `${project.environmentId}:${project.projectId}`,
      project.title,
    ]),
  );
  const messages = messageResult?.query === query ? messageResult.hits : [];

  const actionRows: Row[] = [];
  for (const action of props.actions) {
    const match =
      query === "" ? null : scoreSearchTerms(query, [action.title, ...(action.keywords ?? [])]);
    if (query !== "" && match === null) continue;
    actionRows.push({
      key: `action:${action.id}`,
      group: action.group,
      label: action.title,
      ...(action.keyLabel ? { keyLabel: action.keyLabel } : {}),
      ...(action.disabled ? { disabled: true } : {}),
      score: match?.score ?? 0,
      choice: { kind: "action", id: action.id },
    });
  }
  const projectRows: Row[] = [];
  for (const project of props.projects) {
    const match = query === "" ? null : scoreSearchTerms(query, [project.title, "new thread"]);
    if (query === "" || match === null) continue;
    projectRows.push({
      key: `project:${project.environmentId}:${project.projectId}`,
      group: "New thread in…",
      label: project.title,
      score: match.score,
      choice: {
        kind: "new-thread",
        environmentId: project.environmentId,
        projectId: project.projectId,
      },
    });
  }
  const titleRows = threadRows(query, props.threads, projectTitles, now);
  const shownThreads = new Set(titleRows.map((row) => row.key));
  const threadTitles = new Map(
    props.threads.map((thread) => [`${thread.environmentId}:${thread.id}`, thread.title]),
  );
  const messageRows: Row[] = messages
    .filter((hit) => !shownThreads.has(`thread:${hit.environmentId}:${hit.threadId}`))
    .map((hit, index) => ({
      key: `message:${hit.environmentId}:${hit.threadId}:${index}`,
      group: "Messages",
      label: threadTitles.get(`${hit.environmentId}:${hit.threadId}`) ?? "Thread",
      hint: hit.snippet.replace(/\s+/g, " "),
      score: 0,
      choice: { kind: "thread", environmentId: hit.environmentId, threadId: hit.threadId },
    }));

  // Groups keep their order with an empty query; a query puts the best-matching group first.
  const sortedActions =
    query === "" ? actionRows : actionRows.toSorted((left, right) => right.score - left.score);
  const groups: Array<ReadonlyArray<Row>> = [];
  if (query === "") {
    groups.push(titleRows, sortedActions);
  } else {
    const best = (rows: ReadonlyArray<Row>) => rows[0]?.score ?? -1;
    const scored = [sortedActions, projectRows.toSorted((a, b) => b.score - a.score), titleRows];
    groups.push(...scored.toSorted((left, right) => best(right) - best(left)), messageRows);
  }
  // Actions from several groups read as one list once a query ranks them.
  const rows = groups
    .flat()
    .map((row) =>
      query !== "" && row.choice.kind === "action" ? { ...row, group: "Commands" } : row,
    );

  const visibleRows = Math.max(4, props.height - 6);
  const index = Math.min(cursor, Math.max(0, rows.length - 1));
  const move = (delta: number) =>
    setCursor((current) =>
      Math.max(0, Math.min(rows.length - 1, Math.min(current, rows.length - 1) + delta)),
    );

  const choose = (row: Row | undefined) => {
    if (row === undefined || row.disabled) return;
    const choice = row.choice;
    if (choice.kind === "action") props.onAction(choice.id);
    else if (choice.kind === "thread") props.onOpenThread(choice, filter.trim());
    else props.onNewThread(choice.environmentId, choice.projectId);
  };

  useKeyboard((key: KeyEvent) => {
    key.preventDefault();
    if (key.name === "escape" || (key.ctrl && key.name === "k")) return props.onClose();
    if (key.name === "up" || (key.ctrl && key.name === "p")) return move(-1);
    if (key.name === "down" || (key.ctrl && key.name === "n")) return move(1);
    if (key.name === "pageup") return move(-visibleRows);
    if (key.name === "pagedown") return move(visibleRows);
    if (key.name === "return") return choose(rows[index]);
    if (key.name === "backspace") {
      setFilter((current) => current.slice(0, -1));
      return setCursor(0);
    }
    if (key.ctrl && key.name === "u") {
      setFilter("");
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
    Math.min(index - Math.floor(visibleRows / 2), rows.length - visibleRows),
  );
  const shown = rows.slice(start, start + visibleRows);
  return (
    <Overlay
      title="Command palette"
      width={96}
      height={props.height}
      footer="Type to search commands, threads and messages · ↑↓ move · Enter run · Esc close"
    >
      <text fg={filter ? colors.text : colors.dim}>{`› ${filter || "Search…"}`}</text>
      {shown.map((row, offset) => {
        const selected = start + offset === index;
        const previous = start + offset > 0 ? rows[start + offset - 1] : undefined;
        const showGroup = row.group !== previous?.group;
        return (
          <box key={row.key} flexDirection="column">
            {showGroup ? <text fg={colors.muted}>{row.group}</text> : null}
            <box flexDirection="row" backgroundColor={selected ? colors.selection : colors.panel}>
              <text flexGrow={1} flexShrink={1} wrapMode="none">
                <span fg={row.disabled ? colors.dim : colors.text}>{`  ${row.label}`}</span>
                {row.hint ? <span fg={colors.dim}>{`  ${row.hint}`}</span> : null}
              </text>
              {row.keyLabel ? (
                <text fg={colors.warning} flexShrink={0}>{` ${row.keyLabel} `}</text>
              ) : null}
            </box>
          </box>
        );
      })}
      {rows.length === 0 ? <text fg={colors.dim}>No matches.</text> : null}
    </Overlay>
  );
}
