import React, { useMemo, useState } from "react";
import {
  Bookmark,
  Check,
  Copy,
  Download,
  FolderPlus,
  Pencil,
  Quote,
  Search,
  Star,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  BOOKMARKS_BAR_FOLDER,
  DEFAULT_BOOKMARK_FOLDER,
  bookmarksToHtml,
  bookmarksToMarkdown,
  filterBrowserBookmarks,
  importBrowserBookmarks,
  listBookmarkFolders,
  parseBookmarksHtml,
  type BrowserBookmarkRecord,
} from "../../utils/browser-bookmarks";
import { useHoverIntentPopover } from "./useHoverIntentPopover";

interface BrowserBookmarksPopoverProps {
  open: boolean;
  isEn: boolean;
  incognito: boolean;
  currentUrl: string;
  currentTitle: string;
  bookmarks: BrowserBookmarkRecord[];
  folders?: string[];
  onCreateFolder?: (name: string) => string | null;
  onDeleteFolder?: (name: string) => void;
  onClose: () => void;
  onOpenUrl: (url: string) => void;
  onToggleCurrent: () => void;
  onUpdateMeta: (
    id: string,
    patch: { title?: string; folder?: string; tags?: string; note?: string },
  ) => void;
  onRemove: (id: string) => void;
  onImportBookmarks?: (list: BrowserBookmarkRecord[]) => void;
  onCiteUrl?: (url: string, title: string) => void;
}

