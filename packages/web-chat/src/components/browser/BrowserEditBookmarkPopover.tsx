import React, { useEffect, useMemo, useState } from "react";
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
  onCreateFolder: (name: string) => string | null;
  onSave: (payload: { id?: string; title: string; url: string; folder: string }) => void;
  onRemove: (id: string) => void;
  onOpenBookmarkUrl?: (url: string) => void;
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
  onClose,
}: BrowserEditBookmarkPopoverProps) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [search, setSearch] = useState("");
  const [selectedFolder, setSelectedFolder] = useState(DEFAULT_BOOKMARK_FOLDER);
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");

  useEffect(() => {
    if (!open) return;
    setName(bookmark?.title || draftTitle || draftUrl);
    setUrl(bookmark?.url || draftUrl);
    setSelectedFolder(bookmark?.folder || DEFAULT_BOOKMARK_FOLDER);
    setSearch("");
    setCreatingFolder(false);
    setNewFolderName("");
    setExpandedFolders({
      [bookmark?.folder || DEFAULT_BOOKMARK_FOLDER]: true,
    });
  }, [open, bookmark, draftTitle, draftUrl]);

  const byFolder = useMemo(() => {
    const q = search.trim().toLowerCase();
    const map = new Map<string, BrowserBookmarkRecord[]>();
    for (const f of folders) {
      map.set(f, []);
    }
    for (const b of bookmarks) {
      const f = (b.folder || "").trim() || DEFAULT_BOOKMARK_FOLDER;
      if (!map.has(f)) map.set(f, []);
      if (
        !q ||
        f.toLowerCase().includes(q) ||
        (b.title || "").toLowerCase().includes(q) ||
        b.url.toLowerCase().includes(q)
      ) {
        map.get(f)!.push(b);
      }
    }
    const entries = Array.from(map.entries());
    if (!q) return entries;
    return entries.filter(
      ([folderName, items]) => folderName.toLowerCase().includes(q) || items.length > 0,
    );
  }, [folders, bookmarks, search]);

  if (!open) return null;

  const confirmNewFolder = () => {
    const created = onCreateFolder(newFolderName);
    if (created) {
      setSelectedFolder(created);
      setExpandedFolders((prev) => ({ ...prev, [created]: true }));
    }
    setCreatingFolder(false);
    setNewFolderName("");
  };

  return (
    <div className="absolute right-0 top-full z-[95] pt-2">
      <div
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
              {byFolder.length === 0 ? (
                <div className="py-4 text-center text-[10.5px] text-slate-400">
                  {isEn ? "No matching folder or bookmark" : "未找到匹配的文件夹或网址"}
                </div>
              ) : (
                <div className="space-y-0.5">
                  {byFolder.map(([folderName, items]) => {
                    const isSelected = selectedFolder === folderName;
                    const isExpanded = Boolean(search.trim()) || Boolean(expandedFolders[folderName]);
                    return (
                      <div key={folderName}>
                        <div
                          className={`flex items-center gap-1 rounded-md px-1.5 py-1 transition ${
                            isSelected
                              ? incognito
                                ? "bg-amber-500/20 text-amber-200"
                                : "bg-amber-100/80 text-amber-900"
                              : incognito
                                ? "hover:bg-slate-800 text-slate-200"
                                : "hover:bg-slate-100 text-slate-700"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedFolders((prev) => ({
                                ...prev,
                                [folderName]: !prev[folderName],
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
                            onClick={() => setSelectedFolder(folderName)}
                            className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                          >
                            {isSelected || isExpanded ? (
                              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                            ) : (
                              <Folder className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                            )}
                            <span className="truncate font-medium">{folderName}</span>
                            <span className="ml-auto shrink-0 font-mono text-[9.5px] text-slate-400">
                              {items.length}
                            </span>
                          </button>
                        </div>

                        {isExpanded && items.length > 0 && (
                          <div className="ml-5 mt-0.5 space-y-0.5 border-l border-slate-200 pl-2">
                            {items.map((item) => (
                              <button
                                key={item.id}
                                type="button"
                                onClick={() => onOpenBookmarkUrl?.(item.url)}
                                title={`${item.title || item.url}\n${item.url}`}
                                className={`flex w-full items-center gap-1.5 rounded px-1.5 py-0.5 text-left text-[10.5px] transition ${
                                  incognito
                                    ? "text-slate-300 hover:bg-slate-800"
                                    : "text-slate-600 hover:bg-white hover:text-slate-900"
                                }`}
                              >
                                <Globe className="h-2.5 w-2.5 shrink-0 text-slate-400" />
                                <span className="truncate">{item.title || item.url}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Inline New Folder input when triggered */}
          {creatingFolder && (
            <div className="flex items-center gap-1.5 rounded-lg border border-amber-300/80 bg-amber-50/70 px-2 py-1.5">
              <FolderPlus className="h-3.5 w-3.5 shrink-0 text-amber-600" />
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
                className="min-w-0 flex-1 bg-transparent text-[11px] text-slate-800 outline-none placeholder:text-slate-400"
              />
              <button
                type="button"
                onClick={confirmNewFolder}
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
              onClick={() => setCreatingFolder(true)}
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
