import type { KeyEvent, ScrollBoxRenderable } from "@opentui/core";
import { useAtomValue } from "@effect/atom-react";
import { useKeyboard, useRenderer } from "@opentui/react";
import type {
  EnvironmentId,
  PullRequestCheck,
  PullRequestChecks,
  PullRequestDetail,
  PullRequestListEntry,
  PullRequestListResult,
  PullRequestListState,
  PullRequestRef,
  ProjectId,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useEffect, useRef, useState } from "react";

import { run } from "../state/actions.ts";
import {
  listPullRequests,
  pullRequestChecks,
  pullRequestDetail,
  pullRequestEnvironment,
} from "../state/integrations.ts";
import { FilePatches, splitUnifiedDiff } from "./DiffViewer.tsx";
import { Overlay } from "./Overlay.tsx";
import { FilterList, type ListEntry } from "./Pickers.tsx";
import { colors, getSyntaxStyle } from "./theme.ts";

const STATES: ReadonlyArray<PullRequestListState> = ["open", "merged", "closed", "all"];

const CHECK_GLYPH: Record<string, { readonly glyph: string; readonly color: string }> = {
  success: { glyph: "✓", color: colors.success },
  failure: { glyph: "✗", color: colors.danger },
  pending: { glyph: "◌", color: colors.warning },
  "action-required": { glyph: "!", color: colors.warning },
};

function checkGlyph(check: PullRequestCheck) {
  return CHECK_GLYPH[check.status] ?? { glyph: "·", color: colors.muted };
}

function stateColor(state: string, draft: boolean): string {
  if (draft) return colors.muted;
  if (state === "open") return colors.success;
  if (state === "merged") return colors.user;
  return colors.danger;
}

export function refFor(entry: {
  readonly projectId: ProjectId;
  readonly host?: string;
  readonly repository: string;
  readonly number: number;
}): PullRequestRef {
  return {
    projectId: entry.projectId,
    ...(entry.host ? { host: entry.host } : {}),
    repository: entry.repository,
    number: entry.number,
  };
}

/** A pull request as a link the agent can follow, for `#` mentions and "ask about this PR". */
export function pullRequestReference(entry: {
  readonly repository: string;
  readonly number: number;
  readonly title: string;
  readonly url: string;
}): string {
  return `[${entry.repository}#${entry.number}: ${entry.title}](${entry.url})`;
}

function checksSummary(checks: PullRequestChecks | null): string {
  if (checks === null) return "no checks";
  const real = checks.checks.filter((check) => check.placeholder !== true);
  if (real.length === 0) return "no checks";
  const failed = real.filter((check) => check.status === "failure").length;
  const pending = real.filter(
    (check) => check.status === "pending" || check.status === "action-required",
  ).length;
  if (failed > 0) return `${failed} of ${real.length} checks failing`;
  if (pending > 0) return `${pending} of ${real.length} checks running`;
  return `${real.length} checks passing`;
}

function PullRequestDiff(props: {
  readonly environmentId: EnvironmentId;
  readonly reference: PullRequestRef;
  readonly onClose: () => void;
}) {
  useKeyboard((key: KeyEvent) => {
    if (key.name === "escape" || key.name === "q") {
      key.preventDefault();
      props.onClose();
    }
  });
  const result = useAtomValue(
    pullRequestEnvironment.diff({ environmentId: props.environmentId, input: props.reference }),
  );
  const files = AsyncResult.isSuccess(result) ? splitUnifiedDiff(result.value.patch) : [];
  return (
    <Overlay
      title={`${props.reference.repository}#${props.reference.number} diff`}
      width="95%"
      height="95%"
      footer="j/k file · ↑↓ PgUp PgDn scroll · Esc back"
    >
      {AsyncResult.isFailure(result) ? (
        <text fg={colors.danger}>Could not read the diff from the host.</text>
      ) : !AsyncResult.isSuccess(result) ? (
        <text fg={colors.muted}>Reading the diff…</text>
      ) : files.length === 0 ? (
        <text fg={colors.muted}>No changes.</text>
      ) : (
        <box flexDirection="column" flexGrow={1}>
          {result.value.truncated || result.value.nextCursor !== null ? (
            <text fg={colors.warning}>
              The host withheld part of this diff; the web app can page through the rest.
            </text>
          ) : null}
          <FilePatches files={files} />
        </box>
      )}
    </Overlay>
  );
}

