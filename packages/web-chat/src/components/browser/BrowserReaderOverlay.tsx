import React, { useEffect, useState } from "react";
import { BookOpen, Check, Copy, Download, Quote, X } from "lucide-react";

function isAppThemeDark(): boolean {
  return typeof document !== "undefined" && document.documentElement.dataset.theme === "dark";
}

export interface ReaderArticle {
  title: string;
  url: string;
  byline?: string;
  text: string;
  markdown: string;
}

interface BrowserReaderOverlayProps {
  open: boolean;
  isEn: boolean;
  article: ReaderArticle | null;
  loading: boolean;
  onClose: () => void;
  onCiteMarkdown?: (markdown: string, title: string) => void;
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

export function BrowserReaderOverlay({
  open,
  isEn,
  article,
  loading,
  onClose,
  onCiteMarkdown,
}: BrowserReaderOverlayProps) {
  const [dark, setDark] = useState<boolean>(isAppThemeDark);
  const [fontSize, setFontSize] = useState(15);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open) {
      setDark(isAppThemeDark());
    }
  }, [open]);

  if (!open) return null;

  const safeName = (article?.title || "article")
    .replace(/[\\/:*?"<>|]+/g, "_")
    .slice(0, 60);

  return (
    <div
      data-tedcub-cutout="true"
      className={`fixed inset-0 z-[105] flex flex-col overflow-hidden ${
        dark ? "browser-reader-dark" : "browser-reader-light"
      }`}
      style={{
        backgroundColor: dark ? "#0f172a" : "#faf8f4",
        color: dark ? "#f1f5f9" : "#0f172a",
      }}
    >
      <div
        className="browser-reader-header flex shrink-0 items-center justify-between gap-2 border-b px-4 py-2 text-[12px]"
        style={{
          backgroundColor: dark ? "#111827" : "#ffffff",
          borderColor: dark ? "#1e293b" : "#e2e8f0",
          color: dark ? "#f1f5f9" : "#0f172a",
        }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <BookOpen className="h-4 w-4 shrink-0 text-indigo-500" />
          <span className="truncate font-semibold">
            {article?.title || (isEn ? "Reader Mode" : "阅读模式")}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setFontSize((s) => Math.max(12, s - 1))}
            className="browser-reader-btn rounded border px-2 py-0.5 text-[11px] transition"
          >
            A-
          </button>
          <button
            type="button"
            onClick={() => setFontSize((s) => Math.min(24, s + 1))}
            className="browser-reader-btn rounded border px-2 py-0.5 text-[11px] transition"
          >
            A+
          </button>
          <button
            type="button"
            onClick={() => setDark((d) => !d)}
            className="browser-reader-btn rounded border px-2 py-0.5 text-[11px] transition"
          >
            {dark ? (isEn ? "Light" : "浅色") : isEn ? "Dark" : "深色"}
          </button>
          {article && (
            <>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(article.markdown).then(() => {
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1400);
                  });
                }}
                className="browser-reader-btn inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] transition"
              >
                {copied ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                <span>{isEn ? "Copy MD" : "复制 MD"}</span>
              </button>
              <button
                type="button"
                onClick={() => downloadMd(`${safeName}.md`, article.markdown)}
                className="browser-reader-btn inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] transition"
              >
                <Download className="h-3 w-3" />
                <span>{isEn ? "Save MD" : "导出 MD"}</span>
              </button>
              {onCiteMarkdown && (
                <button
                  type="button"
                  onClick={() => {
                    onCiteMarkdown(article.markdown, article.title);
                    onClose();
                  }}
                  className="inline-flex items-center gap-1 rounded bg-indigo-600 px-2.5 py-0.5 text-[11px] font-medium text-white hover:bg-indigo-700"
                >
                  <Quote className="h-3 w-3" />
                  <span>{isEn ? "Send to Chat" : "剪藏发给搭档"}</span>
                </button>
              )}
            </>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label={isEn ? "Close reader" : "关闭阅读模式"}
            className="browser-reader-btn rounded p-1 transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-8">
        <div className="mx-auto max-w-2xl">
          {loading ? (
            <div className="browser-reader-meta py-12 text-center text-[13px]">
              {isEn ? "Extracting clean article text…" : "正在提取正文并去除冗余元素…"}
            </div>
          ) : !article ? (
            <div className="browser-reader-meta py-12 text-center text-[13px]">
              {isEn
                ? "Could not extract article text (requires native desktop WebView)."
                : "暂无法提取正文（需在桌面端原生内核下访问网页）。"}
            </div>
          ) : (
            <article style={{ fontSize: `${fontSize}px`, lineHeight: 1.78 }}>
              <h1 className="mb-2 text-[1.6em] font-bold leading-snug">{article.title}</h1>
              <div className="browser-reader-meta mb-6 truncate font-mono text-[11px]">
                {article.byline ? `${article.byline} · ` : ""}
                {article.url}
              </div>
              <div className="space-y-4 whitespace-pre-wrap">{article.text}</div>
            </article>
          )}
        </div>
      </div>
    </div>
  );
}
