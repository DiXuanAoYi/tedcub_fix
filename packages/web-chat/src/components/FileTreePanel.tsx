import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronRight,
  ChevronUp,
  Copy,
  Folder,
  FolderOpen,
  FolderSearch,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { api, type WorkspaceTreeNode } from "../api";
import {
  FILETREE_FOCUS_EVENT,
  clearFileTreeFocus,
  getFileTreeFocus,
  type FileTreeFilter,
  type FileTreeFocusRequest,
} from "../utils/filetree-bus";
import { getFileExtMeta } from "../utils/file-ext-meta";

export interface FileTreeRoundFile {
  path: string;
  label: string;
}

export interface FileTreePanelProps {
  roomId?: string;
  /** Explicit root override (tab.targetPath); falls back to the room workspace dir */
  rootDir?: string;
  roundFiles: FileTreeRoundFile[];
  isEn: boolean;
  onOpenArtifact: (path: string, label?: string) => void;
}

interface Row {
  kind: "dir" | "file";
  node: WorkspaceTreeNode;
  depth: number;
  round?: boolean;
  external?: boolean;
}

const norm = (p: string): string => p.replace(/\\/g, "/").replace(/\/+$/, "");
const isAbsPath = (p: string): boolean => /^[a-zA-Z]:\//.test(p) || p.startsWith("/");
const keyOf = (p: string): string => norm(p).toLowerCase();

