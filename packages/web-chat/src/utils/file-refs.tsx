/**
 * Inline file references ("chips") for chat replies — Claude-Code style `path:line` links.
 *
 * Model output stays plain text: e.g. `packages/web-chat/src/components/Foo.tsx:132`
 * or a backticked `styles.css:42`. The renderer:
 *   1) resolves the mention against the *known* files of this reply (roundPaths) — unknown
 *      files (hashed build outputs, random names) stay plain text / plain code;
 *   2) replaces the mention with a compact chip: [ext badge][dir/ ]name[:line][↗];
 *   3) clicking the chip focuses the right-pane「文件树 › 本轮」on that file (and peeks the line);
 *      clicking the same chip again (or ✕ / Esc in the panel) clears the focus.
 */
import React, { useContext, useSyncExternalStore } from "react";
import { getFileExtMeta } from "./file-ext-meta";
import {
  clearFileTreeFocus,
  getFileTreeFocus,
  requestFileTreeFocus,
  subscribeFileTreeFocus,
} from "./filetree-bus";

export interface FileRefsValue {
  /** lowercase basename → absolute path */
  byName: Map<string, string>;
  /** absolute paths touched by this reply (same set as the bubble footer "在文件树查看") */
  roundPaths: string[];
}

export const FileRefsContext = React.createContext<FileRefsValue | null>(null);

