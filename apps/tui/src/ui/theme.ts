import { RGBA, SyntaxStyle, type CliRenderer } from "@opentui/core";

export const colors = {
  bg: "#0f1115",
  panel: "#151820",
  panelFocused: "#1a1e28",
  border: "#2a2f3a",
  borderFocused: "#5b8def",
  text: "#d7dae0",
  muted: "#7a8191",
  dim: "#555b68",
  accent: "#5b8def",
  user: "#c3a6ff",
  success: "#5fd38d",
  warning: "#f2c46d",
  danger: "#f2777a",
  info: "#6cc4f5",
  selection: "#263049",
  addedBg: "#16301f",
  removedBg: "#3a1a1d",
} as const;

let syntaxStyle: SyntaxStyle | null = null;

/** One theme per renderer; markdown, code and diff views share it. */
export function initSyntaxStyle(renderer: CliRenderer): SyntaxStyle {
  syntaxStyle = SyntaxStyle.fromStyles(
    {
      keyword: { fg: RGBA.fromHex("#c792ea") },
      string: { fg: RGBA.fromHex("#c3e88d") },
      comment: { fg: RGBA.fromHex("#697098"), italic: true },
      number: { fg: RGBA.fromHex("#f78c6c") },
      function: { fg: RGBA.fromHex("#82aaff") },
      type: { fg: RGBA.fromHex("#ffcb6b") },
      operator: { fg: RGBA.fromHex("#89ddff") },
      variable: { fg: RGBA.fromHex("#d7dae0") },
      property: { fg: RGBA.fromHex("#f07178") },
      "markup.heading": { fg: RGBA.fromHex("#82aaff"), bold: true },
      "markup.strong": { bold: true },
      "markup.italic": { italic: true },
      "markup.raw": { fg: RGBA.fromHex("#c3e88d") },
      "markup.link": { fg: RGBA.fromHex("#6cc4f5"), underline: true },
      "markup.list": { fg: RGBA.fromHex("#f2c46d") },
      "markup.quote": { fg: RGBA.fromHex("#7a8191"), italic: true },
      default: { fg: RGBA.fromHex("#d7dae0") },
    },
    renderer.nativeScene,
  );
  return syntaxStyle;
}

export function getSyntaxStyle(): SyntaxStyle {
  if (syntaxStyle === null) throw new Error("The syntax style is created with the renderer.");
  return syntaxStyle;
}
