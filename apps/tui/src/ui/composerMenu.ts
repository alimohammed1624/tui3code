import {
  getProviderSkillsForSlashMenu,
  getProviderSlashCommandsForSlashMenu,
  resolveProviderSkillsForCwd,
  resolveProviderSlashCommandsForCwd,
} from "@t3tools/client-runtime/providerSkills";
import type { ComposerTrigger } from "@t3tools/shared/composerTrigger";
import { serializeComposerFileLink } from "@t3tools/shared/composerTrigger";
import { scoreQueryMatch } from "@t3tools/shared/searchRanking";
import type { ProjectEntry, PullRequestListEntry, ServerProvider } from "@t3tools/contracts";

export type ComposerMenuAction =
  | { readonly kind: "replace"; readonly text: string }
  | { readonly kind: "model" }
  | { readonly kind: "clear" };

export interface ComposerMenuItem {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly action: ComposerMenuAction;
}

export const MAX_MENU_ITEMS = 8;

function rank<T>(
  items: ReadonlyArray<T>,
  query: string,
  value: (item: T) => string,
  description: (item: T) => string,
): T[] {
  if (query === "") return [...items];
  const scored: Array<{ item: T; score: number }> = [];
  for (const item of items) {
    const scores = [
      scoreQueryMatch({
        value: value(item).toLowerCase(),
        query,
        exactBase: 0,
        prefixBase: 2,
        boundaryBase: 4,
        includesBase: 6,
        fuzzyBase: 100,
        boundaryMarkers: ["-", "_", "/", ":"],
      }),
      scoreQueryMatch({
        value: description(item).toLowerCase(),
        query,
        exactBase: 20,
        prefixBase: 22,
        boundaryBase: 24,
        includesBase: 26,
      }),
    ].filter((score): score is number => score !== null);
    if (scores.length > 0) scored.push({ item, score: Math.min(...scores) });
  }
  return scored.sort((a, b) => a.score - b.score).map((entry) => entry.item);
}

/** The web composer's `/` menu: T3 commands, then the provider's commands and skills. */
export function slashMenuItems(input: {
  readonly trigger: ComposerTrigger;
  readonly provider: ServerProvider | null;
  readonly cwd: string | null;
  readonly sideChatAvailable: boolean;
  readonly freshSessionAvailable: boolean;
}): ReadonlyArray<ComposerMenuItem> {
  const atStart = input.trigger.rangeStart === 0;
  const builtIns: ComposerMenuItem[] = [
    {
      id: "slash:model",
      label: "/model",
      description: "Switch response model for this thread",
      action: { kind: "model" },
    },
  ];
  if (atStart && input.sideChatAvailable) {
    builtIns.push(
      {
        id: "slash:side",
        label: "/side",
        description: "Ask a side question in a new side chat",
        action: { kind: "replace", text: "/side " },
      },
      {
        id: "slash:btw",
        label: "/btw",
        description: "Same as /side",
        action: { kind: "replace", text: "/btw " },
      },
    );
  }
  if (atStart && input.freshSessionAvailable) {
    builtIns.push({
      id: "slash:clear",
      label: "/clear",
      description: "Start a fresh session; earlier messages stay visible",
      action: { kind: "clear" },
    });
  }
  const provider = input.provider;
  const skills = provider
    ? getProviderSkillsForSlashMenu(resolveProviderSkillsForCwd(provider, input.cwd), true)
    : [];
  const providerCommands =
    provider && atStart
      ? getProviderSlashCommandsForSlashMenu(
          resolveProviderSlashCommandsForCwd(provider, input.cwd),
          skills,
        )
          // T3's `/clear` replaces the provider's.
          .filter((command) => command.name !== "clear" || !input.freshSessionAvailable)
          .map((command): ComposerMenuItem => ({
            id: `provider:${command.name}`,
            label: `/${command.name}`,
            description: command.description ?? command.input?.hint ?? "Run provider command",
            action: { kind: "replace", text: `/${command.name} ` },
          }))
      : [];
  const skillItems = skills.map((skill): ComposerMenuItem => ({
    id: `skill:${skill.name}`,
    label: `/skill:${skill.name}`,
    description: skill.shortDescription ?? skill.description ?? "",
    action: { kind: "replace", text: `$${skill.name} ` },
  }));
  const query = input.trigger.query.trim().toLowerCase();
  return rank(
    [...builtIns, ...providerCommands, ...skillItems],
    query,
    (item) => item.label.slice(1),
    (item) => item.description,
  );
}

export function skillMenuItems(
  trigger: ComposerTrigger,
  provider: ServerProvider | null,
  cwd: string | null,
): ReadonlyArray<ComposerMenuItem> {
  if (provider === null) return [];
  const skills = getProviderSkillsForSlashMenu(resolveProviderSkillsForCwd(provider, cwd), true);
  return rank(
    skills,
    trigger.query.trim().toLowerCase(),
    (skill) => skill.name,
    (skill) => skill.shortDescription ?? skill.description ?? "",
  ).map((skill) => ({
    id: `skill:${skill.name}`,
    label: `$${skill.name}`,
    description: skill.shortDescription ?? skill.description ?? "",
    action: { kind: "replace", text: `$${skill.name} ` },
  }));
}

export function pathMenuItems(
  entries: ReadonlyArray<ProjectEntry>,
): ReadonlyArray<ComposerMenuItem> {
  return entries.map((entry) => {
    const slash = entry.path.lastIndexOf("/");
    const name = slash >= 0 ? entry.path.slice(slash + 1) : entry.path;
    return {
      id: `path:${entry.kind}:${entry.path}`,
      label: `${name}${entry.kind === "directory" ? "/" : ""}`,
      description: slash >= 0 ? entry.path.slice(0, slash) : "",
      action: { kind: "replace", text: `${serializeComposerFileLink(entry.path)} ` },
    };
  });
}

/** The web composer's `#` menu: pull requests in this project, inserted as a link. */
export function pullRequestMenuItems(
  entries: ReadonlyArray<PullRequestListEntry>,
): ReadonlyArray<ComposerMenuItem> {
  return entries.map((entry) => ({
    id: `pr:${entry.host}:${entry.repository}#${entry.number}`,
    label: `#${entry.number} ${entry.title}`,
    description: `${entry.isDraft ? "draft" : entry.state} · ${entry.headBranch}`,
    action: {
      kind: "replace",
      text: `[${entry.repository}#${entry.number}: ${entry.title}](${entry.url}) `,
    },
  }));
}

/** Replaces the trigger's range, keeping one space after the inserted text. */
export function applyReplacement(
  text: string,
  trigger: ComposerTrigger,
  replacement: string,
): { readonly text: string; readonly cursor: number } {
  let end = trigger.rangeEnd;
  if (replacement.endsWith(" ") && text[end] === " ") end += 1;
  const next = text.slice(0, trigger.rangeStart) + replacement + text.slice(end);
  return { text: next, cursor: trigger.rangeStart + replacement.length };
}
