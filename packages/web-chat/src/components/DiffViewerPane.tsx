import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  BookmarkPlus,
  Columns,
  List,
  Loader2,
  MessageSquarePlus,
  Quote,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../api";
import {
  computeDiffSignature,
  createRangeAnnotation,
  formatAnnotationBatchPayload,
  formatRangeEditInstruction,
  formatRangeQuote,
  formatSingleAnnotationQuote,
  formatSingleLineQuote,
  getAnnotationRangeLabel,
  isMultiLineAnnotation,
  matchAnnotationsForRow,
  summarizeDiffRange,
  type DiffLineAnnotation,
  type DiffLineItem,
  type DiffRangeBounds,
} from "../utils/diff-annotations";

export interface DiffViewerPaneProps {
  filePath: string;
  backupPath?: string;
  initialDiff?: {
    added: number;
    removed: number;
    lines: DiffLineItem[];
  };
  compact?: boolean;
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
  if (filePath && !/^(?:data:|blob:|https?:)/i.test(filePath)) {
    void api
      .saveArtifactAnnotations({
        path: filePath,
        kind: "diff",
        annotations: list.map((a) => ({
          id: a.id,
          kind: "diff" as const,
          status: "open" as const,
          comment: a.comment,
          createdAt: a.createdAt || Date.now(),
          side: a.side === "old" || a.side === "new" || a.side === "mixed" ? a.side : undefined,
          payload: {
            lineNumber: a.lineNumber,
            lineText: a.lineText,
            startIdx: a.startIdx,
            endIdx: a.endIdx,
            rangeLabel: a.rangeLabel,
            contextSnippet: a.contextSnippet,
            diffSignature: a.diffSignature,
          },
        })),
      })
      .catch(() => {});
  }
}

function findDiffRowIdx(node: Node | null, container: HTMLElement | null): number | null {
  let cur: Node | null = node;
  while (cur && cur !== container) {
    if (cur instanceof HTMLElement && cur.dataset.diffIdx !== undefined) {
      const parsed = Number(cur.dataset.diffIdx);
      if (Number.isInteger(parsed) && parsed >= 0) return parsed;
    }
    cur = cur.parentNode;
  }
  return null;
}

