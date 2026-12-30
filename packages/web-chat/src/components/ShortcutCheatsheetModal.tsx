import React, { useMemo, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertTriangle, CheckCircle2, Keyboard, Search, X } from "lucide-react";
import { detectShortcutConflicts, listShortcuts, type ShortcutScope } from "../utils/shortcut-registry";
import { useAppPreferences } from "../preferences";

export function ShortcutCheatsheetModal({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { language } = useAppPreferences();
  const isZh = language === "zh-CN";
  const [query, setQuery] = useState("");
  const [scopeFilter, setScopeFilter] = useState<"all" | ShortcutScope>("all");

  const entries = useMemo(() => listShortcuts(), [open]);
  const conflicts = useMemo(() => detectShortcutConflicts(entries), [entries]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((item) => {
      if (scopeFilter !== "all" && item.scope !== scopeFilter) return false;
      if (!q) return true;
      return (
        item.combo.toLowerCase().includes(q) ||
        item.labelZh.toLowerCase().includes(q) ||
        item.labelEn.toLowerCase().includes(q) ||
        item.categoryZh.toLowerCase().includes(q)
      );
    });
  }, [entries, query, scopeFilter]);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[110] bg-black/45 backdrop-blur-[2px]" />
        <Dialog.Content
          data-tedcub-cutout="true"
          className="fixed left-1/2 top-1/2 z-[111] flex max-h-[82vh] w-[92vw] max-w-[660px] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border shadow-2xl outline-none"
          style={{
            background: "var(--tc-surface-elevated, var(--tc-surface, #ffffff))",
            borderColor: "var(--tc-border, #e2e8f0)",
            color: "var(--tc-ink, #0f172a)",
          }}
        >
          <div
            className="flex items-center justify-between border-b px-5 py-3.5"
            style={{ borderColor: "var(--tc-border, #e2e8f0)" }}
          >
            <div className="flex items-center gap-2.5">
              <Keyboard className="h-4 w-4" style={{ color: "var(--tc-accent, #2563eb)" }} />
              <Dialog.Title className="text-[14px] font-semibold">
                {isZh ? "全局快捷键速查与冲突检测" : "Keyboard Shortcuts & Conflict Inspector"}
              </Dialog.Title>
              {conflicts.length === 0 ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-medium text-emerald-500">
                  <CheckCircle2 className="h-3 w-3" />
                  {isZh ? "0 冲突" : "0 conflicts"}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-medium text-amber-500">
                  <AlertTriangle className="h-3 w-3" />
                  {isZh ? `${conflicts.length} 处冲突` : `${conflicts.length} conflict(s)`}
                </span>
              )}
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                className="rounded-lg p-1 opacity-65 transition hover:opacity-100"
              >
                <X className="h-4 w-4" />
              </button>
            </Dialog.Close>
          </div>

          <div
            className="flex flex-wrap items-center gap-2 border-b px-5 py-2.5"
            style={{ borderColor: "var(--tc-border, #e2e8f0)" }}
          >
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 opacity-50" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={isZh ? "搜索快捷键或功能…" : "Filter shortcuts…"}
                className="w-full rounded-lg border py-1.5 pl-8 pr-2.5 text-[12px] outline-none"
                style={{
                  background: "var(--tc-surface-subtle, rgba(148,163,184,0.08))",
                  borderColor: "var(--tc-border, #cbd5e1)",
                  color: "var(--tc-ink, #0f172a)",
                }}
              />
            </div>
            {(["all", "global", "browser", "workflow"] as const).map((sc) => (
              <button
                key={sc}
                type="button"
                onClick={() => setScopeFilter(sc)}
                className="rounded-lg border px-2.5 py-1 text-[11px] font-medium transition"
                style={{
                  background:
                    scopeFilter === sc
                      ? "rgba(59,130,246,0.16)"
                      : "transparent",
                  borderColor:
                    scopeFilter === sc
                      ? "var(--tc-accent, #2563eb)"
                      : "var(--tc-border, #cbd5e1)",
                  color:
                    scopeFilter === sc
                      ? "var(--tc-accent, #2563eb)"
                      : "var(--tc-ink-muted, #64748b)",
                }}
              >
                {sc === "all"
                  ? isZh
                    ? "全部"
                    : "All"
                  : sc === "global"
                    ? isZh
                      ? "全局"
                      : "Global"
                    : sc === "browser"
                      ? isZh
                        ? "浏览器"
                        : "Browser"
                      : isZh
                        ? "剧本"
                        : "Workflow"}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-3">
            <div className="space-y-1.5">
              {filtered.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-3 rounded-xl border px-3 py-2 text-[12px]"
                  style={{
                    borderColor: "var(--tc-border, #e2e8f0)",
                    background: "var(--tc-surface-subtle, rgba(148,163,184,0.05))",
                  }}
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium">
                      {isZh ? item.labelZh : item.labelEn}
                    </div>
                    <div
                      className="text-[10.5px]"
                      style={{ color: "var(--tc-ink-muted, #64748b)" }}
                    >
                      {isZh ? item.categoryZh : item.categoryEn}
                    </div>
                  </div>
                  <kbd
                    className="shrink-0 rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold"
                    style={{
                      background: "var(--tc-surface, #ffffff)",
                      borderColor: "var(--tc-border, #cbd5e1)",
                      color: "var(--tc-ink, #0f172a)",
                    }}
                  >
                    {item.combo}
                  </kbd>
                </div>
              ))}
              {filtered.length === 0 && (
                <div
                  className="py-8 text-center text-[12px]"
                  style={{ color: "var(--tc-ink-muted, #64748b)" }}
                >
                  {isZh ? "没有匹配的快捷键" : "No matching shortcuts"}
                </div>
              )}
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
