import type { KeyEvent, ScrollBoxRenderable } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import {
  type EnvironmentId,
  type ServerConfig,
  type UsageBucket,
  UsageDay,
  type UsageSummary,
  withProviderUsageAccess,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useEffect, useRef, useState } from "react";

import { run } from "../state/actions.ts";
import { serverEnvironment } from "../state/atoms.ts";
import { usageSummary } from "../state/integrations.ts";
import { providerLabel } from "../state/selectors.ts";
import { Overlay } from "./Overlay.tsx";
import { colors } from "./theme.ts";

const PERIODS = [
  { key: "1", label: "Today", days: 1 },
  { key: "2", label: "7 days", days: 7 },
  { key: "3", label: "30 days", days: 30 },
  { key: "4", label: "90 days", days: 90 },
] as const;

const decodeDay = Schema.decodeSync(UsageDay);

function dayString(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function money(value: number): string {
  return value >= 100 ? `$${value.toFixed(0)}` : `$${value.toFixed(2)}`;
}

function tokens(value: number): string {
  if (value >= 1e9) return `${(value / 1e9).toFixed(1)}B`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(1)}M`;
  if (value >= 1e3) return `${(value / 1e3).toFixed(1)}k`;
  return String(value);
}

function bar(percent: number, width = 20): string {
  const filled = Math.round((Math.max(0, Math.min(100, percent)) / 100) * width);
  return `${"█".repeat(filled)}${"░".repeat(width - filled)}`;
}

interface ModelRow {
  readonly key: string;
  readonly provider: string;
  readonly model: string;
  cost: number;
  input: number;
  output: number;
  sessions: number;
}

function byModel(buckets: ReadonlyArray<UsageBucket>): ReadonlyArray<ModelRow> {
  const rows = new Map<string, ModelRow>();
  for (const bucket of buckets) {
    const key = `${bucket.provider}:${bucket.model}`;
    const row = rows.get(key) ?? {
      key,
      provider: bucket.provider,
      model: bucket.model,
      cost: 0,
      input: 0,
      output: 0,
      sessions: 0,
    };
    row.cost += bucket.costUsd;
    row.input +=
      bucket.totals.uncachedInputTokens +
      bucket.totals.cachedInputTokens +
      bucket.totals.cacheCreationTokens;
    row.output += bucket.totals.outputTokens;
    row.sessions += bucket.sessions;
    rows.set(key, row);
  }
  return [...rows.values()].sort((left, right) => right.cost - left.cost);
}

/** The web Usage page in short: plan limits per provider, then spend and tokens per model. */
export function UsagePanel(props: {
  readonly environmentId: EnvironmentId;
  readonly config: ServerConfig | null;
  readonly onClose: () => void;
  readonly notify: (text: string, color?: string) => void;
}) {
  const scrollRef = useRef<ScrollBoxRenderable | null>(null);
  const [period, setPeriod] = useState<(typeof PERIODS)[number]>(PERIODS[1]);
  const [refresh, setRefresh] = useState(0);
  const [summary, setSummary] = useState<UsageSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);

  const requestKey = `${props.environmentId}:${period.key}:${refresh}`;
  const loading = loadedKey !== requestKey;

  useEffect(() => {
    let live = true;
    const until = new Date();
    const since = new Date(until.getTime() - (period.days - 1) * 86_400_000);
    void run(usageSummary, {
      environmentId: props.environmentId,
      input: {
        sinceDay: decodeDay(dayString(since)),
        untilDay: decodeDay(dayString(until)),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...(refresh > 0 ? { awaitRefresh: true } : { provisional: true }),
      },
    }).then((result) => {
      if (!live) return;
      setLoadedKey(requestKey);
      if (result.ok) {
        setSummary(result.value);
        setError(null);
      } else {
        setError(result.error);
      }
    });
    return () => {
      live = false;
    };
  }, [props.environmentId, period, refresh, requestKey]);

  useKeyboard((event: KeyEvent) => {
    event.preventDefault();
    if (event.name === "escape" || event.name === "q") return props.onClose();
    const chosen = PERIODS.find((entry) => entry.key === event.name);
    if (chosen) return setPeriod(chosen);
    if (event.name === "r") return setRefresh((current) => current + 1);
    const requests = summary?.accessRequests ?? [];
    if (event.name === "g" && requests.length > 0) {
      // The web Usage access dialog's "Allow": recorded on each provider instance.
      void Promise.all(
        requests.map((request) =>
          run(serverEnvironment.updateSettings, {
            environmentId: props.environmentId,
            input: {
              patch: {},
              providerInstanceMutation: {
                operation: "upsert",
                instanceId: request.instanceId,
                instance: withProviderUsageAccess(
                  props.config?.settings.providerInstances[request.instanceId],
                  request.driver,
                  "allowed",
                ),
              },
            },
          }),
        ),
      ).then((results) => {
        const failed = results.find((result) => !result.ok);
        if (failed && !failed.ok) return props.notify(failed.error);
        props.notify("Usage access allowed; rescanning.", colors.success);
        setRefresh((current) => current + 1);
      });
      return;
    }
    const scroll = scrollRef.current;
    if (scroll === null) return;
    if (event.name === "down" || event.name === "j") scroll.scrollBy(1);
    else if (event.name === "up" || event.name === "k") scroll.scrollBy(-1);
    else if (event.name === "pagedown" || event.name === "space") scroll.scrollBy(15);
    else if (event.name === "pageup") scroll.scrollBy(-15);
  });

  const providers = (props.config?.providers ?? []).filter((provider) => provider.enabled);
  const models = summary === null ? [] : byModel(summary.buckets);
  const totalCost = models.reduce((sum, row) => sum + row.cost, 0);
  const totalInput = models.reduce((sum, row) => sum + row.input, 0);
  const totalOutput = models.reduce((sum, row) => sum + row.output, 0);
  const refreshing = summary?.sources.some((source) => source.refreshing === true) ?? false;
  return (
    <Overlay
      title={`Usage · ${period.label}`}
      width="90%"
      height="90%"
      footer={`1 today · 2 week · 3 month · 4 quarter · r rescan${(summary?.accessRequests ?? []).length > 0 ? " · g allow usage access" : ""} · ↑↓ scroll · Esc close`}
    >
      <scrollbox ref={scrollRef} flexGrow={1}>
        <text fg={colors.accent}>
          <b>Plan limits</b>
        </text>
        {providers.length === 0 ? <text fg={colors.dim}>No enabled providers.</text> : null}
        {providers.map((provider) => {
          const limits = provider.usageLimits;
          return (
            <box key={provider.instanceId} flexDirection="column">
              <text fg={colors.text}>{providerLabel(provider)}</text>
              {limits === undefined ? (
                <text fg={colors.dim}>{"  not reported"}</text>
              ) : limits.needsUsageAccess ? (
                <text fg={colors.warning}>
                  {"  needs usage access (allow it once in the web or desktop app)"}
                </text>
              ) : limits.unavailable ? (
                <text fg={colors.dim}>
                  {`  ${limits.unavailable.message ?? limits.unavailable.reason}`}
                </text>
              ) : limits.windows.length === 0 ? (
                <text fg={colors.dim}>{"  no limits reported"}</text>
              ) : (
                limits.windows.map((window) => (
                  <text key={window.id}>
                    <span fg={colors.muted}>{`  ${window.label.padEnd(18)}`}</span>
                    <span
                      fg={
                        window.usedPercent >= 90
                          ? colors.danger
                          : window.usedPercent >= 70
                            ? colors.warning
                            : colors.success
                      }
                    >
                      {bar(window.usedPercent)}
                    </span>
                    <span fg={colors.text}>{` ${Math.round(window.usedPercent)}%`}</span>
                    {window.resetsAt ? (
                      <span fg={colors.dim}>
                        {`  resets ${new Date(window.resetsAt).toLocaleString()}`}
                      </span>
                    ) : null}
                  </text>
                ))
              )}
            </box>
          );
        })}
        <text fg={colors.accent} marginTop={1}>
          <b>Spend and tokens</b>
        </text>
        {loading ? <text fg={colors.muted}>Reading provider logs…</text> : null}
        {refreshing && !loading ? (
          <text fg={colors.dim}>Showing the last scan; press r to wait for a fresh one.</text>
        ) : null}
        {error !== null ? <text fg={colors.danger}>{error}</text> : null}
        {(summary?.accessRequests ?? []).map((request) => (
          <text key={request.instanceId} fg={colors.warning}>
            {`${request.instanceId}: usage files not read yet. Press g to allow reading ${request.paths.join(", ") || "its usage files"}.`}
          </text>
        ))}
        {summary !== null ? (
          <text>
            <span fg={colors.text}>{`Total ${money(totalCost)}`}</span>
            <span
              fg={colors.muted}
            >{`  in ${tokens(totalInput)}  out ${tokens(totalOutput)}`}</span>
            <span fg={colors.dim}>{`  pricing ${summary.pricing.status}`}</span>
          </text>
        ) : null}
        {summary !== null && models.length === 0 ? (
          <text fg={colors.dim}>No usage in this period.</text>
        ) : null}
        {models.map((row) => (
          <text key={row.key}>
            <span
              fg={colors.text}
            >{`  ${`${row.provider}/${row.model}`.padEnd(44).slice(0, 44)}`}</span>
            <span fg={colors.success}>{money(row.cost).padStart(9)}</span>
            <span fg={colors.muted}>
              {`  in ${tokens(row.input).padStart(7)}  out ${tokens(row.output).padStart(7)}  ${row.sessions} sessions`}
            </span>
          </text>
        ))}
      </scrollbox>
    </Overlay>
  );
}