function downloadTextFile(name: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function BrowserBookmarksPopover({
  open,
  isEn,
  currentUrl,
  bookmarks,
  folders: extraFolders = [],
  onCreateFolder,
  onDeleteFolder,
  onClose,
  onOpenUrl,
  onToggleCurrent,
  onUpdateMeta,
  onRemove,
  onImportBookmarks,
  onCiteUrl,
}: BrowserBookmarksPopoverProps) {
  const [query, setQuery] = useState("");
  const [selectedFolder, setSelectedFolder] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editFolder, setEditFolder] = useState("");
  const [editTags, setEditTags] = useState("");
  const [editNote, setEditNote] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [addingFolder, setAddingFolder] = useState(false);
  const [newFolderInput, setNewFolderInput] = useState("");

  const hoverIntent = useHoverIntentPopover(open, onClose);
  const folders = useMemo(
    () => listBookmarkFolders(bookmarks, extraFolders),
    [bookmarks, extraFolders],
  );
  const filtered = useMemo(
    () => filterBrowserBookmarks(bookmarks, { query, folder: selectedFolder }),
    [bookmarks, query, selectedFolder],
  );
  const currentBookmarked = useMemo(
    () => Boolean(currentUrl && bookmarks.some((b) => b.url === currentUrl)),
    [bookmarks, currentUrl],
  );

  if (!open) return null;

  const startEdit = (b: BrowserBookmarkRecord) => {
    setEditingId(b.id);
    setEditTitle(b.title);
    setEditFolder(b.folder || DEFAULT_BOOKMARK_FOLDER);
    setEditTags(b.tags.join(", "));
    setEditNote(b.note || "");
  };

  return (
    <div
      onMouseEnter={hoverIntent.onMouseEnter}
      onMouseLeave={hoverIntent.onMouseLeave}
      className="fixed right-4 top-20 z-[95] pt-2"
    >
      <div className="flex max-h-[68vh] w-[400px] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-800 shadow-xl">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2">
        <div className="flex items-center gap-1.5 text-[12px] font-semibold">
          <Bookmark className="h-3.5 w-3.5 text-amber-500" />
          <span>{isEn ? "Bookmarks Manager" : "收藏管理"}</span>
          <span className="rounded-full bg-slate-100 px-1.5 text-[10px] font-medium text-slate-500">
            {bookmarks.length}
          </span>
        </div>
        <div className="flex items-center gap-1">
          {/^https?:\/\//i.test(currentUrl) && (
            <button
              type="button"
              onClick={onToggleCurrent}
              title={
                currentBookmarked
                  ? isEn
                    ? "Remove current page from bookmarks"
                    : "取消收藏当前页"
                  : isEn
                    ? "Bookmark current page"
                    : "收藏当前页"
              }
              className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium transition ${
                currentBookmarked
                  ? "border-amber-300 bg-amber-50 text-amber-700"
                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              }`}
            >
              <Star className={`h-3 w-3 ${currentBookmarked ? "fill-amber-400 text-amber-500" : ""}`} />
              <span>{currentBookmarked ? (isEn ? "Saved" : "已收藏") : isEn ? "Save" : "收藏当前"}</span>
            </button>
          )}
          {onImportBookmarks && (
            <label
              title={isEn ? "Import Chrome/Edge HTML bookmarks" : "导入 Chrome/Edge HTML 书签文件"}
              className="cursor-pointer rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            >
              <Upload className="h-3.5 w-3.5" />
              <input
                type="file"
                accept=".html,.htm"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  void file.text().then((text) => {
                    const parsed = parseBookmarksHtml(text);
                    if (parsed.length > 0) {
                      const res = importBrowserBookmarks(bookmarks, parsed);
                      onImportBookmarks(res.list);
                    }
                  });
                  e.target.value = "";
                }}
              />
            </label>
          )}
          <button
            type="button"
            onClick={() =>
              downloadTextFile(
                `tedcub-bookmarks-${new Date().toISOString().slice(0, 10)}.md`,
                bookmarksToMarkdown(filtered),
                "text/markdown;charset=utf-8",
              )
            }
            title={isEn ? "Export Markdown" : "导出 Markdown"}
            className="rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <Download className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() =>
              downloadTextFile(
                `tedcub-bookmarks-${new Date().toISOString().slice(0, 10)}.html`,
                bookmarksToHtml(filtered),
                "text/html;charset=utf-8",
              )
            }
            title={isEn ? "Export HTML Bookmarks" : "导出 HTML 书签文件"}
            className="rounded-md px-1.5 py-0.5 text-[10px] font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            HTML
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Search & Folder pills */}
      <div className="space-y-1.5 border-b border-slate-100 px-2.5 py-2">
        <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 focus-within:border-amber-400 focus-within:bg-white">
          <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={isEn ? "Search title, URL, tag, note…" : "搜索标题、网址、标签或备注…"}
            autoFocus
            className="min-w-0 flex-1 bg-transparent text-[11px] text-slate-800 outline-none placeholder:text-slate-400"
          />
          {query && (
            <button type="button" onClick={() => setQuery("")} className="text-slate-400 hover:text-slate-700">
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => setSelectedFolder("")}
            className={`rounded-full px-2 py-0.5 text-[10px] font-medium transition ${
              !selectedFolder ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
            }`}
          >
            {isEn ? "All" : "全部"}
          </button>
          {folders.map((f) => {
            const removable =
              onDeleteFolder && f !== DEFAULT_BOOKMARK_FOLDER && f !== BOOKMARKS_BAR_FOLDER;
            return (
              <span
                key={f}
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium transition ${
                  selectedFolder === f
                    ? "bg-amber-500 text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                <button
                  type="button"
                  onClick={() => setSelectedFolder(f === selectedFolder ? "" : f)}
                >
                  {f}
                </button>
                {removable && (
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedFolder === f) setSelectedFolder("");
                      onDeleteFolder(f);
                    }}
                    title={isEn ? "Delete folder" : "删除此文件夹"}
                    className="opacity-70 hover:opacity-100"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                )}
              </span>
            );
          })}
          {onCreateFolder && (
            <button
              type="button"
              onClick={() => setAddingFolder((v) => !v)}
              className="inline-flex items-center gap-0.5 rounded-full border border-dashed border-amber-300 bg-amber-50/70 px-2 py-0.5 text-[10px] font-medium text-amber-700 hover:bg-amber-100"
            >
              <FolderPlus className="h-2.5 w-2.5" />
              <span>{isEn ? "New Folder" : "新建文件夹"}</span>
            </button>
          )}
        </div>
        {addingFolder && onCreateFolder && (
          <div className="flex items-center gap-1.5 pt-0.5">
            <input
              type="text"
              autoFocus
              value={newFolderInput}
              onChange={(e) => setNewFolderInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  const created = onCreateFolder(newFolderInput);
                  if (created) setSelectedFolder(created);
                  setNewFolderInput("");
                  setAddingFolder(false);
                } else if (e.key === "Escape") {
                  setAddingFolder(false);
                }
              }}
              placeholder={isEn ? "Folder name…" : "输入新文件夹名称…"}
              className="min-w-0 flex-1 rounded border border-amber-300 bg-white px-2 py-0.5 text-[11px] text-slate-800 outline-none"
            />
            <button
              type="button"
              onClick={() => {
                const created = onCreateFolder(newFolderInput);
                if (created) setSelectedFolder(created);
                setNewFolderInput("");
                setAddingFolder(false);
              }}
              className="rounded bg-amber-500 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-amber-600"
            >
              {isEn ? "Add" : "创建"}
            </button>
          </div>
        )}
      </div>

      {/* List */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {filtered.length === 0 ? (
          <div className="px-4 py-8 text-center text-[11.5px] text-slate-400">
            {bookmarks.length === 0
              ? isEn
                ? "No bookmarks yet. Click the ★ in the address bar."
                : "暂无收藏。点击地址栏里的五角星即可快速收藏。"
              : isEn
                ? "No matching bookmarks"
                : "没有匹配的收藏记录"}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filtered.map((b) => {
              const isEditing = editingId === b.id;
              return (
                <div key={b.id} className="browser-popover-item group px-3 py-2 transition hover:bg-slate-50/90">
                  {isEditing ? (
                    <div className="space-y-1.5 text-[11px]">
                      <input
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        placeholder={isEn ? "Title" : "标题"}
                        className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-slate-800 outline-none focus:border-amber-400"
                      />
                      <div className="grid grid-cols-2 gap-1.5">
                        <select
                          value={editFolder}
                          onChange={(e) => setEditFolder(e.target.value)}
                          className="rounded border border-slate-200 bg-white px-2 py-1 text-slate-800 outline-none focus:border-amber-400"
                        >
                          {folders.map((f) => (
                            <option key={f} value={f}>
                              {f}
                            </option>
                          ))}
                        </select>
                        <input
                          value={editTags}
                          onChange={(e) => setEditTags(e.target.value)}
                          placeholder={isEn ? "Tags (comma)" : "标签（逗号分隔）"}
                          className="rounded border border-slate-200 bg-white px-2 py-1 text-slate-800 outline-none focus:border-amber-400"
                        />
                      </div>
                      <input
                        value={editNote}
                        onChange={(e) => setEditNote(e.target.value)}
                        placeholder={isEn ? "Note…" : "备注…"}
                        className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-slate-800 outline-none focus:border-amber-400"
                      />
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="rounded border border-slate-200 px-2 py-0.5 text-slate-600 hover:bg-slate-100"
                        >
                          {isEn ? "Cancel" : "取消"}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onUpdateMeta(b.id, {
                              title: editTitle,
                              folder: editFolder,
                              tags: editTags,
                              note: editNote,
                            });
                            setEditingId(null);
                          }}
                          className="rounded bg-amber-500 px-2 py-0.5 font-medium text-white hover:bg-amber-600"
                        >
                          {isEn ? "Save" : "保存"}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onOpenUrl(b.url);
                          onClose();
                        }}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="truncate text-[11.5px] font-medium text-slate-800">
                          {b.title || b.url}
                        </div>
                        <div className="mt-0.5 truncate font-mono text-[10px] text-slate-400">
                          {b.url}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          <span className="rounded bg-slate-100 px-1.5 py-0.2 text-[9.5px] text-slate-500">
                            {b.folder || DEFAULT_BOOKMARK_FOLDER}
                          </span>
                          {b.tags.map((t) => (
                            <span
                              key={t}
                              className="rounded bg-amber-50 px-1.5 py-0.2 text-[9.5px] text-amber-700"
                            >
                              #{t}
                            </span>
                          ))}
                        </div>
                        {b.note && (
                          <div className="mt-1 line-clamp-2 text-[10.5px] text-slate-500">{b.note}</div>
                        )}
                      </button>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => startEdit(b)}
                          title={isEn ? "Edit bookmark" : "编辑分组/标签/备注"}
                          className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-800"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(b.url).then(() => {
                              setCopiedId(b.id);
                              window.setTimeout(() => setCopiedId((cur) => (cur === b.id ? null : cur)), 1200);
                            });
                          }}
                          title={isEn ? "Copy URL" : "复制链接"}
                          className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-800"
                        >
                          {copiedId === b.id ? (
                            <Check className="h-3 w-3 text-emerald-600" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                        </button>
                        {onCiteUrl && (
                          <button
                            type="button"
                            onClick={() => onCiteUrl(b.url, b.title)}
                            title={isEn ? "Cite to chat" : "引用到对话输入框"}
                            className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-800"
                          >
                            <Quote className="h-3 w-3" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onRemove(b.id)}
                          title={isEn ? "Delete" : "删除"}
                          className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
      </div>
    </div>
  );
}
