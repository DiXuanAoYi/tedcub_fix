import hljs from "highlight.js/lib/core";
import type { LanguageFn } from "highlight.js";

const LANGUAGE_ALIASES: Record<string, string> = {
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "javascript",
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "typescript",
  py: "python",
  sh: "bash",
  zsh: "bash",
  shell: "bash",
  console: "bash",
  yml: "yaml",
  md: "markdown",
  html: "xml",
  htm: "xml",
  svg: "xml",
  rs: "rust",
  cs: "csharp",
  "c#": "csharp",
  "c++": "cpp",
  cc: "cpp",
  cxx: "cpp",
  h: "c",
  hpp: "cpp",
  ps1: "powershell",
  pwsh: "powershell",
  dockerfile: "dockerfile",
  docker: "dockerfile",
  rb: "ruby",
  kt: "kotlin",
  toml: "ini",
  txt: "plaintext",
  text: "plaintext",
};

const LANGUAGE_LOADERS: Record<string, () => Promise<{ default: LanguageFn }>> = {
  javascript: () => import("highlight.js/lib/languages/javascript"),
  typescript: () => import("highlight.js/lib/languages/typescript"),
  python: () => import("highlight.js/lib/languages/python"),
  bash: () => import("highlight.js/lib/languages/bash"),
  json: () => import("highlight.js/lib/languages/json"),
  css: () => import("highlight.js/lib/languages/css"),
  scss: () => import("highlight.js/lib/languages/scss"),
  xml: () => import("highlight.js/lib/languages/xml"),
  sql: () => import("highlight.js/lib/languages/sql"),
  yaml: () => import("highlight.js/lib/languages/yaml"),
  markdown: () => import("highlight.js/lib/languages/markdown"),
  diff: () => import("highlight.js/lib/languages/diff"),
  go: () => import("highlight.js/lib/languages/go"),
  rust: () => import("highlight.js/lib/languages/rust"),
  java: () => import("highlight.js/lib/languages/java"),
  kotlin: () => import("highlight.js/lib/languages/kotlin"),
  swift: () => import("highlight.js/lib/languages/swift"),
  csharp: () => import("highlight.js/lib/languages/csharp"),
  cpp: () => import("highlight.js/lib/languages/cpp"),
  c: () => import("highlight.js/lib/languages/c"),
  powershell: () => import("highlight.js/lib/languages/powershell"),
  dockerfile: () => import("highlight.js/lib/languages/dockerfile"),
  php: () => import("highlight.js/lib/languages/php"),
  ruby: () => import("highlight.js/lib/languages/ruby"),
  ini: () => import("highlight.js/lib/languages/ini"),
  plaintext: () => import("highlight.js/lib/languages/plaintext"),
};

const loadingPromises = new Map<string, Promise<boolean>>();

export function normalizeHighlightLanguage(rawLang: string): string {
  const lower = (rawLang || "").trim().toLowerCase();
  if (!lower) return "";
  return LANGUAGE_ALIASES[lower] || lower;
}

export function highlightCodeSync(code: string, rawLang: string): string | null {
  const canonical = normalizeHighlightLanguage(rawLang);
  if (!canonical || canonical === "plaintext") return null;
  if (!hljs.getLanguage(canonical)) return null;
  try {
    return hljs.highlight(code, { language: canonical, ignoreIllegals: true }).value;
  } catch {
    return null;
  }
}

export function ensureHighlightLanguage(rawLang: string): Promise<boolean> {
  const canonical = normalizeHighlightLanguage(rawLang);
  if (!canonical || canonical === "plaintext") return Promise.resolve(false);
  if (hljs.getLanguage(canonical)) return Promise.resolve(true);
  const loader = LANGUAGE_LOADERS[canonical];
  if (!loader) return Promise.resolve(false);

  const existing = loadingPromises.get(canonical);
  if (existing) return existing;

  const promise = loader()
    .then((mod) => {
      if (mod?.default && !hljs.getLanguage(canonical)) {
        hljs.registerLanguage(canonical, mod.default);
      }
      return Boolean(hljs.getLanguage(canonical));
    })
    .catch(() => false);
  loadingPromises.set(canonical, promise);
  return promise;
}
