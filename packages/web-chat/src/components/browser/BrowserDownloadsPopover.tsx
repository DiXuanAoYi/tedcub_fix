import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Download,
  ExternalLink,
  EyeOff,
  File,
  FileCode,
  FileText,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Link2,
  Package,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Trash2,
  X,
} from "lucide-react";
import type {
  NativeBrowserDownloadAction,
  NativeBrowserDownloadState,
} from "../../shell-bridge";

type ExtendedDownloadState = NativeBrowserDownloadState | "pending_confirm";
type ExtendedDownloadAction = NativeBrowserDownloadAction | "keep" | "discard";
import {
  classifyDownloadCategory,
  computeDownloadProgress,
  extractDownloadHost,
  filterDownloads,
  formatDownloadBytes,
  formatDownloadEta,
  formatDownloadSpeed,
  isDangerousDownloadFile,
  isDownloadActiveState,
  summarizeDownloads,
  type BrowserDownloadCategory,
  type BrowserDownloadRecord,
} from "../../utils/browser-downloads";
import { useHoverIntentPopover } from "./useHoverIntentPopover";

export interface BrowserDownloadsPopoverProps {
  open: boolean;
  isEn: boolean;
  isNativeEngine: boolean;
  incognito: boolean;
  downloads: BrowserDownloadRecord[];
  hasUnseenComplete: boolean;
  feedback?: string | null;
  feedbackTone?: "ok" | "error";
  popoverRef: React.RefObject<HTMLDivElement | null>;
  onToggle: () => void;
  onClose: () => void;
  onAction: (id: string, action: NativeBrowserDownloadAction) => void;
  onStartDownload: (url: string) => Promise<{ ok: boolean; error?: string }>;
  onRetryDownload: (item: BrowserDownloadRecord) => void;
  onClearFinished: () => void;
  onOpenDownloadsFolder: () => void;
  onOpenSettings: () => void;
}

const CATEGORY_TABS: Array<{
  id: BrowserDownloadCategory;
  zh: string;
  en: string;
}> = [
  { id: "all", zh: "全部", en: "All" },
  { id: "active", zh: "进行中", en: "Active" },
  { id: "document", zh: "文档", en: "Docs" },
  { id: "archive", zh: "压缩包", en: "Archives" },
  { id: "installer", zh: "安装包", en: "Installers" },
  { id: "image", zh: "图片", en: "Images" },
  { id: "media", zh: "音视频", en: "Media" },
  { id: "code", zh: "代码", en: "Code" },
  { id: "other", zh: "其他", en: "Other" },
];

function renderCategoryIcon(fileName: string, mimeType?: string) {
  const cat = classifyDownloadCategory(fileName, mimeType);
  switch (cat) {
    case "document":
      return <FileText className="h-4 w-4 text-sky-600" />;
    case "image":
      return <ImageIcon className="h-4 w-4 text-emerald-600" />;
    case "archive":
      return <Archive className="h-4 w-4 text-amber-600" />;
    case "installer":
      return <Package className="h-4 w-4 text-violet-600" />;
    case "media":
      return <Film className="h-4 w-4 text-rose-500" />;
    case "code":
      return <FileCode className="h-4 w-4 text-indigo-600" />;
    default:
      return <File className="h-4 w-4 text-slate-500" />;
  }
}

function formatShortTime(ts?: number): string {
  if (!ts || !Number.isFinite(ts)) return "";
  try {
    const d = new Date(ts);
    const now = new Date();
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    if (sameDay) return `${hh}:${mm}`;
    return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
  } catch {
    return "";
  }
}

