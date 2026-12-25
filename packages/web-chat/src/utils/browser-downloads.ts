import type {
  NativeBrowserDownloadRecord,
  NativeBrowserDownloadState,
} from "../shell-bridge";

export const BROWSER_DOWNLOADS_STORAGE_KEY = "tedcub.builtinBrowser.downloads.v1";
export const BROWSER_DOWNLOADS_MAX_ITEMS = 200;

export type BrowserDownloadCategory =
  | "all"
  | "active"
  | "document"
  | "image"
  | "archive"
  | "installer"
  | "media"
  | "code"
  | "other";

export interface BrowserDownloadRecord extends NativeBrowserDownloadRecord {
  speedBytesPerSec?: number;
  etaSeconds?: number;
  lastSampleAt?: number;
  lastSampleBytes?: number;
}

export interface BrowserDownloadFilter {
  category?: BrowserDownloadCategory;
  query?: string;
}

export interface BrowserDownloadSummary {
  total: number;
  activeCount: number;
  pausedCount: number;
  completedCount: number;
  failedCount: number;
  totalSpeedBytesPerSec: number;
  aggregateProgress: number | null;
}

export const DANGEROUS_DOWNLOAD_EXTENSIONS = new Set<string>([
  "exe",
  "msi",
  "msp",
  "bat",
  "cmd",
  "ps1",
  "psm1",
  "vbs",
  "vbe",
  "js",
  "jse",
  "wsf",
  "wsh",
  "hta",
  "scr",
  "pif",
  "com",
  "reg",
  "dll",
  "sys",
  "dmg",
  "pkg",
  "app",
  "command",
  "tool",
  "sh",
  "bash",
  "zsh",
  "jar",
  "jnlp",
  "apk",
  "deb",
  "rpm",
  "appimage",
  "iso",
  "img",
  "lnk",
]);

const DOCUMENT_EXTS = new Set([
  "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "csv", "tsv", "txt", "md", "rtf", "odt", "ods", "odp", "epub", "pages", "numbers", "key",
]);
const IMAGE_EXTS = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "heic", "heif", "avif", "tif", "tiff", "psd", "fig",
]);
const ARCHIVE_EXTS = new Set([
  "zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz", "zst", "cab", "lz4",
]);
const INSTALLER_EXTS = new Set([
  "exe", "msi", "msp", "dmg", "pkg", "app", "deb", "rpm", "appimage", "apk", "ipa", "msix", "vsix", "crx", "xpi",
]);
const MEDIA_EXTS = new Set([
  "mp4", "mov", "mkv", "avi", "webm", "flv", "wmv", "mp3", "wav", "flac", "aac", "m4a", "ogg", "opus", "midi", "mid",
]);
const CODE_EXTS = new Set([
  "ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "go", "rs", "java", "kt", "swift", "c", "h", "cpp", "hpp", "cs", "rb", "php", "html", "htm", "css", "scss", "json", "yaml", "yml", "toml", "xml", "sql", "sh", "ps1", "bat", "cmd", "diff", "patch", "lock",
]);

export function sanitizeDownloadFileName(raw: string): string {
  const cleaned = String(raw || "")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .trim();
  return cleaned || "download";
}

export function extractFileExtension(fileName: string): string {
  const base = String(fileName || "").trim().split(/[\\/]/).pop() || "";
  const idx = base.lastIndexOf(".");
  if (idx <= 0 || idx === base.length - 1) return "";
  return base.slice(idx + 1).toLowerCase();
}

export function isDangerousDownloadFile(fileName: string): boolean {
  const ext = extractFileExtension(fileName);
  return ext ? DANGEROUS_DOWNLOAD_EXTENSIONS.has(ext) : false;
}

export function classifyDownloadCategory(
  fileName: string,
  mimeType?: string,
): Exclude<BrowserDownloadCategory, "all" | "active"> {
  const ext = extractFileExtension(fileName);
  if (INSTALLER_EXTS.has(ext)) return "installer";
  if (ARCHIVE_EXTS.has(ext)) return "archive";
  if (DOCUMENT_EXTS.has(ext)) return "document";
  if (IMAGE_EXTS.has(ext)) return "image";
  if (MEDIA_EXTS.has(ext)) return "media";
  if (CODE_EXTS.has(ext)) return "code";

  const mime = String(mimeType || "").toLowerCase().split(";")[0].trim();
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/") || mime.startsWith("audio/")) return "media";
  if (
    mime === "application/pdf" ||
    mime.includes("wordprocessingml") ||
    mime.includes("spreadsheetml") ||
    mime.includes("presentationml") ||
    mime === "application/msword" ||
    mime === "application/vnd.ms-excel" ||
    mime === "text/plain" ||
    mime === "text/markdown" ||
    mime === "text/csv"
  ) {
    return "document";
  }
  if (
    mime === "application/zip" ||
    mime === "application/x-7z-compressed" ||
    mime === "application/x-rar-compressed" ||
    mime === "application/gzip" ||
    mime === "application/x-tar"
  ) {
    return "archive";
  }
  if (
    mime === "application/x-msdownload" ||
    mime === "application/x-apple-diskimage" ||
    mime === "application/vnd.android.package-archive" ||
    mime === "application/x-msi"
  ) {
    return "installer";
  }
  if (
    mime === "application/json" ||
    mime === "application/javascript" ||
    mime === "text/javascript" ||
    mime === "text/html" ||
    mime === "text/css" ||
    mime === "application/xml" ||
    mime === "text/xml"
  ) {
    return "code";
  }
  return "other";
}

