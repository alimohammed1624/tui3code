import type { KeyEvent, ScrollBoxRenderable } from "@opentui/core";
import { useKeyboard, useRenderer } from "@opentui/react";
import type {
  EnvironmentId,
  IssueDetail,
  IssueListEntry,
  IssueListResult,
  IssueListState,
  IssueTrackerConnectionList,
  ProjectId,
} from "@t3tools/contracts";
import { useEffect, useRef, useState } from "react";

import { run } from "../state/actions.ts";
import { issueDetail, listIssues, listIssueTrackers } from "../state/integrations.ts";
import { Overlay } from "./Overlay.tsx";
import { FilterList, type ListEntry } from "./Pickers.tsx";
import { colors, getSyntaxStyle } from "./theme.ts";

const STATES: ReadonlyArray<IssueListState> = ["open", "closed", "all"];

function issueReference(issue: {
  readonly displayKey: string;
  readonly title: string;
  readonly url: string;
}): string {
  return `[${issue.displayKey}: ${issue.title}](${issue.url})`;
}

/** The prompt a thread started from an issue opens with, like the web "Start thread" action. */
function issuePrompt(issue: IssueDetail): string {
  const body = issue.body.trim();
  return [
    `Work on ${issueReference(issue)}.`,
    body === "" ? "" : `\n${body.length > 4000 ? `${body.slice(0, 4000)}…` : body}`,
  ].join("");
}

function IssueView(props: {
  readonly environmentId: EnvironmentId;
  readonly entry: IssueListEntry;
  readonly onBack: () => void;
  readonly onMention: (text: string) => void;
  readonly onStartThread: (projectId: ProjectId, text: string) => void;
  readonly notify: (text: string, color?: string) => void;
}) {
  const renderer = useRenderer();
  const scrollRef = useRef<ScrollBoxRenderable | null>(null);
  const [detail, setDetail] = useState<IssueDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { entry } = props;
  useEffect(() => {
    let live = true;
    void run(issueDetail, {
      environmentId: props.environmentId,
      input: {
        projectId: entry.projectId,
        tracker: entry.tracker,
        host: entry.host,
        scope: entry.scope,
        key: entry.key,
      },
    }).then((result) => {
      if (!live) return;
      if (result.ok) setDetail(result.value);
      else setError(result.error);
    });
    return () => {
      live = false;
    };
  }, [props.environmentId, entry]);

  useKeyboard((event: KeyEvent) => {
    event.preventDefault();
    if (event.name === "escape" || event.name === "q") return props.onBack();
    if (event.name === "m") return props.onMention(issueReference(entry));
    if (event.name === "t" && detail !== null) {
      return props.onStartThread(entry.projectId, issuePrompt(detail));
    }
    if (event.name === "c") {
      const copied = renderer.copyToClipboardOSC52(entry.url);
      return props.notify(
        copied ? "Link copied." : "This terminal does not support clipboard writes.",
        copied ? colors.success : colors.danger,
      );
    }
    const scroll = scrollRef.current;
    if (scroll === null) return;
    if (event.name === "down" || event.name === "j") scroll.scrollBy(1);
    else if (event.name === "up" || event.name === "k") scroll.scrollBy(-1);
    else if (event.name === "pagedown" || event.name === "space") scroll.scrollBy(15);
    else if (event.name === "pageup") scroll.scrollBy(-15);
  });

  return (
    <Overlay
      title={`${entry.displayKey} · ${entry.projectTitle}`}
      width="90%"
      height="90%"
      footer="t start a thread · m mention in composer · c copy link · ↑↓ scroll · Esc back"
    >
      <box flexDirection="column" flexShrink={0}>
        <text>
          <b fg={colors.text}>{entry.title}</b>
        </text>
        <text>
          <span fg={entry.state.category === "open" ? colors.success : colors.user}>
            {entry.state.name}
          </span>
          {entry.author ? <span fg={colors.dim}>{`  by ${entry.author.login}`}</span> : null}
          {entry.assignees.length > 0 ? (
            <span fg={colors.muted}>
              {`  → ${entry.assignees.map((assignee) => assignee.login).join(", ")}`}
            </span>
          ) : null}
          {entry.labels.length > 0 ? (
            <span
              fg={colors.info}
            >{`  ${entry.labels.map((label) => label.name).join(", ")}`}</span>
          ) : null}
        </text>
        <text fg={colors.dim}>{entry.url}</text>
      </box>
      <scrollbox ref={scrollRef} flexGrow={1} marginTop={1}>
        {error !== null ? <text fg={colors.danger}>{error}</text> : null}
        {detail === null && error === null ? <text fg={colors.muted}>Reading…</text> : null}
        {detail !== null ? (
          <box flexDirection="column">
            {detail.body.trim() === "" ? (
              <text fg={colors.dim}>No description.</text>
            ) : (
              <markdown
                content={detail.body}
                syntaxStyle={getSyntaxStyle()}
                conceal
                fg={colors.text}
              />
            )}
            {detail.comments.map((comment) => (
              <box key={comment.id} flexDirection="column" marginTop={1}>
                <text fg={colors.muted}>
                  {`${comment.author?.login ?? "someone"} · ${comment.createdAt.slice(0, 10)}`}
                </text>
                <markdown
                  content={comment.body}
                  syntaxStyle={getSyntaxStyle()}
                  conceal
                  fg={colors.text}
                />
              </box>
            ))}
          </box>
        ) : null}
      </scrollbox>
    </Overlay>
  );
}

