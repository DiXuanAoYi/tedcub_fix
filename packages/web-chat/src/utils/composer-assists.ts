/**
 * Pure helpers behind the「Claude-style」composer UX upgrades:
 *   - @ file completion ranking (`filterWorkspaceFiles`)
 *   - pasted screenshot friendly naming (`buildPastedFileName`)
 *   - context usage meter math/format (`computeContextUsage`, `formatTokenCount`)
 *   - slash command parsing (`parseSlashCommand`)
 * Kept framework-free so they can be unit tested without a DOM.
 */

export interface WorkspaceFileCandidate {
  path: string;
  base: string;
  dir: string;
  score: number;
}

export interface WorkspaceFolderCandidate {
  path: string;
  base: string;
  parent: string;
  fileCount: number;
  score: number;
}

function splitRelPath(rel: string): { base: string; dir: string } {
  const norm = rel.replace(/\\/g, "/");
  const idx = norm.lastIndexOf("/");
  if (idx < 0) return { base: norm, dir: "" };
  return { base: norm.slice(idx + 1), dir: norm.slice(0, idx) };
}

function isBrowsePathPrefix(rawQuery: string): boolean {
  const trimmed = String(rawQuery || "").trim().replace(/^@/, "");
  return trimmed === "/" || trimmed === "." || trimmed === "./";
}

/**
 * Derive and rank unique workspace directories from `workspaceFiles` for `@dir/` completion.
 * - Typing `@/` or `@.` surfaces top-level workspace directories immediately.
 * - Typing any non-empty segment ranks exact folder name > startsWith > includes > full path.
 */
export function filterWorkspaceFolders(
  files: readonly string[] | undefined | null,
  query: string,
  max = 6,
): WorkspaceFolderCandidate[] {
  if (!files || files.length === 0) return [];
  const browseRoot = isBrowsePathPrefix(query);
  const q = String(query || "")
    .trim()
    .replace(/^@/, "")
    .replace(/^\.\//, "")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "")
    .replace(/\\/g, "/")
    .toLowerCase();
  if (!browseRoot && !q) return [];

  const dirCounts = new Map<string, number>();
  for (const raw of files) {
    const norm = raw.replace(/\\/g, "/").replace(/^\/+/, "");
    const parts = norm.split("/").filter(Boolean);
    if (parts.length <= 1) continue;
    let cur = "";
    for (let i = 0; i < parts.length - 1; i++) {
      cur = cur ? `${cur}/${parts[i]}` : parts[i];
      dirCounts.set(cur, (dirCounts.get(cur) || 0) + 1);
    }
  }

  const out: WorkspaceFolderCandidate[] = [];
  for (const [dirPath, fileCount] of dirCounts.entries()) {
    const { base, dir: parent } = splitRelPath(dirPath);
    if (browseRoot) {
      // Only top-level folders on bare `@/` or `@.`
      if (parent) continue;
      out.push({ path: dirPath, base, parent, fileCount, score: 3 });
      continue;
    }
    const baseLc = base.toLowerCase();
    const pathLc = dirPath.toLowerCase();
    let score = 0;
    if (baseLc === q || pathLc === q) score = 5;
    else if (baseLc.startsWith(q)) score = 4;
    else if (baseLc.includes(q)) score = 3;
    else if (pathLc.startsWith(q)) score = 2;
    else if (pathLc.includes(q)) score = 1;
    if (score === 0) continue;
    out.push({ path: dirPath, base, parent, fileCount, score });
  }

  out.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const depthDiff = a.path.split("/").length - b.path.split("/").length;
    if (depthDiff !== 0) return depthDiff;
    return a.path.localeCompare(b.path, "en");
  });
  return out.slice(0, Math.max(0, max));
}

/**
 * Rank workspace files for `@query` completion.
 * - Empty query returns [] (typing bare `@` still shows partners only).
 * - `@/` or `@.` surfaces top-level / root workspace files immediately.
 * - `@./src` / `@src/` style prefixes are normalised away before matching.
 */
export function filterWorkspaceFiles(
  files: readonly string[] | undefined | null,
  query: string,
  max = 8,
): WorkspaceFileCandidate[] {
  if (!files || files.length === 0) return [];
  const browseRoot = isBrowsePathPrefix(query);
  const q = String(query || "")
    .trim()
    .replace(/^@/, "")
    .replace(/^\.\//, "")
    .replace(/^\/+/, "")
    .replace(/\\/g, "/")
    .toLowerCase();
  if (!browseRoot && !q) return [];
  const out: WorkspaceFileCandidate[] = [];
  for (const rel of files) {
    const normPath = rel.replace(/\\/g, "/");
    const { base, dir } = splitRelPath(normPath);
    if (browseRoot) {
      out.push({ path: normPath, base, dir, score: dir ? 1 : 4 });
      continue;
    }
    const baseLc = base.toLowerCase();
    const pathLc = normPath.toLowerCase();
    let score = 0;
    if (baseLc === q) score = 5;
    else if (baseLc.startsWith(q)) score = 4;
    else if (baseLc.includes(q)) score = 3;
    else if (pathLc.includes(q)) score = 1;
    if (score === 0) continue;
    out.push({ path: normPath, base, dir, score });
  }
  out.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.path.length !== b.path.length) return a.path.length - b.path.length;
    return a.path.localeCompare(b.path, "en");
  });
  return out.slice(0, Math.max(0, max));
}

const MIME_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/bmp": "bmp",
  "image/svg+xml": "svg",
  "image/avif": "avif",
  "image/heic": "heic",
};