export function formatDownloadBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2)} ${units[idx]}`;
}

export function formatDownloadSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return "";
  return `${formatDownloadBytes(bytesPerSec)}/s`;
}

export function formatDownloadEta(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  const s = Math.ceil(seconds);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const remS = s % 60;
  if (m < 60) return remS > 0 ? `${m}m ${remS}s` : `${m}m`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return remM > 0 ? `${h}h ${remM}m` : `${h}h`;
}

export function computeDownloadProgress(
  bytesReceived: number,
  totalBytes: number,
): number | null {
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) return null;
  if (!Number.isFinite(bytesReceived) || bytesReceived <= 0) return 0;
  const pct = Math.round((bytesReceived / totalBytes) * 100);
  return Math.max(0, Math.min(100, pct));
}

export function extractDownloadHost(url: string): string {
  try {
    const u = new URL(url);
    return u.hostname || "";
  } catch {
    return "";
  }
}

export function isDownloadActiveState(state: NativeBrowserDownloadState): boolean {
  return state === "in_progress" || state === "paused";
}

function capDownloadList(list: BrowserDownloadRecord[]): BrowserDownloadRecord[] {
  const sorted = [...list].sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
  if (sorted.length <= BROWSER_DOWNLOADS_MAX_ITEMS) return sorted;

  const active: BrowserDownloadRecord[] = [];
  const finished: BrowserDownloadRecord[] = [];
  for (const item of sorted) {
    if (isDownloadActiveState(item.state) || item.state === "pending_confirm") {
      active.push(item);
    } else {
      finished.push(item);
    }
  }
  const keepFinished = Math.max(0, BROWSER_DOWNLOADS_MAX_ITEMS - active.length);
  return [...active, ...finished.slice(0, keepFinished)].sort(
    (a, b) => (b.startedAt || 0) - (a.startedAt || 0),
  );
}

export function upsertDownloadRecord(
  list: BrowserDownloadRecord[],
  incoming: NativeBrowserDownloadRecord,
  nowMs: number = Date.now(),
): BrowserDownloadRecord[] {
  if (!incoming || !incoming.id) return list;
  const idx = list.findIndex((item) => item.id === incoming.id);
  const prev = idx >= 0 ? list[idx] : undefined;

  let speedBytesPerSec: number | undefined;
  let etaSeconds: number | undefined;
  let lastSampleAt: number | undefined;
  let lastSampleBytes: number | undefined;

  if (incoming.state === "in_progress") {
    const prevTime = prev?.lastSampleAt ?? prev?.startedAt ?? nowMs;
    const prevBytes = prev?.lastSampleBytes ?? prev?.bytesReceived ?? 0;
    const elapsedSec = (nowMs - prevTime) / 1000;
    const deltaBytes = incoming.bytesReceived - prevBytes;

    if (elapsedSec >= 0.15 && deltaBytes > 0) {
      const instant = deltaBytes / elapsedSec;
      speedBytesPerSec =
        prev?.speedBytesPerSec && prev.speedBytesPerSec > 0
          ? prev.speedBytesPerSec * 0.65 + instant * 0.35
          : instant;
      lastSampleAt = nowMs;
      lastSampleBytes = incoming.bytesReceived;
    } else {
      speedBytesPerSec = prev?.speedBytesPerSec;
      lastSampleAt = prev?.lastSampleAt ?? nowMs;
      lastSampleBytes = prev?.lastSampleBytes ?? incoming.bytesReceived;
    }

    if (
      speedBytesPerSec &&
      speedBytesPerSec > 0 &&
      incoming.totalBytes > 0 &&
      incoming.totalBytes > incoming.bytesReceived
    ) {
      etaSeconds = (incoming.totalBytes - incoming.bytesReceived) / speedBytesPerSec;
    }
  }

  const merged: BrowserDownloadRecord = {
    ...prev,
    ...incoming,
    fileName: sanitizeDownloadFileName(incoming.fileName || prev?.fileName || "download"),
    bytesReceived: Math.max(0, Number(incoming.bytesReceived) || 0),
    totalBytes: Number.isFinite(Number(incoming.totalBytes))
      ? Number(incoming.totalBytes)
      : -1,
    startedAt: incoming.startedAt || prev?.startedAt || nowMs,
    speedBytesPerSec,
    etaSeconds,
    lastSampleAt,
    lastSampleBytes,
  };

  if (idx >= 0) {
    const next = list.slice();
    next[idx] = merged;
    return capDownloadList(next);
  }
  return capDownloadList([merged, ...list]);
}

export function recoverStaleDownloads(
  list: BrowserDownloadRecord[],
  interruptedMessage = "会话已重启，下载已中断",
): BrowserDownloadRecord[] {
  return list.map((item) => {
    if (item.state === "in_progress") {
      return {
        ...item,
        state: "interrupted" as const,
        canResume: false,
        error: item.error || interruptedMessage,
        speedBytesPerSec: undefined,
        etaSeconds: undefined,
      };
    }
    return {
      ...item,
      speedBytesPerSec: undefined,
      etaSeconds: undefined,
    };
  });
}

export function reconcileDownloadList(
  local: BrowserDownloadRecord[],
  remote: NativeBrowserDownloadRecord[],
  nowMs: number = Date.now(),
  interruptedMessage = "下载已中断",
): BrowserDownloadRecord[] {
  const remoteIds = new Set(remote.map((r) => r.id));
  const map = new Map<string, BrowserDownloadRecord>();

  for (const item of local) {
    if (!item || !item.id) continue;
    if (isDownloadActiveState(item.state) && !remoteIds.has(item.id)) {
      map.set(item.id, {
        ...item,
        state: "interrupted",
        canResume: false,
        error: item.error || interruptedMessage,
        speedBytesPerSec: undefined,
        etaSeconds: undefined,
      });
    } else {
      map.set(item.id, item);
    }
  }

  let out = Array.from(map.values());
  for (const rec of remote) {
    out = upsertDownloadRecord(out, rec, nowMs);
  }
  return capDownloadList(out);
}

export function removeDownloadRecord(
  list: BrowserDownloadRecord[],
  id: string,
): BrowserDownloadRecord[] {
  return list.filter((item) => item.id !== id);
}

export function clearFinishedDownloads(
  list: BrowserDownloadRecord[],
): BrowserDownloadRecord[] {
  return list.filter((item) => isDownloadActiveState(item.state) || item.state === "pending_confirm");
}

export function filterDownloads(
  list: BrowserDownloadRecord[],
  filter: BrowserDownloadFilter,
): BrowserDownloadRecord[] {
  const category = filter.category || "all";
  const q = (filter.query || "").trim().toLowerCase();

  return list.filter((item) => {
    if (category === "active") {
      if (!isDownloadActiveState(item.state)) return false;
    } else if (category !== "all") {
      if (classifyDownloadCategory(item.fileName, item.mimeType) !== category) {
        return false;
      }
    }
    if (q) {
      const hay = `${item.fileName}\n${item.url}\n${item.savePath}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function summarizeDownloads(list: BrowserDownloadRecord[]): BrowserDownloadSummary {
  let activeCount = 0;
  let pausedCount = 0;
  let completedCount = 0;
  let failedCount = 0;
  let totalSpeedBytesPerSec = 0;
  let activeReceived = 0;
  let activeTotal = 0;

  for (const item of list) {
    if (item.state === "in_progress") {
      activeCount += 1;
      if (item.speedBytesPerSec && item.speedBytesPerSec > 0) {
        totalSpeedBytesPerSec += item.speedBytesPerSec;
      }
      if (item.totalBytes > 0) {
        activeReceived += Math.min(item.bytesReceived, item.totalBytes);
        activeTotal += item.totalBytes;
      }
    } else if (item.state === "paused") {
      pausedCount += 1;
    } else if (item.state === "completed") {
      completedCount += 1;
    } else {
      failedCount += 1;
    }
  }

  const aggregateProgress =
    activeCount > 0 && activeTotal > 0
      ? Math.max(0, Math.min(100, Math.round((activeReceived / activeTotal) * 100)))
      : null;

  return {
    total: list.length,
    activeCount,
    pausedCount,
    completedCount,
    failedCount,
    totalSpeedBytesPerSec,
    aggregateProgress,
  };
}

export function loadBrowserDownloads(
  interruptedMessage = "会话已重启，下载已中断",
): BrowserDownloadRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(BROWSER_DOWNLOADS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cleaned = parsed.filter(
      (item): item is BrowserDownloadRecord =>
        Boolean(item && typeof item === "object" && typeof item.id === "string" && item.id),
    );
    return capDownloadList(recoverStaleDownloads(cleaned, interruptedMessage));
  } catch {
    return [];
  }
}

export function saveBrowserDownloads(list: BrowserDownloadRecord[]): void {
  if (typeof window === "undefined") return;
  try {
    const compact = capDownloadList(list).map(
      ({ speedBytesPerSec: _s, etaSeconds: _e, lastSampleAt: _t, lastSampleBytes: _b, ...rest }) =>
        rest,
    );
    window.localStorage.setItem(BROWSER_DOWNLOADS_STORAGE_KEY, JSON.stringify(compact));
  } catch {
    // ignore storage quota errors
  }
}
