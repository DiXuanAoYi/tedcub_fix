import React, { useMemo, useState } from "react";
import {
  Camera,
  Download,
  ExternalLink,
  Layers,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {
  DEFAULT_STASH_CATEGORY,
  estimateSavedMemoryLabel,
  filterStashedTabs,
  listStashCategories,
  tabStashToMarkdown,
  type BrowserTabStashState,
} from "../../utils/browser-tab-stash";
import { useHoverIntentPopover } from "./useHoverIntentPopover";

interface BrowserTabManagerPopoverProps {
  open: boolean;
  isEn: boolean;
  incognito: boolean;
  stashState: BrowserTabStashState;
  popoverRef: React.RefObject<HTMLDivElement | null>;
  onToggle: () => void;
  onClose: () => void;
  onStashScope: (scope: "current" | "background" | "right", category: string) => void;
  onRestoreUrl: (url: string, title?: string) => void;
  onRestoreBatch: (tabs: Array<{ url: string; title?: string }>) => void;
  onRemoveStashed: (id: string) => void;
  onClearCategory: (category?: string) => void;
  onTakeSnapshot: (label?: string) => void;
  onRemoveSnapshot: (id: string) => void;
}

function downloadMd(name: string, text: string) {
  const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function BrowserTabManagerPopover({
  open,
  isEn,
  incognito,
  stashState,
  popoverRef,
  onToggle,
  onClose,
  onStashScope,
  onRestoreUrl,
  onRestoreBatch,
  onRemoveStashed,
  onClearCategory,
  onTakeSnapshot,
  onRemoveSnapshot,
}: BrowserTabManagerPopoverProps) {
  const [mode, setMode] = useState<"stash" | "snapshots">("stash");
  const [query, setQuery] = useState("");
  const [selectedCat, setSelectedCat] = useState("");
  const [targetCat, setTargetCat] = useState(DEFAULT_STASH_CATEGORY);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const hoverIntent = useHoverIntentPopover(open, onClose);
  const categories = useMemo(() => listStashCategories(stashState), [stashState]);
  const filtered = useMemo(
    () => filterStashedTabs(stashState.items, query, selectedCat),
    [stashState.items, query, selectedCat],
  );
  const totalCount = stashState.items.length;

  const handleExportClick = () => {
    if (mode === "snapshots") {
      if (stashState.snapshots.length === 0) {
        setExportNotice(
          isEn ? "No snapshots to export" : "当前暂无可下载的会话快照内容",
        );
        window.setTimeout(() => setExportNotice(null), 2400);
        return;
      }
      const lines = ["# 内置浏览器会话快照", ""];
      for (const snap of stashState.snapshots) {
        lines.push(`## ${snap.label} (${snap.tabs.length})`);
        for (const t of snap.tabs) {
          lines.push(`- [${t.title || t.url}](${t.url})`);
        }
        lines.push("");
      }
      downloadMd(
        `tedcub-snapshots-${new Date().toISOString().slice(0, 10)}.md`,
        lines.join("\n"),
      );
      return;
    }

    if (filtered.length === 0) {
      setExportNotice(
        isEn ? "No stashed tabs to export" : "当前暂无可下载的标签页内容",
      );
      window.setTimeout(() => setExportNotice(null), 2400);
      return;
    }
    downloadMd(
      `tedcub-tabs-${new Date().toISOString().slice(0, 10)}.md`,
      tabStashToMarkdown(filtered),
    );
  };

  return (
    <div
      ref={popoverRef}
      onMouseEnter={hoverIntent.onMouseEnter}
      onMouseLeave={hoverIntent.onMouseLeave}
      className="relative shrink-0"
    >
      <button
        type="button"
        onClick={onToggle}
        title={isEn ? "Tab Manager & Stash" : "标签页管理与收纳（参考 ClearClip Tab Stash）"}
        aria-label={isEn ? "Tab Manager" : "标签页管理"}
        className={`relative rounded-md p-1 transition ${
          open
            ? incognito
              ? "bg-slate-700 text-amber-300"
              : "bg-indigo-100 text-indigo-700"
            : incognito
              ? "text-slate-300 hover:bg-slate-700 hover:text-white"
              : "text-slate-500 hover:bg-slate-100 hover:text-slate-900"
        }`}
      >
        <Layers className="h-3.5 w-3.5" />
        {totalCount > 0 && (
          <span className="absolute -right-1 -top-1 rounded-full bg-indigo-600 px-1 text-[8.5px] font-semibold leading-tight text-white">
            {totalCount > 99 ? "99+" : totalCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-full z-[92] pt-1.5">
        <div data-tedcub-cutout="true" className="flex max-h-[68vh] w-[390px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-xl border border-[var(--tc-border)] bg-[var(--tc-surface-elevated)] text-[var(--tc-ink)] shadow-xl">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold">
              <Layers className="h-3.5 w-3.5 text-indigo-500" />
              <span>{isEn ? "Tab Manager" : "标签页管理"}</span>
              {totalCount > 0 && (
                <span className="rounded-full bg-indigo-50 px-1.5 text-[10px] font-medium text-indigo-600">
                  {isEn
                    ? `${totalCount} · ~${estimateSavedMemoryLabel(totalCount)} saved`
                    : `${totalCount} 页 · 约省 ${estimateSavedMemoryLabel(totalCount)}`}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleExportClick}
                title={isEn ? "Export Markdown" : "导出 Markdown"}
                className="rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <Download className="h-3.5 w-3.5" />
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

          {exportNotice && (
            <div className="border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-medium text-amber-800">
              {exportNotice}
            </div>
          )}

          {/* Mode tabs */}
          <div className="flex border-b border-slate-100 px-2.5 pt-1.5 text-[11px] font-medium">
            <button
              type="button"
              onClick={() => setMode("stash")}
              className={`border-b-2 px-2.5 pb-1.5 transition ${
                mode === "stash"
                  ? "border-indigo-500 text-indigo-600"
                  : "border-transparent text-slate-500 hover:text-slate-800"
              }`}
            >
              {isEn ? `Stashed (${stashState.items.length})` : `已收纳 (${stashState.items.length})`}
            </button>
            <button
              type="button"
              onClick={() => setMode("snapshots")}
              className={`border-b-2 px-2.5 pb-1.5 transition ${
                mode === "snapshots"
                  ? "border-indigo-500 text-indigo-600"
                  : "border-transparent text-slate-500 hover:text-slate-800"
              }`}
            >
              {isEn ? `Snapshots (${stashState.snapshots.length})` : `会话快照 (${stashState.snapshots.length})`}
            </button>
          </div>

          {mode === "stash" ? (
            <>
              {/* Quick Stash Controls */}
              <div className="space-y-1.5 border-b border-slate-100 bg-slate-50/70 px-2.5 py-2 text-[10.5px]">
                <div className="flex items-center gap-1.5">
                  <span className="shrink-0 text-slate-500">{isEn ? "Category:" : "收纳分类:"}</span>
                  <input
                    value={targetCat}
                    onChange={(e) => setTargetCat(e.target.value)}
                    placeholder={DEFAULT_STASH_CATEGORY}
                    className="min-w-0 flex-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] outline-none focus:border-indigo-400"
                  />
                </div>
                <div className="grid grid-cols-3 gap-1">
                  <button
                    type="button"
                    onClick={() => onStashScope("current", targetCat)}
                    className="rounded-md border border-slate-200 bg-white px-1.5 py-1 font-medium text-slate-700 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700"
                  >
                    {isEn ? "Stash Current" : "收起当前页"}
                  </button>
                  <button
                    type="button"
                    onClick={() => onStashScope("right", targetCat)}
                    className="rounded-md border border-slate-200 bg-white px-1.5 py-1 font-medium text-slate-700 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700"
                  >
                    {isEn ? "Stash Right" : "收起右侧页"}
                  </button>
                  <button
                    type="button"
                    onClick={() => onStashScope("background", targetCat)}
                    className="rounded-md border border-indigo-200 bg-indigo-50 px-1.5 py-1 font-medium text-indigo-700 hover:bg-indigo-100"
                  >
                    {isEn ? "Stash Bg" : "收起后台页"}
                  </button>
                </div>
              </div>

              {/* Search & category filter */}
              <div className="space-y-1.5 border-b border-slate-100 px-2.5 py-2">
                <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 focus-within:border-indigo-400 focus-within:bg-white">
                  <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={isEn ? "Search stashed tabs…" : "搜索已收纳标签…"}
                    className="min-w-0 flex-1 bg-transparent text-[11px] outline-none"
                  />
                  {query && (
                    <button type="button" onClick={() => setQuery("")} className="text-slate-400 hover:text-slate-700">
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
                {categories.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setSelectedCat("")}
                      className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        !selectedCat ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                      }`}
                    >
                      {isEn ? "All" : "全部"}
                    </button>
                    {categories.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setSelectedCat(cat === selectedCat ? "" : cat)}
                        className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                          selectedCat === cat ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                    {filtered.length > 1 && (
                      <button
                        type="button"
                        onClick={() => onRestoreBatch(filtered)}
                        className="ml-auto rounded px-1.5 py-0.5 text-[10px] font-medium text-indigo-600 hover:bg-indigo-50"
                      >
                        {isEn ? "Open all" : "全部还原"}
                      </button>
                    )}
                    {totalCount > 0 && (
                      <button
                        type="button"
                        onClick={() => onClearCategory(selectedCat || undefined)}
                        className="rounded px-1.5 py-0.5 text-[10px] font-medium text-rose-600 hover:bg-rose-50"
                      >
                        {isEn ? "Clear" : "清空"}
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Stashed list */}
              <div className="min-h-0 flex-1 overflow-y-auto">
                {filtered.length === 0 ? (
                  <div className="px-4 py-8 text-center text-[11.5px] text-slate-400">
                    {isEn ? "No stashed tabs yet" : "暂无已收纳的标签页"}
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {filtered.map((it) => (
                      <div key={it.id} className="group flex items-center gap-2 px-3 py-2 hover:bg-slate-50">
                        <button
                          type="button"
                          onClick={() => {
                            onRestoreUrl(it.url, it.title);
                            onRemoveStashed(it.id);
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="truncate text-[11.5px] font-medium text-slate-800">
                            {it.title || it.url}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-slate-400">
                            <span className="rounded bg-slate-100 px-1 py-0.2 text-[9px] text-slate-500">
                              {it.category || DEFAULT_STASH_CATEGORY}
                            </span>
                            <span className="truncate font-mono">{it.url}</span>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveStashed(it.id)}
                          className="shrink-0 rounded p-1 text-slate-300 opacity-0 hover:bg-rose-50 hover:text-rose-600 group-hover:opacity-100"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="border-b border-slate-100 bg-slate-50/70 px-2.5 py-2">
                <button
                  type="button"
                  onClick={() => onTakeSnapshot()}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[11.5px] font-medium text-white transition hover:bg-indigo-700"
                >
                  <Camera className="h-3.5 w-3.5" />
                  <span>{isEn ? "Save Snapshot of Current Tabs" : "立即保存当前全部标签页快照"}</span>
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">
                {stashState.snapshots.length === 0 ? (
                  <div className="px-4 py-8 text-center text-[11.5px] text-slate-400">
                    {isEn ? "No snapshots yet" : "暂无会话快照"}
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {stashState.snapshots.map((snap) => (
                      <div key={snap.id} className="flex items-center justify-between gap-2 px-3 py-2.5 hover:bg-slate-50">
                        <div className="min-w-0">
                          <div className="truncate text-[11.5px] font-medium text-slate-800">{snap.label}</div>
                          <div className="text-[10px] text-slate-400">
                            {new Date(snap.createdAt).toLocaleString()} · {snap.tabs.length} {isEn ? "tabs" : "页"}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              onRestoreBatch(snap.tabs);
                              onClose();
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1 text-[10.5px] font-medium text-indigo-700 hover:bg-indigo-100"
                          >
                            <ExternalLink className="h-3 w-3" />
                            <span>{isEn ? "Restore" : "恢复"}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onRemoveSnapshot(snap.id)}
                            className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
        </div>
      )}
    </div>
  );
}
