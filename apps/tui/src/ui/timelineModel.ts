import { commandDisplayText } from "@t3tools/client-runtime/work-log/command-label";
import type { OrchestrationV2ThreadProjection, OrchestrationV2TurnItem } from "@t3tools/contracts";

import { colors } from "./theme.ts";

export type TurnItem = OrchestrationV2TurnItem;
type VisibleItems = OrchestrationV2ThreadProjection["visibleTurnItems"];

export type TimelineBlock =
  | { readonly kind: "item"; readonly key: string; readonly item: TurnItem }
  | { readonly kind: "work"; readonly key: string; readonly items: ReadonlyArray<TurnItem> };

const CONVERSATION_TYPES = new Set([
  "user_message",
  "assistant_message",
  "proposed_plan",
  "todo_list",
  "error",
  "system_notice",
  "notification",
  "checkpoint",
  "compaction",
  "run_interrupt_request",
  "run_interrupt_result",
  "handoff",
  "fork",
]);
const HIDDEN_TYPES = new Set(["thread_created"]);

/** Conversation items stand alone; tool calls between them fold into one work group. */
export function buildTimelineBlocks(visible: VisibleItems): ReadonlyArray<TimelineBlock> {
  const blocks: TimelineBlock[] = [];
  let work: TurnItem[] = [];
  const flush = () => {
    if (work.length === 0) return;
    blocks.push({ kind: "work", key: `work:${work[0]!.id}`, items: work });
    work = [];
  };
  for (const entry of visible) {
    const item = entry.item as TurnItem;
    if (HIDDEN_TYPES.has(item.type)) continue;
    if (item.type === "assistant_message" && item.text.trim() === "" && !item.streaming) continue;
    if (CONVERSATION_TYPES.has(item.type)) {
      flush();
      blocks.push({ kind: "item", key: item.id, item });
    } else {
      work.push(item);
    }
  }
  flush();
  return blocks;
}

function statusSuffix(item: TurnItem): { readonly text: string; readonly color: string } {
  switch (item.status) {
    case "running":
    case "pending":
      return { text: " …", color: colors.info };
    case "waiting":
      return { text: " (waiting)", color: colors.warning };
    case "failed":
      return { text: " ✗", color: colors.danger };
    case "cancelled":
    case "interrupted":
      return { text: " (stopped)", color: colors.muted };
    default:
      return { text: "", color: colors.muted };
  }
}

