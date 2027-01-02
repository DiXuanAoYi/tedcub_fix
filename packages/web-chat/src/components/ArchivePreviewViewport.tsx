import React, { useEffect, useMemo, useState } from "react";
import {
  Archive,
  Box,
  ExternalLink,
  FileCode2,
  FileImage,
  FileText,
  Folder,
  FolderOpen,
  Loader2,
  Search,
  X,
} from "lucide-react";
import { toast } from "sonner";

interface ArchiveEntryItem {
  name: string;
  isDir: boolean;
  size: number;
  compressedSize: number;
  compressionMethod: number;
  ext: string;
}

interface ArchiveListPayload {
  format: string;
  archiveSize: number;
  totalUncompressed: number;
  totalCompressed: number;
  entries: ArchiveEntryItem[];
  truncated: boolean;
  note?: string;
}

export interface ArchivePreviewViewportProps {
  path: string;
  name: string;
  isEn?: boolean;
  onOpenExtractedPath?: (absPath: string) => void;
  onOpenFolder?: () => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".svg"]);
const TEXT_EXTS = new Set([
  ".txt", ".md", ".json", ".yaml", ".yml", ".py", ".ts", ".tsx", ".js", ".jsx",
  ".ps1", ".sh", ".css", ".html", ".xml", ".urdf", ".mjcf", ".csv", ".log", ".ini",
]);
const MODEL_EXTS = new Set([".blend", ".glb", ".gltf", ".obj", ".stl", ".ply", ".off"]);

