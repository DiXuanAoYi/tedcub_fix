import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import type { Hono } from "hono";
import { isSensitiveSecretPath, isUncOrDevicePath } from "../lan-access.js";

/**
 * Workspace File Tree (right-pane「文件树」tab).
 *
 * GET /api/workspace/tree?dir=<abs>&roomId=<id>&showIgnored=0&depth=6
 * - Returns a pruned recursive tree (heavy/generated folders skipped unless showIgnored=1)
 * - Annotates files with git working-tree status (A = new/untracked, M = modified) when the dir is a repo
 * - Capped (MAX_FILES / MAX_DEPTH) so giant repos never stall the UI; `truncated` tells the client
 */

export interface WorkspaceTreeRouteDeps {
  resolveDefaultWorkDir: (roomId: string) => string;
  isAllowedDir?: (dir: string) => boolean;
}

type ChangeKind = "A" | "M" | "D";

interface TreeNode {
  name: string;
  path: string;
  type: "dir" | "file";
  ignored?: boolean;
  size?: number;
  mtime?: number;
  change?: ChangeKind;
  children?: TreeNode[];
}

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "out",
  ".next",
  ".nuxt",
  ".turbo",
  ".cache",
  "coverage",
  "__pycache__",
  ".venv",
  "venv",
  ".idea",
  ".gradle",
  "target",
  ".pytest_cache",
  ".mypy_cache",
]);
const IGNORED_FILES = new Set([".DS_Store", "Thumbs.db"]);
const MAX_FILES = 4000;
const MAX_DEPTH = 8;

function toPosix(p: string): string {
  return p.replace(/\\/g, "/");
}

function execGitAsync(args: string[], timeoutMs = 4000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      args,
      { encoding: "utf8", timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => {
        if (err) reject(err);
        else resolve(stdout);
      },
    );
  });
}

async function readGitChanges(rootDir: string): Promise<{ isRepo: boolean; changes: Record<string, ChangeKind> }> {
  const changes: Record<string, ChangeKind> = {};
  try {
    const topLevelRaw = await execGitAsync(["-C", rootDir, "rev-parse", "--show-toplevel"], 3000);
    const gitBaseDir = path.resolve(topLevelRaw.trim() || rootDir);
    const out = await execGitAsync(
      ["-C", rootDir, "-c", "core.quotepath=false", "status", "--porcelain", "-uall"],
      4000,
    );
    for (const rawLine of out.split(/\r?\n/)) {
      if (!rawLine.trim()) continue;
      const xy = rawLine.slice(0, 2);
      let rel = rawLine.slice(3).trim();
      if (rel.includes(" -> ")) rel = rel.split(" -> ").pop() || rel;
      if ((rel.startsWith('"') && rel.endsWith('"')) || rel.startsWith('"')) {
        rel = rel.replace(/^"|"$/g, "");
      }
      const abs = toPosix(path.resolve(gitBaseDir, rel));
      const kind: ChangeKind = xy === "??" || xy.includes("A") ? "A" : xy.includes("D") ? "D" : "M";
      changes[abs] = kind;
    }
    return { isRepo: true, changes };
  } catch {
    return { isRepo: false, changes };
  }
}

/* ------------------------------------------------------------------ *
 * Flat file index for the composer「@ 文件补全」popup.
 *
 * GET /api/workspace/files?roomId=<id>&dir=<abs>&limit=3000
 * Returns workspace-relative POSIX paths (pruned by IGNORED_DIRS), capped
 * and cached briefly so typing `@` never waits on a full disk walk.
 * ------------------------------------------------------------------ */
const FILES_INDEX_TTL_MS = 15000;
const FILES_INDEX_DEFAULT_LIMIT = 3000;
const filesIndexCache = new Map<string, { at: number; files: string[]; truncated: boolean }>();

