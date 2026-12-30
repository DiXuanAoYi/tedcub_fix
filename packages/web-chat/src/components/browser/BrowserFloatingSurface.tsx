import React from "react";
import { Search, X } from "lucide-react";

export interface BrowserFloatingSurfaceProps {
  title: React.ReactNode;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
  headerActions?: React.ReactNode;
  onClose: () => void;
  searchQuery?: string;
  onSearchChange?: (value: string) => void;
  searchPlaceholder?: string;
  widthClass?: string;
  maxHeightClass?: string;
  align?: "left" | "right";
  children: React.ReactNode;
  footer?: React.ReactNode;
}

/**
 * Unified floating surface chrome for built-in browser popovers.
 * Standardizes cutout tagging (`data-tedcub-cutout="true"`), theme tokens,
 * hover-intent bridge padding (`pt-1.5`), header, and optional search bar.
 */
export function BrowserFloatingSurface({
  title,
  icon,
  badge,
  headerActions,
  onClose,
  searchQuery,
  onSearchChange,
  searchPlaceholder,
  widthClass = "w-[340px]",
  maxHeightClass = "max-h-[65vh]",
  align = "right",
  children,
  footer,
}: BrowserFloatingSurfaceProps) {
  return (
    <div
      className={`absolute ${align === "left" ? "left-0" : "right-0"} top-full z-[90] pt-1.5`}
    >
      <div
        data-tedcub-cutout="true"
        className={`flex ${maxHeightClass} ${widthClass} max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-xl border border-[var(--tc-border)] bg-[var(--tc-surface-elevated)] text-[var(--tc-ink)] shadow-xl`}
      >
        <div className="flex items-center justify-between border-b border-[var(--tc-border)] px-3 py-2">
          <div className="flex min-w-0 items-center gap-1.5 text-[12px] font-semibold">
            {icon}
            <span className="truncate">{title}</span>
            {badge}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {headerActions}
            <button
              type="button"
              onClick={onClose}
              title="Close"
              className="rounded-md p-1 opacity-65 transition hover:bg-[var(--tc-hover)] hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {typeof searchQuery === "string" && onSearchChange && (
          <div className="border-b border-[var(--tc-border)] px-2.5 py-1.5">
            <div className="flex items-center gap-1.5 rounded-lg border border-[var(--tc-border)] bg-[var(--tc-surface-subtle)] px-2 py-1 focus-within:border-[var(--tc-accent)]">
              <Search className="h-3.5 w-3.5 shrink-0 opacity-55" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder={searchPlaceholder || ""}
                autoFocus
                className="min-w-0 flex-1 bg-transparent text-[11px] outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchChange("")}
                  className="opacity-60 hover:opacity-100"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>

        {footer && (
          <div className="border-t border-[var(--tc-border)] px-3 py-2">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
