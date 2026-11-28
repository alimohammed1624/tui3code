import type { KeyEvent, ScrollBoxRenderable } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import type {
  EnvironmentId,
  ProjectContentMatch,
  ProjectEntry,
  ProjectReadFileResult,
} from "@t3tools/contracts";
import { useEffect, useRef, useState } from "react";

import * as Actions from "../state/actions.ts";
import {
  listProjectEntries,
  readProjectFile,
  searchProjectContents,
  searchProjectEntries,
} from "../state/workspace.ts";
import { filetypeFor } from "./DiffViewer.tsx";
import { Overlay } from "./Overlay.tsx";
import { colors, getSyntaxStyle } from "./theme.ts";

export interface WorkspaceTarget {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
}

export interface OpenFile {
  readonly path: string;
  readonly line?: number;
}

interface ListRow<T> {
  readonly key: string;
  readonly label: string;
  readonly hint?: string;
  readonly color?: string;
  readonly value: T;
}

/** A typed query above a list; the caller owns what the query finds. */
function QueryList<T>(props: {
  readonly query: string;
  /** Keys can arrive faster than renders, so the query updates from its latest value. */
  readonly onQuery: (update: (current: string) => string) => void;
  readonly rows: ReadonlyArray<ListRow<T>>;
  readonly visibleRows: number;
  readonly placeholder: string;
  readonly status?: string;
  readonly onChoose: (value: T) => void;
  readonly onClose: () => void;
  /** Keys handled before typing, such as Alt toggles or Backspace on an empty query. */
  readonly onKey?: (key: KeyEvent) => boolean;
}) {
  const [cursor, setCursor] = useState(0);
  const index = Math.min(cursor, Math.max(0, props.rows.length - 1));
  const move = (delta: number) =>
    setCursor(Math.max(0, Math.min(props.rows.length - 1, index + delta)));
  useKeyboard((key: KeyEvent) => {
    key.preventDefault();
    if (key.name === "escape") return props.onClose();
    if (props.onKey?.(key)) return setCursor(0);
    if (key.name === "up" || (key.ctrl && key.name === "p")) return move(-1);
    if (key.name === "down" || (key.ctrl && key.name === "n")) return move(1);
    if (key.name === "pageup") return move(-props.visibleRows);
    if (key.name === "pagedown") return move(props.visibleRows);
    if (key.name === "return") {
      const row = props.rows[index];
      if (row !== undefined) props.onChoose(row.value);
      return;
    }
    if (key.name === "backspace") {
      props.onQuery((current) => current.slice(0, -1));
      return setCursor(0);
    }
    if (key.ctrl && key.name === "u") {
      props.onQuery(() => "");
      return setCursor(0);
    }
    if (key.sequence.length === 1 && !key.ctrl && !key.meta && key.sequence >= " ") {
      const typed = key.sequence;
      props.onQuery((current) => current + typed);
      setCursor(0);
    }
  });
  const start = Math.max(
    0,
    Math.min(index - Math.floor(props.visibleRows / 2), props.rows.length - props.visibleRows),
  );
  return (
    <box flexDirection="column" flexGrow={1}>
      <text>
        <span
          fg={props.query ? colors.text : colors.dim}
        >{`› ${props.query || props.placeholder}`}</span>
        {props.status ? <span fg={colors.dim}>{`   ${props.status}`}</span> : null}
      </text>
      {props.rows.slice(start, start + props.visibleRows).map((row, offset) => (
        <text
          key={row.key}
          wrapMode="none"
          bg={start + offset === index ? colors.selection : colors.panel}
        >
          <span fg={row.color ?? colors.text}>{` ${row.label}`}</span>
          {row.hint ? <span fg={colors.dim}>{`  ${row.hint}`}</span> : null}
        </text>
      ))}
    </box>
  );
}

