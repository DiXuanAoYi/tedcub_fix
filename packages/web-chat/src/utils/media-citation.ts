/**
 * Shared formatting helpers for audio/video review timestamps and composer citations.
 * Aligned with the group design spec:
 * - Audio point: `[音频 · Elegy-30s.mp3 @ 00:13.3]`
 * - Audio range: `[音频 · Elegy-30s.mp3 @ 00:10.0–00:13.3]`
 * - Video point/frame: `[视频 · rattle_promo.mp4 @ 00:06.4]`
 */

export type MediaCitationKind = "audio" | "video" | "image";

export function formatPreciseTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "00:00.0";
  const clamped = Math.max(0, sec);
  const totalTenths = Math.round(clamped * 10);
  const tenths = totalTenths % 10;
  const totalSec = Math.floor(totalTenths / 10);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${tenths}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${tenths}`;
}

export function formatShortClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "00:00";
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function getCitationBasename(nameOrPath: string): string {
  const cleaned = String(nameOrPath || "").trim().replace(/[\\/]+$/, "");
  if (!cleaned) return "media";
  const idx = Math.max(cleaned.lastIndexOf("/"), cleaned.lastIndexOf("\\"));
  return idx >= 0 ? cleaned.slice(idx + 1) : cleaned;
}

export function formatMediaCitationTag(opts: {
  kind: MediaCitationKind;
  name: string;
  timeSec?: number;
  endSec?: number;
  isEn?: boolean;
}): string {
  const kindLabel = opts.isEn
    ? opts.kind === "audio"
      ? "Audio"
      : opts.kind === "video"
        ? "Video"
        : "Image"
    : opts.kind === "audio"
      ? "音频"
      : opts.kind === "video"
        ? "视频"
        : "图片";
  const baseName = getCitationBasename(opts.name);
  if (opts.kind === "image" || typeof opts.timeSec !== "number" || !Number.isFinite(opts.timeSec)) {
    return `[${kindLabel} · ${baseName}]`;
  }
  const startStr = formatPreciseTime(opts.timeSec);
  if (
    typeof opts.endSec === "number" &&
    Number.isFinite(opts.endSec) &&
    opts.endSec > opts.timeSec + 0.05
  ) {
    return `[${kindLabel} · ${baseName} @ ${startStr}–${formatPreciseTime(opts.endSec)}]`;
  }
  return `[${kindLabel} · ${baseName} @ ${startStr}]`;
}
