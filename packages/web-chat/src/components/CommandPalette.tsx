import React, { useEffect, useMemo, useRef, useState } from "react";
import { Command, CornerDownLeft, Keyboard, Search, X } from "lucide-react";

export interface CommandPaletteAction {
  id: string;
  group: string;
  title: string;
  subtitle?: string;
  shortcut?: string;
  keywords?: string;
  icon?: string;
  run: () => void;
}

export interface ShortcutHelpRow {
  keys: string;
  label: string;
  group: string;
}

export type CommandPaletteView = "actions" | "shortcuts";

/**
 * Claude-style command palette (Ctrl/⌘+K) + keyboard shortcut cheat sheet.
 * Fully keyboard-driven: type to filter, ↑↓ to move, Enter to run, Esc to close.
 */
export function CommandPalette({
  open,
  onClose,
  isZh,
  actions,
  shortcuts,
  initialView = "actions",
}: {
  open: boolean;
  onClose: () => void;
  isZh: boolean;
  actions: CommandPaletteAction[];
  shortcuts: ShortcutHelpRow[];
  initialView?: CommandPaletteView;
}) {
  const [view, setView] = useState<CommandPaletteView>(initialView);
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  // Reset whenever the palette is (re)opened — initialView lets Ctrl+/ jump straight to shortcuts.
  useEffect(() => {
    if (!open) return;
    setView(initialView);
    setQuery("");
    setActiveIdx(0);
    const t = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(t);
  }, [open, initialView]);

  const q = query.trim().toLowerCase();
  const filteredActions = useMemo(() => {
    if (!q) return actions;
    return actions.filter((a) =>
      [a.title, a.subtitle || "", a.group, a.keywords || "", a.shortcut || ""]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [actions, q]);

  const filteredShortcuts = useMemo(() => {
    if (!q) return shortcuts;
    return shortcuts.filter((s) =>
      [s.keys, s.label, s.group].join(" ").toLowerCase().includes(q),
    );
  }, [shortcuts, q]);

  // Build a flat, grouped row list so ↑↓ can traverse every visible item.
  const actionRows = useMemo((): Array<
    | { kind: "header"; key: string; label: string }
    | { kind: "action"; key: string; idx: number; action: CommandPaletteAction }
  > => {
    if (view !== "actions") return [];
    const groups: Array<{ group: string; items: Array<{ action: CommandPaletteAction; idx: number }> }> = [];
    filteredActions.forEach((action, idx) => {
      let g = groups.find((x) => x.group === action.group);
      if (!g) {
        g = { group: action.group, items: [] };
        groups.push(g);
      }
      g.items.push({ action, idx });
    });
    const flat: Array<
      | { kind: "header"; key: string; label: string }
      | { kind: "action"; key: string; idx: number; action: CommandPaletteAction }
    > = [];
    for (const g of groups) {
      flat.push({ kind: "header", key: `h:${g.group}`, label: g.group });
      for (const it of g.items) {
        flat.push({ kind: "action", key: `a:${it.action.id}`, idx: it.idx, action: it.action });
      }
    }
    return flat;
  }, [view, filteredActions]);

  const selectableCount = view === "shortcuts" ? filteredShortcuts.length : filteredActions.length;

  useEffect(() => {
    setActiveIdx((prev) => Math.min(Math.max(0, prev), Math.max(0, selectableCount - 1)));
  }, [selectableCount, view]);

  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-palette-active="true"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [activeIdx, open, view]);

  if (!open) return null;

  const runActive = () => {
    if (view === "shortcuts") return;
    const target = filteredActions[activeIdx];
    if (!target) return;
    onClose();
    target.run();
  };

  const move = (delta: number) => {
    if (selectableCount <= 0) return;
    setActiveIdx((prev) => (prev + delta + selectableCount) % selectableCount);
  };

  const swapShortcutsView = () => {
    setView((v) => (v === "shortcuts" ? "actions" : "shortcuts"));
    setActiveIdx(0);
    setQuery("");
    window.setTimeout(() => inputRef.current?.focus(), 10);
  };

  const onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      move(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      move(-1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      runActive();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key === "Tab") {
      e.preventDefault();
      swapShortcutsView();
    }
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-start justify-center bg-slate-950/45 px-4 pt-[10vh] backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={isZh ? "命令面板" : "Command palette"}
    >
      <div className="w-full max-w-[580px] overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_24px_80px_rgba(15,23,42,0.28)]">
        {/* Search row */}
        <div className="flex items-center gap-2 border-b border-slate-100 px-3.5 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-slate-400" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIdx(0);
            }}
            onKeyDown={onInputKeyDown}
            placeholder={
              view === "shortcuts"
                ? isZh
                  ? "搜索快捷键…"
                  : "Search shortcuts…"
                : isZh
                  ? "搜索命令或操作…（例如：主题、文件树、压缩）"
                  : "Type a command or action… (e.g. theme, tree, compact)"
            }
            className="min-w-0 flex-1 bg-transparent text-[13.5px] text-slate-900 outline-none placeholder:text-slate-400"
          />
          {view === "shortcuts" ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-slate-100 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-600">
              <Keyboard className="h-3 w-3" />
              {isZh ? "快捷键速查" : "Shortcuts"}
            </span>
          ) : (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-slate-100 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-600">
              <Command className="h-3 w-3" />
              {isZh ? "命令面板" : "Commands"}
            </span>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label={isZh ? "关闭" : "Close"}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Results */}
        <div ref={listRef} className="max-h-[54vh] overflow-y-auto p-1.5">
          {view === "shortcuts" ? (
            filteredShortcuts.length === 0 ? (
              <div className="px-3 py-6 text-center text-xs text-slate-400">
                {isZh ? "没有匹配的快捷键" : "No matching shortcuts"}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-0.5">
                {filteredShortcuts.map((s, idx) => (
                  <div
                    key={`${s.group}:${s.keys}:${s.label}`}
                    data-palette-active={idx === activeIdx ? "true" : undefined}
                    onMouseEnter={() => setActiveIdx(idx)}
                    className={`flex items-center justify-between gap-3 rounded-xl px-2.5 py-2 text-xs ${
                      idx === activeIdx ? "bg-slate-100" : ""
                    }`}
                  >
                    <span className="min-w-0 flex-1 truncate text-slate-700">
                      <span className="mr-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                        {s.group}
                      </span>
                      {s.label}
                    </span>
                    <kbd className="shrink-0 rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-slate-600">
                      {s.keys}
                    </kbd>
                  </div>
                ))}
              </div>
            )
          ) : filteredActions.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-slate-400">
              {isZh ? "没有匹配的命令" : "No matching commands"}
            </div>
          ) : (
            actionRows.map((row) => {
              if (row.kind === "header") {
                return (
                  <div
                    key={row.key}
                    className="px-2.5 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wide text-slate-400"
                  >
                    {row.label}
                  </div>
                );
              }
              const active = row.idx === activeIdx;
              return (
                <button
                  key={row.key}
                  type="button"
                  data-palette-active={active ? "true" : undefined}
                  onMouseEnter={() => setActiveIdx(row.idx)}
                  onClick={() => {
                    onClose();
                    row.action.run();
                  }}
                  className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition ${
                    active ? "bg-slate-100" : "hover:bg-slate-50"
                  }`}
                >
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-[13px]">
                    {row.action.icon || "•"}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px] font-medium text-slate-900">
                      {row.action.title}
                    </span>
                    {row.action.subtitle && (
                      <span className="block truncate text-[11px] text-slate-400">
                        {row.action.subtitle}
                      </span>
                    )}
                  </span>
                  {row.action.shortcut && (
                    <kbd className="shrink-0 rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-500">
                      {row.action.shortcut}
                    </kbd>
                  )}
                  {active && <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-slate-400" />}
                </button>
              );
            })
          )}
        </div>

        {/* Footer hint */}
        <div className="flex items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/70 px-3.5 py-1.5 text-[10.5px] text-slate-400">
          <span className="inline-flex items-center gap-2">
            <span>↑↓ {isZh ? "选择" : "Navigate"}</span>
            <span>Enter {isZh ? "执行" : "Run"}</span>
            <span>Esc {isZh ? "关闭" : "Close"}</span>
          </span>
          <button
            type="button"
            onClick={swapShortcutsView}
            className="shrink-0 font-medium text-slate-500 transition hover:text-slate-800 hover:underline"
          >
            {view === "shortcuts"
              ? isZh
                ? "Tab · 返回命令"
                : "Tab · Back to commands"
              : isZh
                ? "Tab · 快捷键速查"
                : "Tab · Shortcut cheat sheet"}
          </button>
        </div>
      </div>
    </div>
  );
}