function resolveAgainstRoot(root: string, raw: string): string {
  const n = norm(raw);
  if (isAbsPath(n)) return n;
  const clean = n.replace(/^\.\//, "");
  const rootNorm = norm(root);
  const base = rootNorm.split("/").pop() || "";
  if (base && clean.startsWith(base + "/")) {
    const parent = rootNorm.split("/").slice(0, -1).join("/");
    return `${parent}/${clean}`;
  }
  return `${rootNorm}/${clean}`;
}

function baseName(p: string): string {
  return norm(p).split("/").pop() || p;
}

/** Shared with inline file-reference chips (utils/file-ext-meta) so badges match everywhere. */
const extInfo = getFileExtMeta;

function formatSize(bytes?: number): string {
  if (!bytes || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function pruneNode(
  node: WorkspaceTreeNode,
  q: string,
  filter: FileTreeFilter,
  roundKeys: Set<string>,
  showIgnored: boolean,
): WorkspaceTreeNode | null {
  if (node.type === "file") {
    if (filter === "changed" && !node.change) return null;
    if (filter === "round" && !roundKeys.has(keyOf(node.path))) return null;
    if (q && !node.name.toLowerCase().includes(q)) return null;
    return node;
  }
  if (node.ignored && !showIgnored) return null;
  const dirHit = Boolean(q) && node.name.toLowerCase().includes(q);
  const children = node.children || [];
  let kids: WorkspaceTreeNode[];
  if (dirHit) {
    kids = children
      .filter((c) => !(c.ignored && !showIgnored))
      .map((c) => (c.type === "dir" ? c : c))
      .filter((c) => c.type === "dir" || filter !== "changed" || Boolean(c.change))
      .filter((c) => c.type === "dir" || filter !== "round" || roundKeys.has(keyOf(c.path)));
  } else {
    kids = children
      .map((c) => pruneNode(c, q, filter, roundKeys, showIgnored))
      .filter((c): c is WorkspaceTreeNode => Boolean(c));
  }
  if (kids.length === 0) return null;
  return { ...node, children: kids };
}

function collectFilePaths(node: WorkspaceTreeNode, out: string[] = []): string[] {
  if (node.type === "file") {
    out.push(node.path);
    return out;
  }
  for (const c of node.children || []) collectFilePaths(c, out);
  return out;
}

function collectAncestors(node: WorkspaceTreeNode, roundKeys: Set<string>, out: Set<string>): boolean {
  if (node.type === "file") return roundKeys.has(keyOf(node.path));
  let hit = false;
  for (const c of node.children || []) {
    if (collectAncestors(c, roundKeys, out)) hit = true;
  }
  if (hit) out.add(keyOf(node.path));
  return hit;
}

export function FileTreePanel({
  roomId,
  rootDir,
  roundFiles,
  isEn,
  onOpenArtifact,
}: FileTreePanelProps) {
  const [resolvedDir, setResolvedDir] = useState<string>(rootDir ? norm(rootDir) : "");
  const [tree, setTree] = useState<WorkspaceTreeNode | null>(null);
  const [counts, setCounts] = useState<{ files: number; changed: number }>({ files: 0, changed: 0 });
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>("");

  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<FileTreeFilter>("all");
  const [showIgnored, setShowIgnored] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [cursor, setCursor] = useState<string | null>(null);
  const [flashPath, setFlashPath] = useState<string | null>(null);
  const [roundOverride, setRoundOverride] = useState<FileTreeRoundFile[] | null>(null);
  // Inline file-reference focus (chip click in a chat bubble): which file + which line to peek
  const [focusPath, setFocusPath] = useState<string | null>(null);
  const [focusLine, setFocusLine] = useState<number | null>(null);
  const [peekState, setPeekState] = useState<{
    path: string;
    loading: boolean;
    error?: string;
    lines: string[];
  } | null>(null);
  const peekHitRef = useRef<HTMLDivElement | null>(null);

  const searchRef = useRef<HTMLInputElement | null>(null);
  const treeScrollRef = useRef<HTMLDivElement | null>(null);
  const appliedSeqRef = useRef<number>(0);
  const lastAutoExpandedFor = useRef<string>("");
  const normalizedRoot = resolvedDir ? norm(resolvedDir) : "";
  const rootKey = normalizedRoot ? keyOf(normalizedRoot) : "";

  // Resolve the workspace root dir: explicit prop wins, else ask the room workspace API
  useEffect(() => {
    if (rootDir && rootDir.trim()) {
      setResolvedDir(norm(rootDir));
      return;
    }
    if (!roomId) return;
    let cancelled = false;
    api
      .getRoomWorkspace(roomId)
      .then((res) => {
        if (cancelled) return;
        const dir = res?.workspace?.effectiveDir || res?.workspace?.projectDir || "";
        if (dir) setResolvedDir(norm(dir));
      })
      .catch(() => {
        // leave resolvedDir empty → panel shows the empty state
      });
    return () => {
      cancelled = true;
    };
  }, [roomId, rootDir]);

  const effectiveRoundFiles = roundOverride && roundOverride.length > 0 ? roundOverride : roundFiles;

  const roundAbs = useMemo(() => {
    if (!normalizedRoot) return [] as FileTreeRoundFile[];
    return effectiveRoundFiles.map((f) => ({ ...f, path: resolveAgainstRoot(normalizedRoot, f.path) }));
  }, [effectiveRoundFiles, normalizedRoot]);

  const roundKeys = useMemo(() => new Set(roundAbs.map((f) => keyOf(f.path))), [roundAbs]);

  const inRootRound = useMemo(
    () => roundAbs.filter((f) => keyOf(f.path).startsWith(rootKey + "/") || keyOf(f.path) === rootKey),
    [roundAbs, rootKey],
  );
  const externalRound = useMemo(
    () => roundAbs.filter((f) => !(keyOf(f.path).startsWith(rootKey + "/") || keyOf(f.path) === rootKey)),
    [roundAbs, rootKey],
  );
  const inRootRoundKeys = useMemo(() => new Set(inRootRound.map((f) => keyOf(f.path))), [inRootRound]);

  const loadTree = useCallback(async () => {
    if (!normalizedRoot) return;
    setLoading(true);
    setError("");
    try {
      const res = await api.getWorkspaceTree({
        dir: normalizedRoot,
        roomId,
        showIgnored,
      });
      if (!res.ok) {
        setError(res.error || (isEn ? "Failed to scan workspace" : "扫描工作目录失败"));
        return;
      }
      setTree(res.tree);
      setCounts(res.counts || { files: 0, changed: 0 });
      setTruncated(Boolean(res.truncated));
    } catch (e) {
      setError((e as Error)?.message || (isEn ? "Failed to scan workspace" : "扫描工作目录失败"));
    } finally {
      setLoading(false);
    }
  }, [normalizedRoot, roomId, showIgnored, isEn]);

  useEffect(() => {
    void loadTree();
  }, [loadTree]);

  // Auto-expand folders that lead to round files (once per root+round set signature)
  useEffect(() => {
    if (!tree) return;
    const sig = `${rootKey}|${Array.from(inRootRoundKeys).join(",")}`;
    if (lastAutoExpandedFor.current === sig) return;
    lastAutoExpandedFor.current = sig;
    const next = new Set<string>();
    // always reveal first two levels so the tree doesn't look empty
    for (const c of tree.children || []) {
      if (c.type === "dir") {
        next.add(keyOf(c.path));
        const kids = c.children || [];
        if (kids.length <= 12) {
          for (const k of kids) {
            if (k.type === "dir") next.add(keyOf(k.path));
          }
        }
      }
    }
    if (inRootRoundKeys.size > 0) collectAncestors(tree, inRootRoundKeys, next);
    setExpanded(next);
  }, [tree, rootKey, inRootRoundKeys]);

  // Apply focus requests coming from chat bubbles / other launchers
  useEffect(() => {
    const apply = (req: FileTreeFocusRequest) => {
      if (!req) return;
      // Root not resolved yet (cold open from a chat bubble): keep the request pending —
      // this effect re-runs once `normalizedRoot` lands and applies it then.
      if (!normalizedRoot) return;
      if (req.seq === appliedSeqRef.current) return;
      appliedSeqRef.current = req.seq;
      const targetAbs = req.path ? resolveAgainstRoot(normalizedRoot, req.path) : null;
      const targetLine =
        typeof req.line === "number" && Number.isFinite(req.line) && req.line > 0
          ? Math.floor(req.line)
          : null;
      setFilter(req.filter || "round");
      setQ("");
      setCursor(targetAbs ? keyOf(targetAbs) : null);
      setFlashPath(targetAbs ? keyOf(targetAbs) : null);
      setFocusPath(targetAbs);
      setFocusLine(targetAbs ? targetLine : null);
      if (req.roundPaths && req.roundPaths.length > 0 && normalizedRoot) {
        setRoundOverride(
          req.roundPaths.map((p) => ({
            path: resolveAgainstRoot(normalizedRoot, p),
            label: baseName(p),
          })),
        );
      }
      if (targetAbs) {
        // expand ancestors of the target path
        const parts = norm(targetAbs).split("/");
        setExpanded((prev) => {
          const next = new Set(prev);
          for (let i = 1; i < parts.length - 1; i++) {
            next.add(keyOf(parts.slice(0, i + 1).join("/")));
          }
          return next;
        });
      }
      // Clearing a focus (✕ / Esc / chip toggle-off) keeps the current tree without a rescan
      if (targetAbs || (req.roundPaths && req.roundPaths.length > 0)) void loadTree();
    };
    apply(getFileTreeFocus());
    const onEvt = (ev: Event) => {
      apply((ev as CustomEvent<FileTreeFocusRequest>).detail);
    };
    window.addEventListener(FILETREE_FOCUS_EVENT, onEvt);
    return () => window.removeEventListener(FILETREE_FOCUS_EVENT, onEvt);
  }, [loadTree, normalizedRoot]);

  // Peek card: load the focused file's text so the referenced line can be highlighted
  useEffect(() => {
    if (!focusPath) {
      setPeekState(null);
      return;
    }
    let cancelled = false;
    setPeekState({ path: focusPath, loading: true, lines: [] });
    void api
      .getArtifactMeta(focusPath)
      .then((res) => {
        if (cancelled) return;
        const text = res?.artifact?.textContent ?? "";
        setPeekState({
          path: focusPath,
          loading: false,
          lines: text ? text.split(/\r?\n/) : [],
          error: text
            ? undefined
            : isEn
              ? "No text preview available for this file"
              : "该文件暂无可显示的文本内容",
        });
      })
      .catch((e) => {
        if (cancelled) return;
        setPeekState({
          path: focusPath,
          loading: false,
          lines: [],
          error: (e as Error)?.message || (isEn ? "Failed to read file" : "读取文件失败"),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [focusPath, isEn]);

  const peekWindow = useMemo(() => {
    if (
      !focusPath ||
      !peekState ||
      peekState.path !== focusPath ||
      peekState.loading ||
      peekState.error
    ) {
      return null;
    }
    const all = peekState.lines;
    if (all.length === 0) return null;
    let start = 1;
    let end = Math.min(all.length, 16);
    if (focusLine != null) {
      start = Math.max(1, focusLine - 5);
      end = Math.min(all.length, focusLine + 8);
    }
    const rows: [number, string][] = [];
    for (let i = start; i <= end; i++) rows.push([i, all[i - 1] ?? ""]);
    return { rows, total: all.length, start, end, hit: focusLine };
  }, [focusPath, focusLine, peekState]);

  // Scroll the highlighted line inside the peek card into view
  useEffect(() => {
    if (!peekWindow) return;
    const t = window.setTimeout(() => {
      try {
        peekHitRef.current?.scrollIntoView({ block: "nearest" });
      } catch {
        // ignore
      }
    }, 30);
    return () => window.clearTimeout(t);
  }, [peekWindow]);

  const handleClearFocus = useCallback(() => {
    clearFileTreeFocus();
  }, []);

  // Expand ancestors for round files when switching to「本轮」
  useEffect(() => {
    if (filter !== "round" || !tree || inRootRoundKeys.size === 0) return;
    setExpanded((prev) => {
      const next = new Set(prev);
      const before = next.size;
      collectAncestors(tree, inRootRoundKeys, next);
      return next.size === before ? prev : next;
    });
  }, [filter, tree, inRootRoundKeys]);

  const autoOpen = q.trim().length > 0 || filter !== "all";
  const qNorm = q.trim().toLowerCase();

  const pruned = useMemo(() => {
    if (!tree) return null;
    return pruneNode(tree, qNorm, filter, inRootRoundKeys, showIgnored);
  }, [tree, qNorm, filter, inRootRoundKeys, showIgnored]);

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    if (!pruned) return out;
    const walk = (node: WorkspaceTreeNode, depth: number) => {
      if (node.type === "dir") {
        out.push({ kind: "dir", node, depth });
        const k = keyOf(node.path);
        const isOpen = autoOpen || expanded.has(k);
        if (isOpen) {
          for (const c of node.children || []) walk(c, depth + 1);
        }
      } else {
        out.push({
          kind: "file",
          node,
          depth,
          round: inRootRoundKeys.has(keyOf(node.path)),
        });
      }
    };
    for (const c of pruned.children || []) walk(c, 0);
    return out;
  }, [pruned, autoOpen, expanded, inRootRoundKeys]);

  const visibleTargets = useMemo(() => {
    const list: string[] = [];
    for (const r of rows) {
      const k = keyOf(r.node.path);
      if (r.kind === "dir" && !autoOpen && !expanded.has(k)) continue;
      list.push(k);
    }
    return list;
  }, [rows, autoOpen, expanded]);

  const showExternalGroup = filter === "round" && !qNorm && externalRound.length > 0;

  const totalFiles = tree ? collectFilePaths(tree).length : 0;

  const scrollCursorIntoView = useCallback(() => {
    window.requestAnimationFrame(() => {
      const host = treeScrollRef.current;
      if (!host) return;
      const el = host.querySelector<HTMLElement>("[data-cursor='1']");
      if (el) el.scrollIntoView({ block: "nearest" });
    });
  }, []);

  // Keep the focused row visible after chip clicks / filter switches (rows render next frame)
  useEffect(() => {
    if (!cursor) return;
    const t = window.setTimeout(() => scrollCursorIntoView(), 50);
    return () => window.clearTimeout(t);
  }, [cursor, filter, focusPath, focusLine, expanded, scrollCursorIntoView]);

  const handleToggleDir = useCallback(
    (pathKey: string) => {
      if (autoOpen) {
        toast(isEn ? "Folders stay open while filtering — clear search to fold manually" : "搜索 / 筛选时目录自动展开，清空条件后即可手动折叠");
        return;
      }
      setExpanded((prev) => {
        const next = new Set(prev);
        if (next.has(pathKey)) next.delete(pathKey);
        else next.add(pathKey);
        return next;
      });
    },
    [autoOpen, isEn],
  );

  const handleOpenFile = useCallback(
    (node: WorkspaceTreeNode) => {
      onOpenArtifact(node.path, node.name);
    },
    [onOpenArtifact],
  );

  const handleCopyPath = useCallback(
    async (p: string) => {
      try {
        await navigator.clipboard?.writeText(p);
        toast(isEn ? `Copied path: ${p}` : `已复制路径：${p}`);
      } catch {
        toast(p);
      }
    },
    [isEn],
  );

  const handleReveal = useCallback(
    async (p: string) => {
      try {
        await api.revealArtifact(p);
        toast(isEn ? `Revealed in explorer: ${p}` : `已在资源管理器中定位：${p}`);
      } catch (e) {
        toast((e as Error)?.message || (isEn ? "Reveal failed" : "打开资源管理器失败"));
      }
    },
    [isEn],
  );

  const moveCursor = useCallback(
    (delta: number) => {
      if (visibleTargets.length === 0) return;
      let idx = cursor ? visibleTargets.indexOf(cursor) : -1;
      idx = idx < 0 ? (delta > 0 ? 0 : visibleTargets.length - 1) : Math.max(0, Math.min(visibleTargets.length - 1, idx + delta));
      setCursor(visibleTargets[idx]);
      scrollCursorIntoView();
    },
    [cursor, visibleTargets, scrollCursorIntoView],
  );

  const activateCursor = useCallback(() => {
    if (!cursor) return;
    const row = rows.find((r) => keyOf(r.node.path) === cursor);
    if (!row) return;
    if (row.kind === "dir") handleToggleDir(cursor);
    else handleOpenFile(row.node);
  }, [cursor, rows, handleToggleDir, handleOpenFile]);

  const foldOrExpandCursor = useCallback(
    (open: boolean) => {
      if (!cursor) return;
      const row = rows.find((r) => keyOf(r.node.path) === cursor);
      if (!row) return;
      if (row.kind === "dir") {
        if (autoOpen) return;
        setExpanded((prev) => {
          const next = new Set(prev);
          if (open) next.add(cursor);
          else next.delete(cursor);
          return next;
        });
      } else if (!open) {
        const parts = cursor.split("/");
        if (parts.length > 2) {
          const parentKey = parts.slice(0, -1).join("/");
          if (parentKey !== rootKey) setCursor(parentKey);
        }
      }
    },
    [cursor, rows, autoOpen, rootKey],
  );

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const tag = (document.activeElement && document.activeElement.tagName) || "";
      const typing = tag === "INPUT" || tag === "TEXTAREA";
      if (e.key === "/" && !typing) {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
        return;
      }
      if (e.key === "Escape" && typing) {
        e.preventDefault();
        setQ("");
        searchRef.current?.blur();
        return;
      }
      if (e.key === "Escape" && !typing && focusPath) {
        e.preventDefault();
        clearFileTreeFocus();
        return;
      }
      if (typing) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        moveCursor(1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        moveCursor(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        foldOrExpandCursor(true);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        foldOrExpandCursor(false);
      } else if (e.key === "Enter") {
        e.preventDefault();
        activateCursor();
      }
    },
    [moveCursor, foldOrExpandCursor, activateCursor, focusPath],
  );

  const handleCollapseAll = useCallback(() => {
    setExpanded(new Set());
    setQ("");
    setFilter("all");
    setCursor(null);
    if (focusPath) clearFileTreeFocus();
    toast(isEn ? "All folders collapsed" : "已全部折叠");
  }, [isEn, focusPath]);

  const t = {
    searchPlaceholder: isEn ? "Filter file name…" : "过滤文件名…",
    all: isEn ? "All" : "全部",
    round: isEn ? "This turn" : "本轮",
    changed: isEn ? "Changed" : "改动",
    ignored: isEn ? "Show ignored (node_modules / dist / .git)" : "显示忽略项（node_modules / dist / .git）",
    empty: isEn ? "No matching files" : "没有匹配的文件",
    emptyHint: isEn
      ? "Try clearing the search or switching back to All"
      : "试试清空搜索或切回「全部」",
    external: isEn ? "Outside workspace" : "项目目录外",
    footKeys: isEn ? "↑↓ select · ←→ fold · Enter open · / search" : "↑↓ 选择 · ←→ 折叠 · Enter 打开 · / 搜索",
    footHover: isEn ? "Hover row → reveal / copy path" : "悬停行 → 定位 / 复制路径",
  };

  return (
    <div
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-white outline-none"
      tabIndex={0}
      onKeyDown={onKeyDown}
    >
      {/* Header: root + count + tools */}
      <div className="flex-shrink-0 border-b border-slate-100 px-3 pb-2.5 pt-3">
        <div className="flex items-center gap-2 text-[12px] font-semibold text-slate-900">
          <button
            type="button"
            onClick={() => normalizedRoot && void handleReveal(normalizedRoot)}
            title={normalizedRoot || (isEn ? "No workspace" : "未解析到工作目录")}
            className="-ml-1 inline-flex max-w-[62%] items-center gap-1 truncate rounded-md px-1.5 py-0.5 hover:bg-slate-100"
          >
            <Folder className="h-3.5 w-3.5 shrink-0 text-slate-500" />
            <span className="truncate">{tree?.name || (normalizedRoot ? baseName(normalizedRoot) : "—")}</span>
          </button>
          <span className="ml-auto whitespace-nowrap text-[10.5px] font-normal text-slate-400">
            {isEn
              ? `${counts.files} files${truncated ? "+" : ""} · turn ${inRootRound.length} · changed ${counts.changed}`
              : `${counts.files}${truncated ? "+" : ""} 个文件 · 本轮 ${inRootRound.length} · 改 ${counts.changed}`}
          </span>
        </div>

        <div className="mt-2 flex items-center gap-1.5">
          <label className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2 focus-within:border-blue-300 focus-within:bg-white focus-within:ring-2 focus-within:ring-blue-500/10">
            <Search className="h-3 w-3 shrink-0 text-slate-400" />
            <input
              ref={searchRef}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t.searchPlaceholder}
              className="h-full w-full min-w-0 border-0 bg-transparent text-[12px] text-slate-900 outline-none placeholder:text-slate-400"
              spellCheck={false}
              autoComplete="off"
            />
          </label>
          <div className="flex shrink-0 rounded-lg bg-slate-100 p-0.5">
            {(
              [
                ["all", t.all],
                ["round", t.round],
                ["changed", t.changed],
              ] as [FileTreeFilter, string][]
            ).map(([v, label]) => (
              <button
                key={v}
                type="button"
                onClick={() => {
                  setFilter(v);
                  setCursor(null);
                }}
                className={`whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] transition ${
                  filter === v
                    ? "bg-white font-semibold text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.08)]"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                {label}
                {v === "round" && inRootRound.length > 0 ? ` ${inRootRound.length}` : ""}
                {v === "changed" && counts.changed > 0 ? ` ${counts.changed}` : ""}
              </button>
            ))}
          </div>
          <button
            type="button"
            title={isEn ? "Collapse all" : "全部折叠"}
            onClick={handleCollapseAll}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-900"
          >
            <ChevronUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title={isEn ? "Rescan workspace" : "重新扫描"}
            onClick={() => void loadTree()}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-900"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>

        <label className="mt-2 flex cursor-pointer select-none items-center gap-1.5 text-[11px] text-slate-500">
          <input
            type="checkbox"
            checked={showIgnored}
            onChange={(e) => setShowIgnored(e.target.checked)}
            className="m-0 h-3 w-3 accent-slate-600"
          />
          <span>{t.ignored}</span>
        </label>
      </div>

      {/* Tree */}
      <div ref={treeScrollRef} className="min-h-0 flex-1 overflow-auto">
        {error ? (
          <div className="px-4 py-8 text-center text-[12px] leading-relaxed text-rose-600">
            {error}
          </div>
        ) : !normalizedRoot || (!loading && rows.length === 0 && !showExternalGroup) ? (
          <div className="px-4 py-9 text-center text-[12px] leading-relaxed text-slate-400">
            {loading ? (isEn ? "Scanning…" : "正在扫描…") : !normalizedRoot ? (
              isEn ? "No workspace folder for this chat yet." : "当前会话还没有可显示的工作目录"
            ) : (
              <>
                {t.empty}
                <br />
                <span className="text-[11px]">{t.emptyHint}</span>
              </>
            )}
          </div>
        ) : (
          <div className="py-1.5 pl-1 pr-1.5">
            {rows.map((row) => {
              const k = keyOf(row.node.path);
              const isCursor = cursor === k;
              const isDir = row.kind === "dir";
              const isOpen = isDir && (autoOpen || expanded.has(k));
              const pad = 6 + row.depth * 16;
              const fi = !isDir ? extInfo(row.node.name) : null;
              const hasNameHit = Boolean(qNorm) && row.node.name.toLowerCase().includes(qNorm);
              const nameIdx = hasNameHit ? row.node.name.toLowerCase().indexOf(qNorm) : -1;
              const nameNode =
                nameIdx >= 0 ? (
                  <>
                    {row.node.name.slice(0, nameIdx)}
                    <mark className="rounded-sm bg-amber-200 px-0.5 text-amber-900">
                      {row.node.name.slice(nameIdx, nameIdx + qNorm.length)}
                    </mark>
                    {row.node.name.slice(nameIdx + qNorm.length)}
                  </>
                ) : (
                  row.node.name
                );
              const dirChildren = isDir ? row.node.children || [] : [];
              return (
                <div
                  key={row.node.path}
                  data-cursor={isCursor ? "1" : undefined}
                  onClick={(e) => {
                    setCursor(k);
                    if (isDir) {
                      handleToggleDir(k);
                    } else if (e.detail <= 1) {
                      handleOpenFile(row.node);
                    }
                  }}
                  onDoubleClick={() => {
                    setCursor(k);
                    if (!isDir) handleOpenFile(row.node);
                  }}
                  style={{ paddingLeft: pad }}
                  className={`group relative flex h-7 cursor-pointer select-none items-center gap-1.5 rounded-md pr-2 text-[12.5px] text-slate-700 ${
                    isCursor
                      ? "bg-blue-50 shadow-[inset_2px_0_0_#3b82f6,inset_0_0_0_1px_#bfdbfe]"
                      : "hover:bg-slate-100/80"
                  } ${flashPath === k ? "bg-amber-100" : ""}`}
                >
                  {isDir ? (
                    <span className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center text-slate-400 transition-transform ${isOpen ? "rotate-90" : ""}`}>
                      <ChevronRight className="h-3 w-3" />
                    </span>
                  ) : (
                    <span className="h-3.5 w-3.5 shrink-0" />
                  )}
                  {isDir ? (
                    isOpen ? (
                      <FolderOpen className="h-4 w-4 shrink-0 text-amber-500" />
                    ) : (
                      <Folder className="h-4 w-4 shrink-0 text-amber-500" />
                    )
                  ) : (
                    <span
                      className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] text-[7px] font-bold tracking-tight text-white"
                      style={{ backgroundColor: fi?.color }}
                    >
                      {fi?.label}
                    </span>
                  )}
                  <span className="min-w-0 truncate">{nameNode}</span>
                  {isCursor && focusLine != null && (
                    <span
                      className="shrink-0 rounded border border-blue-200 bg-blue-100 px-1 text-[9.5px] font-bold leading-4 text-blue-700"
                      title={isEn ? `Referenced line ${focusLine}` : `正文引用的第 ${focusLine} 行`}
                    >
                      :{focusLine}
                    </span>
                  )}
                  {row.round && (
                    <span
                      className="ml-0.5 h-1.5 w-1.5 shrink-0 rounded-full bg-blue-500"
                      title={isEn ? "Touched this turn" : "本轮涉及"}
                    />
                  )}
                  {row.node.change === "M" && (
                    <span className="shrink-0 rounded border border-amber-200 bg-amber-100 px-1 text-[9.5px] font-bold leading-4 text-amber-700">
                      {isEn ? "M" : "改"}
                    </span>
                  )}
                  {row.node.change === "A" && (
                    <span className="shrink-0 rounded border border-emerald-200 bg-emerald-100 px-1 text-[9.5px] font-bold leading-4 text-emerald-700">
                      {isEn ? "A" : "新"}
                    </span>
                  )}
                  {row.node.change === "D" && (
                    <span className="shrink-0 rounded border border-rose-200 bg-rose-100 px-1 text-[9.5px] font-bold leading-4 text-rose-700">
                      {isEn ? "D" : "删"}
                    </span>
                  )}
                  {dirChildren.length > 0 && isDir && (
                    <span className="ml-auto shrink-0 pl-2 text-[10.5px] text-slate-400">
                      {dirChildren.length}
                    </span>
                  )}
                  {!isDir && (
                    <span className="ml-auto shrink-0 whitespace-nowrap pl-2 text-[10.5px] text-slate-400 group-hover:hidden">
                      {formatSize(row.node.size)}
                    </span>
                  )}
                  {!isDir && (
                    <span className="absolute right-1 top-1/2 hidden -translate-y-1/2 items-center gap-0.5 rounded-md bg-gradient-to-l from-slate-100 via-slate-100 to-transparent pl-3 group-hover:flex">
                      <button
                        type="button"
                        title={isEn ? "Reveal in explorer" : "在资源管理器中显示"}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleReveal(row.node.path);
                        }}
                        className="inline-flex h-5 w-5 items-center justify-center rounded text-slate-500 hover:bg-slate-200 hover:text-slate-900"
                      >
                        <FolderSearch className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        title={isEn ? "Copy path" : "复制路径"}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleCopyPath(row.node.path);
                        }}
                        className="inline-flex h-5 w-5 items-center justify-center rounded text-slate-500 hover:bg-slate-200 hover:text-slate-900"
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                    </span>
                  )}
                </div>
              );
            })}

            {showExternalGroup && (
              <>
                <div className="mx-2 mb-1 mt-2.5 flex items-center gap-1.5 text-[10.5px] text-slate-400">
                  <span>
                    {t.external} · {externalRound.length}
                  </span>
                  <span className="h-px flex-1 bg-slate-200" />
                </div>
                {externalRound.map((f) => {
                  const fi = extInfo(f.label || baseName(f.path));
                  const k = keyOf(f.path);
                  const isCursor = cursor === k;
                  return (
                    <div
                      key={f.path}
                      data-cursor={isCursor ? "1" : undefined}
                      onClick={() => {
                        setCursor(k);
                        onOpenArtifact(f.path, f.label || baseName(f.path));
                      }}
                      style={{ paddingLeft: 8 }}
                      className={`group relative flex h-7 cursor-pointer select-none items-center gap-1.5 rounded-md pr-2 text-[12.5px] text-slate-700 ${
                        isCursor ? "bg-blue-50" : "hover:bg-slate-100/80"
                      }`}
                    >
                      <span className="h-3.5 w-3.5 shrink-0" />
                      <span
                        className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] text-[7px] font-bold text-white"
                        style={{ backgroundColor: fi.color }}
                      >
                        {fi.label}
                      </span>
                      <span className="min-w-0 truncate">{f.label || baseName(f.path)}</span>
                      <span className="ml-0.5 h-1.5 w-1.5 shrink-0 rounded-full bg-blue-500" />
                      <span className="ml-auto min-w-0 max-w-[45%] truncate pl-2 text-[10.5px] text-slate-400">
                        {norm(f.path).split("/").slice(0, -1).slice(-2).join("/")}
                      </span>
                    </div>
                  );
                })}
              </>
            )}
          </div>
        )}
      </div>

      {/* Peek card: inline file reference (chip click) → file path + highlighted target line */}
      {focusPath && (() => {
        const peekName = baseName(focusPath);
        const peekMeta = extInfo(peekName);
        return (
          <div
            data-fileref-peek="1"
            className="flex-shrink-0 border-t border-slate-200 bg-slate-50/80 px-3 pb-2 pt-2"
          >
            <div className="flex items-center gap-1.5">
              <span
                className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] text-[7px] font-bold tracking-tight text-white"
                style={{ backgroundColor: peekMeta.color }}
              >
                {peekMeta.label}
              </span>
              <div className="min-w-0 flex-1">
                <div
                  className="truncate font-mono text-[11.5px] font-semibold text-slate-900"
                  title={focusPath}
                >
                  {peekName}
                  {focusLine != null ? `:${focusLine}` : ""}
                </div>
                <div className="truncate text-[10px] text-slate-400" title={focusPath}>
                  {focusPath}
                </div>
              </div>
              <button
                type="button"
                title={isEn ? "Open the full file in a right-pane tab" : "在标签页中打开完整文件"}
                onClick={() => onOpenArtifact(focusPath, peekName)}
                className="shrink-0 rounded-md border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[10.5px] font-medium text-blue-700 transition hover:bg-blue-100"
              >
                {isEn ? "Open" : "打开"}
              </button>
              <button
                type="button"
                data-fileref-clear="1"
                title={isEn ? "Clear focus (Esc)" : "取消定位（Esc）"}
                onClick={handleClearFocus}
                className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-slate-500 transition hover:bg-slate-200 hover:text-slate-900"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
            <div className="mt-1.5 max-h-[150px] overflow-auto rounded-lg border border-slate-200 bg-white">
              {peekState?.loading ? (
                <div className="px-2 py-3 text-center text-[11px] text-slate-400">
                  {isEn ? "Reading…" : "读取中…"}
                </div>
              ) : peekState?.error ? (
                <div className="px-2 py-3 text-center text-[11px] text-rose-500">{peekState.error}</div>
              ) : peekWindow ? (
                <div className="py-1 font-mono text-[11px] leading-[1.55]">
                  {peekWindow.start > 1 && (
                    <div className="px-2 text-[10px] text-slate-400">… 前 {peekWindow.start - 1} 行</div>
                  )}
                  {peekWindow.rows.map(([ln, codeText]) => {
                    const isHit = peekWindow.hit === ln;
                    return (
                      <div
                        key={ln}
                        ref={isHit ? peekHitRef : undefined}
                        className={`flex whitespace-pre px-2 ${
                          isHit ? "bg-amber-100 text-amber-950" : "text-slate-700"
                        }`}
                      >
                        <span
                          className={`w-9 shrink-0 select-none pr-2 text-right ${
                            isHit ? "font-bold text-amber-700" : "text-slate-400"
                          }`}
                        >
                          {ln}
                        </span>
                        <span className="min-w-0 flex-1 overflow-hidden text-ellipsis">
                          {codeText || " "}
                        </span>
                      </div>
                    );
                  })}
                  {peekWindow.end < peekWindow.total && (
                    <div className="px-2 text-[10px] text-slate-400">
                      … 后 {peekWindow.total - peekWindow.end} 行
                    </div>
                  )}
                </div>
              ) : (
                <div className="px-2 py-3 text-center text-[11px] text-slate-400">
                  {isEn ? "No preview" : "暂无预览"}
                </div>
              )}
            </div>
            <div className="mt-1 truncate text-[10px] text-slate-400">
              {focusLine != null
                ? isEn
                  ? `Line ${focusLine} highlighted · ✕ or Esc to clear`
                  : `已定位到第 ${focusLine} 行 · 该行黄色高亮 · 点 ✕ 或 Esc 取消`
                : isEn
                  ? "No line specified · opens at top · ✕ or Esc to clear"
                  : "未指定行号 · 打开文件头部 · 点 ✕ 或 Esc 取消"}
            </div>
          </div>
        );
      })()}

      <div className="flex flex-shrink-0 items-center gap-2 border-t border-slate-100 px-3 py-1.5 text-[10.5px] text-slate-400">
        <span>{t.footKeys}</span>
        {totalFiles > 0 && <span className="ml-auto whitespace-nowrap">{t.footHover}</span>}
      </div>
    </div>
  );
}
