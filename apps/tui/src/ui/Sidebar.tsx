import type { ScrollBoxRenderable } from "@opentui/core";
import { useEffect, useRef } from "react";

import { INDICATOR_GLYPH, type SidebarRow } from "../state/selectors.ts";
import { colors } from "./theme.ts";

const PHASE_COLOR: Record<string, string> = {
  connected: colors.success,
  connecting: colors.warning,
  reconnecting: colors.warning,
  available: colors.muted,
  offline: colors.danger,
  error: colors.danger,
  unsupported: colors.danger,
};

function truncate(text: string, width: number): string {
  return text.length > width ? `${text.slice(0, Math.max(0, width - 1))}…` : text;
}

export function Sidebar(props: {
  readonly rows: ReadonlyArray<SidebarRow>;
  readonly cursor: number;
  readonly activeKey: string | null;
  readonly focused: boolean;
  readonly width: number;
}) {
  const scrollRef = useRef<ScrollBoxRenderable | null>(null);
  // Keeps the cursor row inside the native scroll viewport.
  useEffect(() => {
    const scroll = scrollRef.current;
    if (scroll === null) return;
    const viewport = scroll.viewport.height;
    if (props.cursor < scroll.scrollTop) scroll.scrollTop = props.cursor;
    else if (props.cursor >= scroll.scrollTop + viewport)
      scroll.scrollTop = props.cursor - viewport + 1;
  }, [props.cursor]);
  const inner = props.width - 4;
  return (
    <box
      width={props.width}
      border
      borderStyle="rounded"
      borderColor={props.focused ? colors.borderFocused : colors.border}
      title={(() => {
        const unread = props.rows.filter(
          (row) => row.kind === "thread" && row.indicator === "unread",
        ).length;
        return unread > 0 ? ` Threads · ${unread} unread ` : " Threads ";
      })()}
      flexDirection="column"
      flexShrink={0}
    >
      <scrollbox ref={scrollRef} flexGrow={1}>
        {props.rows.length === 0 ? <text fg={colors.dim}>No projects yet.</text> : null}
        {props.rows.map((row, index) => {
          const selected = props.focused && index === props.cursor;
          const bg = selected ? colors.selection : colors.bg;
          if (row.kind === "environment") {
            return (
              <box key={row.key} flexDirection="column">
                <text bg={bg}>
                  <span fg={PHASE_COLOR[row.phase] ?? colors.muted}>{"◉ "}</span>
                  <span fg={colors.text}>{truncate(row.label, inner - 14)}</span>
                  <span fg={colors.dim}>{` ${row.phase}`}</span>
                </text>
                {row.error ? (
                  <text fg={colors.danger} wrapMode="word">{`  ${row.error}`}</text>
                ) : null}
              </box>
            );
          }
          if (row.kind === "project") {
            return (
              <text key={row.key} bg={bg}>
                <span fg={colors.muted}>{row.collapsed ? "▸ " : "▾ "}</span>
                <span fg={colors.text}>
                  <b>{truncate(`${row.pinned ? "⚑ " : ""}${row.title}`, inner - 8)}</b>
                </span>
                <span fg={colors.dim}>{` ${row.threadCount}`}</span>
              </text>
            );
          }
          const indicator = INDICATOR_GLYPH[row.indicator];
          const active = row.key === props.activeKey;
          const quiet = row.indicator === "settled" || row.indicator === "snoozed";
          const suffix = row.snoozeLabel === null ? "" : ` ${row.snoozeLabel}`;
          return (
            <text key={row.key} bg={bg}>
              <span fg={indicator.color}>{`  ${indicator.glyph} `}</span>
              <span fg={active ? colors.accent : quiet ? colors.dim : colors.text}>
                {truncate(`${row.pinned ? "⚑ " : ""}${row.title}`, inner - 5 - suffix.length)}
              </span>
              {suffix ? <span fg={colors.dim}>{suffix}</span> : null}
            </text>
          );
        })}
      </scrollbox>
    </box>
  );
}