/** The web Issues page: issues from project remotes and connected trackers. */
export function IssuesPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly projectTitle: string | null;
  readonly onClose: () => void;
  readonly onMention: (text: string) => void;
  readonly onStartThread: (projectId: ProjectId, text: string) => void;
  readonly notify: (text: string, color?: string) => void;
}) {
  const [open, setOpen] = useState<IssueListEntry | null>(null);
  const [state, setState] = useState<IssueListState>("open");
  const [allProjects, setAllProjects] = useState(props.projectId === null);
  const [result, setResult] = useState<IssueListResult | null>(null);
  const [trackers, setTrackers] = useState<IssueTrackerConnectionList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const projectId = allProjects ? null : props.projectId;

  useEffect(() => {
    let live = true;
    void run(listIssueTrackers, { environmentId: props.environmentId, input: {} }).then(
      (answer) => {
        if (live && answer.ok) setTrackers(answer.value);
      },
    );
    return () => {
      live = false;
    };
  }, [props.environmentId]);

  const requestKey = `${props.environmentId}:${state}:${projectId ?? ""}`;
  const loading = loadedKey !== requestKey;

  useEffect(() => {
    let live = true;
    void run(listIssues, {
      environmentId: props.environmentId,
      input: { state, limit: 100, ...(projectId === null ? {} : { projectId }) },
    }).then((answer) => {
      if (!live) return;
      setLoadedKey(requestKey);
      if (answer.ok) {
        setResult(answer.value);
        setError(null);
      } else {
        setError(answer.error);
      }
    });
    return () => {
      live = false;
    };
  }, [props.environmentId, state, projectId, requestKey]);

  if (open !== null) {
    return (
      <IssueView
        environmentId={props.environmentId}
        entry={open}
        onBack={() => setOpen(null)}
        onMention={props.onMention}
        onStartThread={props.onStartThread}
        notify={props.notify}
      />
    );
  }

  const entries: Array<ListEntry<IssueListEntry>> = (result?.entries ?? []).map((entry) => ({
    key: `${entry.host}:${entry.scope}:${entry.key}`,
    ...(allProjects ? { group: entry.projectTitle } : {}),
    label: `${entry.displayKey} ${entry.title}`,
    hint: `${entry.state.name}${entry.commentCount > 0 ? ` · ${entry.commentCount} comments` : ""}`,
    value: entry,
  }));
  const standalone = trackers?.trackers ?? [];
  const scope = allProjects ? "all projects" : (props.projectTitle ?? "this project");
  const nextState = STATES[(STATES.indexOf(state) + 1) % STATES.length]!;
  const noTrackers = result !== null && result.trackers.length === 0;
  return (
    <Overlay
      title={`Issues · ${state} · ${scope}`}
      width="90%"
      height="90%"
      footer={`type to filter · Enter open · Ctrl+S ${nextState} · Ctrl+A ${allProjects ? "this project" : "all projects"} · Esc close`}
    >
      {standalone.length > 0 ? (
        <text fg={colors.muted}>
          {standalone
            .map(
              (tracker) =>
                `${tracker.displayName}: ${tracker.connected ? (tracker.account ?? "connected") : "not connected"}`,
            )
            .join(" · ")}
        </text>
      ) : null}
      {(result?.trackers ?? [])
        .filter((tracker) => !tracker.configured)
        .map((tracker) => (
          <text key={`${tracker.tracker}:${tracker.host}`} fg={colors.warning}>
            {`${tracker.host}: ${tracker.detail ?? "not set up on the server"}`}
          </text>
        ))}
      {loading ? <text fg={colors.muted}>Asking the trackers…</text> : null}
      {error !== null ? <text fg={colors.danger}>{error}</text> : null}
      {(result?.errors ?? []).map((problem) => (
        <text key={`error:${problem.projectId}`} fg={colors.warning}>
          {`${problem.projectTitle}: ${problem.message}`}
        </text>
      ))}
      {!loading && noTrackers ? (
        <text fg={colors.muted}>
          No issue tracker reaches this project. Issues come from a project's GitHub, GitLab or
          Forgejo remote (signed in on the server, e.g. gh auth login), or from Linear or Jira
          connected in Settings → Integrations of the web or desktop app.
        </text>
      ) : null}
      {!loading && !noTrackers && result !== null && entries.length === 0 ? (
        <text fg={colors.muted}>{`No ${state === "all" ? "" : `${state} `}issues.`}</text>
      ) : null}
      <FilterList
        entries={entries}
        visibleRows={20}
        onClose={props.onClose}
        onChoose={(entry) => setOpen(entry)}
        ctrlCommands={{
          s: () => setState(nextState),
          a: () => {
            if (props.projectId !== null) setAllProjects((current) => !current);
          },
        }}
      />
    </Overlay>
  );
}