export function DiffViewerPane({
  filePath,
  backupPath,
  initialDiff,
  compact = false,
  isEn = false,
}: DiffViewerPaneProps) {
  const [loading, setLoading] = useState(!initialDiff);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<"unified" | "split">("unified");
  const [added, setAdded] = useState(initialDiff?.added ?? 0);
  const [removed, setRemoved] = useState(initialDiff?.removed ?? 0);
  const [lines, setLines] = useState<DiffLineItem[]>(initialDiff?.lines ?? []);

  const [annotations, setAnnotations] = useState<DiffLineAnnotation[]>(() => loadAllAnnotations()[filePath] ?? []);
  const [hoveredAnnId, setHoveredAnnId] = useState<string | null>(null);
  const [draftTarget, setDraftTarget] = useState<{
    idx: number;
    side: "old" | "new";
    lineNumber: number;
    lineText: string;
  } | null>(null);
  const [draftComment, setDraftComment] = useState("");

  /* ---- Multi-line range selection: click, Shift+click, drag line numbers, or drag-select code text ---- */
  const [rangeAnchor, setRangeAnchor] = useState<number | null>(null);
  const [rangeEnd, setRangeEnd] = useState<number | null>(null);
  const [rangeComment, setRangeComment] = useState("");
  const [textSelRange, setTextSelRange] = useState<DiffRangeBounds | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const rangeTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const isDraggingRangeRef = useRef(false);
  const dragStartIdxRef = useRef<number | null>(null);
  const dragMovedRef = useRef(false);
  const toggleClearOnClickRef = useRef(false);

  const rangeBounds = useMemo<DiffRangeBounds | null>(() => {
    if (rangeAnchor === null || rangeEnd === null) return null;
    return { start: Math.min(rangeAnchor, rangeEnd), end: Math.max(rangeAnchor, rangeEnd) };
  }, [rangeAnchor, rangeEnd]);

  const rangeSummary = useMemo(
    () => (rangeBounds ? summarizeDiffRange(lines, rangeBounds) : null),
    [lines, rangeBounds],
  );

  const textSelSummary = useMemo(
    () => (textSelRange ? summarizeDiffRange(lines, textSelRange) : null),
    [lines, textSelRange],
  );

  const hoveredAnnotation = useMemo(
    () => (hoveredAnnId ? annotations.find((a) => a.id === hoveredAnnId) ?? null : null),
    [annotations, hoveredAnnId],
  );

  const isLineSelected = (idx: number) =>
    Boolean(rangeBounds && idx >= rangeBounds.start && idx <= rangeBounds.end);

  const isLineHighlightedByAnnotation = (idx: number) => {
    if (!hoveredAnnotation) return false;
    if (typeof hoveredAnnotation.startIdx === "number" && typeof hoveredAnnotation.endIdx === "number") {
      return idx >= hoveredAnnotation.startIdx && idx <= hoveredAnnotation.endIdx;
    }
    return false;
  };

  useEffect(() => {
    const onWindowMouseUp = () => {
      if (!isDraggingRangeRef.current) return;
      isDraggingRangeRef.current = false;
      if (!dragMovedRef.current && toggleClearOnClickRef.current) {
        setRangeAnchor(null);
        setRangeEnd(null);
      }
      dragStartIdxRef.current = null;
      dragMovedRef.current = false;
      toggleClearOnClickRef.current = false;
    };
    window.addEventListener("mouseup", onWindowMouseUp);
    return () => window.removeEventListener("mouseup", onWindowMouseUp);
  }, []);

  const handleGutterMouseDown = (idx: number, e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    setTextSelRange(null);
    window.getSelection()?.removeAllRanges();

    if (e.shiftKey && rangeAnchor !== null) {
      setRangeEnd(idx);
      return;
    }

    const isSameSingle = rangeAnchor === idx && rangeEnd === idx;
    toggleClearOnClickRef.current = isSameSingle;
    isDraggingRangeRef.current = true;
    dragStartIdxRef.current = idx;
    dragMovedRef.current = false;
    if (!isSameSingle) {
      setRangeAnchor(idx);
      setRangeEnd(idx);
    }
  };

  const handleRowMouseEnter = (idx: number) => {
    if (!isDraggingRangeRef.current) return;
    if (dragStartIdxRef.current !== null && idx !== dragStartIdxRef.current) {
      dragMovedRef.current = true;
      toggleClearOnClickRef.current = false;
    }
    setRangeEnd(idx);
  };

  const handleCodeAreaMouseUp = () => {
    if (isDraggingRangeRef.current) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.toString().trim().length < 2) {
      setTextSelRange(null);
      return;
    }
    const container = scrollContainerRef.current;
    if (!container) return;
    if (
      !container.contains(sel.anchorNode) ||
      !container.contains(sel.focusNode)
    ) {
      setTextSelRange(null);
      return;
    }
    const aIdx = findDiffRowIdx(sel.anchorNode, container);
    const fIdx = findDiffRowIdx(sel.focusNode, container);
    if (aIdx === null || fIdx === null) {
      setTextSelRange(null);
      return;
    }
    setTextSelRange({ start: Math.min(aIdx, fIdx), end: Math.max(aIdx, fIdx) });
  };

  const clearRangeSelection = () => {
    setRangeAnchor(null);
    setRangeEnd(null);
    setRangeComment("");
  };

  const dispatchComposerQuote = (text: string) => {
    window.dispatchEvent(new CustomEvent("tedcub:insert-composer-quote", { detail: { text } }));
  };

  const quoteRangeToComposer = (bounds: DiffRangeBounds | null = rangeBounds) => {
    if (!bounds) return;
    const payload = formatRangeQuote(filePath, lines, bounds, isEn);
    if (!payload) return;
    dispatchComposerQuote(payload);
    if (bounds === rangeBounds) {
      clearRangeSelection();
    } else {
      setTextSelRange(null);
      window.getSelection()?.removeAllRanges();
    }
  };

  const promoteTextSelectionToRange = () => {
    if (!textSelRange) return;
    setRangeAnchor(textSelRange.start);
    setRangeEnd(textSelRange.end);
    setTextSelRange(null);
    window.getSelection()?.removeAllRanges();
    window.setTimeout(() => rangeTextareaRef.current?.focus(), 0);
  };

  const saveRangeAsAnnotation = () => {
    if (!rangeBounds || !rangeComment.trim()) return;
    const entry = createRangeAnnotation({
      filePath,
      lines,
      bounds: rangeBounds,
      comment: rangeComment,
      diffSignature,
    });
    if (!entry) return;
    const next = [...annotations, entry];
    setAnnotations(next);
    saveFileAnnotations(filePath, next);
    clearRangeSelection();
  };

  const submitRangeToAgent = () => {
    if (!rangeBounds || !rangeComment.trim()) return;
    const payload = formatRangeEditInstruction(filePath, lines, rangeBounds, rangeComment, isEn);
    if (!payload) return;
    dispatchComposerQuote(payload);
    clearRangeSelection();
  };

  useEffect(() => {
    const localList = loadAllAnnotations()[filePath] ?? [];
    setAnnotations(localList);
    setDraftTarget(null);
    setDraftComment("");
    setRangeAnchor(null);
    setRangeEnd(null);
    setRangeComment("");
    setTextSelRange(null);
    setHoveredAnnId(null);

    if (!filePath || /^(?:data:|blob:|https?:)/i.test(filePath)) return;
    let cancelled = false;
    void api
      .getArtifactAnnotations(filePath)
      .then((res) => {
        if (cancelled || !res.ok) return;
        const serverItems: DiffLineAnnotation[] = (res.annotations || [])
          .filter((r) => r.kind === "diff")
          .map((r) => {
            const p = r.payload || {};
            return {
              id: r.id,
              filePath,
              side:
                r.side === "old" || r.side === "new" || r.side === "mixed"
                  ? r.side
                  : "new",
              lineNumber: typeof p.lineNumber === "number" ? p.lineNumber : 1,
              lineText: typeof p.lineText === "string" ? p.lineText : "",
              comment: r.comment || "",
              createdAt: r.createdAt || Date.now(),
              startIdx: typeof p.startIdx === "number" ? p.startIdx : undefined,
              endIdx: typeof p.endIdx === "number" ? p.endIdx : undefined,
              rangeLabel: typeof p.rangeLabel === "string" ? p.rangeLabel : undefined,
              contextSnippet:
                typeof p.contextSnippet === "string"
                  ? p.contextSnippet
                  : typeof p.snippet === "string"
                    ? p.snippet
                    : "",
              diffSignature: typeof p.diffSignature === "string" ? p.diffSignature : "",
            };
          });
        if (serverItems.length > 0) {
          setAnnotations(serverItems);
          try {
            const all = loadAllAnnotations();
            all[filePath] = serverItems;
            window.localStorage.setItem(ANNOTATIONS_STORAGE_KEY, JSON.stringify(all));
          } catch {
            // ignore
          }
        } else if (localList.length > 0) {
          saveFileAnnotations(filePath, localList);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [filePath]);

  useEffect(() => {
    if (initialDiff) {
      setAdded(Number(initialDiff.added || 0));
      setRemoved(Number(initialDiff.removed || 0));
      setLines(Array.isArray(initialDiff.lines) ? initialDiff.lines : []);
      setError(null);
      setLoading(false);
      return;
    }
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
  }, [filePath, backupPath, initialDiff]);

  const diffSignature = useMemo(() => computeDiffSignature(lines), [lines]);

  const quoteLine = (item: DiffLineItem) => {
    dispatchComposerQuote(formatSingleLineQuote(filePath, item, isEn));
  };

  const openDraftForLine = (item: DiffLineItem, idx: number, forcedSide?: "old" | "new") => {
    const side: "old" | "new" = forcedSide ?? (item.type === "removed" ? "old" : "new");
    const lineNumber = side === "old" ? (item.oldLine ?? 1) : (item.newLine ?? item.oldLine ?? 1);
    setDraftTarget({ idx, side, lineNumber, lineText: item.text });
    setDraftComment("");
  };

  const commitDraftAnnotation = () => {
    if (!draftTarget || !draftComment.trim()) return;
    const entry = createRangeAnnotation({
      filePath,
      lines,
      bounds: { start: draftTarget.idx, end: draftTarget.idx },
      comment: draftComment,
      diffSignature,
    });
    if (!entry) return;
    // Preserve explicit side/lineNumber when user clicked a specific side in split view
    entry.side = draftTarget.side;
    entry.lineNumber = draftTarget.lineNumber;
    entry.rangeLabel = draftTarget.side === "old" ? `OLD L${draftTarget.lineNumber}` : `L${draftTarget.lineNumber}`;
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
    if (hoveredAnnId === id) setHoveredAnnId(null);
  };

  const clearAllAnnotations = () => {
    setAnnotations([]);
    saveFileAnnotations(filePath, []);
    setHoveredAnnId(null);
  };

  const quoteSingleAnnotation = (ann: DiffLineAnnotation) => {
    dispatchComposerQuote(formatSingleAnnotationQuote(ann, isEn));
  };

  const submitAllAnnotationsToAgent = () => {
    if (annotations.length === 0) return;
    const payload = formatAnnotationBatchPayload(filePath, annotations, isEn);
    dispatchComposerQuote(payload);
    clearAllAnnotations();
  };

  const annotationsForRow = (idx: number, side: "old" | "new", lineNumber?: number) =>
    matchAnnotationsForRow(annotations, idx, side, lineNumber, diffSignature);

  const renderAnnotationCards = (items: DiffLineAnnotation[]) => {
    if (items.length === 0) return null;
    return (
      <div className="space-y-1.5 border-y border-blue-100 bg-blue-50/55 px-3 py-2 font-sans">
        {items.map((ann) => {
          const stale = Boolean(diffSignature && ann.diffSignature && ann.diffSignature !== diffSignature);
          const multi = isMultiLineAnnotation(ann);
          const rangeLabel = getAnnotationRangeLabel(ann);
          return (
            <div
              key={ann.id}
              onMouseEnter={() => setHoveredAnnId(ann.id)}
              onMouseLeave={() => setHoveredAnnId((cur) => (cur === ann.id ? null : cur))}
              className={`flex items-start justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11.5px] transition ${
                stale
                  ? "border-amber-200 bg-amber-50/80 text-amber-900"
                  : hoveredAnnId === ann.id
                    ? "border-blue-400 bg-white text-slate-900 shadow-xs"
                    : "border-blue-200 bg-white text-slate-800 shadow-2xs"
              }`}
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500">
                  <span className="font-mono font-semibold text-blue-700">{rangeLabel}</span>
                  {multi && (
                    <span className="rounded bg-blue-100 px-1.5 py-0.5 font-medium text-blue-700">
                      {isEn ? `${ann.lineCount ?? 2} lines` : `多行 · ${ann.lineCount ?? 2} 行`}
                    </span>
                  )}
                  {stale && (
                    <span className="inline-flex items-center gap-0.5 rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-800">
                      <AlertTriangle className="h-2.5 w-2.5" />
                      {isEn ? "Stale (file changed)" : "已过期（文件已变更，请核对）"}
                    </span>
                  )}
                </div>
                <div className="mt-0.5 whitespace-pre-wrap break-words leading-snug">{ann.comment}</div>
              </div>
              <div className="flex shrink-0 items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => quoteSingleAnnotation(ann)}
                  title={isEn ? "Quote this comment to chat" : "引用该条批注到对话框"}
                  className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-blue-700"
                >
                  <Quote className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => removeAnnotation(ann.id)}
                  title={isEn ? "Delete comment" : "删除批注"}
                  className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-rose-600"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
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
          className="tedcub-diff-input w-full resize-none rounded-lg border border-blue-200 px-2.5 py-1.5 text-[11.5px] outline-none focus:border-blue-500"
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
      <div className={`flex items-center justify-center text-xs text-slate-400 ${compact ? "py-6" : "h-full"}`}>
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        {isEn ? "Computing file diff…" : "正在计算文件变更 Diff…"}
      </div>
    );
  }

  if (error) {
    return <div className="p-4 text-xs text-rose-600">{error}</div>;
  }

  return (
    <div className={`tedcub-diff-root flex flex-col overflow-hidden ${compact ? "max-h-[420px]" : "h-full"}`}>
      <div className="tedcub-diff-toolbar flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5 text-[11px]">
        <div className="flex min-w-0 items-center gap-2 font-mono">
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
            <span className="truncate font-sans text-slate-400">
              {isEn
                ? "Drag line numbers, Shift+click, or select code to quote or annotate multiple lines"
                : "拖拽行号 / Shift+点击 / 划选代码，可多行引用或保存多行批注"}
            </span>
          )}
        </div>
        <div className="tedcub-diff-toggle flex shrink-0 items-center gap-1 rounded-lg p-0.5">
          <button
            type="button"
            onClick={() => setMode("unified")}
            className={`tedcub-diff-toggle-btn inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition ${
              mode === "unified" ? "tedcub-diff-toggle-btn--active" : ""
            }`}
          >
            <List className="h-3 w-3" />
            <span>{isEn ? "Inline" : "行内"}</span>
          </button>
          <button
            type="button"
            onClick={() => setMode("split")}
            className={`tedcub-diff-toggle-btn inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition ${
              mode === "split" ? "tedcub-diff-toggle-btn--active" : ""
            }`}
          >
            <Columns className="h-3 w-3" />
            <span>{isEn ? "Split" : "分栏"}</span>
          </button>
        </div>
      </div>

      <div
        ref={scrollContainerRef}
        onMouseUp={handleCodeAreaMouseUp}
        className="relative flex-1 overflow-auto font-mono text-[11.5px] leading-5"
      >
        {textSelRange && textSelSummary && (
          <div className="tedcub-diff-sel-bar sticky top-1.5 z-20 mx-2 mb-1 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 font-sans text-[11px] shadow-md backdrop-blur-xs">
            <span className="font-medium text-slate-200">
              {isEn
                ? `Selected ${textSelSummary.rangeLabel} (${textSelSummary.lineCount} line${textSelSummary.lineCount > 1 ? "s" : ""})`
                : `已划选 ${textSelSummary.rangeLabel}（共 ${textSelSummary.lineCount} 行）`}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => quoteRangeToComposer(textSelRange)}
                className="inline-flex items-center gap-1 rounded-md bg-white/15 px-2 py-0.5 font-medium text-white hover:bg-white/25"
              >
                <Quote className="h-3 w-3" />
                <span>{isEn ? "Quote to Chat" : "引用到对话框"}</span>
              </button>
              <button
                type="button"
                onClick={promoteTextSelectionToRange}
                className="inline-flex items-center gap-1 rounded-md bg-blue-500 px-2 py-0.5 font-medium text-white hover:bg-blue-400"
              >
                <MessageSquarePlus className="h-3 w-3" />
                <span>{isEn ? "Annotate Range" : "批注选中行"}</span>
              </button>
              <button
                type="button"
                onClick={() => setTextSelRange(null)}
                className="rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          </div>
        )}

        {lines.length === 0 ? (
          <div className="p-6 text-center text-slate-400">
            {isEn ? "No line differences found." : "未检测到文本行差异。"}
          </div>
        ) : mode === "unified" ? (
          <div className="min-w-full divide-y divide-slate-100/60">
            {lines.map((item, idx) => {
              const rowBg =
                item.type === "added"
                  ? "tedcub-diff-row-added"
                  : item.type === "removed"
                    ? "tedcub-diff-row-removed"
                    : "tedcub-diff-row-context";
              const sign = item.type === "added" ? "+" : item.type === "removed" ? "-" : " ";
              const lineSide: "old" | "new" = item.type === "removed" ? "old" : "new";
              const lineNo = lineSide === "old" ? item.oldLine : item.newLine ?? item.oldLine;
              const lineAnns = annotationsForRow(idx, lineSide, lineNo);
              const isDraftHere = draftTarget?.idx === idx;
              const lineSelected = isLineSelected(idx);
              const annHighlighted = isLineHighlightedByAnnotation(idx);
              return (
                <React.Fragment key={idx}>
                  <div
                    data-diff-idx={idx}
                    onMouseEnter={() => handleRowMouseEnter(idx)}
                    className={`group flex items-start px-2 py-0.5 ${
                      lineSelected
                        ? "tedcub-diff-row-selected"
                        : annHighlighted
                          ? "tedcub-diff-row-ann-hover"
                          : rowBg
                    }`}
                  >
                    <button
                      type="button"
                      onMouseDown={(e) => handleGutterMouseDown(idx, e)}
                      title={
                        isEn
                          ? "Click or drag to select lines (Shift+click to extend)"
                          : "点击或拖拽行号连选多行（支持 Shift+点击）"
                      }
                      className={`w-9 shrink-0 cursor-pointer select-none pr-2 text-right text-[10px] transition ${
                        lineSelected ? "font-semibold text-sky-700" : "text-slate-400 hover:text-sky-600"
                      }`}
                    >
                      {item.oldLine ?? ""}
                    </button>
                    <button
                      type="button"
                      onMouseDown={(e) => handleGutterMouseDown(idx, e)}
                      title={
                        isEn
                          ? "Click or drag to select lines (Shift+click to extend)"
                          : "点击或拖拽行号连选多行（支持 Shift+点击）"
                      }
                      className={`w-9 shrink-0 cursor-pointer select-none pr-2 text-right text-[10px] transition ${
                        lineSelected ? "font-semibold text-sky-700" : "text-slate-400 hover:text-sky-600"
                      }`}
                    >
                      {item.newLine ?? ""}
                    </button>
                    <span className="tedcub-diff-sign w-4 shrink-0 select-none font-bold">{sign}</span>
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
                {lines.map((item, idx) => {
                  const lineSelected = isLineSelected(idx);
                  const annHighlighted = isLineHighlightedByAnnotation(idx);
                  return (
                    <React.Fragment key={`L-${idx}`}>
                      <div
                        data-diff-idx={idx}
                        onMouseEnter={() => handleRowMouseEnter(idx)}
                        className={`group flex px-2 py-0.5 ${
                          lineSelected
                            ? "tedcub-diff-row-selected"
                            : annHighlighted
                              ? "tedcub-diff-row-ann-hover"
                              : item.type === "removed"
                                ? "tedcub-diff-row-removed"
                                : item.type === "added"
                                  ? "tedcub-diff-row-spacer"
                                  : "tedcub-diff-row-context"
                        }`}
                      >
                        <button
                          type="button"
                          onMouseDown={(e) => handleGutterMouseDown(idx, e)}
                          title={
                            isEn
                              ? "Click or drag to select lines (Shift+click to extend)"
                              : "点击或拖拽行号连选多行（支持 Shift+点击）"
                          }
                          className={`w-8 shrink-0 cursor-pointer select-none pr-1.5 text-right text-[10px] transition ${
                            lineSelected ? "font-semibold text-sky-700" : "text-slate-400 hover:text-sky-600"
                          }`}
                        >
                          {item.type !== "added" ? (item.oldLine ?? "") : ""}
                        </button>
                        <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">
                          {item.type !== "added" ? item.text : " "}
                        </span>
                        {item.type === "removed" && (
                          <div className="ml-1 flex shrink-0 items-center gap-0.5 opacity-0 group-hover:opacity-100">
                            <button
                              type="button"
                              onClick={() => openDraftForLine(item, idx, "old")}
                              title={isEn ? "Comment on removed line" : "批注原删除行"}
                              className="rounded p-0.5 text-blue-600 hover:bg-blue-100"
                            >
                              <MessageSquarePlus className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => quoteLine(item)}
                              title={isEn ? "Quote removed line to chat" : "引用该删除行到对话框"}
                              className="rounded p-0.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-900"
                            >
                              <Quote className="h-3 w-3" />
                            </button>
                          </div>
                        )}
                      </div>
                      {item.type === "removed" && renderAnnotationCards(annotationsForRow(idx, "old", item.oldLine))}
                      {draftTarget?.idx === idx && draftTarget.side === "old" && renderDraftBox()}
                    </React.Fragment>
                  );
                })}
              </div>
              <div>
                {lines.map((item, idx) => {
                  const lineSelected = isLineSelected(idx);
                  const annHighlighted = isLineHighlightedByAnnotation(idx);
                  return (
                    <React.Fragment key={`R-${idx}`}>
                      <div
                        data-diff-idx={idx}
                        onMouseEnter={() => handleRowMouseEnter(idx)}
                        className={`group flex px-2 py-0.5 ${
                          lineSelected
                            ? "tedcub-diff-row-selected"
                            : annHighlighted
                              ? "tedcub-diff-row-ann-hover"
                              : item.type === "added"
                                ? "tedcub-diff-row-added"
                                : item.type === "removed"
                                  ? "tedcub-diff-row-spacer"
                                  : "tedcub-diff-row-context"
                        }`}
                      >
                        <button
                          type="button"
                          onMouseDown={(e) => handleGutterMouseDown(idx, e)}
                          title={
                            isEn
                              ? "Click or drag to select lines (Shift+click to extend)"
                              : "点击或拖拽行号连选多行（支持 Shift+点击）"
                          }
                          className={`w-8 shrink-0 cursor-pointer select-none pr-1.5 text-right text-[10px] transition ${
                            lineSelected ? "font-semibold text-sky-700" : "text-slate-400 hover:text-sky-600"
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
                              title={isEn ? "Quote line to chat" : "引用该行到对话框"}
                              className="rounded p-0.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-900"
                            >
                              <Quote className="h-3 w-3" />
                            </button>
                          </div>
                        )}
                      </div>
                      {renderAnnotationCards(annotationsForRow(idx, "new", item.newLine))}
                      {draftTarget?.idx === idx && draftTarget.side === "new" && renderDraftBox()}
                    </React.Fragment>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {rangeBounds && rangeSummary && (
        <div className="shrink-0 border-t border-sky-200 bg-sky-50 px-3 py-2 font-sans">
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-sky-900">
              <MessageSquarePlus className="h-3.5 w-3.5" />
              {isEn
                ? `Selected ${rangeSummary.rangeLabel} · ${rangeSummary.lineCount} line${rangeSummary.lineCount > 1 ? "s" : ""}`
                : `已选 ${rangeSummary.rangeLabel} · 共 ${rangeSummary.lineCount} 行`}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => quoteRangeToComposer(rangeBounds)}
                className="inline-flex items-center gap-1 rounded-md border border-sky-300 bg-white px-2 py-0.5 text-[11px] font-medium text-sky-800 shadow-2xs transition hover:bg-sky-100"
              >
                <Quote className="h-3 w-3" />
                <span>{isEn ? "Quote to Chat" : "引用到对话框"}</span>
              </button>
              <button
                type="button"
                onClick={clearRangeSelection}
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] text-slate-500 hover:bg-white hover:text-slate-800"
              >
                <X className="h-3 w-3" />
                <span>{isEn ? "Clear" : "取消选择"}</span>
              </button>
            </div>
          </div>
          <textarea
            ref={rangeTextareaRef}
            rows={2}
            value={rangeComment}
            onChange={(e) => setRangeComment(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                saveRangeAsAnnotation();
              } else if (e.key === "Escape") {
                clearRangeSelection();
              }
            }}
            placeholder={
              isEn
                ? "Write a multi-line review comment (Ctrl+Enter to save as annotation)…"
                : "写下这段多行代码的批注意见（Ctrl+Enter 保存批注，或直接点右上角引用）…"
            }
            className="tedcub-diff-input w-full resize-none rounded-lg border border-sky-200 px-2.5 py-1.5 text-[11.5px] outline-none focus:border-sky-500"
          />
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] leading-snug text-slate-400">
              {isEn
                ? "Save multiple range comments and submit together, or send this range immediately."
                : "可保存为多行批注后批量提交，或直接让模型只改这段。"}
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                disabled={!rangeComment.trim()}
                onClick={saveRangeAsAnnotation}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-2.5 py-1.5 text-[11px] font-semibold text-white shadow-xs transition hover:bg-blue-700 disabled:opacity-45"
              >
                <BookmarkPlus className="h-3.5 w-3.5" />
                <span>{isEn ? "Save Annotation" : "保存多行批注"}</span>
              </button>
              <button
                type="button"
                disabled={!rangeComment.trim()}
                onClick={submitRangeToAgent}
                className="inline-flex items-center gap-1.5 rounded-lg border border-sky-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-sky-800 shadow-2xs transition hover:bg-sky-100 disabled:opacity-45"
              >
                <Send className="h-3.5 w-3.5" />
                <span>{isEn ? "Change Only This" : "直接让模型只改这段"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {annotations.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-blue-200 bg-blue-50/90 px-3 py-2 text-[11.5px]">
          <div className="flex items-center gap-2 text-blue-950">
            <span className="font-semibold">
              {isEn
                ? `${annotations.length} review comment(s) ready`
                : `已记录 ${annotations.length} 条 Diff 审查批注`}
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
