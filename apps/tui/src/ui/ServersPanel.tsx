import { useAtomValue } from "@effect/atom-react";
import type { ConnectionCatalogEntry } from "@t3tools/client-runtime/connection";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useState } from "react";

import { connectBearerToken, connectPairingUrl } from "../connection/onboarding.ts";
import { run } from "../state/actions.ts";
import { environmentCatalog, sidebarEnvironmentsAtom } from "../state/atoms.ts";
import { ActionMenu, ConfirmPrompt, TextPrompt } from "./Menus.tsx";
import { Overlay } from "./Overlay.tsx";
import { FilterList, type ListEntry } from "./Pickers.tsx";
import { colors } from "./theme.ts";

type Row =
  | {
      readonly kind: "server";
      readonly environmentId: EnvironmentId;
      readonly entry: ConnectionCatalogEntry;
    }
  | { readonly kind: "pair" }
  | { readonly kind: "token" };

type Mode =
  | { readonly kind: "list" }
  | {
      readonly kind: "actions";
      readonly environmentId: EnvironmentId;
      readonly entry: ConnectionCatalogEntry;
    }
  | { readonly kind: "rename"; readonly environmentId: EnvironmentId; readonly label: string }
  | { readonly kind: "remove"; readonly environmentId: EnvironmentId; readonly label: string }
  | { readonly kind: "pair" }
  | { readonly kind: "url" }
  | { readonly kind: "token"; readonly url: string };

function address(entry: ConnectionCatalogEntry): string {
  return Option.match(entry.profile, {
    onNone: () => entry.target._tag.replace(/ConnectionTarget$/, "").toLowerCase(),
    onSome: (profile) => ("httpBaseUrl" in profile ? String(profile.httpBaseUrl) : profile._tag),
  });
}

