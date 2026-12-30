import * as monaco from "monaco-editor";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import JsonWorker from "monaco-editor/languages/features/json/json.worker?worker";
import CssWorker from "monaco-editor/languages/features/css/css.worker?worker";
import HtmlWorker from "monaco-editor/languages/features/html/html.worker?worker";
import TsWorker from "monaco-editor/languages/features/typescript/ts.worker?worker";
import { registerVagrantfileSupport } from "./vagrantCompletions";

let ready = false;

export function setupMonaco() {
  if (ready) return;
  ready = true;
  (globalThis as unknown as { MonacoEnvironment: unknown }).MonacoEnvironment = {
    getWorker(_id: string, label: string) {
      switch (label) {
        case "json":
          return new JsonWorker();
        case "css":
        case "scss":
        case "less":
          return new CssWorker();
        case "html":
        case "handlebars":
        case "razor":
          return new HtmlWorker();
        case "typescript":
        case "javascript":
          return new TsWorker();
        default:
          return new EditorWorker();
      }
    },
  };
  applyMonacoTheme();
  registerVagrantfileSupport(monaco);
}

function cssVar(name: string, fallback: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return /^#[0-9a-f]{6}$/i.test(v) ? v : fallback;
}

/** Re-defines the editor themes from the current app theme and accent colour. */
export function applyMonacoTheme() {
  const dark = document.documentElement.dataset.theme === "dark";
  const accent = cssVar("--accent", dark ? "#4cc2ff" : "#005fb8");
  const fg = dark ? "#FFFFFF" : "#000000";

  monaco.editor.defineTheme(dark ? "vagrantui-dark" : "vagrantui-light", {
    base: dark ? "vs-dark" : "vs",
    inherit: true,
    rules: [
      { token: "comment", foreground: dark ? "7CA668" : "5E8A4A", fontStyle: "italic" },
      { token: "string", foreground: dark ? "E5A37A" : "A3501E" },
      { token: "keyword", foreground: dark ? "C79BFF" : "7A3CF0" },
      { token: "number", foreground: dark ? "B5CEA8" : "098658" },
    ],
    colors: {
      "editor.background": "#00000000",
      "editorGutter.background": "#00000000",
      "minimap.background": "#00000000",
      "editor.lineHighlightBackground": `${fg}0A`,
      "editor.lineHighlightBorder": "#00000000",
      "editorLineNumber.foreground": `${fg}40`,
      "editorLineNumber.activeForeground": `${fg}B0`,
      "editorCursor.foreground": accent,
      "editor.selectionBackground": `${accent}44`,
      "editor.inactiveSelectionBackground": `${accent}22`,
      "editor.selectionHighlightBackground": `${accent}1A`,
      "editorBracketMatch.background": `${accent}22`,
      "editorBracketMatch.border": `${accent}66`,
      "editorIndentGuide.background1": `${fg}12`,
      "editorIndentGuide.activeBackground1": `${fg}30`,
      "editorWidget.background": dark ? "#2C2C2C" : "#F9F9F9",
      "editorWidget.border": dark ? "#00000055" : "#0000001A",
      "editorSuggestWidget.background": dark ? "#2C2C2C" : "#F9F9F9",
      "editorSuggestWidget.selectedBackground": `${accent}33`,
      "editorHoverWidget.background": dark ? "#2C2C2C" : "#F9F9F9",
      "input.background": dark ? "#FFFFFF0F" : "#FFFFFF",
      focusBorder: "#00000000",
      "scrollbar.shadow": "#00000000",
      "scrollbarSlider.background": `${fg}22`,
      "scrollbarSlider.hoverBackground": `${fg}33`,
      "scrollbarSlider.activeBackground": `${fg}44`,
    },
  });
  monaco.editor.setTheme(dark ? "vagrantui-dark" : "vagrantui-light");
}

const EXT_LANG: Record<string, string> = {
  rb: "ruby",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  ps1: "powershell",
  psm1: "powershell",
  psd1: "powershell",
  yml: "yaml",
  yaml: "yaml",
  json: "json",
  md: "markdown",
  ini: "ini",
  cfg: "ini",
  conf: "ini",
  toml: "ini",
  env: "ini",
  bat: "bat",
  cmd: "bat",
  py: "python",
  js: "javascript",
  mjs: "javascript",
  ts: "typescript",
  xml: "xml",
  html: "html",
  css: "css",
  sql: "sql",
  dockerfile: "dockerfile",
  tf: "hcl",
  hcl: "hcl",
};

export function languageFor(fileName: string): string {
  const n = fileName.toLowerCase();
  if (["vagrantfile", "gemfile", "rakefile"].includes(n)) return "ruby";
  if (n === "dockerfile" || n.startsWith("dockerfile.")) return "dockerfile";
  const ext = n.includes(".") ? n.split(".").pop()! : "";
  return EXT_LANG[ext] ?? "plaintext";
}

export { monaco };
