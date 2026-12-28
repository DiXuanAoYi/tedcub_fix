import React from "react";

/**
 * Theme-aware reusable loading skeletons (QW-3).
 * Uses semantic CSS variables so both Light & Dark themes stay crisp.
 */
export function Skeleton({
  className = "",
  style,
}: {
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-md ${className}`}
      style={{
        backgroundColor: "var(--bg-elevated, rgba(148, 163, 184, 0.18))",
        ...style,
      }}
    />
  );
}

export function ChatStageSkeleton() {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6" aria-busy="true">
      {[0, 1, 2].map((i) => (
        <div key={i} className={`flex gap-3 ${i === 1 ? "flex-row-reverse" : ""}`}>
          <Skeleton className="h-8 w-8 shrink-0 rounded-full" />
          <div className="flex max-w-[72%] flex-1 flex-col gap-2">
            <Skeleton className="h-3.5 w-28" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-5/6" />
            {i !== 1 && <Skeleton className="h-4 w-2/3" />}
          </div>
        </div>
      ))}
    </div>
  );
}

export function PanelCardSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-3 p-4" aria-busy="true">
      <div className="flex items-center justify-between">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-7 w-24 rounded-lg" />
      </div>
      {Array.from({ length: rows }).map((_, idx) => (
        <div
          key={idx}
          className="flex flex-col gap-2 rounded-xl border p-3"
          style={{ borderColor: "var(--border-subtle, rgba(148, 163, 184, 0.25))" }}
        >
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-3 w-4/5" />
        </div>
      ))}
    </div>
  );
}
