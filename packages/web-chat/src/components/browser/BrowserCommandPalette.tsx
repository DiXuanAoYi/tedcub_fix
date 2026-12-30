import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Bookmark,
  Clock,
  Command,
  FileDown,
  Globe,
  Languages,
  PictureInPicture2,
  Plus,
  Search,
  Sparkles,
  Volume2,
  X,
} from "lucide-react";
import type { BrowserTabRecord } from "../../utils/browser-tabs";
import type { BrowserBookmarkRecord } from "../../utils/browser-bookmarks";
import type { BrowserHistoryEntry } from "../../utils/browser-history";

export type BrowserCommandPaletteCategory = "all" | "tab" | "bookmark" | "history" | "action";

export interface BrowserCommandPaletteAction {
  id: string;
  label: string;
  sublabel?: string;
  category: "tab" | "bookmark" | "history" | "action";
  playingAudio?: boolean;
  tabId?: string;
  pinned?: boolean;
  onRun: () => void;
}

export interface BrowserCommandPaletteProps {
  open: boolean;
  isEn: boolean;
  tabs: BrowserTabRecord[];
  activeTabId: string;
  bookmarks: BrowserBookmarkRecord[];
  history: BrowserHistoryEntry[];
  initialCategory?: BrowserCommandPaletteCategory;
  onClose: () => void;
  onSelectTab: (tabId: string) => void;
  onCloseTab?: (tabId: string) => void;
  onOpenUrl: (url: string, background?: boolean) => void;
  onNewTab: () => void;
  onOpenPowerStudio: (tab?: string) => void;
  onExportMarkdown: () => void;
  onExportPdf: () => void;
  onToggleBilingualTranslate: () => void;
  onTriggerVideoPip: () => void;
  onSaveReadLater: () => void;
}

