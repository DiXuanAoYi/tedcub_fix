import React, { useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertTriangle, HelpCircle, X } from "lucide-react";
import { resolveActiveAppDialog, useActiveAppDialog } from "../utils/app-dialog";
import { useAppPreferences } from "../preferences";

export function AppDialogHost() {
  const active = useActiveAppDialog();
  const { language } = useAppPreferences();
  const isZh = language === "zh-CN";
  const [inputValue, setInputValue] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!active) return;
    setInputValue(active.defaultValue ?? "");
    if (active.kind === "prompt") {
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
    }
  }, [active]);

  if (!active) return null;

  const isPrompt = active.kind === "prompt";
  const title =
    active.title ||
    (isPrompt
      ? isZh
        ? "请输入"
        : "Input Required"
      : active.danger
        ? isZh
          ? "高风险操作确认"
          : "Confirm Action"
        : isZh
          ? "确认操作"
          : "Please Confirm");

  const handleCancel = () => {
    resolveActiveAppDialog(isPrompt ? null : false);
  };

  const handleConfirm = () => {
    resolveActiveAppDialog(isPrompt ? inputValue : true);
  };

  return (
    <Dialog.Root
      open={Boolean(active)}
      onOpenChange={(open) => {
        if (!open) handleCancel();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[120] bg-black/45 backdrop-blur-[2px]" />
        <Dialog.Content
          data-tedcub-cutout="true"
          className="fixed left-1/2 top-1/2 z-[121] w-[92vw] max-w-[440px] -translate-x-1/2 -translate-y-1/2 rounded-2xl border p-5 shadow-2xl outline-none"
          style={{
            background: "var(--tc-surface-elevated, var(--tc-surface, #ffffff))",
            borderColor: "var(--tc-border, #e2e8f0)",
            color: "var(--tc-ink, #0f172a)",
          }}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                style={{
                  background: active.danger
                    ? "rgba(239, 68, 68, 0.14)"
                    : "rgba(59, 130, 246, 0.14)",
                  color: active.danger
                    ? "#ef4444"
                    : "var(--tc-accent, #2563eb)",
                }}
              >
                {active.danger ? (
                  <AlertTriangle className="h-4 w-4" />
                ) : (
                  <HelpCircle className="h-4 w-4" />
                )}
              </div>
              <Dialog.Title className="text-[14px] font-semibold tracking-tight">
                {title}
              </Dialog.Title>
            </div>
            <button
              type="button"
              onClick={handleCancel}
              className="rounded-lg p-1 opacity-65 transition hover:opacity-100"
              aria-label={isZh ? "关闭" : "Close"}
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <Dialog.Description
            className="mt-3 whitespace-pre-wrap text-[12.5px] leading-relaxed"
            style={{ color: "var(--tc-ink-muted, #475569)" }}
          >
            {active.message}
          </Dialog.Description>

          {isPrompt && (
            <div className="mt-3.5">
              <input
                ref={inputRef}
                type="text"
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleConfirm();
                  }
                }}
                placeholder={active.placeholder || ""}
                className="w-full rounded-xl border px-3 py-2 text-[12.5px] outline-none transition"
                style={{
                  background: "var(--tc-surface-subtle, rgba(148,163,184,0.08))",
                  borderColor: "var(--tc-border, #cbd5e1)",
                  color: "var(--tc-ink, #0f172a)",
                }}
              />
            </div>
          )}

          <div className="mt-5 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={handleCancel}
              className="rounded-xl border px-3.5 py-1.5 text-[12px] font-medium transition hover:opacity-90"
              style={{
                background: "transparent",
                borderColor: "var(--tc-border, #cbd5e1)",
                color: "var(--tc-ink-muted, #475569)",
              }}
            >
              {active.cancelLabel || (isZh ? "取消" : "Cancel")}
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              className="rounded-xl px-3.5 py-1.5 text-[12px] font-semibold transition hover:opacity-90"
              style={{
                background: active.danger
                  ? "#dc2626"
                  : "var(--tc-accent-bg, #2563eb)",
                color: active.danger
                  ? "#ffffff"
                  : "var(--tc-accent-ink, #ffffff)",
                border: active.danger
                  ? "1px solid transparent"
                  : "1px solid var(--tc-accent-border, transparent)",
              }}
            >
              {active.confirmLabel || (isZh ? "确认" : "Confirm")}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
