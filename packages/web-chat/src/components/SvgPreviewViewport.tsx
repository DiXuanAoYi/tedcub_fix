import React, { useEffect, useMemo, useState } from "react";
import { Check, Code2, Copy, Eye, Grid, Maximize2, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";

interface SvgPreviewViewportProps {
  src?: string;
  svgCode?: string;
  name: string;
  isEn?: boolean;
}

export function SvgPreviewViewport({
  src,
  svgCode,
  name,
  isEn = false,
}: SvgPreviewViewportProps) {
  const [viewMode, setViewMode] = useState<"preview" | "source">("preview");
  const [zoom, setZoom] = useState<number>(1);
  const [checkerboard, setCheckerboard] = useState(false);
  const [fetchedSource, setFetchedSource] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [selectedQuote, setSelectedQuote] = useState("");

  useEffect(() => {
    if (svgCode !== undefined || !src) return;
    let cancelled = false;
    fetch(src)
      .then((r) => (r.ok ? r.text() : ""))
      .then((txt) => {
        if (!cancelled) setFetchedSource(txt);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [src, svgCode]);

  const resolvedSource = svgCode !== undefined ? svgCode : fetchedSource;

  const dataUri = useMemo(() => {
    if (src) return src;
    if (!svgCode) return "";
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgCode)}`;
  }, [src, svgCode]);

  const handleCopy = async () => {
    if (!resolvedSource) return;
    try {
      await navigator.clipboard.writeText(resolvedSource);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-slate-100/70">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 bg-white/95 px-2.5 py-1.5 text-[11px] text-slate-600">
        <div className="flex items-center gap-1">
          {viewMode === "preview" && (
            <>
              <button
                type="button"
                onClick={() => setZoom(1)}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition ${
                  zoom === 1 ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                <Maximize2 className="h-3 w-3" />
                <span>{isEn ? "Fit Window" : "适应窗口"}</span>
              </button>
              <button
                type="button"
                onClick={() => setCheckerboard((v) => !v)}
                title={isEn ? "Toggle transparent grid" : "切换透明棋盘格背景"}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition ${
                  checkerboard ? "bg-slate-800 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                <Grid className="h-3 w-3" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setViewMode((v) => (v === "preview" ? "source" : "preview"))}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition ${
              viewMode === "source"
                ? "bg-blue-600 text-white"
                : "border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100"
            }`}
          >
            {viewMode === "source" ? <Eye className="h-3 w-3" /> : <Code2 className="h-3 w-3" />}
            <span>{viewMode === "source" ? (isEn ? "Preview" : "返回预览") : isEn ? "Source" : "源码"}</span>
          </button>
          {resolvedSource && (
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 font-medium text-slate-600 hover:bg-slate-200"
            >
              {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
              <span>{copied ? (isEn ? "Copied" : "已复制") : isEn ? "Copy SVG" : "复制源码"}</span>
            </button>
          )}
        </div>

        {viewMode === "preview" && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.3, Number((z - 0.15).toFixed(2))))}
              className="rounded p-1 hover:bg-slate-100"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="w-11 text-center font-mono text-[10.5px] text-slate-500">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(3, Number((z + 0.15).toFixed(2))))}
              className="rounded p-1 hover:bg-slate-100"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button type="button" onClick={() => setZoom(1)} className="rounded p-1 hover:bg-slate-100">
              <RotateCcw className="h-3 w-3" />
            </button>
          </div>
        )}
      </div>

      <div className="relative flex-1 overflow-auto p-3">
        {viewMode === "source" ? (
          <div
            className="relative min-h-full rounded-lg border border-slate-200/80 bg-white p-3.5 shadow-xs"
            onMouseUp={() => {
              const sel = window.getSelection()?.toString().trim() || "";
              setSelectedQuote(sel.length >= 2 ? sel.slice(0, 1200) : "");
            }}
          >
            {selectedQuote && (
              <div className="sticky top-2 z-20 mb-2 flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    const snippet = `关于 \`${name}\` SVG 源码片段：\n\`\`\`svg\n${selectedQuote}\n\`\`\`\n`;
                    window.dispatchEvent(new CustomEvent("tedcub:insert-composer-quote", { detail: { text: snippet } }));
                    setSelectedQuote("");
                  }}
                  className="rounded-full bg-slate-900 px-3 py-1 text-[11px] font-medium text-white shadow-md"
                >
                  {isEn ? "Quote to Chat →" : "引用选中代码到对话框 →"}
                </button>
              </div>
            )}
            <pre className="whitespace-pre-wrap break-all font-mono text-[11.5px] leading-relaxed text-slate-800">
              {resolvedSource ?? (isEn ? "Loading SVG source…" : "正在加载 SVG 源码…")}
            </pre>
          </div>
        ) : (
          <div
            className="flex min-h-full w-full items-center justify-center rounded-xl border border-slate-200/80 p-4 shadow-xs"
            style={
              checkerboard
                ? {
                    backgroundColor: "#ffffff",
                    backgroundImage:
                      "linear-gradient(45deg, #e2e8f0 25%, transparent 25%), linear-gradient(-45deg, #e2e8f0 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e2e8f0 75%), linear-gradient(-45deg, transparent 75%, #e2e8f0 75%)",
                    backgroundSize: "16px 16px",
                    backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0px",
                  }
                : { backgroundColor: "#ffffff" }
            }
          >
            {dataUri ? (
              <img
                src={dataUri}
                alt={name}
                style={{
                  transform: `scale(${zoom})`,
                  transformOrigin: "center center",
                  maxWidth: zoom === 1 ? "100%" : "none",
                  maxHeight: zoom === 1 ? "100%" : "none",
                }}
                className="transition-transform duration-150"
              />
            ) : (
              <span className="text-xs text-slate-400">{isEn ? "Empty SVG" : "暂无 SVG 内容"}</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
