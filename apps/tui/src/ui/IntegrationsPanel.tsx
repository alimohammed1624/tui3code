import { useAtomValue } from "@effect/atom-react";
import { useRenderer } from "@opentui/react";
import { createAuthEnvironmentAtoms } from "@t3tools/client-runtime/state/auth";
import type {
  AuthClientSession,
  AuthCreatePairingCredentialInput,
  AuthMcpClientAccess,
  AuthPairingLink,
  EnvironmentId,
  IssueTrackerConnectionList,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useEffect, useState } from "react";

import { connectionAtomRuntime } from "../connection/runtime.ts";
import { run } from "../state/actions.ts";
import { environmentSession } from "../state/atoms.ts";
import { listIssueTrackers } from "../state/integrations.ts";
import { ActionMenu, ConfirmPrompt } from "./Menus.tsx";
import { Overlay } from "./Overlay.tsx";
import { FilterList, type ListEntry } from "./Pickers.tsx";
import { colors } from "./theme.ts";

export const authEnvironment = createAuthEnvironmentAtoms(connectionAtomRuntime);

const ACCESS_LEVELS: ReadonlyArray<{ readonly id: AuthMcpClientAccess; readonly label: string }> = [
  { id: "read-only", label: "Read only" },
  { id: "approval-required", label: "Supervised (threads ask for approval)" },
  { id: "auto-accept-edits", label: "Auto-accept edits" },
  { id: "full-access", label: "Full access" },
];

type Row =
  | { readonly kind: "copy"; readonly text: string; readonly what: string }
  | { readonly kind: "mcpCode" }
  | { readonly kind: "pairDevice" }
  | { readonly kind: "link"; readonly link: AuthPairingLink }
  | { readonly kind: "client"; readonly client: AuthClientSession }
  | { readonly kind: "info" };

type Mode =
  | { readonly kind: "list" }
  | { readonly kind: "access" }
  | { readonly kind: "revokeLink"; readonly link: AuthPairingLink }
  | { readonly kind: "revokeClient"; readonly client: AuthClientSession }
  | { readonly kind: "shown"; readonly title: string; readonly lines: ReadonlyArray<string> };

function clientLabel(client: AuthClientSession): string {
  const parts = [
    client.client.label,
    client.client.os,
    client.client.browser,
    client.client.deviceType !== "unknown" ? client.client.deviceType : undefined,
  ].filter((part): part is string => typeof part === "string" && part !== "");
  return parts.length > 0 ? parts.join(" · ") : client.subject;
}

/**
 * The web Settings → Sharing & access page: the MCP address and sign-in codes for outside agents,
 * pairing links for other devices, signed-in clients to revoke, and issue tracker connections.
 */