function PullRequestView(props: {
  readonly environmentId: EnvironmentId;
  readonly entry: PullRequestListEntry;
  readonly onBack: () => void;
  readonly onDiff: () => void;
  readonly onMention: (text: string) => void;
  readonly notify: (text: string, color?: string) => void;
}) {
  const renderer = useRenderer();
  const scrollRef = useRef<ScrollBoxRenderable | null>(null);
  const [detail, setDetail] = useState<PullRequestDetail | null>(null);
  const [checks, setChecks] = useState<PullRequestChecks | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const reference = refFor(props.entry);
  const key = JSON.stringify(reference);
  useEffect(() => {
    let live = true;
    const target = { environmentId: props.environmentId, input: JSON.parse(key) as PullRequestRef };
    void run(pullRequestDetail, target).then((result) => {
      if (!live) return;
      if (result.ok) setDetail(result.value);
      else setError(result.error);
    });
    void run(pullRequestChecks, target).then((result) => {
      if (live) setChecks(result.ok ? result.value : null);
    });
    return () => {
      live = false;
    };
  }, [props.environmentId, key]);

  useKeyboard((event: KeyEvent) => {
    event.preventDefault();
    if (event.name === "escape" || event.name === "q") return props.onBack();
    if (event.name === "d") return props.onDiff();
    if (event.name === "m") return props.onMention(pullRequestReference(props.entry));
    if (event.name === "c") {
      const copied = renderer.copyToClipboardOSC52(props.entry.url);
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

  const entry = props.entry;
  const state = detail?.state ?? entry.state;
  const draft = detail?.isDraft ?? entry.isDraft;
  return (
    <Overlay
      title={`${entry.repository}#${entry.number}`}
      width="90%"
      height="90%"
      footer="d diff · m mention in composer · c copy link · ↑↓ scroll · Esc back"
    >
      <box flexDirection="column" flexShrink={0}>
        <text>
          <b fg={colors.text}>{entry.title}</b>
        </text>
        <text>
          <span fg={stateColor(state, draft)}>{draft ? "draft" : state}</span>
          <span fg={colors.muted}>{`  ${entry.headBranch} → ${entry.baseBranch}`}</span>
          {entry.author ? <span fg={colors.dim}>{`  by ${entry.author.login}`}</span> : null}
          {detail ? (
            <span>
              <span fg={colors.success}>{`  +${detail.additions}`}</span>
              <span fg={colors.danger}>{` -${detail.deletions}`}</span>
              <span fg={colors.dim}>{`  ${detail.changedFiles} files`}</span>
            </span>
          ) : null}
        </text>
        <text fg={colors.dim}>{entry.url}</text>
        <text fg={colors.muted}>
          {checks === undefined ? "Reading checks…" : checksSummary(checks)}
        </text>
      </box>
      <scrollbox ref={scrollRef} flexGrow={1} marginTop={1}>
        {checks
          ? checks.checks
              .filter((check) => check.placeholder !== true)
              .map((check) => {
                const glyph = checkGlyph(check);
                return (
                  <text key={check.name}>
                    <span fg={glyph.color}>{`${glyph.glyph} `}</span>
                    <span fg={colors.text}>{check.name}</span>
                    {check.required ? <span fg={colors.dim}> required</span> : null}
                    {check.description ? (
                      <span fg={colors.dim}>{`  ${check.description}`}</span>
                    ) : null}
                  </text>
                );
              })
          : null}
        {error !== null ? <text fg={colors.danger}>{error}</text> : null}
        {detail === null && error === null ? <text fg={colors.muted}>Reading…</text> : null}
        {detail !== null ? (
          <box marginTop={1} flexDirection="column">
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
          </box>
        ) : null}
      </scrollbox>
    </Overlay>
  );
}

type Mode =
  | { readonly kind: "list" }
  | { readonly kind: "view"; readonly entry: PullRequestListEntry }
  | { readonly kind: "diff"; readonly entry: PullRequestListEntry };

/** The web Pull requests page: list across projects, open one for checks, body and diff. */
export function PullRequestsPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly projectTitle: string | null;
  readonly onClose: () => void;
  readonly onMention: (text: string) => void;
  readonly notify: (text: string, color?: string) => void;
}) {
  const [mode, setMode] = useState<Mode>({ kind: "list" });
  const [state, setState] = useState<PullRequestListState>("open");
  const [allProjects, setAllProjects] = useState(props.projectId === null);
  const [result, setResult] = useState<PullRequestListResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const projectId = allProjects ? null : props.projectId;

  const requestKey = `${props.environmentId}:${state}:${projectId ?? ""}`;
  const loading = loadedKey !== requestKey;

  useEffect(() => {
    let live = true;
    void run(listPullRequests, {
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

  if (mode.kind === "view") {
    return (
      <PullRequestView
        environmentId={props.environmentId}
        entry={mode.entry}
        onBack={() => setMode({ kind: "list" })}
        onDiff={() => setMode({ kind: "diff", entry: mode.entry })}
        onMention={props.onMention}
        notify={props.notify}
      />
    );
  }
  if (mode.kind === "diff") {
    return (
      <PullRequestDiff
        environmentId={props.environmentId}
        reference={refFor(mode.entry)}
        onClose={() => setMode({ kind: "view", entry: mode.entry })}
      />
    );
  }

  const entries: Array<ListEntry<PullRequestListEntry>> = (result?.entries ?? []).map((entry) => ({
    key: `${entry.host}:${entry.repository}#${entry.number}`,
    ...(allProjects ? { group: entry.projectTitle } : {}),
    label: `#${entry.number} ${entry.title}`,
    hint: `${entry.isDraft ? "draft" : entry.state} · ${entry.headBranch}${entry.author ? ` · ${entry.author.login}` : ""}`,
    value: entry,
  }));
  const scope = allProjects ? "all projects" : (props.projectTitle ?? "this project");
  const nextState = STATES[(STATES.indexOf(state) + 1) % STATES.length]!;
  return (
    <Overlay
      title={`Pull requests · ${state} · ${scope}`}
      width="90%"
      height="90%"
      footer={`type to filter · Enter open · Ctrl+S ${nextState} · Ctrl+A ${allProjects ? "this project" : "all projects"} · Esc close`}
    >
      {loading ? <text fg={colors.muted}>Asking the host…</text> : null}
      {error !== null ? <text fg={colors.danger}>{error}</text> : null}
      {(result?.errors ?? []).map((problem) => (
        <text key={`error:${problem.projectId}`} fg={colors.warning}>
          {`${problem.projectTitle}: ${problem.message}`}
        </text>
      ))}
      {!loading && result !== null && result.providers.length === 0 ? (
        <text fg={colors.muted}>
          No project here has a pull request host. Add a GitHub, GitLab, Bitbucket, Azure DevOps or
          Forgejo remote and sign in to its CLI on the server (for GitHub: gh auth login).
        </text>
      ) : null}
      {!loading && result !== null && result.providers.length > 0 && entries.length === 0 ? (
        <text fg={colors.muted}>{`No ${state === "all" ? "" : `${state} `}pull requests.`}</text>
      ) : null}
      <FilterList
        entries={entries}
        visibleRows={20}
        onClose={props.onClose}
        onChoose={(entry) => setMode({ kind: "view", entry })}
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
