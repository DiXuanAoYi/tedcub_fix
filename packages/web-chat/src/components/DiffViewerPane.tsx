import React, { useEffect, useState } from "react";
import { Columns, List, Loader2, Quote } from "lucide-react";

interface DiffLineItem {
  type: "context" | "added" | "removed";
  oldLine?: number;
  newLine?: number;
  text: string;
}

interface DiffViewerPaneProps {
  filePath: string;
  backupPath?: string;
  isEn?: boolean;
}

export function DiffViewerPane({ filePath, backupPath, isEn = false }: DiffViewerPaneProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<"unified" | "split">("unified");
  const [added, setAdded] = useState(0);
  const [removed, setRemoved] = useState(0);
  const [lines, setLines] = useState<DiffLineItem[]>([]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    const qs = new URLSearchParams({ path: filePath });
    if (backupPath) qs.set("backupPath", backupPath);
    fetch(`/api/artifacts/diff?${qs.toString()}`)
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        if (!data.ok) {
          setError(data.error || "Failed to load diff");
        } else {
          setAdded(Number(data.added || 0));
          setRemoved(Number(data.removed || 0));
          setLines(Array.isArray(data.lines) ? data.lines : []);
        }
      })
      .catch((err) => {
        if (!cancelled) setError((err as Error)?.message || "Diff error");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filePath, backupPath]);

  const quoteLine = (item: DiffLineItem) => {
    const base = filePath.replace(/\\/g, "/").split("/").pop() || filePath;
    const ln = item.newLine ?? item.oldLine ?? 1;
    const snippet = `关于 \`${base}:L${ln}\`：\n\`\`\`\n${item.text}\n\`\`\`\n`;
    window.dispatchEvent(new CustomEvent("tedcub:insert-composer-quote", { detail: { text: snippet } }));
  };

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center text-xs text-slate-400">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        {isEn ? "Computing file diff…" : "正在计算文件变更 Diff…"}
      </div>
    );
  }

  if (error) {
    return <div className="p-4 text-xs text-rose-600">{error}</div>;
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-white">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50/80 px-3 py-1.5 text-[11px]">
        <div className="flex items-center gap-2 font-mono">
          <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-semibold text-emerald-800">
            +{added}
          </span>
          <span className="rounded bg-rose-100 px-1.5 py-0.5 font-semibold text-rose-800">
            -{removed}
          </span>
          <span className="text-slate-400">
            {isEn ? "Click any line to quote into chat" : "点击行右侧引用图标可直接带入输入框"}
          </span>
        </div>
        <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-0.5">
          <button
            type="button"
            onClick={() => setMode("unified")}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium ${
              mode === "unified" ? "bg-white text-slate-900 shadow-xs" : "text-slate-500"
            }`}
          >
            <List className="h-3 w-3" />
            <span>{isEn ? "Inline" : "行内"}</span>
          </button>
          <button
            type="button"
            onClick={() => setMode("split")}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium ${
              mode === "split" ? "bg-white text-slate-900 shadow-xs" : "text-slate-500"
            }`}
          >
            <Columns className="h-3 w-3" />
            <span>{isEn ? "Split" : "分栏"}</span>
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto font-mono text-[11.5px] leading-5">
        {lines.length === 0 ? (
          <div className="p-6 text-center text-slate-400">
            {isEn ? "No line differences found." : "未检测到文本行差异。"}
          </div>
        ) : mode === "unified" ? (
          <div className="min-w-full divide-y divide-slate-100/60">
            {lines.map((item, idx) => {
              const rowBg =
                item.type === "added"
                  ? "bg-emerald-50/90 text-emerald-950"
                  : item.type === "removed"
                    ? "bg-rose-50/90 text-rose-950"
                    : "bg-white text-slate-700";
              const sign = item.type === "added" ? "+" : item.type === "removed" ? "-" : " ";
              return (
                <div key={idx} className={`group flex items-start px-2 py-0.5 ${rowBg}`}>
                  <span className="w-9 shrink-0 select-none pr-2 text-right text-[10px] text-slate-400">
                    {item.oldLine ?? ""}
                  </span>
                  <span className="w-9 shrink-0 select-none pr-2 text-right text-[10px] text-slate-400">
                    {item.newLine ?? ""}
                  </span>
                  <span className="w-4 shrink-0 select-none font-bold">{sign}</span>
                  <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">{item.text}</span>
                  <button
                    type="button"
                    onClick={() => quoteLine(item)}
                    title={isEn ? "Quote line to chat" : "引用该行到对话框"}
                    className="ml-1 shrink-0 rounded p-0.5 text-slate-400 opacity-0 transition hover:bg-slate-200/70 hover:text-slate-900 group-hover:opacity-100"
                  >
                    <Quote className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="grid grid-cols-2 divide-x divide-slate-200">
            <div>
              {lines.map((item, idx) => (
                <div
                  key={`L-${idx}`}
                  className={`flex px-2 py-0.5 ${
                    item.type === "removed"
                      ? "bg-rose-50 text-rose-950"
                      : item.type === "added"
                        ? "bg-slate-50/50 text-transparent select-none"
                        : "bg-white text-slate-700"
                  }`}
                >
                  <span className="w-8 shrink-0 select-none pr-1.5 text-right text-[10px] text-slate-400">
                    {item.type !== "added" ? (item.oldLine ?? "") : ""}
                  </span>
                  <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">
                    {item.type !== "added" ? item.text : " "}
                  </span>
                </div>
              ))}
            </div>
            <div>
              {lines.map((item, idx) => (
                <div
                  key={`R-${idx}`}
                  className={`group flex px-2 py-0.5 ${
                    item.type === "added"
                      ? "bg-emerald-50 text-emerald-950"
                      : item.type === "removed"
                        ? "bg-slate-50/50 text-transparent select-none"
                        : "bg-white text-slate-700"
                  }`}
                >
                  <span className="w-8 shrink-0 select-none pr-1.5 text-right text-[10px] text-slate-400">
                    {item.type !== "removed" ? (item.newLine ?? "") : ""}
                  </span>
                  <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">
                    {item.type !== "removed" ? item.text : " "}
                  </span>
                  {item.type !== "removed" && (
                    <button
                      type="button"
                      onClick={() => quoteLine(item)}
                      className="ml-1 shrink-0 rounded p-0.5 text-slate-400 opacity-0 group-hover:opacity-100 hover:text-slate-900"
                    >
                      <Quote className="h-3 w-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