export const ArchivePreviewViewport: React.FC<ArchivePreviewViewportProps> = ({
  path: archivePath,
  name,
  isEn = false,
  onOpenExtractedPath,
  onOpenFolder,
}) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<ArchiveListPayload | null>(null);
  const [query, setQuery] = useState("");
  const [extractingAll, setExtractingAll] = useState(false);
  const [extractedDir, setExtractedDir] = useState<string | null>(null);

  const [selectedEntry, setSelectedEntry] = useState<ArchiveEntryItem | null>(null);
  const [entryLoading, setEntryLoading] = useState(false);
  const [entryText, setEntryText] = useState<string | null>(null);
  const [entryImageUrl, setEntryImageUrl] = useState<string | null>(null);
  const [entryError, setEntryError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSelectedEntry(null);
    setEntryText(null);
    setEntryImageUrl(null);
    fetch(`/api/artifacts/archive-list?path=${encodeURIComponent(archivePath)}`)
      .then(async (res) => {
        const json = (await res.json()) as ArchiveListPayload & { error?: string };
        if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
        return json;
      })
      .then((payload) => {
        if (!cancelled) {
          setData(payload);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [archivePath]);

  const filteredEntries = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    if (!q) return data.entries;
    return data.entries.filter((e) => e.name.toLowerCase().includes(q));
  }, [data, query]);

  const handlePreviewEntry = async (entry: ArchiveEntryItem) => {
    if (entry.isDir) return;
    setSelectedEntry(entry);
    setEntryError(null);
    setEntryText(null);
    setEntryImageUrl(null);

    if (data?.format !== "zip") {
      setEntryError(isEn ? "Inline entry preview is supported for ZIP archives." : "当前仅 ZIP 支持单文件在线预览，请解压后查看。");
      return;
    }

    const rawEntryUrl = `/api/artifacts/archive-entry?path=${encodeURIComponent(archivePath)}&entry=${encodeURIComponent(entry.name)}`;
    if (IMAGE_EXTS.has(entry.ext)) {
      setEntryImageUrl(rawEntryUrl);
      return;
    }
    if (TEXT_EXTS.has(entry.ext)) {
      setEntryLoading(true);
      try {
        const res = await fetch(rawEntryUrl);
        if (!res.ok) {
          const j = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(j.error || `HTTP ${res.status}`);
        }
        const txt = await res.text();
        setEntryText(txt.slice(0, 200_000));
      } catch (err) {
        setEntryError(err instanceof Error ? err.message : String(err));
      } finally {
        setEntryLoading(false);
      }
      return;
    }

    // For .blend / .glb / .pdf / other rich formats, extract single entry to temp & open directly in right drawer
    if (onOpenExtractedPath) {
      setEntryLoading(true);
      try {
        const res = await fetch("/api/artifacts/archive-extract-entry", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: archivePath, entry: entry.name }),
        });
        const j = (await res.json()) as { ok?: boolean; extractedPath?: string; error?: string };
        if (!res.ok || !j.ok || !j.extractedPath) {
          throw new Error(j.error || `HTTP ${res.status}`);
        }
        onOpenExtractedPath(j.extractedPath);
      } catch (err) {
        setEntryError(err instanceof Error ? err.message : String(err));
      } finally {
        setEntryLoading(false);
      }
    }
  };

  const handleExtractAll = async () => {
    setExtractingAll(true);
    try {
      const res = await fetch("/api/artifacts/archive-extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: archivePath }),
      });
      const j = (await res.json()) as { ok?: boolean; destDir?: string; extractedCount?: number; error?: string };
      if (!res.ok || !j.ok) {
        toast.error(j.error || `HTTP ${res.status}`);
      } else {
        setExtractedDir(j.destDir || null);
        toast.success(
          isEn
            ? `Extracted ${j.extractedCount ?? 0} files to ${j.destDir}`
            : `已解压 ${j.extractedCount ?? 0} 个文件到同级目录`,
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setExtractingAll(false);
    }
  };

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 bg-[#0b101b] text-xs text-slate-300">
        <Loader2 className="h-4 w-4 animate-spin text-cyan-400" />
        {isEn ? "Reading archive entries..." : "正在读取压缩包目录..."}
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 bg-[#0b101b] p-6 text-center text-xs text-rose-300">
        <Archive className="h-6 w-6 text-rose-400" />
        <div>{error || (isEn ? "Failed to read archive" : "无法读取压缩包")}</div>
      </div>
    );
  }

  const ratio =
    data.totalUncompressed > 0
      ? Math.max(0, Math.round((1 - data.totalCompressed / data.totalUncompressed) * 100))
      : null;

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[#0b101b] text-slate-100">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-[#0f1626] px-3 py-2.5 text-xs">
        <div className="flex items-center gap-2">
          <Archive className="h-4 w-4 text-amber-400" />
          <span className="font-semibold text-slate-100">{name}</span>
          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase text-amber-300">
            {data.format}
          </span>
          <span className="text-[11px] text-slate-400">
            {data.entries.length} {isEn ? "items" : "项"} · {formatBytes(data.archiveSize)}
            {data.totalUncompressed > 0 ? ` → ${formatBytes(data.totalUncompressed)}` : ""}
            {ratio !== null ? ` (-${ratio}%)` : ""}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {data.format === "zip" && (
            <button
              type="button"
              disabled={extractingAll}
              onClick={() => void handleExtractAll()}
              className="inline-flex items-center gap-1 rounded bg-cyan-600/90 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-cyan-500 disabled:opacity-50"
            >
              {extractingAll ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FolderOpen className="h-3.5 w-3.5" />}
              {isEn ? "Extract Here" : "一键解压到同级目录"}
            </button>
          )}
          {onOpenFolder && (
            <button
              type="button"
              onClick={onOpenFolder}
              className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800/80 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
            >
              <ExternalLink className="h-3 w-3" />
              {isEn ? "Reveal" : "打开目录"}
            </button>
          )}
        </div>
      </div>

      {extractedDir && (
        <div className="border-b border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-[11px] text-emerald-200">
          {isEn ? "Extracted to: " : "已解压至："}
          <span className="font-mono">{extractedDir}</span>
        </div>
      )}

      {data.note && (
        <div className="border-b border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
          {data.note}
        </div>
      )}

      {/* Search Bar */}
      <div className="border-b border-slate-800/80 bg-[#0d1322] px-3 py-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={isEn ? "Filter files inside archive..." : "搜索压缩包内的文件名（点击可预览图片/代码/3D模型）..."}
            className="w-full rounded-lg border border-slate-700/80 bg-slate-950/90 py-1.5 pl-8 pr-3 text-xs text-slate-100 outline-none focus:border-cyan-500/60"
          />
        </div>
      </div>

      {/* Main Split: Entry List + Optional Inline Preview */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {filteredEntries.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              {isEn ? "No matching entries." : "没有匹配的文件项。"}
            </div>
          ) : (
            <div className="space-y-0.5">
              {filteredEntries.map((entry) => {
                const isSelected = selectedEntry?.name === entry.name;
                const Icon = entry.isDir
                  ? Folder
                  : IMAGE_EXTS.has(entry.ext)
                    ? FileImage
                    : MODEL_EXTS.has(entry.ext)
                      ? Box
                      : TEXT_EXTS.has(entry.ext)
                        ? FileCode2
                        : FileText;
                return (
                  <button
                    key={entry.name}
                    type="button"
                    disabled={entry.isDir}
                    onClick={() => void handlePreviewEntry(entry)}
                    className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition ${
                      entry.isDir
                        ? "cursor-default text-slate-500"
                        : isSelected
                          ? "bg-cyan-500/20 text-cyan-100"
                          : "text-slate-200 hover:bg-slate-800/70"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <Icon
                        className={`h-3.5 w-3.5 shrink-0 ${
                          entry.isDir
                            ? "text-slate-500"
                            : IMAGE_EXTS.has(entry.ext)
                              ? "text-emerald-400"
                              : MODEL_EXTS.has(entry.ext)
                                ? "text-amber-400"
                                : "text-cyan-400"
                        }`}
                      />
                      <span className="truncate font-mono text-[11px]">{entry.name}</span>
                    </div>
                    {!entry.isDir && (
                      <span className="shrink-0 font-mono text-[10px] text-slate-400">
                        {entry.size > 0 ? formatBytes(entry.size) : ""}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Inline Preview Drawer for Selected Entry */}
        {selectedEntry && (entryLoading || entryImageUrl || entryText !== null || entryError) && (
          <div className="flex h-[46%] shrink-0 flex-col border-t border-slate-700/80 bg-[#0a0f1a]">
            <div className="flex items-center justify-between border-b border-slate-800 px-3 py-1.5 text-[11px]">
              <span className="truncate font-mono text-cyan-200">{selectedEntry.name}</span>
              <button
                type="button"
                onClick={() => {
                  setSelectedEntry(null);
                  setEntryImageUrl(null);
                  setEntryText(null);
                  setEntryError(null);
                }}
                className="text-slate-400 hover:text-slate-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-auto p-3">
              {entryLoading ? (
                <div className="flex h-full items-center justify-center gap-2 text-xs text-slate-400">
                  <Loader2 className="h-4 w-4 animate-spin text-cyan-400" />
                  {isEn ? "Extracting preview..." : "正在读取文件..."}
                </div>
              ) : entryError ? (
                <div className="text-xs text-rose-300">{entryError}</div>
              ) : entryImageUrl ? (
                <div className="flex h-full items-center justify-center">
                  <img
                    src={entryImageUrl}
                    alt={selectedEntry.name}
                    className="max-h-full max-w-full rounded object-contain shadow-lg"
                  />
                </div>
              ) : (
                <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-slate-200">
                  {entryText}
                </pre>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
