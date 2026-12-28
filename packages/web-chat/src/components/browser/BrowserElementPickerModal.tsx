import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Code2, Crosshair, MessageSquarePlus, Send, X } from "lucide-react";
import type { PickedDomElement } from "../../utils/browser-element-picker";

export interface BrowserElementPickerModalProps {
  open: boolean;
  isEn: boolean;
  element: PickedDomElement | null;
  onClose: () => void;
  onRepick: () => void;
  onAddToChat: (element: PickedDomElement, comment: string) => void;
}

export function BrowserElementPickerModal({
  open,
  isEn,
  element,
  onClose,
  onRepick,
  onAddToChat,
}: BrowserElementPickerModalProps) {
  const [comment, setComment] = useState("");

  useEffect(() => {
    if (open) {
      setComment("");
    }
  }, [open, element?.pickedAt]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open || !element || typeof document === "undefined") return null;

  const handleSubmit = () => {
    onAddToChat(element, comment);
    setComment("");
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={isEn ? "Selected Element Comment" : "选中元素评论"}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[540px] overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-indigo-500/15 text-indigo-500">
              <MessageSquarePlus className="h-3.5 w-3.5" />
            </span>
            <div className="min-w-0">
              <div className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                {isEn ? "Selected Element — Comment & Add to Chat" : "已选中元素 — 评论并添加到对话"}
              </div>
              <div className="truncate text-[11px] text-[var(--text-secondary)]">
                {element.title || element.url}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isEn ? "Close" : "关闭"}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Element Details */}
        <div className="space-y-3 p-4">
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 text-[11.5px]">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-md bg-indigo-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-indigo-600 dark:text-indigo-300">
                <Code2 className="h-3 w-3" />
                &lt;{element.tag}&gt;
              </span>
              <span className="rounded-md bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)]">
                {element.rect.w}×{element.rect.h} @({element.rect.x}, {element.rect.y})
              </span>
            </div>

            {element.selector && (
              <div className="mt-2 break-all font-mono text-[11px] text-[var(--text-primary)]">
                <span className="mr-1.5 font-sans text-[10.5px] font-medium text-[var(--text-secondary)]">
                  {isEn ? "Selector:" : "选择器："}
                </span>
                {element.selector}
              </div>
            )}

            {element.text && (
              <div className="mt-1.5 line-clamp-2 text-[11.5px] text-[var(--text-secondary)]">
                <span className="mr-1.5 font-medium text-[var(--text-primary)]">
                  {isEn ? "Text:" : "文本："}
                </span>
                “{element.text}”
              </div>
            )}
          </div>

          {/* Comment input */}
          <div>
            <label
              htmlFor="browser-element-picker-comment"
              className="mb-1.5 block text-[12px] font-medium text-[var(--text-primary)]"
            >
              {isEn ? "Your comment or instruction (optional)" : "添加评论或修改要求（选填）"}
            </label>
            <textarea
              id="browser-element-picker-comment"
              autoFocus
              rows={3}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
              placeholder={
                isEn
                  ? "Describe what to change, inspect, or explain about this element… (Ctrl+Enter to add)"
                  : "输入你对这个元素的评论、问题或修改指令…（Ctrl+Enter 快速添加到对话）"
              }
              className="w-full resize-none rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input,var(--bg-surface))] px-3 py-2 text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted,var(--text-secondary))] outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-3">
          <button
            type="button"
            onClick={onRepick}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
          >
            <Crosshair className="h-3.5 w-3.5 text-indigo-500" />
            <span>{isEn ? "Re-pick Element" : "重新选择"}</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-3 py-1.5 text-[12px] font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              {isEn ? "Cancel" : "取消"}
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-[12px] font-medium text-white shadow-sm transition hover:bg-indigo-700"
            >
              <Send className="h-3.5 w-3.5" />
              <span>{isEn ? "Add to Chat" : "添加到对话"}</span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