export function IntegrationsPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly onClose: () => void;
  readonly notify: (text: string, color?: string) => void;
}) {
  const { environmentId, notify } = props;
  const renderer = useRenderer();
  const connection = useAtomValue(environmentSession.preparedConnectionValueAtom(environmentId));
  const access = useAtomValue(authEnvironment.accessChanges({ environmentId, input: null }));
  const [trackers, setTrackers] = useState<IssueTrackerConnectionList | null>(null);
  const [mode, setMode] = useState<Mode>({ kind: "list" });
  const [position, setPosition] = useState<{
    readonly key: string | null;
    readonly filter: string;
  }>({ key: null, filter: "" });
  const back = () => setMode({ kind: "list" });

  useEffect(() => {
    let live = true;
    void run(listIssueTrackers, { environmentId, input: {} }).then((answer) => {
      if (live && answer.ok) setTrackers(answer.value);
    });
    return () => {
      live = false;
    };
  }, [environmentId]);

  const httpBaseUrl = Option.match(connection, {
    onNone: () => null,
    onSome: (value) => value.httpBaseUrl,
  });
  const base = httpBaseUrl === null ? null : httpBaseUrl.replace(/\/?$/, "/");
  const mcpUrl = base === null ? null : `${base}mcp`;

  const copy = (text: string, what: string) => {
    const copied = renderer.copyToClipboardOSC52(text);
    notify(
      copied ? `Copied ${what}.` : "This terminal does not support clipboard writes.",
      copied ? colors.success : colors.danger,
    );
  };

  const createCode = (input: AuthCreatePairingCredentialInput, device: boolean) => {
    void run(authEnvironment.createPairingCredential, { environmentId, input }).then((result) => {
      if (!result.ok) return notify(result.error);
      const code = result.value.credential;
      const url = base === null ? null : `${base}pair#token=${code}`;
      const expires = DateTime.toDate(result.value.expiresAt).toLocaleString();
      setMode({
        kind: "shown",
        title: device ? "Pairing link" : "Sign-in code",
        lines: device
          ? [
              url ?? code,
              "",
              `On the other device: tui3 --pair '${url ?? code}'`,
              "or open the link in a browser, or scan it in the phone app.",
              `One use; expires ${expires}.`,
            ]
          : [
              code,
              "",
              "Enter this code on the agent's sign-in page when it asks.",
              `One use; expires ${expires}.`,
            ],
      });
      copy(url && device ? url : code, device ? "the link" : "the code");
    });
  };

  if (mode.kind === "shown") {
    return (
      <ActionMenu
        title={mode.title}
        items={[
          ...mode.lines.map((line, index) => ({ id: `line:${index}`, label: line || " " })),
          { id: "close", label: "Done" },
        ]}
        onClose={back}
        onChoose={(id) => {
          if (id === "close") return back();
          const line = mode.lines[Number(id.slice("line:".length))];
          if (line) copy(line, "it");
        }}
      />
    );
  }
  if (mode.kind === "access") {
    return (
      <ActionMenu
        title="What may the outside agent do?"
        items={ACCESS_LEVELS.map((level) => ({ id: level.id, label: level.label }))}
        onClose={back}
        onChoose={(id) => {
          const level = ACCESS_LEVELS.find((entry) => entry.id === id);
          if (level) createCode({ access: level.id, label: "MCP client" }, false);
        }}
      />
    );
  }
  if (mode.kind === "revokeLink") {
    return (
      <ConfirmPrompt
        title="Revoke pairing link"
        message={`Revoke ${mode.link.label ?? mode.link.id}? It stops working at once.`}
        confirmLabel="Revoke"
        onClose={back}
        onConfirm={() => {
          back();
          void run(authEnvironment.revokePairingLink, {
            environmentId,
            input: { id: mode.link.id },
          }).then((result) =>
            result.ok ? notify("Revoked.", colors.success) : notify(result.error),
          );
        }}
      />
    );
  }
  if (mode.kind === "revokeClient") {
    return (
      <ConfirmPrompt
        title="Sign out a client"
        message={`Sign out ${clientLabel(mode.client)}? It has to pair again to come back.`}
        confirmLabel="Sign out"
        onClose={back}
        onConfirm={() => {
          back();
          void run(authEnvironment.revokeClient, {
            environmentId,
            input: { sessionId: mode.client.sessionId },
          }).then((result) =>
            result.ok ? notify("Signed out.", colors.success) : notify(result.error),
          );
        }}
      />
    );
  }

  const snapshot =
    AsyncResult.isSuccess(access) && access.value.type === "snapshot" ? access.value.payload : null;
  const entries: Array<ListEntry<Row>> = [];
  if (mcpUrl !== null) {
    entries.push(
      {
        key: "mcp:url",
        group: "MCP for outside agents",
        label: `MCP URL  ${mcpUrl}`,
        hint: "Enter copies",
        value: { kind: "copy", text: mcpUrl, what: "the MCP URL" },
      },
      {
        key: "mcp:claude",
        group: "MCP for outside agents",
        label: `Claude Code  claude mcp add --transport http t3 ${mcpUrl}`,
        value: {
          kind: "copy",
          text: `claude mcp add --transport http t3 ${mcpUrl}`,
          what: "the command",
        },
      },
      {
        key: "mcp:codex",
        group: "MCP for outside agents",
        label: `Codex  codex mcp add t3 --url ${mcpUrl}`,
        value: { kind: "copy", text: `codex mcp add t3 --url ${mcpUrl}`, what: "the command" },
      },
      {
        key: "mcp:code",
        group: "MCP for outside agents",
        label: "New sign-in code for an agent…",
        hint: "OAuth needs https:// or localhost",
        value: { kind: "mcpCode" },
      },
    );
  }
  entries.push({
    key: "pair:new",
    group: "Pairing links",
    label: "New pairing link for another device…",
    value: { kind: "pairDevice" },
  });
  for (const link of snapshot?.pairingLinks ?? []) {
    entries.push({
      key: `link:${link.id}`,
      group: "Pairing links",
      label: link.label ?? link.subject,
      hint: `expires ${DateTime.toDate(link.expiresAt).toLocaleString()} · Enter revokes`,
      value: { kind: "link", link },
    });
  }
  for (const client of snapshot?.clientSessions ?? []) {
    entries.push({
      key: `client:${client.sessionId}`,
      group: "Signed-in clients",
      label: clientLabel(client),
      hint: `${client.current ? "this TUI" : client.connected ? "connected" : "offline"} · ${client.method}${client.current ? "" : " · Enter signs out"}`,
      current: client.connected,
      value: { kind: "client", client },
    });
  }
  for (const tracker of trackers?.trackers ?? []) {
    entries.push({
      key: `tracker:${tracker.tracker}`,
      group: "Issue trackers",
      label: tracker.displayName,
      hint: tracker.connected
        ? `connected as ${tracker.account ?? "unknown"}${tracker.detail ? ` · ${tracker.detail}` : ""}`
        : "not connected · connect it in the web or desktop app",
      current: tracker.connected && tracker.account !== null,
      value: { kind: "info" },
    });
  }
  return (
    <Overlay
      title="Sharing, access and integrations"
      width="90%"
      height="85%"
      footer="type to filter · Enter act · Esc close"
    >
      {AsyncResult.isFailure(access) ? (
        <text fg={colors.warning}>This session may not read access settings.</text>
      ) : null}
      <FilterList
        entries={entries}
        visibleRows={22}
        onClose={props.onClose}
        initialKey={position.key}
        initialFilter={position.filter}
        onPosition={(key, filter) => setPosition({ key, filter })}
        onChoose={(row) => {
          switch (row.kind) {
            case "copy":
              return copy(row.text, row.what);
            case "mcpCode":
              return setMode({ kind: "access" });
            case "pairDevice":
              return createCode({ label: "TUI3 invite" }, true);
            case "link":
              return setMode({ kind: "revokeLink", link: row.link });
            case "client":
              if (!row.client.current) setMode({ kind: "revokeClient", client: row.client });
              return;
            case "info":
              return;
          }
        }}
      />
    </Overlay>
  );
}