const GENERIC_PASTE_NAMES = new Set([
  "",
  "image",
  "image.png",
  "image.jpg",
  "image.jpeg",
  "blob",
  "pasted image",
  "pasted-image.png",
  "screenshot.png",
  "capture.png",
]);

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/**
 * Clipboard screenshots arrive as `image.png` / unnamed blobs. Give them a
 * readable, sortable name (`截图-20261219-201530.png`, `-2` for duplicates).
 */
export function buildPastedFileName(
  originalName: string,
  mimeType: string,
  index = 0,
  now: Date = new Date(),
): string {
  const raw = String(originalName || "").trim();
  const mime = String(mimeType || "").toLowerCase();
  const isGeneric = GENERIC_PASTE_NAMES.has(raw.toLowerCase()) || /^blob/i.test(raw);
  const fromMime = MIME_EXT[mime];
  const extFromName = /\.([a-z0-9]{2,5})$/i.exec(raw)?.[1]?.toLowerCase();
  if (!isGeneric && raw && !/^blob/i.test(raw)) {
    // Real filename from the OS clipboard (e.g. copied file in Explorer) — keep it.
    return raw;
  }
  const ext = fromMime || extFromName || "png";
  const stamp = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}-${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`;
  const suffix = index > 0 ? `-${index + 1}` : "";
  return `截图-${stamp}${suffix}.${ext}`;
}

/* ------------------------------------------------------------------ */
/* Context usage meter                                                 */
/* ------------------------------------------------------------------ */

export type ContextUsageTone = "ok" | "warn" | "danger";

export interface ContextUsageInfo {
  /** Tokens currently occupying the window (provider-reported real peak, or a first-turn prediction). */
  used: number;
  /** Soft rollover limit (the number that triggers auto-compaction/rollover). */
  limit: number;
  /** Model context window when known (informational only). */
  window?: number;
  /** used / limit, clamped to 0..1 */
  ratio: number;
  tone: ContextUsageTone;
  model?: string;
  /** Rich live snapshot (real measurement series + prompt block breakdown) when available. */
  detail?: import("./context-usage").ContextUsageDetail;
}

export function computeContextUsage(args: {
  messages?: ReadonlyArray<{ estimatedTokens?: number; segmentId?: string }>;
  segments?: ReadonlyArray<{ segmentId: string; estimatedTokens?: number }>;
  activeSegmentId?: string;
  softLimit?: number;
  contextWindow?: number;
  model?: string;
}): ContextUsageInfo {
  const msgs = args.messages || [];
  const activeSegId = args.activeSegmentId;
  const loadedSum = msgs.reduce((acc, m) => {
    if (activeSegId && m.segmentId && m.segmentId !== activeSegId) return acc;
    return acc + (Number.isFinite(m.estimatedTokens) ? Number(m.estimatedTokens) : 0);
  }, 0);
  const segMeta = (args.segments || []).find((s) => s.segmentId === args.activeSegmentId);
  const segTokens = segMeta && Number.isFinite(segMeta.estimatedTokens) ? Number(segMeta.estimatedTokens) : 0;
  const used = Math.max(0, Math.round(Math.max(loadedSum, segTokens)));
  const soft = Number(args.softLimit) || 0;
  const limit = soft > 0 ? Math.round(soft) : 60000;
  const ratio = Math.max(0, Math.min(1, used / limit));
  const tone: ContextUsageTone = ratio >= 0.85 ? "danger" : ratio >= 0.6 ? "warn" : "ok";
  const win = Number(args.contextWindow) || 0;
  return {
    used,
    limit,
    window: win > 0 ? Math.round(win) : undefined,
    ratio,
    tone,
    model: args.model,
  };
}

export function formatTokenCount(n: number): string {
  const v = Math.max(0, Math.round(Number(n) || 0));
  if (v < 1000) return String(v);
  if (v < 10000) return `${(v / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  if (v < 1000000) return `${Math.round(v / 1000)}k`;
  return `${(v / 1000000).toFixed(2).replace(/\.?0+$/, "")}M`;
}

export function formatContextUsagePercent(ratio: number): string {
  const pct = Math.max(0, Math.min(100, ratio * 100));
  if (pct > 0 && pct < 1) return "<1%";
  return `${Math.round(pct)}%`;
}

/* ------------------------------------------------------------------ */
/* Slash command parsing                                               */
/* ------------------------------------------------------------------ */

export interface ParsedSlashCommand {
  /** Lowercase command name without the leading slash. */
  name: string;
  args: string[];
  rawArgs: string;
}

/** Parse a single-line `/command args…` input; returns null for normal prose. */
export function parseSlashCommand(text: string): ParsedSlashCommand | null {
  const trimmed = String(text || "").trim();
  if (!trimmed.startsWith("/") || trimmed.includes("\n")) return null;
  const m = /^\/([a-zA-Z][a-zA-Z0-9_-]*)(?:\s+([\s\S]*))?$/.exec(trimmed);
  if (!m) return null;
  const name = m[1].toLowerCase();
  const rawArgs = (m[2] || "").trim();
  return { name, args: rawArgs ? rawArgs.split(/\s+/) : [], rawArgs };
}

/**
 * Orca-style double-slash passthrough escape:
 * `//compact` -> `/compact`, `//clear foo` -> `/clear foo`.
 * Lets the user forward slash commands that collide with Tedcub's local built-ins
 * directly to the active external CLI/agent without intercepting them locally.
 */
export function extractDoubleSlashPassthrough(text: string): string | null {
  const trimmed = String(text || "").trim();
  const m = /^\/\/([a-zA-Z][a-zA-Z0-9_-]*(?:\s[\s\S]*)?)$/.exec(trimmed);
  if (!m) return null;
  return `/${m[1]}`;
}
