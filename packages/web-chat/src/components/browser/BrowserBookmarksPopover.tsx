import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Bookmark,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Folder,
  FolderOpen,
  FolderPlus,
  Globe,
  GripVertical,
  Pencil,
  Quote,
  Search,
  Square,
  Star,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  DEFAULT_BOOKMARK_FOLDER,
  bookmarksToHtml,
  bookmarksToMarkdown,
  buildBookmarkFolderTree,
  expandFolderAncestors,
  importBrowserBookmarks,
  listBookmarkFolders,
  normalizeBookmarkFolderPath,
  normalizeBookmarkUrl,
  parseBookmarksHtml,
  type BookmarkFolderTreeNode,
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
  onCreateFolder?: (name: string, parentFolder?: string) => string | null;
  onDeleteFolder?: (name: string) => void;
  onMoveBookmark?: (
    dragId: string,
    target: { targetId?: string; position?: "before" | "after"; folderPath?: string },
  ) => void;
  onMoveFolder?: (
    dragPath: string,
    targetPath: string,
    placement: "before" | "after" | "inside",
  ) => void;
  onClose: () => void;
  onOpenUrl: (url: string, background?: boolean) => void;
  onOpenExternalUrls?: (urls: string[]) => void;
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
  incognito,
  currentUrl,
  bookmarks,
  folders: extraFolders = [],
  onCreateFolder,
  onDeleteFolder,
  onMoveBookmark,
  onMoveFolder,
  onClose,
  onOpenUrl,
  onOpenExternalUrls,
  onToggleCurrent,
  onUpdateMeta,
  onRemove,
  onImportBookmarks,
  onCiteUrl,
}: BrowserBookmarksPopoverProps) {
  const [query, setQuery] = useState("");
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editFolder, setEditFolder] = useState("");
  const [editTags, setEditTags] = useState("");
  const [editNote, setEditNote] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [addingRootFolder, setAddingRootFolder] = useState(false);
  const [creatingInParent, setCreatingInParent] = useState<string | null>(null);
  const [newFolderInput, setNewFolderInput] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [dropTarget, setDropTarget] = useState<
    | { kind: "folder"; path: string; placement: "before" | "after" | "inside" }
    | { kind: "bookmark"; id: string; position: "before" | "after" }
    | null
  >(null);
  const dragPayloadRef = useRef<
    { kind: "folder"; path: string } | { kind: "bookmark"; id: string } | null
  >(null);
  const activeRowRef = useRef<HTMLDivElement | null>(null);
  const newSubfolderRowRef = useRef<HTMLDivElement | null>(null);

  const hoverIntent = useHoverIntentPopover(
    open,
    onClose,
    190,
    addingRootFolder ||
      creatingInParent !== null ||
      editingId !== null ||
      isDragging ||
      selectedIds.size > 0,
  );

  const folders = useMemo(
    () => listBookmarkFolders(bookmarks, extraFolders),
    [bookmarks, extraFolders],
  );
  const tree = useMemo(
    () => buildBookmarkFolderTree(folders, bookmarks, query),
    [folders, bookmarks, query],
  );
  const normalizedCurrentUrl = useMemo(() => normalizeBookmarkUrl(currentUrl), [currentUrl]);
  const matchedCurrentBookmark = useMemo(
    () =>
      normalizedCurrentUrl
        ? bookmarks.find((b) => normalizeBookmarkUrl(b.url) === normalizedCurrentUrl) ?? null
        : null,
    [bookmarks, normalizedCurrentUrl],
  );
  const currentBookmarked = Boolean(matchedCurrentBookmark);

  useEffect(() => {
    if (!open) {
      setSelectedIds(new Set());
      setSelectedFolder(null);
      return;
    }
    setAddingRootFolder(false);
    setCreatingInParent(null);
    setNewFolderInput("");
    const initExpanded: Record<string, boolean> = {
      [DEFAULT_BOOKMARK_FOLDER]: true,
    };
    if (matchedCurrentBookmark?.folder) {
      for (const anc of expandFolderAncestors(matchedCurrentBookmark.folder)) {
        initExpanded[anc] = true;
      }
    }
    setExpandedFolders((prev) => ({ ...initExpanded, ...prev }));
  }, [open, matchedCurrentBookmark?.folder]);

  useEffect(() => {
    if (!open || !matchedCurrentBookmark) return;
    const raf = window.requestAnimationFrame(() => {
      activeRowRef.current?.scrollIntoView({
        block: "center",
        behavior: "auto",
      });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open, matchedCurrentBookmark?.id]);

  if (!open) return null;

  const startEdit = (b: BrowserBookmarkRecord) => {
    setEditingId(b.id);
    setEditTitle(b.title);
    setEditFolder(normalizeBookmarkFolderPath(b.folder || DEFAULT_BOOKMARK_FOLDER));
    setEditTags(b.tags.join(", "));
    setEditNote(b.note || "");
  };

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

  const confirmCreateFolder = (parentFolder?: string) => {
    if (!onCreateFolder) return;
    const created = onCreateFolder(newFolderInput, parentFolder);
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
    setNewFolderInput("");
    setAddingRootFolder(false);
    setCreatingInParent(null);
  };

  const clearDragState = () => {
    dragPayloadRef.current = null;
    setDropTarget(null);
    setIsDragging(false);
  };

  const expandAllFolders = () => {
    const next: Record<string, boolean> = {};
    for (const f of folders) next[f] = true;
    setExpandedFolders(next);
  };

  const collectFolderBookmarks = (node: BookmarkFolderTreeNode): BrowserBookmarkRecord[] => {
    const out: BrowserBookmarkRecord[] = [...node.directItems];
    for (const child of node.children) {
      out.push(...collectFolderBookmarks(child));
    }
    return out;
  };

  const toggleBookmarkSelected = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleFolderSelected = (node: BookmarkFolderTreeNode) => {
    const items = collectFolderBookmarks(node);
    if (items.length === 0) return;
    const allSelected = items.every((b) => selectedIds.has(b.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        for (const b of items) next.delete(b.id);
      } else {
        for (const b of items) next.add(b.id);
      }
      return next;
    });
  };

  const selectedBookmarksList = bookmarks.filter((b) => selectedIds.has(b.id));

  const renderFolderNode = (node: BookmarkFolderTreeNode): React.ReactNode => {
    const isExpanded = Boolean(query.trim()) || Boolean(expandedFolders[node.path]);
    const isCreatingChildHere = creatingInParent === node.path;
    const removable = Boolean(onDeleteFolder && node.path !== DEFAULT_BOOKMARK_FOLDER);
    const folderDrop =
      dropTarget?.kind === "folder" && dropTarget.path === node.path ? dropTarget.placement : null;
    const folderAllItems = collectFolderBookmarks(node);
    const folderSelectedCount = folderAllItems.filter((b) => selectedIds.has(b.id)).length;
    const folderAllSelected =
      folderAllItems.length > 0 && folderSelectedCount === folderAllItems.length;

    return (
      <div key={node.path} className="select-none">
        <div
          draggable={Boolean(onMoveFolder)}
          onDragStart={(e) => {
            if (!onMoveFolder) return;
            e.stopPropagation();
            dragPayloadRef.current = { kind: "folder", path: node.path };
            setIsDragging(true);
            e.dataTransfer.setData("application/x-tedcub-folder-path", node.path);
            e.dataTransfer.setData("text/plain", node.name);
            e.dataTransfer.effectAllowed = "move";
          }}
          onDragEnd={clearDragState}
          onDragOver={(e) => {
            const drag = dragPayloadRef.current;
            if (!drag) return;
            if (drag.kind === "bookmark" && onMoveBookmark) {
              e.preventDefault();
              e.stopPropagation();
              e.dataTransfer.dropEffect = "move";
              if (dropTarget?.kind !== "folder" || dropTarget.path !== node.path || dropTarget.placement !== "inside") {
                setDropTarget({ kind: "folder", path: node.path, placement: "inside" });
              }
              return;
            }
            if (drag.kind === "folder" && onMoveFolder) {
              if (drag.path === node.path || node.path.startsWith(`${drag.path}/`)) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
              let placement: "before" | "after" | "inside";
              if (drag.path === DEFAULT_BOOKMARK_FOLDER) {
                if (node.path.includes("/")) return;
                placement = relY < 0.5 ? "before" : "after";
              } else {
                placement = relY < 0.28 ? "before" : relY > 0.72 ? "after" : "inside";
              }
              e.preventDefault();
              e.stopPropagation();
              e.dataTransfer.dropEffect = "move";
              if (
                dropTarget?.kind !== "folder" ||
                dropTarget.path !== node.path ||
                dropTarget.placement !== placement
              ) {
                setDropTarget({ kind: "folder", path: node.path, placement });
              }
            }
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setDropTarget((cur) =>
                cur?.kind === "folder" && cur.path === node.path ? null : cur,
              );
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            const drag = dragPayloadRef.current;
            const bmId =
              e.dataTransfer.getData("application/x-tedcub-bm-id") ||
              (drag?.kind === "bookmark" ? drag.id : "");
            const folderPath =
              e.dataTransfer.getData("application/x-tedcub-folder-path") ||
              (drag?.kind === "folder" ? drag.path : "");
            const placement =
              dropTarget?.kind === "folder" && dropTarget.path === node.path
                ? dropTarget.placement
                : "inside";
            clearDragState();
            if (bmId && onMoveBookmark) {
              onMoveBookmark(bmId, { folderPath: node.path });
              setExpandedFolders((prev) => ({ ...prev, [node.path]: true }));
            } else if (folderPath && onMoveFolder) {
              onMoveFolder(folderPath, node.path, placement);
              setExpandedFolders((prev) => {
                const next = { ...prev };
                for (const anc of expandFolderAncestors(node.path)) next[anc] = true;
                return next;
              });
            }
          }}
          className={`group flex items-center gap-1 rounded-md border-2 border-transparent px-1 py-1 transition ${
            folderDrop === "before"
              ? "border-t-amber-500"
              : folderDrop === "after"
                ? "border-b-amber-500"
                : folderDrop === "inside"
                  ? incognito
                    ? "border-amber-400/70 bg-amber-500/20 text-amber-200"
                    : "border-amber-400 bg-amber-100 text-amber-900"
                  : selectedFolder === node.path
                    ? incognito
                      ? "bg-amber-500/20 text-amber-200"
                      : "bg-amber-100/80 text-amber-900"
                    : incognito
                      ? "text-slate-200 hover:bg-slate-800"
                      : "text-slate-700 hover:bg-slate-100"
          }`}
        >
          {onMoveFolder && (
            <GripVertical className="h-3 w-3 shrink-0 cursor-grab text-slate-400/70 opacity-60 transition group-hover:opacity-100" />
          )}
          <button
            type="button"
            onClick={() =>
              setExpandedFolders((prev) => ({
                ...prev,
                [node.path]: !isExpanded,
              }))
            }
            aria-label={isExpanded ? (isEn ? "Collapse" : "折叠") : isEn ? "Expand" : "展开"}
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
            onClick={() => {
              setSelectedFolder(node.path);
              setExpandedFolders((prev) => ({
                ...prev,
                [node.path]: !isExpanded,
              }));
            }}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
          >
            {isExpanded ? (
              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-amber-500" />
            ) : (
              <Folder className="h-3.5 w-3.5 shrink-0 text-amber-500" />
            )}
            <span className="truncate text-[11.5px] font-medium">{node.name}</span>
            <span className="shrink-0 font-mono text-[9.5px] text-slate-400">
              {node.totalCount}
            </span>
          </button>

          <div className="flex shrink-0 items-center gap-0.5 opacity-80 transition group-hover:opacity-100">
            {onOpenExternalUrls && folderAllItems.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleFolderSelected(node);
                  }}
                  title={
                    folderAllSelected
                      ? isEn
                        ? `Deselect all in "${node.name}"`
                        : `取消全选「${node.name}」`
                      : isEn
                        ? `Select all ${folderAllItems.length} in "${node.name}"`
                        : `全选「${node.name}」内 ${folderAllItems.length} 个收藏`
                  }
                  className={`rounded p-1 transition ${
                    folderAllSelected
                      ? "text-blue-500 hover:bg-blue-500/15"
                      : "text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                  }`}
                >
                  {folderAllSelected ? (
                    <CheckSquare className="h-3 w-3" />
                  ) : (
                    <Square className="h-3 w-3" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenExternalUrls(folderAllItems.map((b) => b.url));
                  }}
                  title={
                    isEn
                      ? `Open all ${folderAllItems.length} in external browser`
                      : `在外部浏览器打开此分组全部 (${folderAllItems.length})`
                  }
                  className="rounded p-1 text-slate-400 transition hover:bg-blue-500/15 hover:text-blue-600"
                >
                  <ExternalLink className="h-3 w-3" />
                </button>
              </>
            )}
            {onCreateFolder && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setAddingRootFolder(false);
                  setCreatingInParent(node.path);
                  setNewFolderInput("");
                  setExpandedFolders((prev) => ({ ...prev, [node.path]: true }));
                }}
                title={isEn ? `New subfolder in "${node.name}"` : `在「${node.name}」内新建子分组`}
                className={`rounded p-1 transition ${
                  incognito
                    ? "text-amber-300 hover:bg-slate-700"
                    : "text-amber-600 hover:bg-amber-100"
                }`}
              >
                <FolderPlus className="h-3 w-3" />
              </button>
            )}
            {removable && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (
                    selectedFolder &&
                    (selectedFolder === node.path ||
                      selectedFolder.startsWith(`${node.path}/`))
                  ) {
                    setSelectedFolder(null);
                  }
                  onDeleteFolder?.(node.path);
                }}
                title={isEn ? "Delete folder" : "删除此分组（子项将上移）"}
                className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>

        {(isExpanded || isCreatingChildHere) && (
          <div
            className={`ml-4 mt-0.5 space-y-1 border-l pl-2 ${
              incognito ? "border-slate-700" : "border-slate-200"
            }`}
          >
            {isCreatingChildHere && onCreateFolder && (
              <div
                ref={newSubfolderRowRef}
                className={`flex items-center gap-1.5 rounded-md border px-2 py-1 ${
                  incognito
                    ? "border-amber-400/50 bg-slate-900"
                    : "border-amber-300 bg-amber-50/70"
                }`}
              >
                <FolderPlus className="h-3 w-3 shrink-0 text-amber-500" />
                <input
                  type="text"
                  autoFocus
                  value={newFolderInput}
                  onChange={(e) => setNewFolderInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      confirmCreateFolder(node.path);
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      setCreatingInParent(null);
                      setNewFolderInput("");
                    }
                  }}
                  placeholder={
                    isEn ? `Subfolder in ${node.name}…` : `在「${node.name}」内新建子分组…`
                  }
                  className={`min-w-0 flex-1 bg-transparent text-[11px] outline-none placeholder:text-slate-400 ${
                    incognito ? "text-slate-100" : "text-slate-800"
                  }`}
                />
                <button
                  type="button"
                  onClick={() => confirmCreateFolder(node.path)}
                  className="shrink-0 rounded bg-amber-500 px-1.5 py-0.5 text-[10px] font-medium text-white hover:bg-amber-600"
                >
                  {isEn ? "Add" : "创建"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreatingInParent(null);
                    setNewFolderInput("");
                  }}
                  className="rounded p-0.5 text-slate-400 hover:text-slate-700"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}

            {node.children.map((child) => renderFolderNode(child))}

            {node.directItems.map((b) => {
              const isEditing = editingId === b.id;
              const isActiveMatch = Boolean(
                (matchedCurrentBookmark && b.id === matchedCurrentBookmark.id) ||
                  (normalizedCurrentUrl && normalizeBookmarkUrl(b.url) === normalizedCurrentUrl),
              );
              const bmDrop =
                dropTarget?.kind === "bookmark" && dropTarget.id === b.id
                  ? dropTarget.position
                  : null;
              return (
                <div
                  key={b.id}
                  ref={isActiveMatch ? activeRowRef : undefined}
                  draggable={!isEditing && Boolean(onMoveBookmark)}
                  onDragStart={(e) => {
                    if (isEditing || !onMoveBookmark) return;
                    e.stopPropagation();
                    dragPayloadRef.current = { kind: "bookmark", id: b.id };
                    setIsDragging(true);
                    e.dataTransfer.setData("application/x-tedcub-bm-id", b.id);
                    e.dataTransfer.setData("text/uri-list", b.url);
                    e.dataTransfer.setData("text/plain", b.title || b.url);
                    e.dataTransfer.effectAllowed = "copyMove";
                  }}
                  onDragEnd={clearDragState}
                  onDragOver={(e) => {
                    const drag = dragPayloadRef.current;
                    if (!drag || drag.kind !== "bookmark" || drag.id === b.id || !onMoveBookmark) {
                      return;
                    }
                    const rect = e.currentTarget.getBoundingClientRect();
                    const position: "before" | "after" =
                      e.clientY - rect.top < rect.height / 2 ? "before" : "after";
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = "move";
                    if (
                      dropTarget?.kind !== "bookmark" ||
                      dropTarget.id !== b.id ||
                      dropTarget.position !== position
                    ) {
                      setDropTarget({ kind: "bookmark", id: b.id, position });
                    }
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      setDropTarget((cur) =>
                        cur?.kind === "bookmark" && cur.id === b.id ? null : cur,
                      );
                    }
                  }}
                  onDrop={(e) => {
                    const drag = dragPayloadRef.current;
                    const bmId =
                      e.dataTransfer.getData("application/x-tedcub-bm-id") ||
                      (drag?.kind === "bookmark" ? drag.id : "");
                    if (!bmId || !onMoveBookmark) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const position =
                      dropTarget?.kind === "bookmark" && dropTarget.id === b.id
                        ? dropTarget.position
                        : "before";
                    clearDragState();
                    onMoveBookmark(bmId, { targetId: b.id, position });
                  }}
                  className={`browser-popover-item group rounded-md border px-2 py-1.5 transition ${
                    bmDrop === "before"
                      ? "border-t-2 border-t-amber-500"
                      : bmDrop === "after"
                        ? "border-b-2 border-b-amber-500"
                        : ""
                  } ${
                    isActiveMatch
                      ? incognito
                        ? "border-amber-400/60 bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/40"
                        : "border-amber-300 bg-amber-100 text-amber-900 ring-1 ring-amber-300/60"
                      : incognito
                        ? "border-transparent hover:bg-slate-800/90"
                        : "border-transparent hover:bg-white"
                  }`}
                >
                  {isEditing ? (
                    <div className="space-y-1.5 text-[11px]">
                      <input
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        placeholder={isEn ? "Title" : "标题"}
                        className={`w-full rounded border px-2 py-1 outline-none focus:border-amber-400 ${
                          incognito
                            ? "border-slate-600 bg-slate-900 text-slate-100"
                            : "border-slate-200 bg-white text-slate-800"
                        }`}
                      />
                      <div className="grid grid-cols-2 gap-1.5">
                        <select
                          value={editFolder}
                          onChange={(e) => setEditFolder(e.target.value)}
                          className={`rounded border px-2 py-1 outline-none focus:border-amber-400 ${
                            incognito
                              ? "border-slate-600 bg-slate-900 text-slate-100"
                              : "border-slate-200 bg-white text-slate-800"
                          }`}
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
                          className={`rounded border px-2 py-1 outline-none focus:border-amber-400 ${
                            incognito
                              ? "border-slate-600 bg-slate-900 text-slate-100"
                              : "border-slate-200 bg-white text-slate-800"
                          }`}
                        />
                      </div>
                      <input
                        value={editNote}
                        onChange={(e) => setEditNote(e.target.value)}
                        placeholder={isEn ? "Note…" : "备注…"}
                        className={`w-full rounded border px-2 py-1 outline-none focus:border-amber-400 ${
                          incognito
                            ? "border-slate-600 bg-slate-900 text-slate-100"
                            : "border-slate-200 bg-white text-slate-800"
                        }`}
                      />
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className={`rounded border px-2 py-0.5 ${
                            incognito
                              ? "border-slate-600 text-slate-200 hover:bg-slate-700"
                              : "border-slate-200 text-slate-600 hover:bg-slate-100"
                          }`}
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
                      {onOpenExternalUrls && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleBookmarkSelected(b.id);
                          }}
                          title={
                            selectedIds.has(b.id)
                              ? isEn
                                ? "Deselect bookmark"
                                : "取消选中"
                              : isEn
                                ? "Select bookmark for batch external open"
                                : "选中以便批量在外部浏览器打开"
                          }
                          className={`mt-0.5 shrink-0 rounded p-0.5 transition ${
                            selectedIds.has(b.id)
                              ? "text-blue-500 hover:bg-blue-500/15"
                              : "text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                          }`}
                        >
                          {selectedIds.has(b.id) ? (
                            <CheckSquare className="h-3.5 w-3.5" />
                          ) : (
                            <Square className="h-3.5 w-3.5" />
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          onOpenUrl(b.url, Boolean(e.ctrlKey || e.metaKey));
                          if (!(e.ctrlKey || e.metaKey)) onClose();
                        }}
                        onMouseDown={(e) => {
                          if (e.button === 1) {
                            e.preventDefault();
                            onOpenUrl(b.url, true);
                          }
                        }}
                        title={`${b.title || b.url}\n${b.url}`}
                        className="flex min-w-0 flex-1 items-start gap-1.5 text-left"
                      >
                        {isActiveMatch ? (
                          <Star className="mt-0.5 h-3 w-3 shrink-0 fill-amber-400 text-amber-500" />
                        ) : (
                          <Globe className="mt-0.5 h-3 w-3 shrink-0 text-slate-400" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`truncate text-[11px] font-medium ${
                                isActiveMatch
                                  ? incognito
                                    ? "text-amber-200"
                                    : "text-amber-900"
                                  : incognito
                                    ? "text-slate-100"
                                    : "text-slate-800"
                              }`}
                            >
                              {b.title || b.url}
                            </span>
                            {isActiveMatch && (
                              <span
                                className={`shrink-0 rounded px-1 py-0.2 text-[9px] font-medium ${
                                  incognito
                                    ? "bg-amber-400/20 text-amber-200"
                                    : "bg-amber-500/15 text-amber-800"
                                }`}
                              >
                                {isEn ? "Current" : "当前"}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 truncate font-mono text-[9.5px] text-slate-400">
                            {b.url}
                          </div>
                          {b.tags.length > 0 && (
                            <div className="mt-1 flex flex-wrap items-center gap-1">
                              {b.tags.map((t) => (
                                <span
                                  key={t}
                                  className="rounded bg-amber-50 px-1.5 py-0.2 text-[9px] text-amber-700"
                                >
                                  #{t}
                                </span>
                              ))}
                            </div>
                          )}
                          {b.note && (
                            <div className="mt-0.5 line-clamp-2 text-[10px] text-slate-500">
                              {b.note}
                            </div>
                          )}
                        </div>
                      </button>

                      <div className="flex shrink-0 items-center gap-0.5">
                        {onOpenExternalUrls && (
                          <button
                            type="button"
                            onClick={() => onOpenExternalUrls([b.url])}
                            title={isEn ? "Open in external browser" : "在外部浏览器打开"}
                            className="rounded p-1 text-slate-400 hover:bg-blue-500/15 hover:text-blue-600"
                          >
                            <ExternalLink className="h-3 w-3" />
                          </button>
                        )}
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
                              window.setTimeout(
                                () => setCopiedId((cur) => (cur === b.id ? null : cur)),
                                1200,
                              );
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

            {!isCreatingChildHere &&
              node.children.length === 0 &&
              node.directItems.length === 0 && (
                <div className="px-2 py-1 text-[10px] text-slate-400">
                  {isEn ? "Empty folder" : "该分组暂无收藏"}
                </div>
              )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      onMouseEnter={hoverIntent.onMouseEnter}
      onMouseLeave={hoverIntent.onMouseLeave}
      className="fixed right-4 top-20 z-[95] pt-2"
    >
      <div
        data-tedcub-cutout="true"
        role="dialog"
        aria-label={isEn ? "Bookmarks Manager" : "收藏管理"}
        onMouseDown={(e) => e.stopPropagation()}
        className={`flex max-h-[72vh] w-[420px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-xl border p-3 shadow-2xl ${
          incognito
            ? "border-slate-600 bg-slate-800 text-slate-100"
            : "border-slate-200 bg-white text-slate-800"
        }`}
      >
        {/* Header */}
        <div
          className={`mb-2.5 flex items-center justify-between border-b pb-2 ${
            incognito ? "border-slate-700" : "border-slate-100"
          }`}
        >
          <div className="flex items-center gap-1.5 text-[12px] font-semibold">
            <Bookmark className="h-3.5 w-3.5 text-amber-500" />
            <span>{isEn ? "Bookmarks Manager" : "收藏管理"}</span>
            <span
              className={`rounded-full px-1.5 text-[10px] font-medium ${
                incognito ? "bg-slate-700 text-slate-300" : "bg-slate-100 text-slate-500"
              }`}
            >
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
                    : incognito
                      ? "border-slate-600 bg-slate-700 text-slate-200 hover:bg-slate-600"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                <Star
                  className={`h-3 w-3 ${currentBookmarked ? "fill-amber-400 text-amber-500" : ""}`}
                />
                <span>
                  {currentBookmarked ? (isEn ? "Saved" : "已收藏") : isEn ? "Save" : "收藏当前"}
                </span>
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
                  bookmarksToMarkdown(bookmarks),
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
                  bookmarksToHtml(bookmarks),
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
              aria-label={isEn ? "Close" : "关闭"}
              className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Search row (matching Edit Bookmark style) */}
        <div className="mb-2 flex items-center gap-2 text-[11px]">
          <div
            className={`flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border px-2 py-1 ${
              incognito
                ? "border-slate-600 bg-slate-900 focus-within:border-amber-400"
                : "border-slate-200 bg-slate-50 focus-within:border-amber-400 focus-within:bg-white"
            }`}
          >
            <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={isEn ? "Search folders, titles, URLs…" : "搜索分组、标题、网址、标签或备注…"}
              className="min-w-0 flex-1 bg-transparent text-[11px] outline-none placeholder:text-slate-400"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={expandAllFolders}
            className={`shrink-0 whitespace-nowrap rounded-lg border px-2 py-1 text-[10.5px] font-medium transition ${
              incognito
                ? "border-slate-600 bg-slate-700 text-slate-200 hover:bg-slate-600"
                : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            }`}
          >
            {isEn ? "Expand All" : "展开全部"}
          </button>
        </div>

        {/* Folder & Bookmarks Box (matching Edit Bookmark "Files" bordered box) */}
        <div
          className={`min-h-[180px] flex-1 overflow-y-auto rounded-lg border p-1.5 ${
            incognito
              ? "border-slate-600 bg-slate-900/70"
              : "border-slate-200 bg-slate-50/70"
          }`}
        >
          {tree.length === 0 ? (
            <div className="px-4 py-8 text-center text-[11px] text-slate-400">
              {isEn ? "No matching folder or bookmark" : "未找到匹配的分组或网址"}
            </div>
          ) : (
            <div className="space-y-0.5">{tree.map((node) => renderFolderNode(node))}</div>
          )}
        </div>

        {/* Batch External Open Bar when bookmarks are multi-selected */}
        {selectedBookmarksList.length > 0 && onOpenExternalUrls && (
          <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-blue-500/35 bg-blue-500/10 px-2.5 py-1.5 text-[11px]">
            <span className="font-medium text-blue-600">
              {isEn
                ? `${selectedBookmarksList.length} selected`
                : `已选中 ${selectedBookmarksList.length} 个收藏`}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  onOpenExternalUrls(selectedBookmarksList.map((b) => b.url));
                  setSelectedIds(new Set());
                }}
                className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1 text-[10.5px] font-medium text-white transition hover:bg-blue-700"
              >
                <ExternalLink className="h-3 w-3" />
                <span>
                  {isEn
                    ? `Open Externally (${selectedBookmarksList.length})`
                    : `在外部浏览器打开 (${selectedBookmarksList.length})`}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className="rounded-md px-1.5 py-1 text-[10.5px] text-blue-600 hover:bg-blue-500/15"
              >
                {isEn ? "Clear" : "取消"}
              </button>
            </div>
          </div>
        )}

        {/* Inline New Root Folder bar when triggered */}
        {addingRootFolder && onCreateFolder && (
          <div
            className={`mt-2 flex items-center gap-1.5 rounded-lg border px-2 py-1.5 ${
              incognito
                ? "border-amber-400/50 bg-slate-900/90"
                : "border-amber-300 bg-amber-50/70"
            }`}
          >
            <FolderPlus className="h-3.5 w-3.5 shrink-0 text-amber-500" />
            <input
              type="text"
              autoFocus
              value={newFolderInput}
              onChange={(e) => setNewFolderInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  confirmCreateFolder();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setAddingRootFolder(false);
                  setNewFolderInput("");
                }
              }}
              placeholder={isEn ? "New root folder name…" : "输入新分组名称，回车确认…"}
              className={`min-w-0 flex-1 bg-transparent text-[11px] outline-none placeholder:text-slate-400 ${
                incognito ? "text-slate-100" : "text-slate-800"
              }`}
            />
            <button
              type="button"
              onClick={() => confirmCreateFolder()}
              className="shrink-0 rounded bg-amber-500 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-amber-600"
            >
              {isEn ? "Add" : "创建"}
            </button>
          </div>
        )}

        {/* Bottom Action Row */}
        <div
          className={`mt-2.5 flex items-center justify-between gap-2 border-t pt-2.5 ${
            incognito ? "border-slate-700" : "border-slate-100"
          }`}
        >
          {onCreateFolder ? (
            <button
              type="button"
              onClick={() => {
                const targetParent =
                  selectedFolder && folders.includes(selectedFolder) ? selectedFolder : null;
                setNewFolderInput("");
                if (targetParent) {
                  if (query) setQuery("");
                  setAddingRootFolder(false);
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
                  setAddingRootFolder((v) => !v);
                }
              }}
              title={
                selectedFolder && folders.includes(selectedFolder)
                  ? isEn
                    ? `Create subfolder inside "${selectedFolder}"`
                    : `在「${selectedFolder}」下新建子分组`
                  : isEn
                    ? "Create top-level folder"
                    : "新建顶层分组"
              }
              className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                incognito
                  ? "border-slate-600 bg-slate-700 text-slate-200 hover:bg-slate-600"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              <FolderPlus className="h-3.5 w-3.5 text-amber-500" />
              <span>{isEn ? "New Folder" : "新建分组"}</span>
            </button>
          ) : (
            <span />
          )}
          <div className="text-[10px] text-slate-400">
            {isEn
              ? "Drag folders or URLs to reorder/nest · + adds subfolder"
              : "支持拖拽文件夹/网址调换与归类 · 点击 + 新建子分组"}
          </div>
        </div>
      </div>
    </div>
  );
}
