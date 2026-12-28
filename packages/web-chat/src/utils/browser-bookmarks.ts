import { stripTrackingParams } from "./browser-tabs";

export const BROWSER_BOOKMARKS_STORAGE_KEY = "tedcub.builtinBrowser.bookmarks.v1";
export const BROWSER_BOOKMARK_FOLDERS_STORAGE_KEY = "tedcub.builtinBrowser.bookmarkFolders.v1";
const LEGACY_BOOKMARKS_BAR_MIGRATION_KEY = "tedcub.builtinBrowser.removeBookmarksBarFolder.v1";
const LEGACY_BOOKMARKS_BAR_FOLDER = "收藏栏";
export const MAX_BROWSER_BOOKMARKS = 1000;
export const DEFAULT_BOOKMARK_FOLDER = "默认收藏";

export interface BrowserBookmarkRecord {
  id: string;
  url: string;
  title: string;
  folder: string;
  tags: string[];
  note?: string;
  createdAt: number;
  updatedAt: number;
}

let bmCounter = 0;

function nextBookmarkId(): string {
  bmCounter += 1;
  return `bm-${Date.now().toString(36)}-${bmCounter.toString(36)}`;
}

export function cleanBookmarkTags(raw: string | string[] | undefined): string[] {
  const arr = Array.isArray(raw)
    ? raw
    : typeof raw === "string"
      ? raw.split(/[\s,;，；#]+/)
      : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of arr) {
    const clean = String(t || "").trim();
    if (!clean || seen.has(clean.toLowerCase())) continue;
    seen.add(clean.toLowerCase());
    out.push(clean);
  }
  return out.slice(0, 20);
}

export function normalizeBookmarkUrl(rawUrl: string): string {
  return stripTrackingParams((rawUrl || "").trim());
}

export function loadBrowserBookmarks(): BrowserBookmarkRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(BROWSER_BOOKMARKS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const migrated =
      typeof window !== "undefined" &&
      !window.localStorage.getItem(LEGACY_BOOKMARKS_BAR_MIGRATION_KEY);
    const cleaned = parsed
      .filter(
        (item): item is BrowserBookmarkRecord =>
          Boolean(item) && typeof item.url === "string" && item.url.trim().length > 0,
      )
      .slice(0, MAX_BROWSER_BOOKMARKS)
      .map((item) =>
        migrated && (item.folder || "").trim() === LEGACY_BOOKMARKS_BAR_FOLDER
          ? { ...item, folder: DEFAULT_BOOKMARK_FOLDER }
          : item,
      );
    return cleaned;
  } catch {
    return [];
  }
}

export function saveBrowserBookmarks(list: BrowserBookmarkRecord[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      BROWSER_BOOKMARKS_STORAGE_KEY,
      JSON.stringify(list.slice(0, MAX_BROWSER_BOOKMARKS)),
    );
  } catch {
    // ignore storage quota errors
  }
}

export function isUrlBookmarked(list: BrowserBookmarkRecord[], rawUrl: string): boolean {
  const norm = normalizeBookmarkUrl(rawUrl);
  if (!norm) return false;
  return list.some((b) => normalizeBookmarkUrl(b.url) === norm);
}

