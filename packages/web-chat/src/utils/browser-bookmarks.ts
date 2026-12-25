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

export function listBookmarkFolders(
  list: BrowserBookmarkRecord[],
  extraFolders: string[] = [],
): string[] {
  const set = new Set<string>([DEFAULT_BOOKMARK_FOLDER]);
  for (const f of extraFolders) {
    const clean = (f || "").trim();
    if (clean) set.add(clean);
  }
  for (const b of list) {
    const f = (b.folder || "").trim();
    if (f) set.add(f);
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
        set.add(clean);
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
    const set = new Set<string>([DEFAULT_BOOKMARK_FOLDER]);
    for (const f of folders) {
      const clean = (f || "").trim();
      if (clean) set.add(clean);
    }
    window.localStorage.setItem(
      BROWSER_BOOKMARK_FOLDERS_STORAGE_KEY,
      JSON.stringify(Array.from(set)),
    );
  } catch {
    // ignore storage quota errors
  }
}

export function createBookmarkFolder(
  folders: string[],
  rawName: string,
): { folders: string[]; created: string; ok: boolean } {
  const name = (rawName || "").trim().slice(0, 48);
  if (!name) return { folders, created: "", ok: false };
  const exists = folders.find((f) => f.toLowerCase() === name.toLowerCase());
  if (exists) return { folders, created: exists, ok: true };
  return { folders: [...folders, name], created: name, ok: true };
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
  return {
    list: list.map((b) =>
      (b.folder || DEFAULT_BOOKMARK_FOLDER) === target
        ? { ...b, folder: DEFAULT_BOOKMARK_FOLDER }
        : b,
    ),
    folders: folders.filter((f) => f !== target),
  };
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
  const items = list
    .map((b) => {
      const ts = Math.floor((b.createdAt || Date.now()) / 1000);
      return `    <DT><A HREF="${escapeHtml(b.url)}" ADD_DATE="${ts}">${escapeHtml(b.title || b.url)}</A>`;
    })
    .join("\n");
  return `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Tedcub Bookmarks</TITLE>\n<H1>Tedcub Bookmarks</H1>\n<DL><p>\n${items}\n</DL><p>\n`;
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
