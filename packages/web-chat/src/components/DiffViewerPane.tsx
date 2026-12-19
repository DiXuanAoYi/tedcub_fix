import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Columns,
  List,
  Loader2,
  MessageSquarePlus,
  Quote,
  Send,
  Trash2,
  X,
} from "lucide-react";

interface DiffLineItem {
  type: "context" | "added" | "removed";
  oldLine?: number;
  newLine?: number;
  text: string;
}

interface DiffLineAnnotation {
  id: string;
  filePath: string;
  side: "old" | "new";
  lineNumber: number;
  lineText: string;
  contextSnippet: string;
  comment: string;
  diffSignature: string;
  createdAt: number;
}

interface DiffViewerPaneProps {
  filePath: string;
  backupPath?: string;
  isEn?: boolean;
}

const ANNOTATIONS_STORAGE_KEY = "tedcub_diff_annotations_v1";

function loadAllAnnotations(): Record<string, DiffLineAnnotation[]> {
  try {
    const raw = window.localStorage.getItem(ANNOTATIONS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function saveFileAnnotations(filePath: string, list: DiffLineAnnotation[]): void {
  try {
    const all = loadAllAnnotations();
    if (list.length === 0) {
      delete all[filePath];
    } else {
      all[filePath] = list;
    }
    window.localStorage.setItem(ANNOTATIONS_STORAGE_KEY, JSON.stringify(all));
  } catch {
    // ignore storage quota errors
  }
}

function computeDiffSignature(lines: DiffLineItem[]): string {
  let h = 2166136261;
  for (let i = 0; i < lines.length; i += 1) {
    const s = `${lines[i].type}:${lines[i].oldLine ?? ""}:${lines[i].newLine ?? ""}:${lines[i].text}`;
    for (let j = 0; j < s.length; j += 1) {
      h ^= s.charCodeAt(j);
      h = Math.imul(h, 16777619);
    }
  }
  return `${lines.length}_${(h >>> 0).toString(16)}`;
}

function buildContextSnippet(lines: DiffLineItem[], idx: number): string {
  const start = Math.max(0, idx - 2);
  const end = Math.min(lines.length - 1, idx + 2);
  const out: string[] = [];
  for (let i = start; i <= end; i += 1) {
    const it = lines[i];
    const sign = it.type === "added" ? "+" : it.type === "removed" ? "-" : " ";
    const marker = i === idx ? ">>" : "  ";
    out.push(`${marker}${sign} ${it.text}`);
  }
  return out.join("\n");
}

export function DiffViewerPane({ filePath, backupPath, isEn = false }: DiffViewerPaneProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<"unified" | "split">("unified");
  const [added, setAdded] = useState(0);
  const [removed, setRemoved] = useState(0);
  const [lines, setLines] = useState<DiffLineItem[]>([]);

  const [annotations, setAnnotations] = useState<DiffLineAnnotation[]>(() => loadAllAnnotations()[filePath] ?? []);
  const [draftTarget, setDraftTarget] = useState<{
    idx: number;
    side: "old" | "new";
    lineNumber: number;
    lineText: string;
  } | null>(null);
  const [draftComment, setDraftComment] = useState("");

  /* ---- Range selection: pick several diff lines, write one note, ask the model to change ONLY this range ---- */
  const [rangeAnchor, setRangeAnchor] = useState<number | null>(null);
  const [rangeEnd, setRangeEnd] = useState<number | null>(null);
  const [rangeComment, setRangeComment] = useState("");

  const rangeBounds = useMemo(() => {
    if (rangeAnchor === null || rangeEnd === null) return null;
    return { start: Math.min(rangeAnchor, rangeEnd), end: Math.max(rangeAnchor, rangeEnd) };
  }, [rangeAnchor, rangeEnd]);

  const isLineSelected = (idx: number) =>
    Boolean(rangeBounds && idx >= rangeBounds.start && idx <= rangeBounds.end);

  const pickRangeLine = (idx: number, extend: boolean) => {
    if (extend && rangeAnchor !== null) {
      setRangeEnd(idx);
    } else if (rangeAnchor === idx && rangeEnd === idx) {
      // Clicking the only selected line again clears the selection.
      setRangeAnchor(null);
      setRangeEnd(null);
    } else {
      setRangeAnchor(idx);
      setRangeEnd(idx);
    }
  };

  const clearRangeSelection = () => {
    setRangeAnchor(null);
    setRangeEnd(null);
    setRangeComment("");
  };

  const submitRangeToAgent = () => {
    if (!rangeBounds || !rangeComment.trim()) return;
    const selected = lines.slice(rangeBounds.start, rangeBounds.end + 1);
    if (selected.length === 0) return;
    const snippetLines = selected
      .map((it) => `${it.type === "added" ? "+" : it.type === "removed" ? "-" : " "} ${it.text}`)
      .join("\n");
    const newNos = selected.map((i) => i.newLine).filter((n): n is number => typeof n === "number");
    const oldNos = selected.map((i) => i.oldLine).filter((n): n is number => typeof n === "number");
    const rangeLabel =
      newNos.length > 0
        ? `L${Math.min(...newNos)}–L${Math.max(...newNos)}`
        : `OLD L${Math.min(...oldNos)}–L${Math.max(...oldNos)}`;
    const header = isEn
      ? `Only change \`${filePath}\` ${rangeLabel} (${selected.length} lines selected); leave everything else untouched.`
      : `请只修改 \`${filePath}\` 的 ${rangeLabel}（选区共 ${selected.length} 行），其余代码保持不动。`;
    const payload = `${header}\n\n**${isEn ? "Requested change" : "修改意见"}**：${rangeComment.trim()}\n\n\`\`\`diff\n${snippetLines}\n\`\`\`\n`;
    window.dispatchEvent(new CustomEvent("tedcub:insert-composer-quote", { detail: { text: payload } }));
    clearRangeSelection();
  };

  useEffect(() => {
    setAnnotations(loadAllAnnotations()[filePath] ?? []);
    setDraftTarget(null);
    setDraftComment("");
    setRangeAnchor(null);
    setRangeEnd(null);
    setRangeComment("");
  }, [filePath]);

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

  const diffSignature = useMemo(() => computeDiffSignature(lines), [lines]);
  const baseFileName = useMemo(
    () => filePath.replace(/\\/g, "/").split("/").pop() || filePath,
    [filePath],
  );

  const quoteLine = (item: DiffLineItem) => {
    const ln = item.newLine ?? item.oldLine ?? 1;
    const snippet = `关于 \`${baseFileName}:L${ln}\`：\n\`\`\`\n${item.text}\n\`\`\`\n`;
    window.dispatchEvent(new CustomEvent("tedcub:insert-composer-quote", { detail: { text: snippet } }));
  };

  const openDraftForLine = (item: DiffLineItem, idx: number, forcedSide?: "old" | "new") => {
    const side: "old" | "new" = forcedSide ?? (item.type === "removed" ? "old" : "new");
    const lineNumber = side === "old" ? (item.oldLine ?? 1) : (item.newLine ?? item.oldLine ?? 1);
    setDraftTarget({ idx, side, lineNumber, lineText: item.text });
    setDraftComment("");
  };

  const commitDraftAnnotation = () => {
    if (!draftTarget || !draftComment.trim()) return;
    const entry: DiffLineAnnotation = {
      id: `ann_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      filePath,
      side: draftTarget.side,
      lineNumber: draftTarget.lineNumber,
      lineText: draftTarget.lineText,
      contextSnippet: buildContextSnippet(lines, draftTarget.idx),
      comment: draftComment.trim(),
      diffSignature,
      createdAt: Date.now(),
    };
    const next = [...annotations, entry];
    setAnnotations(next);
    saveFileAnnotations(filePath, next);
    setDraftTarget(null);
    setDraftComment("");
  };

  const removeAnnotation = (id: string) => {
    const next = annotations.filter((a) => a.id !== id);
    setAnnotations(next);
    saveFileAnnotations(filePath, next);
  };

  const clearAllAnnotations = () => {
    setAnnotations([]);
    saveFileAnnotations(filePath, []);
  };

  const submitAllAnnotationsToAgent = () => {
    if (annotations.length === 0) return;
    const header = isEn
      ? `Please address the following ${annotations.length} line-level Diff review comment(s) on \`${filePath}\`:`
      : `请按以下 ${annotations.length} 条 Diff 行级审查批注修改 \`${filePath}\`：`;
    const body = annotations
      .map((ann, i) => {
        const sideTag = ann.side === "old" ? (isEn ? "removed line" : "原删除行") : (isEn ? "new line" : "当前行");
        return [
          `${i + 1}. \`${baseFileName}:L${ann.lineNumber}\`（${sideTag}）`,
          `   - **修改意见**：${ann.comment}`,
          `   - **锚定代码**：`,
          "```",
          ann.contextSnippet || ann.lineText,
          "```",
        ].join("\n");
      })
      .join("\n\n");
    const payload = `${header}\n\n${body}\n`;
    window.dispatchEvent(new CustomEvent("tedcub:insert-composer-quote", { detail: { text: payload } }));
    clearAllAnnotations();
  };

  const annotationsForLine = (side: "old" | "new", lineNumber?: number) => {
    if (!lineNumber) return [];
    return annotations.filter((a) => a.side === side && a.lineNumber === lineNumber);
  };

  const renderAnnotationCards = (items: DiffLineAnnotation[]) => {
    if (items.length === 0) return null;
    return (
      <div className="space-y-1.5 border-y border-blue-100 bg-blue-50/55 px-3 py-2 font-sans">
        {items.map((ann) => {
          const stale = Boolean(diffSignature && ann.diffSignature && ann.diffSignature !== diffSignature);
          return (
            <div
              key={ann.id}
              className={`flex items-start justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11.5px] ${
                stale
                  ? "border-amber-200 bg-amber-50/80 text-amber-900"
                  : "border-blue-200 bg-white text-slate-800 shadow-2xs"
              }`}
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500">
                  <span className="font-mono font-semibold text-blue-700">
                    {ann.side === "old" ? `OLD L${ann.lineNumber}` : `L${ann.lineNumber}`}
                  </span>
                  {stale && (
                    <span className="inline-flex items-center gap-0.5 rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-800">
                      <AlertTriangle className="h-2.5 w-2.5" />
                      {isEn ? "Stale (file changed)" : "已过期（文件已变更，请核对）"}
                    </span>
                  )}
                </div>
                <div className="mt-0.5 whitespace-pre-wrap break-words leading-snug">{ann.comment}</div>
              </div>
              <button
                type="button"
                onClick={() => removeAnnotation(ann.id)}
                title={isEn ? "Delete comment" : "删除批注"}
                className="shrink-0 rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-rose-600"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    );
  };

  const renderDraftBox = () => {
    if (!draftTarget) return null;
    return (
      <div className="border-y border-blue-200 bg-blue-50/80 px-3 py-2 font-sans">
        <div className="mb-1 flex items-center justify-between text-[10.5px] font-medium text-blue-900">
          <span>
            {isEn
              ? `Add review comment at ${draftTarget.side.toUpperCase()} L${draftTarget.lineNumber}`
              : `在 ${draftTarget.side === "old" ? "原删除行" : "当前行"} L${draftTarget.lineNumber} 添加批注`}
          </span>
          <button
            type="button"
            onClick={() => setDraftTarget(null)}
            className="rounded p-0.5 text-slate-400 hover:text-slate-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
        <textarea
          rows={2}
          autoFocus
          value={draftComment}
          onChange={(e) => setDraftComment(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
              e.preventDefault();
              commitDraftAnnotation();
            } else if (e.key === "Escape") {
              setDraftTarget(null);
            }
          }}
          placeholder={isEn ? "Write review feedback (Ctrl+Enter to save)…" : "写下该行的修改建议（Ctrl+Enter 保存批注）…"}
          className="w-full resize-none rounded-lg border border-blue-200 bg-white px-2.5 py-1.5 text-[11.5px] text-slate-800 outline-none focus:border-blue-500"
        />
        <div className="mt-1.5 flex items-center justify-end gap-1.5">
          <button
            type="button"
            onClick={() => setDraftTarget(null)}
            className="rounded-md px-2.5 py-1 text-[11px] text-slate-600 hover:bg-white/80"
          >
            {isEn ? "Cancel" : "取消"}
          </button>
          <button
            type="button"
            disabled={!draftComment.trim()}
            onClick={commitDraftAnnotation}
            className="rounded-md bg-blue-600 px-3 py-1 text-[11px] font-medium text-white hover:bg-blue-700 disabled:opacity-45"
          >
            {isEn ? "Add Comment" : "保存批注"}
          </button>
        </div>
      </div>
    );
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
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50/80 px-3 py-1.5 text-[11px]">
        <div className="flex items-center gap-2 font-mono">
          <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-semibold text-emerald-800">
            +{added}
          </span>
          <span className="rounded bg-rose-100 px-1.5 py-0.5 font-semibold text-rose-800">
            -{removed}
          </span>
          {annotations.length > 0 ? (
            <span className="rounded-full bg-blue-100 px-2 py-0.5 font-sans text-[10.5px] font-semibold text-blue-800">
              {isEn ? `${annotations.length} comment(s)` : `${annotations.length} 条待提交批注`}
            </span>
          ) : (
            <span className="font-sans text-slate-400">
              {isEn
                ? "Hover any line to comment or quote · click a line number to select a range"
                : "悬停任意行可批注或引用 · 点行号可选中多行（Shift 连选）让模型只改这段"}
            </span>
          )}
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
              const lineSide: "old" | "new" = item.type === "removed" ? "old" : "new";
              const lineNo = lineSide === "old" ? item.oldLine : item.newLine ?? item.oldLine;
              const lineAnns = annotationsForLine(lineSide, lineNo);
              const isDraftHere = draftTarget?.idx === idx;
              const lineSelected = isLineSelected(idx);
              return (
                <React.Fragment key={idx}>
                  <div
                    className={`group flex items-start px-2 py-0.5 ${
                      lineSelected ? "bg-sky-100/80 ring-1 ring-inset ring-sky-300" : rowBg
                    }`}
                  >
                    <span className="w-9 shrink-0 select-none pr-2 text-right text-[10px] text-slate-400">
                      {item.oldLine ?? ""}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => pickRangeLine(idx, e.shiftKey)}
                      title={
                        isEn
                          ? "Click to select this line (Shift+click to extend a range)"
                          : "点击选中该行（Shift + 点击可连选多行）"
                      }
                      className={`w-9 shrink-0 cursor-pointer select-none pr-2 text-right text-[10px] transition ${
                        lineSelected ? "font-semibold text-sky-700" : "text-slate-400 hover:text-sky-600"
                      }`}
                    >
                      {item.newLine ?? ""}
                    </button>
                    <span className="w-4 shrink-0 select-none font-bold">{sign}</span>
                    <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">{item.text}</span>
                    <div className="ml-1 flex shrink-0 items-center gap-0.5 opacity-0 transition group-hover:opacity-100">
                      <button
                        type="button"
                        onClick={() => openDraftForLine(item, idx, lineSide)}
                        title={isEn ? "Add line review comment" : "在该行添加审查批注"}
                        className="rounded p-0.5 text-blue-600 hover:bg-blue-100"
                      >
                        <MessageSquarePlus className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => quoteLine(item)}
                        title={isEn ? "Quote line to chat" : "引用该行到对话框"}
                        className="rounded p-0.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-900"
                      >
                        <Quote className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  {renderAnnotationCards(lineAnns)}
                  {isDraftHere && renderDraftBox()}
                </React.Fragment>
              );
            })}
          </div>
        ) : (
          <div className="min-w-full">
            <div className="grid grid-cols-2 divide-x divide-slate-200">
              <div>
                {lines.map((item, idx) => (
                  <React.Fragment key={`L-${idx}`}>
                    <div
                      className={`group flex px-2 py-0.5 ${
                        isLineSelected(idx)
                          ? "bg-sky-100/80 ring-1 ring-inset ring-sky-300"
                          : item.type === "removed"
                            ? "bg-rose-50 text-rose-950"
                            : item.type === "added"
                              ? "bg-slate-50/50 text-transparent select-none"
                              : "bg-white text-slate-700"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={(e) => pickRangeLine(idx, e.shiftKey)}
                        title={
                          isEn
                            ? "Click to select this line (Shift+click to extend a range)"
                            : "点击选中该行（Shift + 点击可连选多行）"
                        }
                        className={`w-8 shrink-0 cursor-pointer select-none pr-1.5 text-right text-[10px] transition ${
                          isLineSelected(idx) ? "font-semibold text-sky-700" : "text-slate-400 hover:text-sky-600"
                        }`}
                      >
                        {item.type !== "added" ? (item.oldLine ?? "") : ""}
                      </button>
                      <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">
                        {item.type !== "added" ? item.text : " "}
                      </span>
                      {item.type === "removed" && (
                        <button
                          type="button"
                          onClick={() => openDraftForLine(item, idx, "old")}
                          title={isEn ? "Comment on removed line" : "批注原删除行"}
                          className="ml-1 shrink-0 rounded p-0.5 text-blue-600 opacity-0 group-hover:opacity-100 hover:bg-blue-100"
                        >
                          <MessageSquarePlus className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                    {item.type === "removed" && renderAnnotationCards(annotationsForLine("old", item.oldLine))}
                    {draftTarget?.idx === idx && draftTarget.side === "old" && renderDraftBox()}
                  </React.Fragment>
                ))}
              </div>
              <div>
                {lines.map((item, idx) => (
                  <React.Fragment key={`R-${idx}`}>
                    <div
                      className={`group flex px-2 py-0.5 ${
                        isLineSelected(idx)
                          ? "bg-sky-100/80 ring-1 ring-inset ring-sky-300"
                          : item.type === "added"
                            ? "bg-emerald-50 text-emerald-950"
                            : item.type === "removed"
                              ? "bg-slate-50/50 text-transparent select-none"
                              : "bg-white text-slate-700"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={(e) => pickRangeLine(idx, e.shiftKey)}
                        title={
                          isEn
                            ? "Click to select this line (Shift+click to extend a range)"
                            : "点击选中该行（Shift + 点击可连选多行）"
                        }
                        className={`w-8 shrink-0 cursor-pointer select-none pr-1.5 text-right text-[10px] transition ${
                          isLineSelected(idx) ? "font-semibold text-sky-700" : "text-slate-400 hover:text-sky-600"
                        }`}
                      >
                        {item.type !== "removed" ? (item.newLine ?? "") : ""}
                      </button>
                      <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">
                        {item.type !== "removed" ? item.text : " "}
                      </span>
                      {item.type !== "removed" && (
                        <div className="ml-1 flex shrink-0 items-center gap-0.5 opacity-0 group-hover:opacity-100">
                          <button
                            type="button"
                            onClick={() => openDraftForLine(item, idx, "new")}
                            title={isEn ? "Add line review comment" : "添加行级批注"}
                            className="rounded p-0.5 text-blue-600 hover:bg-blue-100"
                          >
                            <MessageSquarePlus className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => quoteLine(item)}
                            className="rounded p-0.5 text-slate-400 hover:text-slate-900"
                          >
                            <Quote className="h-3 w-3" />
                          </button>
                        </div>
                      )}
                    </div>
                    {item.type !== "removed" && renderAnnotationCards(annotationsForLine("new", item.newLine))}
                    {draftTarget?.idx === idx && draftTarget.side === "new" && renderDraftBox()}
                  </React.Fragment>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {rangeBounds && (
        <div className="shrink-0 border-t border-sky-200 bg-sky-50 px-3 py-2 font-sans">
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-sky-900">
              <MessageSquarePlus className="h-3.5 w-3.5" />
              {isEn
                ? `Selected ${rangeBounds.end - rangeBounds.start + 1} line(s) · rows ${rangeBounds.start + 1}–${rangeBounds.end + 1}`
                : `已选 ${rangeBounds.end - rangeBounds.start + 1} 行 · 第 ${rangeBounds.start + 1}–${rangeBounds.end + 1} 行`}
            </span>
            <button
              type="button"
              onClick={clearRangeSelection}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] text-slate-500 hover:bg-white hover:text-slate-800"
            >
              <X className="h-3 w-3" />
              <span>{isEn ? "Clear selection" : "取消选择"}</span>
            </button>
          </div>
          <textarea
            rows={2}
            value={rangeComment}
            onChange={(e) => setRangeComment(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                submitRangeToAgent();
              } else if (e.key === "Escape") {
                clearRangeSelection();
              }
            }}
            placeholder={
              isEn
                ? "Describe how these lines should change — the model will only touch this range (Ctrl+Enter to send)…"
                : "写下这几行要怎么改，模型只会改这一段（Ctrl+Enter 发送）…"
            }
            className="w-full resize-none rounded-lg border border-sky-200 bg-white px-2.5 py-1.5 text-[11.5px] text-slate-800 outline-none focus:border-sky-500"
          />
          <div className="mt-1.5 flex items-center justify-between gap-2">
            <span className="text-[10px] leading-snug text-slate-400">
              {isEn
                ? "Shift+click a line number to extend the range; the quoted diff snippet is sent to the composer."
                : "Shift + 点击行号可连选；插入输入框的是一条带选区 diff 的完整指令。"}
            </span>
            <button
              type="button"
              disabled={!rangeComment.trim()}
              onClick={submitRangeToAgent}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-[11.5px] font-semibold text-white shadow-xs transition hover:bg-sky-700 disabled:opacity-45"
            >
              <Send className="h-3.5 w-3.5" />
              <span>{isEn ? "Ask model to change only this range" : "让模型只改这段"}</span>
            </button>
          </div>
        </div>
      )}

      {annotations.length > 0 && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-blue-200 bg-blue-50/90 px-3 py-2 text-[11.5px]">
          <div className="flex items-center gap-2 text-blue-950">
            <span className="font-semibold">
              {isEn
                ? `${annotations.length} review comment(s) ready`
                : `已记录 ${annotations.length} 条行级审查批注`}
            </span>
            <button
              type="button"
              onClick={clearAllAnnotations}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] text-slate-500 hover:bg-white hover:text-rose-600"
            >
              <Trash2 className="h-3 w-3" />
              <span>{isEn ? "Clear" : "清空"}</span>
            </button>
          </div>
          <button
            type="button"
            onClick={submitAllAnnotationsToAgent}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-[11.5px] font-semibold text-white shadow-xs transition hover:bg-blue-700"
          >
            <Send className="h-3.5 w-3.5" />
            <span>
              {isEn
                ? `Send ${annotations.length} Comment(s) to Agent`
                : `提交 ${annotations.length} 条审查意见给 Agent 修改`}
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