function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  // A timer outside React decides when the value settles.
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/** Fuzzy file search over the workspace (the web's Go to file). */
export function FilePicker(props: {
  readonly target: WorkspaceTarget;
  readonly height: number;
  readonly onOpen: (file: OpenFile) => void;
  readonly onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [entries, setEntries] = useState<ReadonlyArray<ProjectEntry>>([]);
  const [status, setStatus] = useState("");
  const settled = useDebounced(query, 100);
  const serial = useRef(0);
  const { environmentId, cwd } = props.target;
  // Results come from the server.
  useEffect(() => {
    const current = ++serial.current;
    void Actions.run(searchProjectEntries, {
      environmentId,
      input: { cwd, query: settled.slice(0, 256).trim(), limit: 100, kind: "file" },
    }).then((result) => {
      if (current !== serial.current) return;
      if (!result.ok) return setStatus(result.error);
      setEntries(result.value.entries);
      setStatus(result.value.truncated ? "more files match; keep typing" : "");
    });
  }, [environmentId, cwd, settled]);
  const visibleRows = Math.max(4, props.height - 5);
  return (
    <Overlay
      title="Go to file"
      width={96}
      height={props.height}
      footer="Type to search · Enter open · Esc close"
    >
      <QueryList
        query={query}
        onQuery={setQuery}
        placeholder="file name or path"
        status={status}
        visibleRows={visibleRows}
        rows={entries.map((entry) => ({
          key: entry.path,
          label: entry.path,
          ...(entry.ignored ? { hint: "ignored", color: colors.muted } : {}),
          value: entry.path,
        }))}
        onChoose={(path) => props.onOpen({ path })}
        onClose={props.onClose}
      />
    </Overlay>
  );
}

function parentDirectory(path: string): string {
  const index = path.lastIndexOf("/");
  return index === -1 ? "" : path.slice(0, index);
}

/** One folder at a time, like the web file browser panel. */
export function FileBrowser(props: {
  readonly target: WorkspaceTarget;
  readonly height: number;
  readonly onOpen: (file: OpenFile) => void;
  readonly onClose: () => void;
}) {
  const [directory, setDirectory] = useState("");
  const [query, setQuery] = useState("");
  const [listing, setListing] = useState<{
    readonly directory: string;
    readonly entries: ReadonlyArray<ProjectEntry>;
    readonly status: string;
  } | null>(null);
  const { environmentId, cwd } = props.target;
  // The listing comes from the server.
  useEffect(() => {
    let current = true;
    void Actions.run(listProjectEntries, {
      environmentId,
      input: { cwd, ...(directory ? { directoryPath: directory } : {}) },
    }).then((result) => {
      if (!current) return;
      setListing(
        result.ok
          ? {
              directory,
              entries: result.value.entries,
              status: result.value.truncated ? "listing truncated" : "",
            }
          : { directory, entries: [], status: result.error },
      );
    });
    return () => {
      current = false;
    };
  }, [environmentId, cwd, directory]);
  const enter = (next: string) => {
    setDirectory(next);
    setQuery("");
  };
  const loaded = listing?.directory === directory ? listing : null;
  const entries = loaded?.entries ?? [];
  const status = loaded === null ? "Loading…" : loaded.status;
  const needle = query.toLowerCase();
  const prefix = directory ? `${directory}/` : "";
  const children = entries
    .filter((entry) => parentDirectory(entry.path) === directory)
    .filter(
      (entry) => needle === "" || entry.path.slice(prefix.length).toLowerCase().includes(needle),
    )
    .toSorted((left, right) =>
      left.kind === right.kind
        ? left.path.localeCompare(right.path)
        : left.kind === "directory"
          ? -1
          : 1,
    );
  const rows: Array<ListRow<ProjectEntry | null>> = [
    ...(directory ? [{ key: "..", label: "../", color: colors.muted, value: null }] : []),
    ...children.map((entry) => ({
      key: entry.path,
      label: `${entry.path.slice(prefix.length)}${entry.kind === "directory" ? "/" : ""}`,
      color:
        entry.kind === "directory" ? colors.accent : entry.ignored ? colors.muted : colors.text,
      value: entry,
    })),
  ];
  return (
    <Overlay
      title={`Files · ${directory || "/"}`}
      width={96}
      height={props.height}
      footer="Enter open · Backspace up a folder (empty filter) · type to filter · Esc close"
    >
      <QueryList
        query={query}
        onQuery={setQuery}
        placeholder="filter this folder"
        status={status}
        visibleRows={Math.max(4, props.height - 5)}
        rows={rows}
        onKey={(key) => {
          if ((key.name === "backspace" || key.name === "left") && query === "" && directory) {
            enter(parentDirectory(directory));
            return true;
          }
          return false;
        }}
        onChoose={(entry) => {
          if (entry === null) enter(parentDirectory(directory));
          else if (entry.kind === "directory") enter(entry.path);
          else props.onOpen({ path: entry.path });
        }}
        onClose={props.onClose}
      />
    </Overlay>
  );
}

/** Project content search (the web's Search project contents). */
export function ContentSearch(props: {
  readonly target: WorkspaceTarget;
  readonly height: number;
  readonly onOpen: (file: OpenFile) => void;
  readonly onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState({
    caseSensitive: false,
    wholeWord: false,
    useRegex: false,
  });
  const [answer, setAnswer] = useState<{
    readonly key: string;
    readonly matches: ReadonlyArray<ProjectContentMatch>;
    readonly status: string;
  } | null>(null);
  const settled = useDebounced(query, 200);
  const searchKey = JSON.stringify([settled, options]);
  const serial = useRef(0);
  const { environmentId, cwd } = props.target;
  // Results come from the server.
  useEffect(() => {
    const current = ++serial.current;
    if (settled.trim() === "") return;
    void Actions.run(searchProjectContents, {
      environmentId,
      input: { cwd, query: settled.slice(0, 500), limit: 200, ...options },
    }).then((result) => {
      if (current !== serial.current) return;
      if (!result.ok) return setAnswer({ key: searchKey, matches: [], status: result.error });
      const count = `${result.value.matches.length}${result.value.truncated ? "+" : ""} matches`;
      setAnswer({
        key: searchKey,
        matches: result.value.matches,
        status: result.value.regexFallbackError
          ? `${count} · regex error: ${result.value.regexFallbackError}`
          : count,
      });
    });
  }, [environmentId, cwd, settled, options, searchKey]);
  const fresh = answer?.key === searchKey ? answer : null;
  const matches = settled.trim() === "" ? [] : (fresh?.matches ?? answer?.matches ?? []);
  const status = settled.trim() === "" ? "" : fresh === null ? "Searching…" : fresh.status;
  const flags = [
    options.caseSensitive ? "Aa" : "aa",
    options.wholeWord ? "[word]" : "word",
    options.useRegex ? "[.*]" : ".*",
  ].join(" ");
  return (
    <Overlay
      title={`Search project contents · ${flags}`}
      width="90%"
      height={props.height}
      footer="Enter open · Alt+C case · Alt+W whole word · Alt+R regex · Esc close"
    >
      <QueryList
        query={query}
        onQuery={setQuery}
        placeholder="text to find"
        status={status}
        visibleRows={Math.max(4, props.height - 5)}
        rows={matches.map((match, index) => ({
          key: `${match.path}:${match.lineNumber}:${index}`,
          label: `${match.path}:${match.lineNumber}`,
          hint: match.lineContent.trim(),
          color: colors.accent,
          value: match,
        }))}
        onKey={(key) => {
          if (!key.meta) return false;
          const flag =
            key.name === "c"
              ? "caseSensitive"
              : key.name === "w"
                ? "wholeWord"
                : key.name === "r"
                  ? "useRegex"
                  : null;
          if (flag === null) return false;
          setOptions((current) => ({ ...current, [flag]: !current[flag] }));
          return true;
        }}
        onChoose={(match) => props.onOpen({ path: match.path, line: match.lineNumber })}
        onClose={props.onClose}
      />
    </Overlay>
  );
}

/** A read-only file with syntax highlighting and line numbers. */
export function FileViewer(props: {
  readonly target: WorkspaceTarget;
  readonly file: OpenFile;
  readonly onClose: () => void;
}) {
  const [data, setData] = useState<ProjectReadFileResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<ScrollBoxRenderable | null>(null);
  const { environmentId, cwd } = props.target;
  // The file comes from the server.
  useEffect(() => {
    let current = true;
    void Actions.run(readProjectFile, {
      environmentId,
      input: { cwd, relativePath: props.file.path },
    }).then((result) => {
      if (!current) return;
      if (result.ok) setData(result.value);
      else setError(result.error);
    });
    return () => {
      current = false;
    };
  }, [environmentId, cwd, props.file.path]);
  // Lines do not wrap, so a line number is a row in the native scroll box.
  useEffect(() => {
    if (data === null || props.file.line === undefined) return;
    scrollRef.current?.scrollTo(Math.max(0, props.file.line - 4));
  }, [data, props.file.line]);
  useKeyboard((key: KeyEvent) => {
    key.preventDefault();
    const scroll = scrollRef.current;
    if (key.name === "escape" || key.name === "q") return props.onClose();
    if (scroll === null) return;
    if (key.name === "j" || key.name === "down") scroll.scrollBy(1);
    else if (key.name === "k" || key.name === "up") scroll.scrollBy(-1);
    else if (key.name === "pagedown" || key.name === "space")
      scroll.scrollBy(scroll.viewport.height - 2);
    else if (key.name === "pageup") scroll.scrollBy(-(scroll.viewport.height - 2));
    else if (key.name === "g" && key.shift) scroll.scrollTo(scroll.scrollHeight);
    else if (key.name === "g") scroll.scrollTo(0);
    else if (key.name === "l" || key.name === "right") scroll.scrollBy({ x: 4, y: 0 });
    else if (key.name === "h" || key.name === "left") scroll.scrollBy({ x: -4, y: 0 });
  });
  const filetype = filetypeFor(props.file.path);
  const highlight = props.file.line;
  return (
    <Overlay
      title={`${props.file.path}${data?.truncated ? " (truncated)" : ""}${data?.readOnly ? " · read-only" : ""}`}
      width="95%"
      height="95%"
      footer="j/k scroll · h/l sideways · g/G top/bottom · PgUp/PgDn · Esc close"
    >
      {error !== null ? (
        <text fg={colors.danger}>{error}</text>
      ) : data === null ? (
        <text fg={colors.muted}>Loading…</text>
      ) : data.exists === false ? (
        <text fg={colors.muted}>This file does not exist.</text>
      ) : (
        <scrollbox ref={scrollRef} flexGrow={1} scrollX>
          <line-number
            fg={colors.dim}
            minWidth={4}
            paddingRight={1}
            {...(highlight === undefined
              ? {}
              : {
                  lineColors: new Map([
                    [highlight - 1, { gutter: colors.selection, content: colors.selection }],
                  ]),
                })}
          >
            <code
              content={data.contents}
              syntaxStyle={getSyntaxStyle()}
              wrapMode="none"
              fg={colors.text}
              {...(filetype === undefined ? {} : { filetype })}
            />
          </line-number>
        </scrollbox>
      )}
    </Overlay>
  );
}
