import React from "react";
import { Bookmark, Clock, ExternalLink, Layers } from "lucide-react";
import type { OmniboxSuggestion } from "../../utils/browser-omnibox";

interface BrowserOmniboxDropdownProps {
  open: boolean;
  isEn: boolean;
  suggestions: OmniboxSuggestion[];
  activeIndex: number;
  onSelect: (suggestion: OmniboxSuggestion) => void;
  onHover: (index: number) => void;
}

export function BrowserOmniboxDropdown({
  open,
  isEn,
  suggestions,
  activeIndex,
  onSelect,
  onHover,
}: BrowserOmniboxDropdownProps) {
  if (!open || suggestions.length === 0) return null;

  return (
    <div
      data-tedcub-cutout="true"
      role="listbox"
      className="absolute left-0 right-0 top-full z-[96] mt-1 max-h-72 overflow-y-auto rounded-xl border border-[var(--tc-border)] bg-[var(--tc-surface-elevated)] py-1 text-[var(--tc-ink)] shadow-lg"
    >
      {suggestions.map((s, idx) => {
        const selected = idx === activeIndex;
        return (
          <button
            key={s.id}
            type="button"
            role="option"
            aria-selected={selected}
            onMouseDown={(e) => {
              // Prevent address input blur before click fires
              e.preventDefault();
              onSelect(s);
            }}
            onMouseEnter={() => onHover(idx)}
            className={`flex w-full items-center gap-2 px-2.5 py-1.5 text-left transition ${
              selected ? "bg-indigo-50 text-indigo-900" : "hover:bg-slate-50"
            }`}
          >
            {s.kind === "tab" ? (
              <Layers className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
            ) : s.kind === "bookmark" ? (
              <Bookmark className="h-3.5 w-3.5 shrink-0 text-amber-500" />
            ) : (
              <Clock className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            )}
            <div className="min-w-0 flex-1">
              <div className="truncate text-[11.5px] font-medium">{s.title}</div>
              <div className="truncate font-mono text-[10px] text-slate-400">{s.url}</div>
            </div>
            {s.kind === "tab" ? (
              <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-indigo-100 px-1.5 py-0.5 text-[9.5px] font-medium text-indigo-700">
                <ExternalLink className="h-2.5 w-2.5" />
                {isEn ? "Switch" : "切换"}
              </span>
            ) : s.subtitle ? (
              <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[9.5px] text-slate-500">
                {s.subtitle}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