function firstLine(text: string, max = 160): string {
  const line = text.trim().split("\n")[0] ?? "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

export interface WorkLine {
  readonly icon: string;
  readonly iconColor: string;
  readonly text: string;
  readonly suffix: { readonly text: string; readonly color: string };
  readonly detail: string | null;
}

/** Paths inside the thread's workspace read shorter relative to it. */
export function relativize(text: string, root: string | null): string {
  if (root === null || root === "") return text;
  const prefix = root.endsWith("/") ? root : `${root}/`;
  return text.replaceAll(prefix, "");
}

export function describeWorkItem(item: TurnItem, root: string | null = null): WorkLine {
  const line = describeWorkItemRaw(item);
  return { ...line, text: relativize(line.text, root) };
}

function describeWorkItemRaw(item: TurnItem): WorkLine {
  const suffix = statusSuffix(item);
  switch (item.type) {
    case "reasoning":
      return {
        icon: "∴",
        iconColor: colors.muted,
        text: item.title ?? "Thinking",
        suffix,
        detail: item.text.trim() === "" ? null : item.text.trim(),
      };
    case "command_execution": {
      const failed = item.outputIndicatesFailure === true || (item.exitCode ?? 0) !== 0;
      return {
        icon: "$",
        iconColor: failed ? colors.danger : colors.success,
        text: firstLine(commandDisplayText(item.input)),
        suffix:
          item.exitCode !== undefined && item.exitCode !== 0
            ? { text: ` exit ${item.exitCode}`, color: colors.danger }
            : suffix,
        detail: item.output ? item.output.trimEnd().split("\n").slice(-12).join("\n") : null,
      };
    }
    case "file_change": {
      const counts =
        item.additions !== undefined || item.deletions !== undefined
          ? ` +${item.additions ?? 0} -${item.deletions ?? 0}`
          : "";
      return {
        icon: "✎",
        iconColor: colors.warning,
        text: `${item.fileName}${counts}`,
        suffix,
        detail: item.diffStr ? item.diffStr.split("\n").slice(0, 40).join("\n") : null,
      };
    }
    case "file_search":
      return {
        icon: "⌕",
        iconColor: colors.info,
        text: `${item.title ?? "Search"}${item.pattern ? ` ${item.pattern}` : ""}${
          item.results ? ` (${item.results.length})` : ""
        }`,
        suffix,
        detail: item.results
          ? item.results
              .slice(0, 12)
              .map((result) => result.fileName)
              .join("\n")
          : null,
      };
    case "web_search":
      return {
        icon: "⌕",
        iconColor: colors.info,
        text: `Web ${item.patterns?.join(", ") ?? item.title ?? ""}`,
        suffix,
        detail: null,
      };
    case "approval_request":
      return {
        icon: "⚠",
        iconColor: colors.warning,
        text: `Approval: ${firstLine(item.prompt ?? item.title ?? item.requestKind)}`,
        suffix,
        detail: item.reason ?? null,
      };
    case "user_input_request":
      return {
        icon: "?",
        iconColor: colors.warning,
        text: firstLine(item.questions[0]?.question ?? "Question"),
        suffix,
        detail: null,
      };
    case "subagent":
      return {
        icon: "⇢",
        iconColor: colors.user,
        text: `Subagent: ${firstLine(item.title ?? item.prompt)}`,
        suffix,
        detail: item.progress ?? null,
      };
    case "dynamic_tool":
      return {
        icon: "⚙",
        iconColor: colors.info,
        text: item.title ?? item.toolName ?? "Tool",
        suffix,
        detail: null,
      };
    default: {
      const unknown = item as { readonly title?: string | null; readonly type: string };
      return {
        icon: "•",
        iconColor: colors.muted,
        text: unknown.title ?? unknown.type.replaceAll("_", " "),
        suffix,
        detail: null,
      };
    }
  }
}

export function workGroupActive(items: ReadonlyArray<TurnItem>): boolean {
  return items.some(
    (item) => item.status === "running" || item.status === "pending" || item.status === "waiting",
  );
}

/** The text find searches in a block: what the conversation shows, tool calls by their summary. */
function blockSearchText(block: TimelineBlock, root: string | null): string {
  if (block.kind === "work") {
    return block.items.map((item) => describeWorkItem(item, root).text).join("\n");
  }
  const item = block.item;
  switch (item.type) {
    case "user_message":
    case "assistant_message":
      return item.text;
    case "proposed_plan":
      return item.markdown;
    case "todo_list":
      return item.steps.map((step) => step.text).join("\n");
    case "error":
      return item.failure.message;
    case "system_notice":
      return item.message;
    default:
      return "";
  }
}

export interface FindMatch {
  readonly blockKey: string;
  /** The line the match is on, for the find bar. */
  readonly line: string;
}

/** Case-insensitive matches in order, one per occurrence. */
export function findInBlocks(
  blocks: ReadonlyArray<TimelineBlock>,
  query: string,
  root: string | null,
): ReadonlyArray<FindMatch> {
  const needle = query.toLowerCase();
  if (needle === "") return [];
  const matches: FindMatch[] = [];
  for (const block of blocks) {
    for (const line of blockSearchText(block, root).split("\n")) {
      const haystack = line.toLowerCase();
      for (
        let at = haystack.indexOf(needle);
        at !== -1;
        at = haystack.indexOf(needle, at + needle.length)
      ) {
        matches.push({ blockKey: block.key, line: line.trim() });
      }
    }
  }
  return matches;
}

export function blockElementId(key: string): string {
  return `block-${key}`;
}
