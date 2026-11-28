import type { KeyEvent, ScrollBoxRenderable } from "@opentui/core";
import { useAtomValue } from "@effect/atom-react";
import { useKeyboard } from "@opentui/react";
import type { ThreadCheckpointSummary } from "@t3tools/client-runtime/state/thread-checkpoints";
import type { EnvironmentId, OrchestrationGetTurnDiffResult, ThreadId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useRef, useState } from "react";

import { orchestration } from "../state/atoms.ts";
import { Overlay } from "./Overlay.tsx";
import { colors, getSyntaxStyle } from "./theme.ts";

export interface DiffFile {
  readonly path: string;
  readonly patch: string;
  readonly additions: number;
  readonly deletions: number;
}

const FILETYPES: Record<string, string> = {
  ts: "typescript",
  tsx: "tsx",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  json: "json",
  md: "markdown",
  py: "python",
  rs: "rust",
  go: "go",
  zig: "zig",
  css: "css",
  html: "html",
  sh: "bash",
  yml: "yaml",
  yaml: "yaml",
};

export function filetypeFor(path: string): string | undefined {
  return FILETYPES[path.split(".").at(-1)?.toLowerCase() ?? ""];
}

/** Splits a multi-file `git diff` into one patch per file. */
export function splitUnifiedDiff(diff: string, prefix = ""): ReadonlyArray<DiffFile> {
  if (diff.trim() === "") return [];
  const sections = diff
    .split(/^(?=diff --git )/m)
    .filter((section) => section.startsWith("diff --git "));
  return sections.map((patch) => {
    const header = patch.split("\n", 1)[0] ?? "";
    const match = /^diff --git a\/(.+?) b\/(.+)$/.exec(header);
    const path = match?.[2] ?? header.replace("diff --git ", "");
    let additions = 0;
    let deletions = 0;
    for (const line of patch.split("\n")) {
      if (line.startsWith("+") && !line.startsWith("+++")) additions += 1;
      else if (line.startsWith("-") && !line.startsWith("---")) deletions += 1;
    }
    return { path: prefix ? `${prefix}/${path}` : path, patch, additions, deletions };
  });
}

function diffFiles(result: OrchestrationGetTurnDiffResult): ReadonlyArray<DiffFile> {
  return [
    ...splitUnifiedDiff(result.diff),
    ...(result.repositories ?? []).flatMap((repository) =>
      splitUnifiedDiff(repository.diff, repository.relativePath || repository.name),
    ),
  ];
}

type DiffScope = { readonly kind: "turn"; readonly turnCount: number } | { readonly kind: "full" };

export function FilePatches(props: { readonly files: ReadonlyArray<DiffFile> }) {
  const [fileIndex, setFileIndex] = useState(0);
  const scrollRef = useRef<ScrollBoxRenderable | null>(null);
  const last = props.files.length - 1;
  useKeyboard((key: KeyEvent) => {
    if (key.name === "j" || key.name === "tab") {
      return setFileIndex((current) => Math.min(last, current + 1));
    }
    if (key.name === "k") return setFileIndex((current) => Math.max(0, current - 1));
    const scroll = scrollRef.current;
    if (scroll === null) return;
    if (key.name === "down") scroll.scrollBy(1);
    else if (key.name === "up") scroll.scrollBy(-1);
    else if (key.name === "pagedown" || key.name === "space") scroll.scrollBy(20);
    else if (key.name === "pageup") scroll.scrollBy(-20);
  });
  const selected = props.files[Math.min(fileIndex, last)]!;
  const filetype = filetypeFor(selected.path);
  return (
    <box flexDirection="row" flexGrow={1}>
      <box
        width={36}
        flexDirection="column"
        border={["right"]}
        borderColor={colors.border}
        paddingRight={1}
      >
        {props.files.map((file) => (
          <text key={file.path} bg={file === selected ? colors.selection : colors.panel}>
            <span fg={colors.text}>
              {file.path.length > 22 ? `…${file.path.slice(-21)}` : file.path}
            </span>
            <span fg={colors.success}>{` +${file.additions}`}</span>
            <span fg={colors.danger}>{` -${file.deletions}`}</span>
          </text>
        ))}
      </box>
      <scrollbox ref={scrollRef} flexGrow={1} paddingLeft={1} focused>
        <diff
          key={selected.path}
          diff={selected.patch}
          view="unified"
          syntaxStyle={getSyntaxStyle()}
          {...(filetype === undefined ? {} : { filetype })}
          showLineNumbers
          addedBg={colors.addedBg}
          removedBg={colors.removedBg}
          addedSignColor={colors.success}
          removedSignColor={colors.danger}
          wrapMode="none"
        />
      </scrollbox>
    </box>
  );
}