function normalizeKey(p: string): string {
  return String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

function baseNameOf(p: string): string {
  return String(p || "").replace(/\\/g, "/").split("/").pop() || "";
}

export function buildFileRefs(roundPaths?: string[] | null): FileRefsValue | null {
  if (!roundPaths || roundPaths.length === 0) return null;
  const byName = new Map<string, string>();
  const kept: string[] = [];
  for (const raw of roundPaths) {
    const clean = String(raw || "").trim();
    if (!clean) continue;
    if (/^(data:|diff-preview:|code-preview:|https?:|file:)/i.test(clean)) continue;
    const base = baseNameOf(clean);
    if (!base) continue;
    const key = base.toLowerCase();
    if (!byName.has(key)) byName.set(key, clean);
    kept.push(clean);
  }
  if (byName.size === 0) return null;
  return { byName, roundPaths: kept };
}

/** Extensions we are willing to recognise inside prose (kept in sync with the prompt norm). */
export const FILE_REF_EXT_PATTERN =
  "tsx|ts|jsx|js|mjs|cjs|css|scss|less|html?|json|md|png|jpe?g|gif|webp|svg|ya?ml|py|ps1|sh|sql|txt";

const FILE_REF_FULL_RE = new RegExp(
  `^((?:[A-Za-z]:[\\\\/]|[\\\\/])?(?:[A-Za-z0-9_.\\-]+[\\\\/])*[A-Za-z0-9_.\\-]+\\.(?:${FILE_REF_EXT_PATTERN}))(?::(\\d+))?$`,
);

export interface ParsedFileRef {
  rawPath: string;
  base: string;
  hasDir: boolean;
  line?: number;
}

export function parseFileRef(text: string): ParsedFileRef | null {
  const trimmed = String(text || "").trim();
  if (!trimmed || trimmed.length > 260) return null;
  const m = FILE_REF_FULL_RE.exec(trimmed);
  if (!m) return null;
  const rawPath = m[1];
  const base = baseNameOf(rawPath);
  if (!base) return null;
  const hasDir = rawPath.replace(/\\/g, "/").includes("/");
  const lineNum = m[2] ? Number(m[2]) : undefined;
  return {
    rawPath,
    base,
    hasDir,
    line: typeof lineNum === "number" && Number.isFinite(lineNum) && lineNum > 0 ? lineNum : undefined,
  };
}

function escapeMdLinkLabel(text: string): string {
  return text.replace(/([\\\[\]`*_])/g, "\\$1");
}

function buildRefHref(absPath: string, parsed: ParsedFileRef): string {
  const sp = new URLSearchParams();
  sp.set("p", absPath);
  if (parsed.line) sp.set("l", String(parsed.line));
  if (parsed.hasDir) sp.set("d", "1");
  sp.set("s", parsed.rawPath);
  return `fileref://locate?${sp.toString()}`;
}

/**
 * Rewrites plain-text file mentions inside markdown prose into `[...](fileref://locate?...)`
 * links. Fenced code blocks, inline code spans, existing markdown links and bare URLs are
 * left untouched (inline code mentions are upgraded directly by <MarkdownCode/> instead).
 */
export function linkifyMarkdownFileRefs(text: string, refs: FileRefsValue | null): string {
  if (!text || !refs || refs.byName.size === 0) return text;
  if (text.indexOf(".") < 0) return text;

  const pathAlt = `((?:[A-Za-z]:[\\\\/]|[\\\\/])?(?:[A-Za-z0-9_.\\-]+[\\\\/])*[A-Za-z0-9_.\\-]+\\.(?:${FILE_REF_EXT_PATTERN}))(?![A-Za-z0-9_])(?::(\\d+))?`;
  const scanRe = new RegExp(
    [
      "(`+[^`\\n]*?`+)", // 1: inline code span
      "(!?\\[[^\\]\\n]*\\]\\([^)\\n]*\\))", // 2: markdown link / image
      "(https?:\\/\\/[^\\s<>()\\[\\]]+)", // 3: bare URL
      pathAlt, // 4: path, 5: optional :line
    ].join("|"),
    "g",
  );

  const rewriteChunk = (chunk: string): string =>
    chunk.replace(scanRe, (full, codeSpan, mdLink, url, rawPath: string | undefined, lineStr: string | undefined) => {
      if (codeSpan || mdLink || url) return full;
      if (!rawPath) return full;
      const base = baseNameOf(rawPath);
      const abs = refs.byName.get(base.toLowerCase());
      if (!abs) return full;
      const parsed: ParsedFileRef = {
        rawPath,
        base,
        hasDir: rawPath.replace(/\\/g, "/").includes("/"),
        line: lineStr ? Number(lineStr) || undefined : undefined,
      };
      return `[${escapeMdLinkLabel(full)}](${buildRefHref(abs, parsed)})`;
    });

  // Split around fenced code blocks so multi-line code stays byte-identical
  const fenceParts = text.split(/(```[\s\S]*?```|~~~[\s\S]*?~~~)/g);
  return fenceParts.map((seg, idx) => (idx % 2 === 1 ? seg : rewriteChunk(seg))).join("");
}

export function parseFileRefHref(href: string): {
  absPath: string;
  line?: number;
  showDir: boolean;
  shownPath: string;
} | null {
  const raw = String(href || "").trim();
  if (!raw.toLowerCase().startsWith("fileref://")) return null;
  try {
    const u = new URL(raw);
    const absPath = u.searchParams.get("p") || "";
    if (!absPath) return null;
    const lineNum = Number(u.searchParams.get("l") || "");
    return {
      absPath,
      line: Number.isFinite(lineNum) && lineNum > 0 ? Math.floor(lineNum) : undefined,
      showDir: u.searchParams.get("d") === "1",
      shownPath: u.searchParams.get("s") || absPath,
    };
  } catch {
    return null;
  }
}

export function FileRefChip({
  absPath,
  shownPath,
  line,
  showDir = false,
  roundPaths,
}: {
  absPath: string;
  /** the path text as written by the model (used for the optional dir prefix) */
  shownPath?: string;
  line?: number;
  showDir?: boolean;
  roundPaths?: string[];
}) {
  const focus = useSyncExternalStore(subscribeFileTreeFocus, getFileTreeFocus, getFileTreeFocus);
  const name = baseNameOf(absPath) || absPath;
  const meta = getFileExtMeta(name);
  const absKey = normalizeKey(absPath);
  const focusKey = focus.path ? normalizeKey(focus.path) : "";
  const sameFile = Boolean(focus.path) && focusKey === absKey;
  const isActive = sameFile && (line == null || focus.line == null || focus.line === line);

  const shownNorm = String(shownPath || "").replace(/\\/g, "/");
  const dirPrefix = (() => {
    if (!showDir) return "";
    const idx = shownNorm.lastIndexOf("/");
    if (idx < 0) return "";
    return shownNorm.slice(0, idx + 1);
  })();

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    if (isActive) {
      clearFileTreeFocus();
      return;
    }
    requestFileTreeFocus({ filter: "round", path: absPath, line, roundPaths });
  };

  const title = `${absPath.replace(/\\/g, "/")}${line != null ? `:${line}` : ""} · ${
    isActive ? "再点一次取消定位" : line != null ? `点击在右栏文件树定位并查看第 ${line} 行` : "点击在右栏文件树定位"
  }`;

  return (
    <button
      type="button"
      data-fileref="1"
      data-fileref-path={absPath}
      data-fileref-line={line != null ? String(line) : undefined}
      aria-pressed={isActive}
      title={title}
      onClick={handleClick}
      className={`fileref-chip${isActive ? " is-active" : ""}`}
    >
      <span className="fileref-badge" style={{ backgroundColor: meta.color }}>
        {meta.label}
      </span>
      {dirPrefix && <span className="fileref-dir">{dirPrefix}</span>}
      <span className="fileref-name">{name}</span>
      {line != null && <span className="fileref-line">:{line}</span>}
      <span className="fileref-go" aria-hidden="true">
        ↗
      </span>
    </button>
  );
}

/** Convenience hook for components that need to know whether a given file/line is focused. */
export function useFileRefActive(absPath: string, line?: number): boolean {
  const focus = useSyncExternalStore(subscribeFileTreeFocus, getFileTreeFocus, getFileTreeFocus);
  if (!focus.path) return false;
  if (normalizeKey(focus.path) !== normalizeKey(absPath)) return false;
  return line == null || focus.line == null || focus.line === line;
}

export function useFileRefsContext(): FileRefsValue | null {
  return useContext(FileRefsContext);
}