export function toggleBrowserBookmark(
  list: BrowserBookmarkRecord[],
  rawUrl: string,
  title?: string,
  folder = DEFAULT_BOOKMARK_FOLDER,
  now = Date.now(),
): { list: BrowserBookmarkRecord[]; added: boolean } {
  const url = normalizeBookmarkUrl(rawUrl);
  if (!url || !/^https?:\/\//i.test(url)) return { list, added: false };
  const idx = list.findIndex((b) => normalizeBookmarkUrl(b.url) === url);
  if (idx >= 0) {
    return {
      list: [...list.slice(0, idx), ...list.slice(idx + 1)],
      added: false,
    };
  }
  const entry: BrowserBookmarkRecord = {
    id: nextBookmarkId(),
    url,
    title: (title || "").trim() || url,
    folder: (folder || "").trim() || DEFAULT_BOOKMARK_FOLDER,
    tags: [],
    note: "",
    createdAt: now,
    updatedAt: now,
  };
  return {
    list: [entry, ...list].slice(0, MAX_BROWSER_BOOKMARKS),
    added: true,
  };
}

export function updateBrowserBookmarkMeta(
  list: BrowserBookmarkRecord[],
  id: string,
  patch: {
    title?: string;
    folder?: string;
    tags?: string | string[];
    note?: string;
  },
  now = Date.now(),
): BrowserBookmarkRecord[] {
  return list.map((b) => {
    if (b.id !== id) return b;
    return {
      ...b,
      title: patch.title !== undefined ? patch.title.trim() || b.url : b.title,
      folder:
        patch.folder !== undefined
          ? patch.folder.trim() || DEFAULT_BOOKMARK_FOLDER
          : b.folder,
      tags: patch.tags !== undefined ? cleanBookmarkTags(patch.tags) : b.tags,
      note: patch.note !== undefined ? patch.note.trim() : b.note,
      updatedAt: now,
    };
  });
}

export function removeBrowserBookmark(
  list: BrowserBookmarkRecord[],
  id: string,
): BrowserBookmarkRecord[] {
  return list.filter((b) => b.id !== id);
}

export function normalizeBookmarkFolderPath(raw: string): string {
  const parts = String(raw || "")
    .split(/[\\/]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts.join("/") : DEFAULT_BOOKMARK_FOLDER;
}

export function expandFolderAncestors(folderPath: string): string[] {
  const norm = normalizeBookmarkFolderPath(folderPath);
  const parts = norm.split("/");
  const out: string[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    out.push(parts.slice(0, i + 1).join("/"));
  }
  return out;
}

export function listBookmarkFolders(
  list: BrowserBookmarkRecord[],
  extraFolders: string[] = [],
): string[] {
  const set = new Set<string>();
  for (const f of extraFolders) {
    const clean = (f || "").trim();
    if (!clean) continue;
    for (const anc of expandFolderAncestors(clean)) {
      set.add(anc);
    }
  }
  for (const b of list) {
    const f = (b.folder || "").trim();
    if (!f) continue;
    for (const anc of expandFolderAncestors(f)) {
      set.add(anc);
    }
  }
  if (!set.has(DEFAULT_BOOKMARK_FOLDER)) {
    return [DEFAULT_BOOKMARK_FOLDER, ...Array.from(set)];
  }
  return Array.from(set);
}

export function loadBookmarkFolders(): string[] {
  const base = [DEFAULT_BOOKMARK_FOLDER];
  if (typeof window === "undefined") return base;
  try {
    const raw = window.localStorage.getItem(BROWSER_BOOKMARK_FOLDERS_STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return base;
    const needsCleanup = !window.localStorage.getItem(LEGACY_BOOKMARKS_BAR_MIGRATION_KEY);
    const set = new Set<string>(base);
    for (const item of parsed) {
      if (typeof item === "string" && item.trim()) {
        const clean = item.trim();
        if (needsCleanup && clean === LEGACY_BOOKMARKS_BAR_FOLDER) continue;
        for (const anc of expandFolderAncestors(clean)) {
          set.add(anc);
        }
      }
    }
    const result = Array.from(set);
    if (needsCleanup) {
      window.localStorage.setItem(LEGACY_BOOKMARKS_BAR_MIGRATION_KEY, "1");
      window.localStorage.setItem(BROWSER_BOOKMARK_FOLDERS_STORAGE_KEY, JSON.stringify(result));
    }
    return result;
  } catch {
    return base;
  }
}

export function saveBookmarkFolders(folders: string[]): void {
  if (typeof window === "undefined") return;
  try {
    const set = new Set<string>();
    for (const f of folders) {
      const clean = (f || "").trim();
      if (!clean) continue;
      for (const anc of expandFolderAncestors(clean)) {
        set.add(anc);
      }
    }
    const listOut = set.has(DEFAULT_BOOKMARK_FOLDER)
      ? Array.from(set)
      : [DEFAULT_BOOKMARK_FOLDER, ...Array.from(set)];
    window.localStorage.setItem(
      BROWSER_BOOKMARK_FOLDERS_STORAGE_KEY,
      JSON.stringify(listOut),
    );
  } catch {
    // ignore storage quota errors
  }
}

export function createBookmarkFolder(
  folders: string[],
  rawName: string,
  parentFolder?: string,
): { folders: string[]; created: string; ok: boolean } {
  const leaf = String(rawName || "")
    .replace(/[\\/]+/g, " ")
    .trim()
    .slice(0, 48);
  if (!leaf) return { folders, created: "", ok: false };
  const parent = (parentFolder || "").trim();
  const combined = parent ? `${normalizeBookmarkFolderPath(parent)}/${leaf}` : leaf;
  const target = combined.slice(0, 120);
  const exists = folders.find((f) => f.toLowerCase() === target.toLowerCase());
  if (exists) return { folders, created: exists, ok: true };
  const set = new Set(folders);
  for (const anc of expandFolderAncestors(target)) {
    set.add(anc);
  }
  return { folders: Array.from(set), created: target, ok: true };
}

export function deleteBookmarkFolder(
  list: BrowserBookmarkRecord[],
  folders: string[],
  folderName: string,
): { list: BrowserBookmarkRecord[]; folders: string[] } {
  const target = (folderName || "").trim();
  if (!target || target === DEFAULT_BOOKMARK_FOLDER) {
    return { list, folders };
  }
  const normalizedTarget = normalizeBookmarkFolderPath(target);
  const lastSlash = normalizedTarget.lastIndexOf("/");
  const fallbackFolder = lastSlash > 0 ? normalizedTarget.slice(0, lastSlash) : DEFAULT_BOOKMARK_FOLDER;
  const isTargetOrDescendant = (rawFolder: string): boolean => {
    const norm = normalizeBookmarkFolderPath(rawFolder);
    return norm === normalizedTarget || norm.startsWith(`${normalizedTarget}/`);
  };
  return {
    list: list.map((b) =>
      isTargetOrDescendant(b.folder || DEFAULT_BOOKMARK_FOLDER)
        ? { ...b, folder: fallbackFolder }
        : b,
    ),
    folders: folders.filter((f) => !isTargetOrDescendant(f)),
  };
}

/** Move a bookmark to another folder and/or reorder it before/after a target bookmark. */
export function moveBookmarkItem(
  list: BrowserBookmarkRecord[],
  dragId: string,
  target: { targetId?: string; position?: "before" | "after"; folderPath?: string },
  now = Date.now(),
): BrowserBookmarkRecord[] {
  const fromIdx = list.findIndex((b) => b.id === dragId);
  if (fromIdx < 0) return list;
  const dragged = list[fromIdx];

  if (target.targetId) {
    if (target.targetId === dragId) return list;
    const targetItem = list.find((b) => b.id === target.targetId);
    if (!targetItem) return list;
    const nextFolder = normalizeBookmarkFolderPath(targetItem.folder || DEFAULT_BOOKMARK_FOLDER);
    const updatedDragged: BrowserBookmarkRecord =
      dragged.folder === nextFolder ? dragged : { ...dragged, folder: nextFolder, updatedAt: now };
    const without = [...list.slice(0, fromIdx), ...list.slice(fromIdx + 1)];
    const targetIdx = without.findIndex((b) => b.id === target.targetId);
    if (targetIdx < 0) return list;
    const insertIdx = target.position === "after" ? targetIdx + 1 : targetIdx;
    const next = [...without];
    next.splice(insertIdx, 0, updatedDragged);
    return next;
  }

  if (target.folderPath !== undefined) {
    const nextFolder = normalizeBookmarkFolderPath(target.folderPath);
    if (normalizeBookmarkFolderPath(dragged.folder || DEFAULT_BOOKMARK_FOLDER) === nextFolder) {
      return list;
    }
    return list.map((b) =>
      b.id === dragId ? { ...b, folder: nextFolder, updatedAt: now } : b,
    );
  }

  return list;
}

/**
 * Move/reorder a folder (and all its descendant subfolders/bookmarks) relative to another folder:
 * - placement "before" | "after": move to the same parent level right before/after targetPath
 * - placement "inside": nest inside targetPath as a child subfolder
 */
export function moveBookmarkFolder(
  list: BrowserBookmarkRecord[],
  folders: string[],
  dragPath: string,
  targetPath: string,
  placement: "before" | "after" | "inside",
): { list: BrowserBookmarkRecord[]; folders: string[]; movedPath: string | null } {
  const normDrag = normalizeBookmarkFolderPath(dragPath);
  const normTarget = normalizeBookmarkFolderPath(targetPath);
  if (!normDrag || !normTarget || normDrag === normTarget) {
    return { list, folders, movedPath: null };
  }
  // Never move a folder inside itself or its own descendant
  if (normTarget.startsWith(`${normDrag}/`)) {
    return { list, folders, movedPath: null };
  }
  // Default root folder cannot be nested inside another folder
  if (
    normDrag === DEFAULT_BOOKMARK_FOLDER &&
    (placement === "inside" || normTarget.includes("/"))
  ) {
    return { list, folders, movedPath: null };
  }

  const allFolders = listBookmarkFolders(list, folders);
  const dragParts = normDrag.split("/");
  const leaf = dragParts[dragParts.length - 1];

  const targetParts = normTarget.split("/");
  const newParent =
    placement === "inside" ? normTarget : targetParts.slice(0, -1).join("/");
  const newDragPath = newParent ? `${newParent}/${leaf}` : leaf;

  const isDragOrDesc = (p: string): boolean => {
    const n = normalizeBookmarkFolderPath(p);
    return n === normDrag || n.startsWith(`${normDrag}/`);
  };
  const rewritePath = (p: string): string => {
    const n = normalizeBookmarkFolderPath(p);
    if (n === normDrag) return newDragPath;
    if (n.startsWith(`${normDrag}/`)) {
      return `${newDragPath}${n.slice(normDrag.length)}`;
    }
    return n;
  };

  const movedBlockRaw = allFolders.filter(isDragOrDesc).map(rewritePath);
  const movedSet = new Set(movedBlockRaw);
  const remaining = allFolders.filter((f) => !isDragOrDesc(f) && !movedSet.has(f));

  const nextFolders: string[] = [];
  let inserted = false;
  for (let i = 0; i < remaining.length; i += 1) {
    const f = remaining[i];
    if (!inserted && placement === "before" && f === normTarget) {
      nextFolders.push(...movedBlockRaw);
      inserted = true;
    }
    nextFolders.push(f);
    if (!inserted && (placement === "after" || placement === "inside")) {
      const next = remaining[i + 1];
      const nextIsTargetDesc =
        typeof next === "string" && next.startsWith(`${normTarget}/`);
      if ((f === normTarget || f.startsWith(`${normTarget}/`)) && !nextIsTargetDesc) {
        nextFolders.push(...movedBlockRaw);
        inserted = true;
      }
    }
  }
  if (!inserted) {
    nextFolders.push(...movedBlockRaw);
  }

  const nextList =
    newDragPath === normDrag
      ? list
      : list.map((b) =>
          isDragOrDesc(b.folder || DEFAULT_BOOKMARK_FOLDER)
            ? { ...b, folder: rewritePath(b.folder || DEFAULT_BOOKMARK_FOLDER) }
            : b,
        );

  return {
    list: nextList,
    folders: listBookmarkFolders(nextList, nextFolders),
    movedPath: newDragPath,
  };
}

export interface BookmarkFolderTreeNode {
  path: string;
  name: string;
  parentPath: string;
  depth: number;
  directItems: BrowserBookmarkRecord[];
  totalCount: number;
  children: BookmarkFolderTreeNode[];
}

export function buildBookmarkFolderTree(
  folders: string[],
  bookmarks: BrowserBookmarkRecord[],
  query = "",
): BookmarkFolderTreeNode[] {
  const allFolders = listBookmarkFolders(bookmarks, folders);
  const directMap = new Map<string, BrowserBookmarkRecord[]>();
  for (const f of allFolders) {
    directMap.set(f, []);
  }
  for (const b of bookmarks) {
    const folderPath = normalizeBookmarkFolderPath(b.folder || DEFAULT_BOOKMARK_FOLDER);
    if (!directMap.has(folderPath)) directMap.set(folderPath, []);
    directMap.get(folderPath)!.push(b);
  }

  const nodeMap = new Map<string, BookmarkFolderTreeNode>();
  const ensureNode = (folderPath: string): BookmarkFolderTreeNode => {
    const existing = nodeMap.get(folderPath);
    if (existing) return existing;
    const parts = folderPath.split("/");
    const depth = parts.length - 1;
    const name = parts[parts.length - 1] || folderPath;
    const parentPath = parts.slice(0, -1).join("/");
    const node: BookmarkFolderTreeNode = {
      path: folderPath,
      name,
      parentPath,
      depth,
      directItems: directMap.get(folderPath) ?? [],
      totalCount: 0,
      children: [],
    };
    nodeMap.set(folderPath, node);
    if (parentPath) {
      const parent = ensureNode(parentPath);
      parent.children.push(node);
    }
    return node;
  };

  for (const f of allFolders) {
    ensureNode(f);
  }

  const q = query.trim().toLowerCase();
  const matchesItem = (b: BrowserBookmarkRecord): boolean => {
    if (!q) return true;
    return (
      b.url.toLowerCase().includes(q) ||
      (b.title || "").toLowerCase().includes(q) ||
      (b.note || "").toLowerCase().includes(q) ||
      b.tags.some((t) => t.toLowerCase().includes(q))
    );
  };

  const pruneAndCount = (node: BookmarkFolderTreeNode): BookmarkFolderTreeNode | null => {
    const folderMatches = !q || node.path.toLowerCase().includes(q);
    const filteredDirect = folderMatches ? node.directItems : node.directItems.filter(matchesItem);
    const filteredChildren = node.children
      .map(pruneAndCount)
      .filter((c): c is BookmarkFolderTreeNode => c !== null);

    if (q && !folderMatches && filteredDirect.length === 0 && filteredChildren.length === 0) {
      return null;
    }
    const childTotal = filteredChildren.reduce((acc, c) => acc + c.totalCount, 0);
    return {
      ...node,
      directItems: filteredDirect,
      children: filteredChildren,
      totalCount: filteredDirect.length + childTotal,
    };
  };

  const roots = Array.from(nodeMap.values()).filter((n) => n.depth === 0);
  return roots
    .map(pruneAndCount)
    .filter((n): n is BookmarkFolderTreeNode => n !== null);
}

export function findBookmarkByUrl(
  list: BrowserBookmarkRecord[],
  rawUrl: string,
): BrowserBookmarkRecord | null {
  const norm = normalizeBookmarkUrl(rawUrl);
  if (!norm) return null;
  return list.find((b) => normalizeBookmarkUrl(b.url) === norm) ?? null;
}

export function upsertBrowserBookmark(
  list: BrowserBookmarkRecord[],
  payload: { id?: string; url: string; title?: string; folder?: string },
  now = Date.now(),
): { list: BrowserBookmarkRecord[]; record: BrowserBookmarkRecord | null; created: boolean } {
  const norm = normalizeBookmarkUrl(payload.url);
  if (!norm || !/^https?:\/\//i.test(norm)) {
    return { list, record: null, created: false };
  }
  const folder = (payload.folder || "").trim() || DEFAULT_BOOKMARK_FOLDER;
  const title = (payload.title || "").trim() || norm;
  const existingIdx = payload.id
    ? list.findIndex((b) => b.id === payload.id)
    : list.findIndex((b) => normalizeBookmarkUrl(b.url) === norm);

  if (existingIdx >= 0) {
    const existing = list[existingIdx];
    const updated: BrowserBookmarkRecord = {
      ...existing,
      url: norm,
      title,
      folder,
      updatedAt: now,
    };
    const next = [...list];
    next[existingIdx] = updated;
    return { list: next, record: updated, created: false };
  }

  const createdRecord: BrowserBookmarkRecord = {
    id: nextBookmarkId(),
    url: norm,
    title,
    folder,
    tags: [],
    note: "",
    createdAt: now,
    updatedAt: now,
  };
  return {
    list: [createdRecord, ...list].slice(0, MAX_BROWSER_BOOKMARKS),
    record: createdRecord,
    created: true,
  };
}

export function reorderBrowserBookmarks(
  list: BrowserBookmarkRecord[],
  fromId: string,
  toId: string,
): BrowserBookmarkRecord[] {
  if (!fromId || !toId || fromId === toId) return list;
  const fromIdx = list.findIndex((b) => b.id === fromId);
  const toIdx = list.findIndex((b) => b.id === toId);
  if (fromIdx < 0 || toIdx < 0) return list;
  const next = [...list];
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
}

export function filterBrowserBookmarks(
  list: BrowserBookmarkRecord[],
  opts: { query?: string; folder?: string; tag?: string },
): BrowserBookmarkRecord[] {
  const q = (opts.query || "").trim().toLowerCase();
  const folder = (opts.folder || "").trim();
  const tag = (opts.tag || "").trim().toLowerCase();
  return list.filter((b) => {
    if (folder && (b.folder || DEFAULT_BOOKMARK_FOLDER) !== folder) return false;
    if (tag && !b.tags.some((t) => t.toLowerCase() === tag)) return false;
    if (!q) return true;
    return (
      b.url.toLowerCase().includes(q) ||
      (b.title || "").toLowerCase().includes(q) ||
      (b.note || "").toLowerCase().includes(q) ||
      b.tags.some((t) => t.toLowerCase().includes(q))
    );
  });
}

export function bookmarksToMarkdown(list: BrowserBookmarkRecord[]): string {
  const byFolder = new Map<string, BrowserBookmarkRecord[]>();
  for (const b of list) {
    const f = b.folder || DEFAULT_BOOKMARK_FOLDER;
    const arr = byFolder.get(f) ?? [];
    arr.push(b);
    byFolder.set(f, arr);
  }
  const lines: string[] = ["# 内置浏览器收藏夹", ""];
  for (const [folder, items] of byFolder.entries()) {
    lines.push(`## ${folder} (${items.length})`);
    for (const b of items) {
      const tagsStr = b.tags.length > 0 ? ` ${b.tags.map((t) => `#${t}`).join(" ")}` : "";
      lines.push(`- [${b.title || b.url}](${b.url})${tagsStr}`);
      if (b.note) lines.push(`  - 备注：${b.note}`);
    }
    lines.push("");
  }
  return lines.join("\n").trim() + "\n";
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function bookmarksToHtml(list: BrowserBookmarkRecord[]): string {
  const byFolder = new Map<string, BrowserBookmarkRecord[]>();
  for (const b of list) {
    const folder = (b.folder || DEFAULT_BOOKMARK_FOLDER).trim() || DEFAULT_BOOKMARK_FOLDER;
    const arr = byFolder.get(folder) ?? [];
    arr.push(b);
    byFolder.set(folder, arr);
  }
  const sections: string[] = [];
  for (const [folder, items] of byFolder.entries()) {
    const links = items
      .map((b) => {
        const ts = Math.floor((b.createdAt || Date.now()) / 1000);
        return `        <DT><A HREF="${escapeHtml(b.url)}" ADD_DATE="${ts}">${escapeHtml(b.title || b.url)}</A>`;
      })
      .join("\n");
    sections.push(
      `    <DT><H3>${escapeHtml(folder)}</H3>\n    <DL><p>\n${links}\n    </DL><p>`,
    );
  }
  return `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Tedcub Bookmarks</TITLE>\n<H1>Tedcub Bookmarks</H1>\n<DL><p>\n${sections.join("\n")}\n</DL><p>\n`;
}

function unescapeHtmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

/** Parse standard Chrome / Edge / Firefox Netscape HTML bookmark exports. */
export function parseBookmarksHtml(html: string): Array<{ url: string; title: string; folder?: string }> {
  const out: Array<{ url: string; title: string; folder?: string }> = [];
  if (!html) return out;
  const folderStack: string[] = [];
  const tokenRe = /<H3[^>]*>([\s\S]*?)<\/H3>|<\/DL>|<A\b[^>]*\bHREF=["']([^"']+)["'][^>]*>([\s\S]*?)<\/A>/gi;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(html)) !== null) {
    if (m[1] !== undefined) {
      const folderName = unescapeHtmlEntities(m[1].replace(/<[^>]+>/g, "").trim());
      if (folderName) folderStack.push(folderName);
    } else if (m[0].toLowerCase().startsWith("</dl")) {
      folderStack.pop();
    } else if (m[2] !== undefined) {
      const url = m[2].trim();
      if (!/^https?:\/\//i.test(url)) continue;
      const title = unescapeHtmlEntities((m[3] || "").replace(/<[^>]+>/g, "").trim()) || url;
      out.push({
        url,
        title,
        folder: folderStack[folderStack.length - 1] || DEFAULT_BOOKMARK_FOLDER,
      });
    }
  }
  return out;
}

export function importBrowserBookmarks(
  existing: BrowserBookmarkRecord[],
  incoming: Array<{ url: string; title?: string; folder?: string }>,
  now = Date.now(),
): { list: BrowserBookmarkRecord[]; added: number; skipped: number } {
  const seen = new Set(existing.map((b) => normalizeBookmarkUrl(b.url)));
  const toAdd: BrowserBookmarkRecord[] = [];
  let skipped = 0;
  for (const item of incoming) {
    const norm = normalizeBookmarkUrl(item.url);
    if (!norm || !/^https?:\/\//i.test(norm)) continue;
    if (seen.has(norm)) {
      skipped += 1;
      continue;
    }
    seen.add(norm);
    toAdd.push({
      id: nextBookmarkId(),
      url: norm,
      title: (item.title || "").trim() || norm,
      folder: (item.folder || "").trim() || DEFAULT_BOOKMARK_FOLDER,
      tags: [],
      note: "",
      createdAt: now,
      updatedAt: now,
    });
  }
  return {
    list: [...toAdd, ...existing].slice(0, MAX_BROWSER_BOOKMARKS),
    added: toAdd.length,
    skipped,
  };
}
