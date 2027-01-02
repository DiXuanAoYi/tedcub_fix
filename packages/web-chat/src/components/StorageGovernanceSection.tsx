import React, { useCallback, useEffect, useState } from "react";
import { Database, HardDrive, Loader2, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import {
  storageApi,
  type StorageBucketKey,
  type StorageCleanupAction,
  type StorageOverview,
} from "../api/storage";
import { appConfirm } from "../utils/app-dialog";

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value >= 100 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

const BUCKET_ACTION_MAP: Partial<Record<StorageBucketKey, StorageCleanupAction>> = {
  "browser-extensions": "orphan-extensions",
  "rewind-backups": "rewind-prune",
  captures: "captures-prune",
  diagnostics: "diagnostics-prune",
  "chat-db": "sqlite-optimize",
};

const BUCKET_COLORS: Record<StorageBucketKey, string> = {
  "browser-extensions": "#3b82f6",
  "rewind-backups": "#f59e0b",
  captures: "#8b5cf6",
  uploads: "#06b6d4",
  plugins: "#10b981",
  diagnostics: "#ec4899",
  "chat-db": "#6366f1",
  "browser-archive": "#14b8a6",
  other: "#94a3b8",
};

export function StorageGovernanceSection({ isZh }: { isZh: boolean }) {
  const [overview, setOverview] = useState<StorageOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<StorageCleanupAction | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await storageApi.getOverview();
      setOverview(res.overview);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCleanup = async (action: StorageCleanupAction, label: string) => {
    const ok = await appConfirm(
      isZh
        ? `确定执行「${label}」吗？\n\n安全保障：绝不删除聊天记录数据库、API 密钥、配置文件或正在使用的浏览器扩展。`
        : `Run "${label}"?\n\nSafety guarantee: never deletes chat.db, API keys, settings, or active extensions.`,
      {
        title: isZh ? "本地存储安全清理" : "Safe Storage Cleanup",
        confirmLabel: isZh ? "立即清理" : "Clean Now",
        cancelLabel: isZh ? "取消" : "Cancel",
      },
    );
    if (!ok) return;
    setBusyAction(action);
    setError(null);
    setStatusMsg(null);
    try {
      const res = await storageApi.runCleanup(action);
      setOverview(res.overview);
      setStatusMsg(
        isZh
          ? `已完成「${label}」：释放 ${formatBytes(res.freedBytes)}，清理 ${res.removedFiles} 个冗余文件。`
          : `Completed "${label}": freed ${formatBytes(res.freedBytes)} across ${res.removedFiles} file(s).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3
            className="flex items-center gap-1.5 text-[13px] font-semibold"
            style={{ color: "var(--tc-ink)" }}
          >
            <HardDrive className="h-3.5 w-3.5" style={{ color: "var(--tc-accent)" }} />
            {isZh ? "本地存储治理与一键瘦身" : "Local Storage Governance & Cleanup"}
          </h3>
          <p className="mt-0.5 text-[11.5px]" style={{ color: "var(--tc-ink-muted)" }}>
            {isZh
              ? "实时盘点扩展缓存、时间机器快照、网页截图与 SQLite WAL 占用，安全回收冗余空间。"
              : "Inspect extension caches, rewind snapshots, captures, and SQLite WAL size with one-click safe cleanup."}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={loading || busyAction !== null}
            onClick={() => void load()}
            className="inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11.5px] font-medium transition hover:opacity-90 disabled:opacity-50"
            style={{
              borderColor: "var(--tc-border)",
              backgroundColor: "var(--tc-surface-subtle)",
              color: "var(--tc-ink)",
            }}
          >
            <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
            {isZh ? "重新扫描" : "Rescan"}
          </button>
          <button
            type="button"
            disabled={loading || busyAction !== null || !overview}
            onClick={() =>
              void handleCleanup("all-safe", isZh ? "一键安全瘦身" : "All Safe Cleanup")
            }
            className="inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-[11.5px] font-semibold transition hover:opacity-90 disabled:opacity-50"
            style={{ backgroundColor: "var(--tc-accent-bg)", color: "var(--tc-accent-ink)", border: "1px solid var(--tc-accent-border)" }}
          >
            {busyAction === "all-safe" ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Sparkles className="h-3 w-3" />
            )}
            {isZh
              ? `一键安全瘦身${overview && overview.reclaimableBytes > 0 ? ` (可释放 ~${formatBytes(overview.reclaimableBytes)})` : ""}`
              : `Safe Clean All${overview && overview.reclaimableBytes > 0 ? ` (~${formatBytes(overview.reclaimableBytes)})` : ""}`}
          </button>
        </div>
      </div>

      {error && (
        <div
          className="rounded-xl border px-3 py-2 text-[11.5px]"
          style={{
            borderColor: "var(--tc-border-strong)",
            backgroundColor: "var(--tc-warn-bg)",
            color: "var(--tc-warn-ink)",
          }}
        >
          {error}
        </div>
      )}

      {statusMsg && (
        <div
          className="rounded-xl border px-3 py-2 text-[11.5px]"
          style={{
            borderColor: "var(--tc-border)",
            backgroundColor: "var(--tc-surface-subtle)",
            color: "var(--tc-accent)",
          }}
        >
          {statusMsg}
        </div>
      )}

      {overview && (
        <div
          className="space-y-3 rounded-2xl border p-3.5"
          style={{
            borderColor: "var(--tc-border)",
            backgroundColor: "var(--tc-surface-subtle)",
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
            <div className="flex items-center gap-3">
              <span className="font-semibold tabular-nums" style={{ color: "var(--tc-ink)" }}>
                {isZh ? "总占用" : "Total"}: {formatBytes(overview.totalBytes)}
              </span>
              <span className="tabular-nums" style={{ color: "var(--tc-ink-muted)" }}>
                {overview.totalFiles.toLocaleString()} {isZh ? "个文件" : "files"}
              </span>
              {overview.sqliteWalBytes > 0 && (
                <span
                  className="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10.5px] tabular-nums"
                  style={{
                    borderColor: "var(--tc-border)",
                    color: "var(--tc-ink-muted)",
                  }}
                >
                  <Database className="h-2.5 w-2.5" />
                  WAL {formatBytes(overview.sqliteWalBytes)}
                </span>
              )}
            </div>
            <span className="font-mono text-[10px] opacity-70" style={{ color: "var(--tc-ink-muted)" }}>
              {overview.dataDir}
            </span>
          </div>

          {/* Proportional stacked bar */}
          <div
            className="flex h-2.5 w-full overflow-hidden rounded-full"
            style={{ backgroundColor: "var(--tc-surface-elevated)" }}
          >
            {overview.buckets
              .filter((b) => b.bytes > 0)
              .map((b) => {
                const pct = overview.totalBytes > 0 ? (b.bytes / overview.totalBytes) * 100 : 0;
                return (
                  <div
                    key={b.key}
                    style={{
                      width: `${Math.max(1.2, pct)}%`,
                      backgroundColor: BUCKET_COLORS[b.key] || "#94a3b8",
                    }}
                    title={`${isZh ? b.labelZh : b.labelEn}: ${formatBytes(b.bytes)} (${pct.toFixed(1)}%)`}
                  />
                );
              })}
          </div>

          {/* Per-bucket rows */}
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {overview.buckets
              .filter((b) => b.bytes > 0 || b.reclaimableBytes > 0)
              .map((b) => {
                const action = BUCKET_ACTION_MAP[b.key];
                return (
                  <div
                    key={b.key}
                    className="flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2"
                    style={{
                      borderColor: "var(--tc-border)",
                      backgroundColor: "var(--tc-surface)",
                    }}
                    title={isZh ? b.hintZh : b.hintEn}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: BUCKET_COLORS[b.key] || "#94a3b8" }}
                        />
                        <span
                          className="truncate text-[11.5px] font-medium"
                          style={{ color: "var(--tc-ink)" }}
                        >
                          {isZh ? b.labelZh : b.labelEn}
                        </span>
                      </div>
                      <div
                        className="mt-0.5 flex items-center gap-2 text-[10.5px] tabular-nums"
                        style={{ color: "var(--tc-ink-muted)" }}
                      >
                        <span>{formatBytes(b.bytes)}</span>
                        <span>· {b.fileCount} {isZh ? "文件" : "files"}</span>
                        {b.reclaimableBytes > 0 && (
                          <span style={{ color: "var(--tc-accent)" }}>
                            · {isZh ? "可清理" : "reclaim"} {formatBytes(b.reclaimableBytes)}
                          </span>
                        )}
                      </div>
                    </div>
                    {action && (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() =>
                          void handleCleanup(action, isZh ? b.labelZh : b.labelEn)
                        }
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-[10.5px] font-medium transition hover:opacity-90 disabled:opacity-45"
                        style={{
                          borderColor: "var(--tc-border)",
                          backgroundColor: "var(--tc-surface-subtle)",
                          color: "var(--tc-ink)",
                        }}
                      >
                        {busyAction === action ? (
                          <Loader2 className="h-2.5 w-2.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-2.5 w-2.5" />
                        )}
                        {action === "sqlite-optimize"
                          ? isZh
                            ? "压缩"
                            : "Compact"
                          : isZh
                            ? "清理"
                            : "Prune"}
                      </button>
                    )}
                  </div>
                );
              })}
          </div>
        </div>
      )}
    </section>
  );
}