function collectWorkspaceFiles(
  rootDir: string,
  limit: number,
): { files: string[]; truncated: boolean } {
  const files: string[] = [];
  let truncated = false;
  const walk = (dirPath: string, relPrefix: string, depth: number) => {
    if (truncated || depth > MAX_DEPTH) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch {
      return;
    }
    const dirs = entries.filter((e) => e.isDirectory() && !IGNORED_DIRS.has(e.name));
    const plain = entries.filter((e) => e.isFile() && !IGNORED_FILES.has(e.name));
    dirs.sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true, sensitivity: "base" }));
    plain.sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true, sensitivity: "base" }));
    for (const f of plain) {
      if (files.length >= limit) {
        truncated = true;
        return;
      }
      files.push(relPrefix ? `${relPrefix}/${f.name}` : f.name);
    }
    for (const d of dirs) {
      walk(path.join(dirPath, d.name), relPrefix ? `${relPrefix}/${d.name}` : d.name, depth + 1);
      if (truncated) return;
    }
  };
  walk(rootDir, "", 1);
  return { files, truncated };
}

export function registerWorkspaceTreeRoutes(app: Hono, deps: WorkspaceTreeRouteDeps): void {
  app.get("/api/workspace/files", (c) => {
    const qDir = (c.req.query("dir") || "").trim();
    const roomId = (c.req.query("roomId") || "").trim();
    const limitRaw = Number(c.req.query("limit") || FILES_INDEX_DEFAULT_LIMIT);
    const limit = Number.isFinite(limitRaw)
      ? Math.max(50, Math.min(5000, Math.floor(limitRaw)))
      : FILES_INDEX_DEFAULT_LIMIT;
    let rootDir = qDir;
    if (!rootDir && roomId) {
      try {
        rootDir = deps.resolveDefaultWorkDir(roomId);
      } catch {
        rootDir = "";
      }
    }
    if (!rootDir) return c.json({ ok: false, error: "dir or roomId is required" }, 400);
    if (isUncOrDevicePath(rootDir)) return c.json({ ok: false, error: "安全策略拒绝 UNC 或设备路径" }, 400);
    if (!path.isAbsolute(rootDir)) return c.json({ ok: false, error: "dir must be an absolute path" }, 400);
    if (isSensitiveSecretPath(rootDir)) return c.json({ ok: false, error: "安全策略禁止浏览敏感凭证目录" }, 403);
    try {
      if (!fs.statSync(rootDir).isDirectory()) {
        return c.json({ ok: false, error: "dir must be a directory" }, 400);
      }
      rootDir = fs.realpathSync(rootDir);
    } catch {
      return c.json({ ok: false, error: `目录不存在：${rootDir}` }, 404);
    }
    if (isSensitiveSecretPath(rootDir)) return c.json({ ok: false, error: "安全策略禁止浏览敏感凭证目录" }, 403);
    if (deps.isAllowedDir && !deps.isAllowedDir(rootDir)) {
      return c.json({ ok: false, error: "目标目录不在已授权的工作区范围内" }, 403);
    }
    const cacheKey = `${toPosix(rootDir)}|${limit}`;
    const now = Date.now();
    let hit = filesIndexCache.get(cacheKey);
    if (!hit || now - hit.at > FILES_INDEX_TTL_MS) {
      hit = { at: now, ...collectWorkspaceFiles(rootDir, limit) };
      if (filesIndexCache.size > 24) filesIndexCache.clear();
      filesIndexCache.set(cacheKey, hit);
    }
    return c.json({
      ok: true,
      root: { name: path.basename(rootDir) || rootDir, path: toPosix(rootDir) },
      count: hit.files.length,
      truncated: hit.truncated,
      files: hit.files,
    });
  });

  app.get("/api/workspace/tree", async (c) => {
    const qDir = (c.req.query("dir") || "").trim();
    const roomId = (c.req.query("roomId") || "").trim();
    const showIgnored = c.req.query("showIgnored") === "1" || c.req.query("showIgnored") === "true";
    const depthLimitRaw = Number(c.req.query("depth") || MAX_DEPTH);
    const depthLimit = Number.isFinite(depthLimitRaw) ? Math.max(1, Math.min(MAX_DEPTH, depthLimitRaw)) : MAX_DEPTH;

    let rootDir = qDir;
    if (!rootDir && roomId) {
      try {
        rootDir = deps.resolveDefaultWorkDir(roomId);
      } catch {
        rootDir = "";
      }
    }
    if (!rootDir) return c.json({ ok: false, error: "dir or roomId is required" }, 400);
    if (isUncOrDevicePath(rootDir)) return c.json({ ok: false, error: "安全策略拒绝 UNC 或设备路径" }, 400);
    if (!path.isAbsolute(rootDir)) return c.json({ ok: false, error: "dir must be an absolute path" }, 400);
    if (isSensitiveSecretPath(rootDir)) return c.json({ ok: false, error: "安全策略禁止浏览敏感凭证目录" }, 403);

    let stat: fs.Stats;
    try {
      stat = fs.statSync(rootDir);
      rootDir = fs.realpathSync(rootDir);
    } catch {
      return c.json({ ok: false, error: `目录不存在：${rootDir}` }, 404);
    }
    if (!stat.isDirectory()) return c.json({ ok: false, error: "dir must be a directory" }, 400);
    if (isSensitiveSecretPath(rootDir)) return c.json({ ok: false, error: "安全策略禁止浏览敏感凭证目录" }, 403);
    if (deps.isAllowedDir && !deps.isAllowedDir(rootDir)) {
      return c.json({ ok: false, error: "目标目录不在已授权的工作区范围内" }, 403);
    }

    const rootPosix = toPosix(rootDir);
    const { isRepo, changes } = await readGitChanges(rootDir);

    let fileCount = 0;
    let changedCount = 0;
    let truncated = false;

    const walk = (dirPath: string, depth: number): TreeNode[] => {
      if (depth > depthLimit || truncated) return [];
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dirPath, { withFileTypes: true });
      } catch {
        return [];
      }
      const dirs: fs.Dirent[] = [];
      const files: fs.Dirent[] = [];
      for (const e of entries) {
        if (e.isDirectory()) dirs.push(e);
        else if (e.isFile()) files.push(e);
      }
      const byName = (a: fs.Dirent, b: fs.Dirent) => a.name.localeCompare(b.name, "en", { numeric: true, sensitivity: "base" });
      dirs.sort(byName);
      files.sort(byName);

      const out: TreeNode[] = [];
      for (const d of dirs) {
        const ignored = IGNORED_DIRS.has(d.name);
        if (ignored && !showIgnored) continue;
        const abs = path.join(dirPath, d.name);
        const children = walk(abs, depth + 1);
        out.push({
          name: d.name,
          path: toPosix(abs),
          type: "dir",
          ...(ignored ? { ignored: true } : {}),
          children,
        });
        if (truncated) break;
      }
      for (const f of files) {
        if (fileCount >= MAX_FILES) {
          truncated = true;
          break;
        }
        if (IGNORED_FILES.has(f.name)) continue;
        const abs = path.join(dirPath, f.name);
        let size = 0;
        let mtime = 0;
        try {
          const st = fs.statSync(abs);
          size = st.size;
          mtime = Math.round(st.mtimeMs);
        } catch {
          // ignore unreadable file
        }
        const change = changes[toPosix(abs)];
        if (change) changedCount++;
        fileCount++;
        out.push({
          name: f.name,
          path: toPosix(abs),
          type: "file",
          size,
          mtime,
          ...(change ? { change } : {}),
        });
      }
      return out;
    };

    const children = walk(rootDir, 1);
    const tree: TreeNode = {
      name: path.basename(rootDir) || rootDir,
      path: rootPosix,
      type: "dir",
      children,
    };

    return c.json({
      ok: true,
      root: { name: tree.name, path: rootPosix },
      git: { isRepo },
      counts: { files: fileCount, changed: changedCount },
      truncated,
      tree,
    });
  });
}
