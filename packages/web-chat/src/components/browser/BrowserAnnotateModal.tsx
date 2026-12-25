import React, { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, Send, Sparkles, X } from "lucide-react";
import type { ChatAttachment } from "../../api";
import { useImageAnnotationSession } from "../../hooks/useImageAnnotationSession";
import type { ImageAnnotationItem } from "../../utils/image-annotations";
import { ImageAnnotationOverlay } from "../ImageAnnotationOverlay";
import { ImageAnnotationSidebar } from "../ImageAnnotationSidebar";
import { ImageAnnotationToolbar } from "../ImageAnnotationToolbar";

export interface BrowserDomProbeElement {
  tag: string;
  text?: string;
  selector?: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BrowserDomProbeResult {
  title?: string;
  url?: string;
  vw?: number;
  vh?: number;
  elements: BrowserDomProbeElement[];
}

export interface BrowserAnnotateModalProps {
  open: boolean;
  isEn: boolean;
  loading: boolean;
  error?: string | null;
  screenshotDataUrl: string | null;
  pageUrl: string;
  pageTitle: string;
  domProbe: BrowserDomProbeResult | null;
  onClose: () => void;
  onSendAnnotated: (payload: { text: string; attachment?: ChatAttachment }) => void;
}

function matchDomElementsForAnnotations(
  annotations: ImageAnnotationItem[],
  domProbe: BrowserDomProbeResult | null,
): string[] {
  if (!domProbe || !domProbe.elements.length || !domProbe.vw || !domProbe.vh) {
    return [];
  }
  const vw = domProbe.vw;
  const vh = domProbe.vh;
  const lines: string[] = [];

  annotations.forEach((ann, idx) => {
    const px = ann.x * vw;
    const py = ann.y * vh;
    const pw = (ann.w ?? 0) * vw;
    const ph = (ann.h ?? 0) * vh;

    const hits = domProbe.elements.filter((el) => {
      if (pw > 2 && ph > 2) {
        return (
          el.x < px + pw &&
          el.x + el.w > px &&
          el.y < py + ph &&
          el.y + el.h > py
        );
      }
      return px >= el.x - 8 && px <= el.x + el.w + 8 && py >= el.y - 8 && py <= el.y + el.h + 8;
    });

    if (hits.length > 0) {
      const desc = hits
        .slice(0, 3)
        .map(
          (h) =>
            `<${h.tag}>${h.text ? ` "${h.text}"` : ""}${h.selector ? ` (${h.selector})` : ""} @(${h.x},${h.y},${h.w}×${h.h})`,
        )
        .join("; ");
      lines.push(`- #${idx + 1}: ${desc}`);
    }
  });
  return lines;
}

export function BrowserAnnotateModal({
  open,
  isEn,
  loading,
  error,
  screenshotDataUrl,
  pageUrl,
  pageTitle,
  domProbe,
  onClose,
  onSendAnnotated,
}: BrowserAnnotateModalProps) {
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const safeName = useMemo(() => {
    try {
      const u = new URL(pageUrl);
      return `${u.hostname.replace(/[^a-z0-9.-]/gi, "_")}.png`;
    } catch {
      return "browser-page.png";
    }
  }, [pageUrl]);

  const handleCiteMedia = useCallback(
    (payload: { text: string; attachment?: ChatAttachment }) => {
      const matchedDom = matchDomElementsForAnnotations(sessionRef.current.annotations, domProbe);
      const domSnippet =
        domProbe && domProbe.elements.length > 0
          ? JSON.stringify(
              {
                url: domProbe.url || pageUrl,
                title: domProbe.title || pageTitle,
                vw: domProbe.vw,
                vh: domProbe.vh,
                elements: domProbe.elements.slice(0, 20),
              },
              null,
              2,
            )
          : "";

      const sections = [
        isEn
          ? `Visual Web Annotation (${pageTitle || pageUrl})\n${pageUrl}`
          : `网页视觉标注（${pageTitle || pageUrl}）\n${pageUrl}`,
        payload.text,
      ];
      if (matchedDom.length > 0) {
        sections.push(
          (isEn ? "Matched DOM Elements:\n" : "命中交互 DOM 元素：\n") + matchedDom.join("\n"),
        );
      }
      if (domSnippet) {
        sections.push(`\`\`\`json\n${domSnippet.slice(0, 1800)}\n\`\`\``);
      }

      onSendAnnotated({
        text: sections.filter(Boolean).join("\n\n"),
        attachment: payload.attachment,
      });
      onClose();
    },
    [domProbe, isEn, onClose, onSendAnnotated, pageTitle, pageUrl],
  );

  const session = useImageAnnotationSession({
    src: screenshotDataUrl || "",
    name: safeName,
    kind: "image",
    naturalWidth: naturalSize.w || domProbe?.vw || 1280,
    naturalHeight: naturalSize.h || domProbe?.vh || 800,
    isEn,
    onCiteMedia: handleCiteMedia,
  });

  const sessionRef = React.useRef(session);
  sessionRef.current = session;

  // Reset session when opening a fresh capture
  useEffect(() => {
    if (!open || !screenshotDataUrl) return;
    session.clearAll();
    session.setTool("rect");
    session.setSidebarOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, screenshotDataUrl]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (sessionRef.current.handleShortcutKey(e)) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, onClose]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isEn ? "Web Visual Annotation Studio" : "网页视觉标注工作室"}
      className="fixed inset-0 z-[1260] flex flex-col bg-slate-950/90 text-slate-900 backdrop-blur-xs"
    >
      {/* Studio Top Bar */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-800 bg-slate-900 px-4 py-2 text-white">
        <div className="flex min-w-0 items-center gap-2">
          <Sparkles className="h-4 w-4 shrink-0 text-amber-400" />
          <span className="text-[12.5px] font-semibold">
            {isEn ? "Visual Annotation Studio" : "网页视觉标注工作室"}
          </span>
          <span className="hidden truncate font-mono text-[11px] text-slate-400 sm:inline">
            {pageTitle ? `${pageTitle} · ` : ""}
            {pageUrl}
          </span>
          {domProbe && (
            <span className="shrink-0 rounded-full bg-slate-800 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
              {domProbe.elements.length} {isEn ? "DOM probes" : "个交互元素"}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {screenshotDataUrl && (
            <button
              type="button"
              disabled={session.sending || session.annotations.length === 0}
              onClick={() => void session.sendToAgent()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1 text-[11.5px] font-semibold text-white transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {session.sending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              <span>
                {session.sending
                  ? isEn
                    ? "Sending…"
                    : "正在发送…"
                  : isEn
                    ? "Send to Chat"
                    : "发送到对话"}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label={isEn ? "Close" : "关闭"}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-slate-300 transition hover:bg-slate-700 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Annotation Toolbar */}
      {screenshotDataUrl && (
        <ImageAnnotationToolbar
          tool={session.tool}
          onToolChange={session.setTool}
          color={session.color}
          onColorChange={session.setColor}
          strokeWidth={session.strokeWidth}
          onStrokeWidthChange={session.setStrokeWidth}
          canUndo={session.canUndo}
          canRedo={session.canRedo}
          onUndo={session.undo}
          onRedo={session.redo}
          onRotate={session.rotate}
          flipX={session.transform.flipX}
          onToggleFlip={session.toggleFlip}
          pixelGrid={session.pixelGrid}
          onTogglePixelGrid={session.togglePixelGrid}
          sidebarOpen={session.sidebarOpen}
          onToggleSidebar={() => session.setSidebarOpen((v) => !v)}
          unresolvedCount={session.unresolvedCount}
          totalCount={session.annotations.length}
          sending={session.sending}
          canSend={true}
          onSend={() => void session.sendToAgent()}
          isEn={isEn}
        />
      )}

      {/* Stage + Sidebar */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="relative flex min-w-0 flex-1 items-center justify-center overflow-auto bg-slate-950 p-6">
          {loading ? (
            <div className="flex flex-col items-center gap-2.5 text-slate-300">
              <Loader2 className="h-7 w-7 animate-spin text-amber-400" />
              <div className="text-[12.5px] font-medium">
                {isEn
                  ? "Capturing page screenshot & probing DOM elements…"
                  : "正在截取网页画面并探测可见交互 DOM 元素…"}
              </div>
            </div>
          ) : error || !screenshotDataUrl ? (
            <div className="max-w-md space-y-3 rounded-xl border border-rose-500/40 bg-slate-900 p-5 text-center text-slate-200">
              <div className="text-[13px] font-semibold text-rose-400">
                {isEn ? "Unable to launch Annotation Studio" : "无法进入视觉标注工作室"}
              </div>
              <div className="text-[11.5px] text-slate-400">
                {error ||
                  (isEn
                    ? "Native screenshot failed. Make sure the page is loaded in desktop native mode."
                    : "页面截图失败，请确认当前处于桌面端原生内核且网页已加载完成。")}
              </div>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg bg-slate-800 px-3 py-1.5 text-[11.5px] font-medium text-white hover:bg-slate-700"
              >
                {isEn ? "Close" : "关闭"}
              </button>
            </div>
          ) : (
            <div className="relative inline-block max-h-full max-w-full overflow-hidden rounded-lg border border-slate-700 bg-white shadow-2xl">
              <img
                src={screenshotDataUrl}
                alt={pageTitle || pageUrl}
                draggable={false}
                onLoad={(e) =>
                  setNaturalSize({
                    w: e.currentTarget.naturalWidth,
                    h: e.currentTarget.naturalHeight,
                  })
                }
                style={{
                  imageRendering: session.pixelGrid ? "pixelated" : undefined,
                  transform:
                    session.transform.rotateDeg !== 0 || session.transform.flipX
                      ? `${session.transform.rotateDeg ? `rotate(${session.transform.rotateDeg}deg)` : ""} ${session.transform.flipX ? "scaleX(-1)" : ""}`.trim()
                      : undefined,
                }}
                className="block max-h-[76vh] max-w-[72vw] object-contain select-none"
              />
              <ImageAnnotationOverlay
                src={screenshotDataUrl}
                annotations={session.annotations}
                tool={session.tool}
                color={session.color}
                strokeWidth={session.strokeWidth}
                naturalWidth={naturalSize.w || domProbe?.vw || 1280}
                naturalHeight={naturalSize.h || domProbe?.vh || 800}
                interactive={true}
                hoveredId={session.hoveredId}
                selectedId={session.selectedId}
                onHoverChange={session.setHoveredId}
                onSelectChange={session.setSelectedId}
                onCommitAnnotations={session.commitAnnotations}
                onColorPick={session.handleColorPick}
                isEn={isEn}
              />
            </div>
          )}

          {session.toast && (
            <div className="pointer-events-none fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full bg-slate-900/95 px-3.5 py-1.5 text-[11.5px] font-medium text-white shadow-lg ring-1 ring-white/15">
              {session.toast}
            </div>
          )}
        </div>

        {screenshotDataUrl && session.sidebarOpen && (
          <ImageAnnotationSidebar
            annotations={session.annotations}
            naturalWidth={naturalSize.w || domProbe?.vw || 1280}
            naturalHeight={naturalSize.h || domProbe?.vh || 800}
            hoveredId={session.hoveredId}
            selectedId={session.selectedId}
            staleCount={session.staleCount}
            sending={session.sending}
            canSend={true}
            onHoverChange={session.setHoveredId}
            onFocusItem={(item) => session.setSelectedId(item.id)}
            onCycleStatus={session.cycleStatus}
            onDeleteItem={session.deleteItem}
            onClearAll={session.clearAll}
            onMigrateStale={session.migrateStale}
            onSend={() => void session.sendToAgent()}
            onDownloadPng={() => void session.downloadPng()}
            onCopyMarkdown={() => void session.copyMarkdown()}
            onExportJson={session.exportJson}
            onClose={() => session.setSidebarOpen(false)}
            isEn={isEn}
          />
        )}
      </div>
    </div>,
    document.body,
  );
}