export const BrowserCommandPalette: React.FC<BrowserCommandPaletteProps> = ({
  open,
  isEn,
  tabs,
  activeTabId,
  bookmarks,
  history,
  initialCategory = "all",
  onClose,
  onSelectTab,
  onCloseTab,
  onOpenUrl,
  onNewTab,
  onOpenPowerStudio,
  onExportMarkdown,
  onExportPdf,
  onToggleBilingualTranslate,
  onTriggerVideoPip,
  onSaveReadLater,
}) => {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<BrowserCommandPaletteCategory>(initialCategory);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setCategory(initialCategory);
    setSelectedIdx(0);
    const id = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, [open, initialCategory]);

  const items = useMemo<BrowserCommandPaletteAction[]>(() => {
    const q = query.trim().toLowerCase();
    const out: BrowserCommandPaletteAction[] = [];

    const actions: BrowserCommandPaletteAction[] = [
      {
        id: "act-new-tab",
        category: "action",
        label: isEn ? "New Browser Tab" : "新建标签页",
        sublabel: "Ctrl+T",
        onRun: onNewTab,
      },
      {
        id: "act-translate",
        category: "action",
        label: isEn ? "Toggle Bilingual Immersive Translate" : "开启/关闭沉浸式双语对照翻译",
        sublabel: isEn ? "Translate visible paragraphs in-place" : "段落下方原位双语对照",
        onRun: onToggleBilingualTranslate,
      },
      {
        id: "act-pip",
        category: "action",
        label: isEn ? "Video Picture-in-Picture & Subtitles" : "视频画中画 (PiP) 与字幕提取",
        sublabel: isEn ? "Pop out active HTML5 video" : "弹出悬浮播放并抓取字幕时间轴",
        onRun: onTriggerVideoPip,
      },
      {
        id: "act-export-md",
        category: "action",
        label: isEn ? "Export Current Page to Markdown" : "导出当前网页为 Markdown",
        sublabel: ".md",
        onRun: onExportMarkdown,
      },
      {
        id: "act-export-pdf",
        category: "action",
        label: isEn ? "Export Current Page to PDF" : "导出当前网页为 PDF",
        sublabel: "PrintToPdf",
        onRun: onExportPdf,
      },
      {
        id: "act-readlater",
        category: "action",
        label: isEn ? "Save Permanent Offline Snapshot (Read-Later)" : "保存永久离线快照到稍后读知识库",
        sublabel: "SQLite FTS5",
        onRun: onSaveReadLater,
      },
      {
        id: "act-studio-research",
        category: "action",
        label: isEn ? "Multi-Tab AI Research Matrix" : "打开多标签并行研究与对比矩阵",
        sublabel: "Power Studio",
        onRun: () => onOpenPowerStudio("research"),
      },
      {
        id: "act-studio-network",
        category: "action",
        label: isEn ? "Visual Network Inspector & API Mocks" : "打开网络抓包、cURL/TS 生成与 API Mock",
        sublabel: "Power Studio",
        onRun: () => onOpenPowerStudio("network"),
      },
      {
        id: "act-studio-adblock",
        category: "action",
        label: isEn ? "Adblock Shield & Site Permissions" : "打开广告追踪拦截与站点权限管理",
        sublabel: "Power Studio",
        onRun: () => onOpenPowerStudio("adblock"),
      },
      {
        id: "act-studio-userscripts",
        category: "action",
        label: isEn ? "Userscripts Engine (Tampermonkey)" : "打开油猴脚本引擎 (Userscripts)",
        sublabel: "Power Studio",
        onRun: () => onOpenPowerStudio("userscripts"),
      },
      {
        id: "act-studio-watch",
        category: "action",
        label: isEn ? "Visual Page Watch & Diff Radar" : "打开网页视觉变化监控雷达",
        sublabel: "Power Studio",
        onRun: () => onOpenPowerStudio("watch"),
      },
      {
        id: "act-studio-recorder",
        category: "action",
        label: isEn ? "Live SOP Recorder & Browser MCP" : "打开可视化 SOP 录制回放与 MCP 服务",
        sublabel: "Power Studio",
        onRun: () => onOpenPowerStudio("recorder"),
      },
    ];

    for (const t of tabs) {
      if (q && !(t.title || "").toLowerCase().includes(q) && !t.url.toLowerCase().includes(q)) continue;
      out.push({
        id: `tab-${t.id}`,
        category: "tab",
        tabId: t.id,
        pinned: Boolean(t.pinned),
        label: t.title || t.url,
        sublabel: `${t.id === activeTabId ? (isEn ? "Active · " : "当前 · ") : ""}${t.url}`,
        playingAudio: Boolean(t.isPlayingAudio),
        onRun: () => onSelectTab(t.id),
      });
    }

    for (const act of actions) {
      if (
        q &&
        !act.label.toLowerCase().includes(q) &&
        !(act.sublabel || "").toLowerCase().includes(q)
      ) {
        continue;
      }
      out.push(act);
    }

    for (const b of bookmarks.slice(0, 40)) {
      if (q && !(b.title || "").toLowerCase().includes(q) && !b.url.toLowerCase().includes(q)) continue;
      out.push({
        id: `bm-${b.id}`,
        category: "bookmark",
        label: b.title || b.url,
        sublabel: b.url,
        onRun: () => onOpenUrl(b.url, false),
      });
    }

    for (const h of history.slice(0, 30)) {
      if (q && !(h.title || "").toLowerCase().includes(q) && !h.url.toLowerCase().includes(q)) continue;
      out.push({
        id: `hist-${h.url}-${h.visitedAt}`,
        category: "history",
        label: h.title || h.url,
        sublabel: h.url,
        onRun: () => onOpenUrl(h.url, false),
      });
    }

    if (q) {
      out.push({
        id: "act-search-web",
        category: "action",
        label: isEn ? `Search or open "${query.trim()}"` : `在浏览器中打开或搜索 “${query.trim()}”`,
        sublabel: "Enter",
        onRun: () => onOpenUrl(query.trim(), false),
      });
    }

    const filteredByCat = category === "all" ? out : out.filter((x) => x.category === category);
    return filteredByCat.slice(0, 40);
  }, [
    query,
    category,
    tabs,
    activeTabId,
    bookmarks,
    history,
    isEn,
    onSelectTab,
    onOpenUrl,
    onNewTab,
    onOpenPowerStudio,
    onExportMarkdown,
    onExportPdf,
    onToggleBilingualTranslate,
    onTriggerVideoPip,
    onSaveReadLater,
  ]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  if (!open) return null;

  const runItem = (item?: BrowserCommandPaletteAction) => {
    if (!item) return;
    onClose();
    item.onRun();
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-start justify-center bg-black/45 pt-[11vh] backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        data-tedcub-cutout="true"
        className="flex w-[min(620px,92vw)] flex-col overflow-hidden rounded-2xl border shadow-2xl"
        style={{
          backgroundColor: "var(--tc-surface-elevated)",
          borderColor: "var(--tc-border)",
          color: "var(--tc-ink)",
        }}
      >
        <div
          className="flex items-center gap-2.5 border-b px-3.5 py-2.5"
          style={{ borderColor: "var(--tc-border)" }}
        >
          <Search className="h-4 w-4 shrink-0 opacity-60" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setSelectedIdx((prev) => (items.length ? (prev + 1) % items.length : 0));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSelectedIdx((prev) => (items.length ? (prev - 1 + items.length) % items.length : 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                runItem(items[selectedIdx] ?? items[0]);
              }
            }}
            placeholder={
              isEn
                ? "Search tabs, bookmarks, history, or browser commands... (Ctrl+K)"
                : "搜索已开标签页、收藏夹、历史记录或浏览器超级命令... (Ctrl+K)"
            }
            className="w-full bg-transparent text-[13px] outline-none"
            style={{ color: "var(--tc-ink)" }}
          />
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 opacity-60 transition hover:opacity-100"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div
          className="flex items-center gap-1 border-b px-3 py-1.5 text-[11px]"
          style={{ borderColor: "var(--tc-border)" }}
        >
          {(
            [
              ["all", isEn ? "All" : "全部"],
              ["tab", isEn ? `Tabs (${tabs.length})` : `标签页 (${tabs.length})`],
              ["bookmark", isEn ? "Bookmarks" : "收藏"],
              ["history", isEn ? "History" : "历史"],
              ["action", isEn ? "Commands" : "命令"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setCategory(id);
                setSelectedIdx(0);
              }}
              className="rounded-lg px-2 py-0.5 font-medium transition"
              style={{
                backgroundColor: category === id ? "rgba(59,130,246,0.16)" : "transparent",
                color: category === id ? "var(--tc-accent, #3b82f6)" : "var(--tc-ink-muted, var(--tc-ink))",
              }}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="max-h-[56vh] overflow-y-auto p-1.5">
          {items.length === 0 ? (
            <div className="py-8 text-center text-[12px] opacity-60">
              {isEn ? "No matching tabs or commands" : "未找到匹配的标签页或命令"}
            </div>
          ) : (
            items.map((item, idx) => {
              const active = idx === selectedIdx;
              return (
                <div
                  key={item.id}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left transition"
                  style={{
                    backgroundColor: active ? "var(--tc-hover, rgba(148,163,184,0.14))" : "transparent",
                    color: "var(--tc-ink)",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => runItem(item)}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                  >
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-current/15 opacity-80">
                      {item.category === "tab" ? (
                        <Globe className="h-3.5 w-3.5" />
                      ) : item.category === "bookmark" ? (
                        <Bookmark className="h-3.5 w-3.5" />
                      ) : item.category === "history" ? (
                        <Clock className="h-3.5 w-3.5" />
                      ) : item.id === "act-translate" ? (
                        <Languages className="h-3.5 w-3.5" />
                      ) : item.id === "act-pip" ? (
                        <PictureInPicture2 className="h-3.5 w-3.5" />
                      ) : item.id === "act-export-md" || item.id === "act-export-pdf" ? (
                        <FileDown className="h-3.5 w-3.5" />
                      ) : item.id === "act-new-tab" ? (
                        <Plus className="h-3.5 w-3.5" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 truncate text-[12.5px] font-medium">
                        <span className="truncate">{item.label}</span>
                        {item.playingAudio && (
                          <Volume2 className="h-3 w-3 shrink-0 text-emerald-500" />
                        )}
                      </div>
                      {item.sublabel && (
                        <div className="truncate text-[11px] opacity-60">{item.sublabel}</div>
                      )}
                    </div>
                  </button>
                  {item.category === "tab" && item.tabId && !item.pinned && onCloseTab && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onCloseTab(item.tabId!);
                      }}
                      title={isEn ? "Close tab" : "关闭标签"}
                      className="shrink-0 rounded p-1 opacity-55 transition hover:bg-rose-500/15 hover:text-rose-500 hover:opacity-100"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                  <span className="shrink-0 rounded-md border border-current/15 px-1.5 py-0.5 text-[10px] opacity-65">
                    {item.category === "tab"
                      ? isEn ? "Tab" : "标签"
                      : item.category === "bookmark"
                        ? isEn ? "Bookmark" : "收藏"
                        : item.category === "history"
                          ? isEn ? "History" : "历史"
                          : isEn ? "Command" : "命令"}
                  </span>
                </div>
              );
            })
          )}
        </div>

        <div
          className="flex items-center justify-between border-t px-3.5 py-1.5 text-[10.5px] opacity-65"
          style={{ borderColor: "var(--tc-border)" }}
        >
          <span className="inline-flex items-center gap-1">
            <Command className="h-3 w-3" />
            {isEn ? "↑↓ Navigate · Enter Execute · Esc Close" : "↑↓ 选择 · Enter 执行 · Esc 关闭"}
          </span>
          <span>{isEn ? "Ctrl+1..9 Switch Tabs" : "Ctrl+1..9 快速切标签"}</span>
        </div>
      </div>
    </div>
  );
};