function DiffBody(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly scope: DiffScope;
  readonly latestTurnCount: number;
}) {
  const atom =
    props.scope.kind === "full"
      ? orchestration.fullThreadDiff({
          environmentId: props.environmentId,
          input: { threadId: props.threadId, toTurnCount: props.latestTurnCount },
        })
      : orchestration.turnDiff({
          environmentId: props.environmentId,
          input: {
            threadId: props.threadId,
            fromTurnCount: Math.max(0, props.scope.turnCount - 1),
            toTurnCount: props.scope.turnCount,
          },
        });
  const result = useAtomValue(atom);
  if (AsyncResult.isInitial(result) || (result.waiting && !AsyncResult.isSuccess(result))) {
    return <text fg={colors.muted}>Loading diff…</text>;
  }
  if (AsyncResult.isFailure(result)) {
    return <text fg={colors.danger}>Could not load the diff.</text>;
  }
  const files = diffFiles(result.value);
  if (files.length === 0) return <text fg={colors.muted}>No changes in this range.</text>;
  return <FilePatches files={files} />;
}

export function DiffViewer(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly checkpoints: ReadonlyArray<ThreadCheckpointSummary>;
  readonly onClose: () => void;
}) {
  const turns = props.checkpoints
    .filter((checkpoint) => checkpoint.status === "ready" && checkpoint.checkpointTurnCount > 0)
    .map((checkpoint) => checkpoint.checkpointTurnCount)
    .toSorted((left, right) => left - right);
  const latest = turns.at(-1) ?? 0;
  const [scope, setScope] = useState<DiffScope>(
    latest > 0 ? { kind: "turn", turnCount: latest } : { kind: "full" },
  );

  useKeyboard((key: KeyEvent) => {
    key.preventDefault();
    if (key.name === "escape" || key.name === "q") return props.onClose();
    if (key.name === "f") return setScope({ kind: "full" });
    if (key.name === "t" && latest > 0) return setScope({ kind: "turn", turnCount: latest });
    if (scope.kind !== "turn") return;
    const position = turns.indexOf(scope.turnCount);
    if ((key.name === "[" || key.name === "h") && position > 0) {
      setScope({ kind: "turn", turnCount: turns[position - 1]! });
    } else if (
      (key.name === "]" || key.name === "l") &&
      position >= 0 &&
      position < turns.length - 1
    ) {
      setScope({ kind: "turn", turnCount: turns[position + 1]! });
    }
  });

  const scopeLabel =
    scope.kind === "full"
      ? "All changes"
      : `Turn ${turns.indexOf(scope.turnCount) + 1} of ${turns.length}`;
  return (
    <Overlay
      title={`Diff · ${scopeLabel}`}
      width="95%"
      height="95%"
      footer="j/k file · ↑↓/PgUp/PgDn scroll · [/] turn · t latest turn · f all changes · Esc close"
    >
      {latest === 0 && scope.kind === "turn" ? (
        <text fg={colors.muted}>No checkpoints yet.</text>
      ) : (
        <DiffBody
          key={scope.kind === "full" ? "full" : `turn:${scope.turnCount}`}
          environmentId={props.environmentId}
          threadId={props.threadId}
          scope={scope}
          latestTurnCount={latest}
        />
      )}
    </Overlay>
  );
}