export function BrowserDownloadsPopover({
  open,
  isEn,
  isNativeEngine,
  incognito,
  downloads,
  hasUnseenComplete,
  feedback,
  feedbackTone = "ok",
  popoverRef,
  onToggle,
  onClose,
  onAction,
  onStartDownload,
  onRetryDownload,
  onClearFinished,
  onOpenDownloadsFolder,
  onOpenSettings,
}: BrowserDownloadsPopoverProps) {
  const [category, setCategory] = useState<BrowserDownloadCategory>("all");
  const [query, setQuery] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [urlInput, setUrlInput] = useState("");
  const [urlBusy, setUrlBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [confirmOpenId, setConfirmOpenId] = useState<string | null>(null);

  const summary = useMemo(() => summarizeDownloads(downloads), [downloads]);
  const filtered = useMemo(
    () => filterDownloads(downloads, { category, query }),
    [downloads, category, query],
  );

  const activeBadgeCount = summary.activeCount + summary.pausedCount;
  const pendingConfirmCount = useMemo(
    () =>
      downloads.filter(
        (d) => (d.state as ExtendedDownloadState) === "pending_confirm",
      ).length,
    [downloads],
  );
  const hasFinished =
    summary.completedCount + summary.failedCount - pendingConfirmCount > 0;
  const ringPct = summary.aggregateProgress ?? 0;
  const ringCirc = 2 * Math.PI * 10;
  const ringOffset = ringCirc * (1 - Math.max(0, Math.min(100, ringPct)) / 100);

  const dispatchDownloadAction = (id: string, action: ExtendedDownloadAction) => {
    (onAction as (targetId: string, act: ExtendedDownloadAction) => void)(id, action);
  };

  const handleSubmitUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed || urlBusy) return;
    if (!/^https?:\/\//i.test(trimmed)) {
      setLocalError(
        isEn
          ? "Please enter a valid http:// or https:// URL."
          : "请输入有效的 http:// 或 https:// 下载地址。",
      );
      return;
    }
    setLocalError(null);
    setUrlBusy(true);
    try {
      const res = await onStartDownload(trimmed);
      if (res.ok) {
        setUrlInput("");
        setAddOpen(false);
      } else {
        setLocalError(
          res.error || (isEn ? "Failed to start download." : "启动下载失败。"),
        );
      }
    } finally {
      setUrlBusy(false);
    }
  };

  const handleOpenItem = (item: BrowserDownloadRecord) => {
    if (isDangerousDownloadFile(item.fileName) && confirmOpenId !== item.id) {
      setConfirmOpenId(item.id);
      return;
    }
    setConfirmOpenId(null);
    onAction(item.id, "open");
  };

  const handleClearFinishedClick = () => {
    setConfirmOpenId(null);
    onClearFinished();
  };

  const hoverIntent = useHoverIntentPopover(open, onClose);

  return (
    <div
      className="relative"
      ref={popoverRef}
      onMouseEnter={hoverIntent.onMouseEnter}
      onMouseLeave={hoverIntent.onMouseLeave}
    >
      <button
        type="button"
        onClick={onToggle}
        title={
          pendingConfirmCount > 0
            ? isEn
              ? `Downloads (${pendingConfirmCount} awaiting confirmation)`
              : `下载管理（${pendingConfirmCount} 项「谨慎」文件待确认保留）`
            : summary.activeCount > 0
              ? isEn
                ? `Downloads (${summary.activeCount} active${summary.totalSpeedBytesPerSec > 0 ? ` · ${formatDownloadSpeed(summary.totalSpeedBytesPerSec)}` : ""})`
                : `下载管理（${summary.activeCount} 项进行中${summary.totalSpeedBytesPerSec > 0 ? ` · ${formatDownloadSpeed(summary.totalSpeedBytesPerSec)}` : ""}）`
              : isEn
                ? "Downloads (Ctrl+J / Cmd+J)"
                : "下载管理（Ctrl+J / Cmd+J）"
        }
        aria-label={isEn ? "Downloads" : "下载管理"}
        aria-expanded={open}
        className={`relative inline-flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-md border transition ${
          open
            ? incognito
              ? "border-amber-400/70 bg-slate-700 text-amber-200"
              : "border-indigo-300 bg-indigo-50 text-indigo-700"
            : pendingConfirmCount > 0
              ? incognito
                ? "border-amber-400/70 bg-amber-950/50 text-amber-200 hover:bg-slate-700"
                : "border-amber-300 bg-amber-50/80 text-amber-700 hover:bg-amber-100/80"
              : incognito
                ? "border-slate-600 bg-slate-700/70 text-slate-200 hover:bg-slate-700 hover:text-white"
                : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900"
        }`}
      >
        {summary.activeCount > 0 && summary.aggregateProgress !== null && (
          <svg
            className="pointer-events-none absolute inset-0 h-full w-full -rotate-90"
            viewBox="0 0 24 24"
          >
            <circle
              cx="12"
              cy="12"
              r="10"
              fill="none"
              stroke="currentColor"
              strokeOpacity="0.16"
              strokeWidth="1.8"
            />
            <circle
              cx="12"
              cy="12"
              r="10"
              fill="none"
              stroke="#4f46e5"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeDasharray={ringCirc}
              strokeDashoffset={ringOffset}
            />
          </svg>
        )}
        <Download
          className={`h-3.5 w-3.5 ${
            pendingConfirmCount > 0 && summary.activeCount === 0
              ? "text-amber-600"
              : summary.activeCount > 0
                ? "text-indigo-600"
                : ""
          }`}
        />
        {pendingConfirmCount > 0 ? (
          <span className="pointer-events-none absolute -right-1 -top-1 inline-flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-amber-500 px-1 text-[9px] font-bold leading-none text-white shadow-xs">
            <span className="absolute inset-0 animate-ping rounded-full bg-amber-400 opacity-75" />
            <span className="relative">{pendingConfirmCount > 9 ? "9+" : pendingConfirmCount}</span>
          </span>
        ) : activeBadgeCount > 0 ? (
          <span className="pointer-events-none absolute -right-1 -top-1 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-indigo-600 px-1 text-[9px] font-semibold leading-none text-white shadow-xs">
            {activeBadgeCount > 9 ? "9+" : activeBadgeCount}
          </span>
        ) : hasUnseenComplete ? (
          <span className="pointer-events-none absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-white" />
        ) : null}
      </button>

      {open && (
        <div className="absolute right-0 top-full z-50 pt-1.5">
        <div
          data-tedcub-cutout="true"
          className="flex w-[356px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-xl border border-[var(--tc-border)] bg-[var(--tc-surface-elevated)] text-[var(--tc-ink)] shadow-xl"
          role="dialog"
          aria-label={isEn ? "Download manager" : "下载管理面板"}
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-3 py-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold text-slate-800">
                <Download className="h-3.5 w-3.5 text-indigo-600" />
                <span>{isEn ? "Downloads" : "下载管理"}</span>
                {summary.total > 0 && (
                  <span className="rounded bg-slate-200/70 px-1 py-0.2 font-mono text-[10px] font-medium text-slate-600">
                    {summary.total}
                  </span>
                )}
              </div>
              <div className="truncate text-[10px] text-slate-500">
                {summary.activeCount > 0 ? (
                  <span>
                    {isEn
                      ? `${summary.activeCount} downloading`
                      : `${summary.activeCount} 项下载中`}
                    {summary.totalSpeedBytesPerSec > 0
                      ? ` · ${formatDownloadSpeed(summary.totalSpeedBytesPerSec)}`
                      : ""}
                    {summary.aggregateProgress !== null
                      ? ` · ${summary.aggregateProgress}%`
                      : ""}
                  </span>
                ) : pendingConfirmCount > 0 ? (
                  <span className="font-medium text-amber-700">
                    {isEn
                      ? `${pendingConfirmCount} downloaded · confirm to keep`
                      : `${pendingConfirmCount} 项「谨慎」文件待确认是否保留`}
                  </span>
                ) : summary.pausedCount > 0 ? (
                  <span>
                    {isEn
                      ? `${summary.pausedCount} paused`
                      : `${summary.pausedCount} 项已暂停`}
                  </span>
                ) : isNativeEngine ? (
                  <span>
                    {isEn
                      ? "Managed by built-in browser engine"
                      : "由内置浏览器原生引擎接管"}
                  </span>
                ) : (
                  <span>
                    {isEn
                      ? "Desktop shell enables native download control"
                      : "桌面端壳层支持完整原生下载管理"}
                  </span>
                )}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
              {isNativeEngine && (
                <button
                  type="button"
                  onClick={() => {
                    setAddOpen((v) => !v);
                    setLocalError(null);
                  }}
                  title={isEn ? "New download from URL" : "粘贴 URL 新建下载"}
                  className={`rounded-md p-1 transition ${
                    addOpen
                      ? "bg-indigo-100 text-indigo-700"
                      : "text-slate-500 hover:bg-slate-200/70 hover:text-slate-800"
                  }`}
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              )}
              {isNativeEngine && (
                <button
                  type="button"
                  onClick={onOpenDownloadsFolder}
                  title={isEn ? "Open downloads folder" : "打开下载目录"}
                  className="rounded-md p-1 text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-800"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                </button>
              )}
              {hasFinished && (
                <button
                  type="button"
                  onClick={handleClearFinishedClick}
                  title={isEn ? "Clear finished records" : "清空已完成/已中断记录"}
                  className="rounded-md p-1 text-slate-500 transition hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={onOpenSettings}
                title={isEn ? "Download settings" : "下载设置"}
                className="rounded-md p-1 text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-800"
              >
                <Settings className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={onClose}
                title={isEn ? "Close" : "关闭"}
                className="rounded-md p-1 text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Inline new URL download form */}
          {addOpen && isNativeEngine && (
            <form
              onSubmit={(e) => void handleSubmitUrl(e)}
              className="flex items-center gap-1.5 border-b border-indigo-100 bg-indigo-50/60 px-2.5 py-2"
            >
              <Link2 className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
              <input
                type="text"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder={
                  isEn
                    ? "Paste http(s):// file URL…"
                    : "粘贴 http(s):// 文件直链回车下载…"
                }
                autoFocus
                className="min-w-0 flex-1 rounded border border-indigo-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-800 outline-none focus:border-indigo-400"
              />
              <button
                type="submit"
                disabled={urlBusy || !urlInput.trim()}
                className="shrink-0 rounded bg-indigo-600 px-2 py-1 text-[10.5px] font-medium text-white transition hover:bg-indigo-700 disabled:opacity-50"
              >
                {urlBusy ? (isEn ? "…" : "启动中") : isEn ? "Start" : "下载"}
              </button>
            </form>
          )}

          {/* Feedback banner */}
          {(localError || feedback) && (
            <div
              className={`border-b px-3 py-1.5 text-[10.5px] leading-snug ${
                localError || feedbackTone === "error"
                  ? "border-rose-100 bg-rose-50 text-rose-700"
                  : "border-emerald-100 bg-emerald-50 text-emerald-700"
              }`}
            >
              {localError || feedback}
            </div>
          )}

          {/* Search & Category filter */}
          {downloads.length > 0 && (
            <div className="space-y-1.5 border-b border-slate-100 px-2.5 py-2">
              <div className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50/70 px-2 py-1 focus-within:border-indigo-300 focus-within:bg-white">
                <Search className="h-3 w-3 shrink-0 text-slate-400" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={isEn ? "Filter by filename or URL…" : "按文件名、来源域名或路径筛选…"}
                  className="min-w-0 flex-1 bg-transparent text-[11px] text-slate-800 outline-none placeholder:text-slate-400"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    className="text-slate-400 hover:text-slate-600"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
              <div className="flex gap-1 overflow-x-auto pb-0.5 [scrollbar-width:none]">
                {CATEGORY_TABS.map((tab) => {
                  const active = category === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setCategory(tab.id)}
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium transition ${
                        active
                          ? "bg-slate-900 text-white"
                          : "bg-slate-100 text-slate-600 hover:bg-slate-200/80"
                      }`}
                    >
                      {isEn ? tab.en : tab.zh}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* List */}
          <div className="max-h-[340px] min-h-[120px] overflow-y-auto">
            {filtered.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-1.5 px-6 py-9 text-center">
                <Download className="h-6 w-6 text-slate-300" />
                <div className="text-[11.5px] font-medium text-slate-500">
                  {downloads.length === 0
                    ? isEn
                      ? "No downloads yet"
                      : "暂无下载记录"
                    : isEn
                      ? "No matching downloads"
                      : "没有符合筛选条件的记录"}
                </div>
                <div className="text-[10px] leading-relaxed text-slate-400">
                  {downloads.length === 0
                    ? isNativeEngine
                      ? isEn
                        ? "Files downloaded in the built-in browser will appear here. Click + to paste a URL."
                        : "在内置浏览器中触发下载后会实时出现在此处，也可点击右上角 + 粘贴直链下载。"
                      : isEn
                        ? "Running in web/iframe mode. Use the desktop app for native download tracking."
                        : "当前为网页/iframe 模式，使用桌面客户端可自动追踪并控制原生下载任务。"
                    : isEn
                      ? "Try clearing the search query or switching category."
                      : "试试清空搜索关键词或切换分类。"}
                </div>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {filtered.map((item) => {
                  const pct = computeDownloadProgress(
                    item.bytesReceived,
                    item.totalBytes,
                  );
                  const dangerous = isDangerousDownloadFile(item.fileName);
                  const host = extractDownloadHost(item.url);
                  const active = isDownloadActiveState(item.state);
                  const isPendingConfirm =
                    (item.state as ExtendedDownloadState) === "pending_confirm";
                  const confirmingOpen = confirmOpenId === item.id;

                  let statusLine = "";
                  if (isPendingConfirm) {
                    const sizeBytes =
                      item.totalBytes > 0 ? item.totalBytes : item.bytesReceived;
                    statusLine = [
                      isEn
                        ? "Downloaded — confirm whether to keep"
                        : "已下载完毕 · 「谨慎」文件待确认是否保留",
                      sizeBytes > 0 ? formatDownloadBytes(sizeBytes) : "",
                      host,
                    ]
                      .filter(Boolean)
                      .join(" · ");
                  } else if (item.state === "in_progress") {
                    const sizePart =
                      item.totalBytes > 0
                        ? `${formatDownloadBytes(item.bytesReceived)} / ${formatDownloadBytes(item.totalBytes)}`
                        : formatDownloadBytes(item.bytesReceived);
                    const speedPart = item.speedBytesPerSec
                      ? formatDownloadSpeed(item.speedBytesPerSec)
                      : "";
                    const etaPart = item.etaSeconds
                      ? isEn
                        ? `${formatDownloadEta(item.etaSeconds)} left`
                        : `剩余 ${formatDownloadEta(item.etaSeconds)}`
                      : "";
                    statusLine = [
                      pct !== null ? `${pct}%` : "",
                      sizePart,
                      speedPart,
                      etaPart,
                    ]
                      .filter(Boolean)
                      .join(" · ");
                  } else if (item.state === "paused") {
                    const sizePart =
                      item.totalBytes > 0
                        ? `${formatDownloadBytes(item.bytesReceived)} / ${formatDownloadBytes(item.totalBytes)}`
                        : formatDownloadBytes(item.bytesReceived);
                    statusLine = [isEn ? "Paused" : "已暂停", sizePart]
                      .filter(Boolean)
                      .join(" · ");
                  } else if (item.state === "completed") {
                    const sizeBytes =
                      item.totalBytes > 0 ? item.totalBytes : item.bytesReceived;
                    statusLine = [
                      formatDownloadBytes(sizeBytes),
                      host,
                      formatShortTime(item.completedAt || item.startedAt),
                    ]
                      .filter(Boolean)
                      .join(" · ");
                  } else if (item.state === "cancelled") {
                    statusLine = [
                      isEn ? "Cancelled" : "已取消",
                      host,
                      formatShortTime(item.completedAt || item.startedAt),
                    ]
                      .filter(Boolean)
                      .join(" · ");
                  } else {
                    statusLine = [
                      item.error || (isEn ? "Interrupted" : "已中断"),
                      host,
                    ]
                      .filter(Boolean)
                      .join(" · ");
                  }

                  return (
                    <div
                      key={item.id}
                      className={`browser-popover-item group px-3 py-2 transition ${
                        isPendingConfirm
                          ? "border-l-2 border-l-amber-500 bg-amber-50/50 hover:bg-amber-50/80"
                          : "hover:bg-slate-50/90"
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-100 bg-slate-50">
                          {renderCategoryIcon(item.fileName, item.mimeType)}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1">
                            <span
                              title={`${item.fileName}\n${item.savePath || item.url}`}
                              className="min-w-0 truncate text-[11.5px] font-medium text-slate-800"
                            >
                              {item.fileName}
                            </span>
                            {(dangerous || isPendingConfirm) && (
                              <span
                                title={
                                  isPendingConfirm
                                    ? isEn
                                      ? "Downloaded risky file awaiting confirmation"
                                      : "检测到「谨慎」风险文件，请确认是否保留"
                                    : isEn
                                      ? "Executable or script file — review before opening"
                                      : "可执行或脚本文件，打开前请确认来源可信"
                                }
                                className="inline-flex shrink-0 items-center gap-0.5 rounded bg-amber-50 px-1 py-0.2 text-[9px] font-semibold text-amber-700 ring-1 ring-amber-200/80"
                              >
                                <AlertTriangle className="h-2.5 w-2.5" />
                                {isEn ? "Risk" : "谨慎"}
                              </span>
                            )}
                            {item.incognito && (
                              <span
                                title={isEn ? "Downloaded in incognito tab" : "来自无痕标签页"}
                                className="inline-flex shrink-0 items-center text-slate-400"
                              >
                                <EyeOff className="h-2.5 w-2.5" />
                              </span>
                            )}
                            {item.state === "completed" && !dangerous && (
                              <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-500" />
                            )}
                          </div>

                          {/* Progress bar for active items */}
                          {active && (
                            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                              <div
                                className={`h-full rounded-full transition-all duration-200 ${
                                  item.state === "paused"
                                    ? "bg-amber-400"
                                    : pct === null
                                      ? "w-1/3 animate-pulse bg-indigo-400"
                                      : "bg-indigo-500"
                                }`}
                                style={
                                  pct !== null ? { width: `${pct}%` } : undefined
                                }
                              />
                            </div>
                          )}

                          <div
                            title={item.error || statusLine}
                            className={`mt-0.5 truncate text-[10px] ${
                              isPendingConfirm
                                ? "font-medium text-amber-700"
                                : item.state === "interrupted"
                                  ? "text-rose-600"
                                  : item.state === "paused"
                                    ? "text-amber-600"
                                    : "text-slate-500"
                            }`}
                          >
                            {statusLine}
                          </div>

                          {/* Pending-confirm risky download keep/discard bar */}
                          {isPendingConfirm && (
                            <div className="mt-1.5 rounded-lg border border-amber-200 bg-amber-50/90 px-2.5 py-1.5 text-[10.5px] text-amber-900">
                              <div className="font-medium leading-snug">
                                {isEn
                                  ? "Risky file detected — keep in downloads folder?"
                                  : "检测到「谨慎」风险文件，是否保留到下载目录？"}
                              </div>
                              <div className="mt-1.5 flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => dispatchDownloadAction(item.id, "keep")}
                                  className="rounded-md bg-emerald-600 px-2 py-0.5 text-[10.5px] font-medium text-white transition hover:bg-emerald-700"
                                >
                                  {isEn ? "Keep file" : "确定保留"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => dispatchDownloadAction(item.id, "discard")}
                                  className="rounded-md bg-rose-600 px-2 py-0.5 text-[10.5px] font-medium text-white transition hover:bg-rose-700"
                                >
                                  {isEn ? "Discard" : "放弃删除"}
                                </button>
                              </div>
                            </div>
                          )}

                          {/* Inline confirmation for dangerous executable open */}
                          {confirmingOpen && (
                            <div className="mt-1.5 flex items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] text-amber-800">
                              <span className="min-w-0 truncate">
                                {isEn
                                  ? "Open executable file?"
                                  : "此为可执行/脚本文件，确认打开？"}
                              </span>
                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleOpenItem(item)}
                                  className="rounded bg-amber-600 px-1.5 py-0.5 font-medium text-white hover:bg-amber-700"
                                >
                                  {isEn ? "Open" : "仍要打开"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmOpenId(null)}
                                  className="rounded border border-amber-300 bg-white px-1.5 py-0.5 text-amber-800 hover:bg-amber-100"
                                >
                                  {isEn ? "Cancel" : "取消"}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Actions */}
                        <div className="flex shrink-0 items-center gap-0.5 pt-0.5">
                          {item.state === "in_progress" && isNativeEngine && (
                            <>
                              <button
                                type="button"
                                onClick={() => onAction(item.id, "pause")}
                                title={isEn ? "Pause" : "暂停"}
                                className="rounded p-1 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
                              >
                                <Pause className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onAction(item.id, "cancel")}
                                title={isEn ? "Cancel" : "取消下载"}
                                className="rounded p-1 text-slate-500 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                          {item.state === "paused" && isNativeEngine && (
                            <>
                              {item.canResume !== false && (
                                <button
                                  type="button"
                                  onClick={() => onAction(item.id, "resume")}
                                  title={isEn ? "Resume" : "继续下载"}
                                  className="rounded p-1 text-indigo-600 hover:bg-indigo-50"
                                >
                                  <Play className="h-3.5 w-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onAction(item.id, "cancel")}
                                title={isEn ? "Cancel" : "取消下载"}
                                className="rounded p-1 text-slate-500 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                          {item.state === "completed" && (
                            <>
                              {item.url && /^https?:\/\//i.test(item.url) && (
                                <button
                                  type="button"
                                  onClick={() => void navigator.clipboard?.writeText(item.url)}
                                  title={isEn ? "Copy download link" : "复制下载链接"}
                                  className="rounded p-1 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
                                >
                                  <Link2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                              {isNativeEngine && item.url && /^https?:\/\//i.test(item.url) && (
                                <button
                                  type="button"
                                  onClick={() => onRetryDownload(item)}
                                  title={isEn ? "Download again" : "重新下载"}
                                  className="rounded p-1 text-slate-500 hover:bg-indigo-50 hover:text-indigo-600"
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
                                </button>
                              )}
                              {isNativeEngine && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleOpenItem(item)}
                                    title={isEn ? "Open file" : "打开文件"}
                                    className="rounded p-1 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
                                  >
                                    <ExternalLink className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onAction(item.id, "reveal")}
                                    title={isEn ? "Show in folder" : "在文件夹中显示"}
                                    className="rounded p-1 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
                                  >
                                    <FolderOpen className="h-3.5 w-3.5" />
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                onClick={() => onAction(item.id, "remove")}
                                title={isEn ? "Remove from list" : "移除记录"}
                                className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                          {(item.state === "interrupted" ||
                            item.state === "cancelled") && (
                            <>
                              {item.url && /^https?:\/\//i.test(item.url) && (
                                <button
                                  type="button"
                                  onClick={() => void navigator.clipboard?.writeText(item.url)}
                                  title={isEn ? "Copy download link" : "复制下载链接"}
                                  className="rounded p-1 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
                                >
                                  <Link2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                              {isNativeEngine && item.url && /^https?:\/\//i.test(item.url) && (
                                <button
                                  type="button"
                                  onClick={() => onRetryDownload(item)}
                                  title={isEn ? "Retry download" : "重新下载"}
                                  className="rounded p-1 text-indigo-600 hover:bg-indigo-50"
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onAction(item.id, "remove")}
                                title={isEn ? "Remove from list" : "移除记录"}
                                className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
        </div>
      )}
    </div>
  );
}