/** Settings → Connections: the servers this TUI knows, and adding, renaming or removing one. */
export function ServersPanel(props: {
  readonly activeEnvironmentId: EnvironmentId | null;
  readonly onSwitch: (environmentId: EnvironmentId) => void;
  readonly onClose: () => void;
  readonly notify: (text: string, color?: string) => void;
}) {
  const { notify } = props;
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const [mode, setMode] = useState<Mode>({ kind: "list" });
  const [position, setPosition] = useState<{
    readonly key: string | null;
    readonly filter: string;
  }>({ key: null, filter: "" });
  const [busy, setBusy] = useState<string | null>(null);
  const back = () => setMode({ kind: "list" });
  const sidebar = useAtomValue(sidebarEnvironmentsAtom);
  const status = (environmentId: EnvironmentId) =>
    sidebar.find((environment) => environment.environmentId === environmentId);

  const added = (result: { readonly ok: boolean; readonly error?: string }) => {
    setBusy(null);
    if (result.ok) notify("Server added.", colors.success);
    else notify(result.error ?? "Could not add the server.");
  };

  if (mode.kind === "pair") {
    return (
      <TextPrompt
        title="Add a server"
        label="Pairing link (from t3 pair, or Settings → Connections on the server)"
        placeholder="http://host:3773/pair#token=..."
        onClose={back}
        onSubmit={(value) => {
          const pairingUrl = value.trim();
          if (pairingUrl === "") return;
          back();
          setBusy(`Pairing with ${pairingUrl.split("#")[0]}…`);
          void run(connectPairingUrl, { pairingUrl }).then((result) =>
            added(result.ok ? { ok: true } : { ok: false, error: result.error }),
          );
        }}
      />
    );
  }
  if (mode.kind === "url") {
    return (
      <TextPrompt
        title="Add a server with a token"
        label="Server address"
        placeholder="http://127.0.0.1:3773"
        onClose={back}
        onSubmit={(value) => {
          if (value.trim() !== "") setMode({ kind: "token", url: value.trim() });
        }}
      />
    );
  }
  if (mode.kind === "token") {
    const url = mode.url;
    return (
      <TextPrompt
        title={`Token for ${url}`}
        label="Bearer token (t3 auth session issue --token-only on that server)"
        placeholder="eyJ..."
        onClose={back}
        onSubmit={(value) => {
          const token = value.trim().replace(/^Bearer\s+/i, "");
          if (token === "") return;
          back();
          setBusy(`Connecting to ${url}…`);
          void run(connectBearerToken, { url, token }).then((result) =>
            added(result.ok ? { ok: true } : { ok: false, error: result.error }),
          );
        }}
      />
    );
  }
  if (mode.kind === "rename") {
    return (
      <TextPrompt
        title="Rename server"
        label="Name shown in the thread list"
        initial={mode.label}
        onClose={back}
        onSubmit={(value) => {
          const label = value.trim();
          if (label === "") return;
          back();
          void run(environmentCatalog.setLabel, {
            environmentId: mode.environmentId,
            label,
          }).then((result) =>
            result.ok ? notify("Renamed.", colors.success) : notify(result.error),
          );
        }}
      />
    );
  }
  if (mode.kind === "remove") {
    return (
      <ConfirmPrompt
        title="Remove server"
        message={`Forget ${mode.label}? Its threads stay on the server; pair again to come back.`}
        confirmLabel="Remove"
        onClose={back}
        onConfirm={() => {
          back();
          void run(environmentCatalog.remove, mode.environmentId).then((result) =>
            result.ok ? notify("Removed.", colors.success) : notify(result.error),
          );
        }}
      />
    );
  }
  if (mode.kind === "actions") {
    const { environmentId, entry } = mode;
    return (
      <ActionMenu
        title={`${entry.target.label} · ${address(entry)}`}
        items={[
          { id: "switch", label: "Show its threads", disabled: !entry.enabled },
          { id: "retry", label: "Reconnect now", disabled: !entry.enabled },
          { id: "toggle", label: entry.enabled ? "Disconnect (keep saved)" : "Connect" },
          { id: "rename", label: "Rename…" },
          { id: "remove", label: "Remove…" },
        ]}
        onClose={back}
        onChoose={(id) => {
          if (id === "rename") {
            return setMode({ kind: "rename", environmentId, label: entry.target.label });
          }
          if (id === "remove") {
            return setMode({ kind: "remove", environmentId, label: entry.target.label });
          }
          back();
          if (id === "switch") return props.onSwitch(environmentId);
          if (id === "retry") {
            void run(environmentCatalog.retryNow, environmentId).then((result) =>
              result.ok ? notify("Reconnecting…", colors.info) : notify(result.error),
            );
          } else if (id === "toggle") {
            void run(environmentCatalog.setEnabled, {
              environmentId,
              enabled: !entry.enabled,
            }).then((result) =>
              result.ok
                ? notify(entry.enabled ? "Disconnected." : "Connecting…", colors.info)
                : notify(result.error),
            );
          }
        }}
      />
    );
  }

  const entries: Array<ListEntry<Row>> = [];
  for (const [environmentId, entry] of catalog.entries) {
    const state = status(environmentId);
    entries.push({
      key: `server:${environmentId}`,
      group: "Servers",
      label: entry.target.label,
      hint: `${address(entry)} · ${entry.enabled ? (state?.phase ?? "connecting") : "disconnected"}${state?.error ? ` · ${state.error}` : ""}${entry.unsupportedReason ? ` · ${entry.unsupportedReason}` : ""}`,
      current: environmentId === props.activeEnvironmentId,
      value: { kind: "server", environmentId, entry },
    });
  }
  entries.push(
    {
      key: "add:pair",
      group: "Add",
      label: "Add a server with a pairing link…",
      value: { kind: "pair" },
    },
    {
      key: "add:token",
      group: "Add",
      label: "Add a server with an address and token…",
      value: { kind: "token" },
    },
  );
  return (
    <Overlay
      title="Servers"
      width={100}
      height={22}
      footer="type to filter · Enter act · Esc close"
    >
      {busy !== null ? <text fg={colors.info}>{busy}</text> : null}
      <FilterList
        entries={entries}
        visibleRows={12}
        onClose={props.onClose}
        initialKey={position.key}
        initialFilter={position.filter}
        onPosition={(key, filter) => setPosition({ key, filter })}
        onChoose={(row) => {
          if (row.kind === "pair") return setMode({ kind: "pair" });
          if (row.kind === "token") return setMode({ kind: "url" });
          setMode({ kind: "actions", environmentId: row.environmentId, entry: row.entry });
        }}
      />
    </Overlay>
  );
}
