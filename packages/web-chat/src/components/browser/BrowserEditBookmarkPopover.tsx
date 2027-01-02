import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  Globe,
  Search,
  Star,
  X,
} from "lucide-react";
import {
  DEFAULT_BOOKMARK_FOLDER,
  buildBookmarkFolderTree,
  expandFolderAncestors,
  normalizeBookmarkFolderPath,
  normalizeBookmarkUrl,
  type BookmarkFolderTreeNode,
  type BrowserBookmarkRecord,
} from "../../utils/browser-bookmarks";

export interface BrowserEditBookmarkPopoverProps {
  open: boolean;
  isEn: boolean;
  incognito: boolean;
  bookmark: BrowserBookmarkRecord | null;
  draftUrl: string;
  draftTitle: string;
  bookmarks: BrowserBookmarkRecord[];
  folders: string[];
  onCreateFolder: (name: string, parentFolder?: string) => string | null;
  onSave: (payload: { id?: string; title: string; url: string; folder: string }) => void;
  onRemove: (id: string) => void;
  onOpenBookmarkUrl?: (url: string, background?: boolean) => void;
  onHoldOpenChange?: (hold: boolean) => void;
  onClose: () => void;
}

export function BrowserEditBookmarkPopover({
  open,
  isEn,
  incognito,
  bookmark,
  draftUrl,
  draftTitle,
  bookmarks,
  folders,
  onCreateFolder,
  onSave,
  onRemove,
  onOpenBookmarkUrl,
  onHoldOpenChange,
  onClose,
}: BrowserEditBookmarkPopoverProps) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [search, setSearch] = useState("");
  const [selectedFolder, setSelectedFolder] = useState(DEFAULT_BOOKMARK_FOLDER);
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [creatingInParent, setCreatingInParent] = useState<string | null>(null);
  const [newFolderName, setNewFolderName] = useState("");
  const activeBookmarkRowRef = useRef<HTMLButtonElement | null>(null);
  const newSubfolderRowRef = useRef<HTMLDivElement | null>(null);

  const normalizedDraftUrl = useMemo(() => normalizeBookmarkUrl(url || draftUrl), [url, draftUrl]);

  const matchedBookmark = useMemo(() => {
    if (bookmark) return bookmark;
    if (!normalizedDraftUrl) return null;
    return bookmarks.find((b) => normalizeBookmarkUrl(b.url) === normalizedDraftUrl) ?? null;
  }, [bookmark, bookmarks, normalizedDraftUrl]);

  useEffect(() => {
    onHoldOpenChange?.(open && (creatingFolder || creatingInParent !== null));
  }, [open, creatingFolder, creatingInParent, onHoldOpenChange]);

  useEffect(() => {
    if (!open) return;
    const targetFolder = normalizeBookmarkFolderPath(
      bookmark?.folder || DEFAULT_BOOKMARK_FOLDER,
    );
    setName(bookmark?.title || draftTitle || draftUrl);
    setUrl(bookmark?.url || draftUrl);
    setSelectedFolder(targetFolder);
    setSearch("");
    setCreatingFolder(false);
    setCreatingInParent(null);
    setNewFolderName("");
    const expanded: Record<string, boolean> = {};
    for (const anc of expandFolderAncestors(targetFolder)) {
      expanded[anc] = true;
    }
    setExpandedFolders(expanded);
  }, [open, bookmark, draftTitle, draftUrl]);

  useEffect(() => {
    if (!open || !matchedBookmark) return;
    const raf = window.requestAnimationFrame(() => {
      activeBookmarkRowRef.current?.scrollIntoView({
        block: "center",
        behavior: "auto",
      });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open, matchedBookmark?.id, matchedBookmark?.folder]);

  useEffect(() => {
    if (!open || !creatingInParent) return;
    const raf = window.requestAnimationFrame(() => {
      newSubfolderRowRef.current?.scrollIntoView({
        block: "nearest",
        behavior: "smooth",
      });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open, creatingInParent]);

  const folderTree = useMemo(
    () => buildBookmarkFolderTree(folders, bookmarks, search),
    [folders, bookmarks, search],
  );

  if (!open) return null;

  const confirmNewFolder = (parentFolder?: string) => {
    const created = onCreateFolder(newFolderName, parentFolder);
    if (created) {
      setSelectedFolder(created);
      setExpandedFolders((prev) => {
        const next = { ...prev };
        for (const anc of expandFolderAncestors(created)) {
          next[anc] = true;
        }
        return next;
      });
    }
    setCreatingFolder(false);
    setCreatingInParent(null);
    setNewFolderName("");
  };

  const renderFolderNode = (node: BookmarkFolderTreeNode): React.ReactNode => {
    const isSelected = selectedFolder === node.path;
    const isExpanded = Boolean(search.trim()) || Boolean(expandedFolders[node.path]);
    const isCreatingChildHere = creatingInParent === node.path;

    return (
      <div key={node.path}>
        <div
          className={`group flex items-center gap-1 rounded-md px-1.5 py-1 transition ${
            isSelected
              ? incognito
                ? "bg-amber-500/20 text-amber-200"
                : "bg-amber-100/80 text-amber-900"
              : incognito
                ? "text-slate-200 hover:bg-slate-800"
                : "text-slate-700 hover:bg-slate-100"
          }`}
        >
          <button
            type="button"
            onClick={() =>
              setExpandedFolders((prev) => ({
                ...prev,
                [node.path]: !isExpanded,
              }))
            }
            aria-label={isExpanded ? "折叠" : "展开"}
            className="rounded p-0.5 text-slate-400 hover:text-slate-700"
          >
            {isExpanded ? (
              <ChevronDown className="h-3 w-3" />
            ) : (
              <ChevronRight className="h-3 w-3" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setSelectedFolder(node.path)}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
          >
            {isSelected || isExpanded ? (
              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-amber-500" />
            ) : (
              <Folder className="h-3.5 w-3.5 shrink-0 text-amber-500" />
            )}
            <span className="truncate font-medium">{node.name}</span>
            <span className="ml-auto shrink-0 font-mono text-[9.5px] text-slate-400">
              {node.totalCount}
            </span>
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setCreatingFolder(false);
              setCreatingInParent(node.path);
              setNewFolderName("");
              setExpandedFolders((prev) => ({ ...prev, [node.path]: true }));
            }}
            title={isEn ? `New subfolder in "${node.name}"` : `在「${node.name}」内新建子分组`}
            className="rounded p-0.5 text-amber-600 opacity-75 transition hover:bg-amber-100 group-hover:opacity-100"
          >
            <FolderPlus className="h-3 w-3" />
          </button>
        </div>

        {(isExpanded || isCreatingChildHere) && (
          <div
            className={`ml-4 mt-0.5 space-y-0.5 border-l pl-2 ${
              incognito ? "border-slate-700" : "border-slate-200"
            }`}
          >
            {isCreatingChildHere && (
              <div
                ref={newSubfolderRowRef}
                className={`flex items-center gap-1 rounded border px-1.5 py-1 ${
                  incognito
                    ? "border-amber-400/50 bg-slate-900"
                    : "border-amber-300 bg-amber-50/70"
                }`}
              >
                <FolderPlus className="h-3 w-3 shrink-0 text-amber-500" />
                <input
                  type="text"
                  autoFocus
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      confirmNewFolder(node.path);
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      setCreatingInParent(null);
                      setNewFolderName("");
                    }
                  }}
                  placeholder={isEn ? "Subfolder name…" : "输入子分组名称…"}
                  className={`min-w-0 flex-1 bg-transparent text-[10.5px] outline-none placeholder:text-slate-400 ${
                    incognito ? "text-slate-100" : "text-slate-800"
                  }`}
                />
                <button
                  type="button"
                  onClick={() => confirmNewFolder(node.path)}
                  className="shrink-0 rounded bg-amber-500 px-1.5 py-0.5 text-[9.5px] font-medium text-white hover:bg-amber-600"
                >
                  {isEn ? "Add" : "创建"}
                </button>
              </div>
            )}

            {node.children.map((child) => renderFolderNode(child))}

            {node.directItems.map((item) => {
              const isActiveMatch = Boolean(
                (matchedBookmark && item.id === matchedBookmark.id) ||
                  (normalizedDraftUrl &&
                    normalizeBookmarkUrl(item.url) === normalizedDraftUrl),
              );
              return (
                <button
                  key={item.id}
                  ref={isActiveMatch ? activeBookmarkRowRef : undefined}
                  type="button"
                  onClick={(e) =>
                    onOpenBookmarkUrl?.(item.url, Boolean(e.ctrlKey || e.metaKey))
                  }
                  title={`${item.title || item.url}\n${item.url}`}
                  className={`flex w-full items-center gap-1.5 rounded-md border px-1.5 py-1 text-left text-[10.5px] transition ${
                    isActiveMatch
                      ? incognito
                        ? "border-amber-400/60 bg-amber-500/20 font-semibold text-amber-200 ring-1 ring-amber-400/40"
                        : "border-amber-300 bg-amber-100 font-semibold text-amber-900 ring-1 ring-amber-300/60"
                      : incognito
                        ? "border-transparent text-slate-300 hover:bg-slate-800 hover:text-slate-100"
                        : "border-transparent text-slate-600 hover:bg-white hover:text-slate-900"
                  }`}
                >
                  {isActiveMatch ? (
                    <Star className="h-2.5 w-2.5 shrink-0 fill-amber-400 text-amber-500" />
                  ) : (
                    <Globe className="h-2.5 w-2.5 shrink-0 text-slate-400" />
                  )}
                  <span className="min-w-0 flex-1 truncate">{item.title || item.url}</span>
                  {isActiveMatch && (
                    <span
                      className={`shrink-0 rounded px-1 py-0.2 text-[9px] font-medium ${
                        incognito
                          ? "bg-amber-400/20 text-amber-200"
                          : "bg-amber-500/15 text-amber-800"
                      }`}
                    >
                      {isEn ? "Saved" : "当前"}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="absolute right-0 top-full z-[95] pt-2">
      <div
        data-tedcub-cutout="true"
        role="dialog"
        aria-label={isEn ? "Edit bookmark" : "编辑收藏"}
        onMouseDown={(e) => e.stopPropagation()}
        className={`w-[368px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border p-3 shadow-2xl ${
          incognito
            ? "border-slate-600 bg-slate-800 text-slate-100"
            : "border-slate-200 bg-white text-slate-800"
        }`}
      >
        {/* Header */}
        <div className="mb-2.5 flex items-center justify-between border-b border-slate-100 pb-2">
          <div className="flex items-center gap-1.5 text-[12px] font-semibold">
            <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-500" />
            <span>{isEn ? "Edit Bookmark" : "编辑收藏"}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isEn ? "Close" : "关闭"}
            className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Name & URL & Search */}
        <div className="space-y-2 text-[11px]">
          <div className="flex items-center gap-2">
            <span className="w-10 shrink-0 text-right font-medium text-slate-500">
              {isEn ? "Name" : "名字"}
            </span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={isEn ? "Bookmark name" : "输入收藏名称"}
              className={`min-w-0 flex-1 rounded-lg border px-2 py-1 text-[11.5px] outline-none ${
                incognito
                  ? "border-slate-600 bg-slate-900 text-slate-100 focus:border-amber-400"
                  : "border-slate-200 bg-slate-50 text-slate-800 focus:border-amber-400 focus:bg-white"
              }`}
            />
          </div>

          <div className="flex items-center gap-2">
            <span className="w-10 shrink-0 text-right font-medium text-slate-500">
              {isEn ? "URL" : "网址"}
            </span>
            <input
              type="text"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://..."
              className={`min-w-0 flex-1 rounded-lg border px-2 py-1 font-mono text-[11px] outline-none ${
                incognito
                  ? "border-slate-600 bg-slate-900 text-slate-100 focus:border-amber-400"
                  : "border-slate-200 bg-slate-50 text-slate-800 focus:border-amber-400 focus:bg-white"
              }`}
            />
          </div>

          <div className="flex items-center gap-2">
            <span className="w-10 shrink-0 text-right font-medium text-slate-500">
              {isEn ? "Search" : "搜索"}
            </span>
            <div
              className={`flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border px-2 py-1 ${
                incognito
                  ? "border-slate-600 bg-slate-900 focus-within:border-amber-400"
                  : "border-slate-200 bg-slate-50 focus-within:border-amber-400 focus-within:bg-white"
              }`}
            >
              <Search className="h-3 w-3 shrink-0 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={isEn ? "Filter folders or saved URLs…" : "搜索文件夹分组或已收藏网址…"}
                className="min-w-0 flex-1 bg-transparent text-[11px] outline-none"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="text-slate-400 hover:text-slate-600"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>

          {/* Files (folders + bookmarked URLs tree) */}
          <div className="flex items-start gap-2">
            <span className="mt-1.5 w-10 shrink-0 text-right font-medium text-slate-500">
              {isEn ? "Files" : "文件"}
            </span>
            <div
              className={`min-w-0 flex-1 overflow-y-auto rounded-lg border p-1.5 max-h-[176px] ${
                incognito
                  ? "border-slate-600 bg-slate-900/70"
                  : "border-slate-200 bg-slate-50/70"
              }`}
            >
              {folderTree.length === 0 ? (
                <div className="py-4 text-center text-[10.5px] text-slate-400">
                  {isEn ? "No matching folder or bookmark" : "未找到匹配的文件夹或网址"}
                </div>
              ) : (
                <div className="space-y-0.5">{folderTree.map((node) => renderFolderNode(node))}</div>
              )}
            </div>
          </div>

          {/* Inline New Folder input when triggered */}
          {creatingFolder && (
            <div
              className={`flex items-center gap-1.5 rounded-lg border px-2 py-1.5 ${
                incognito
                  ? "border-amber-400/50 bg-slate-900/90"
                  : "border-amber-300 bg-amber-50/70"
              }`}
            >
              <FolderPlus className="h-3.5 w-3.5 shrink-0 text-amber-500" />
              <input
                type="text"
                autoFocus
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    confirmNewFolder();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    setCreatingFolder(false);
                  }
                }}
                placeholder={isEn ? "New folder name…" : "输入新文件夹名称，回车确认…"}
                className={`min-w-0 flex-1 bg-transparent text-[11px] outline-none placeholder:text-slate-400 ${
                  incognito ? "text-slate-100" : "text-slate-800"
                }`}
              />
              <button
                type="button"
                onClick={() => confirmNewFolder()}
                className="shrink-0 rounded bg-amber-500 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-amber-600"
              >
                {isEn ? "Add" : "创建"}
              </button>
            </div>
          )}

          {/* Bottom Action Row: 新建文件夹 / 保存 / 移除 / 取消 */}
          <div className="flex items-center justify-between gap-1.5 border-t border-slate-100 pt-2.5">
            <button
              type="button"
              onClick={() => {
                const targetParent = selectedFolder.trim();
                if (search) setSearch("");
                setNewFolderName("");
                if (targetParent) {
                  setCreatingFolder(false);
                  setCreatingInParent(targetParent);
                  setExpandedFolders((prev) => {
                    const next = { ...prev };
                    for (const anc of expandFolderAncestors(targetParent)) {
                      next[anc] = true;
                    }
                    next[targetParent] = true;
                    return next;
                  });
                } else {
                  setCreatingInParent(null);
                  setCreatingFolder(true);
                }
              }}
              title={
                selectedFolder.trim()
                  ? isEn
                    ? `Create subfolder inside "${selectedFolder.trim()}"`
                    : `在「${selectedFolder.trim()}」下新建子文件夹`
                  : isEn
                    ? "Create top-level folder"
                    : "新建顶层文件夹"
              }
              className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
                incognito
                  ? "border-slate-600 bg-slate-700 text-slate-200 hover:bg-slate-600"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              <FolderPlus className="h-3 w-3" />
              <span>{isEn ? "New Folder" : "新建文件夹"}</span>
            </button>

            <div className="flex shrink-0 items-center gap-1.5">
              {bookmark && (
                <button
                  type="button"
                  onClick={() => {
                    onRemove(bookmark.id);
                    onClose();
                  }}
                  className="shrink-0 whitespace-nowrap rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-medium text-rose-600 transition hover:bg-rose-100"
                >
                  {isEn ? "Remove" : "移除"}
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className={`shrink-0 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                  incognito
                    ? "border-slate-600 bg-slate-700 text-slate-200 hover:bg-slate-600"
                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                {isEn ? "Cancel" : "取消"}
              </button>
              <button
                type="button"
                onClick={() => {
                  onSave({
                    id: bookmark?.id,
                    title: name.trim() || url.trim() || draftUrl,
                    url: url.trim() || draftUrl,
                    folder: selectedFolder || DEFAULT_BOOKMARK_FOLDER,
                  });
                  onClose();
                }}
                className="shrink-0 whitespace-nowrap rounded-lg bg-amber-500 px-3 py-1 text-[11px] font-medium text-white shadow-2xs transition hover:bg-amber-600"
              >
                {isEn ? "Save" : "保存"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
