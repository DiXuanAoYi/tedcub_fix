export type StorageBucketKey =
  | "browser-extensions"
  | "rewind-backups"
  | "captures"
  | "uploads"
  | "plugins"
  | "diagnostics"
  | "chat-db"
  | "browser-archive"
  | "other";

export interface StorageBucketStats {
  key: StorageBucketKey;
  labelZh: string;
  labelEn: string;
  bytes: number;
  fileCount: number;
  reclaimableBytes: number;
  path: string;
  cleanable: boolean;
  hintZh: string;
  hintEn: string;
}

export interface StorageOverview {
  dataDir: string;
  totalBytes: number;
  totalFiles: number;
  reclaimableBytes: number;
  sqliteWalBytes: number;
  buckets: StorageBucketStats[];
  scannedAt: string;
}

export type StorageCleanupAction =
  | "rewind-prune"
  | "captures-prune"
  | "diagnostics-prune"
  | "orphan-extensions"
  | "sqlite-optimize"
  | "all-safe";

export interface StorageCleanupResult {
  ok: boolean;
  action: StorageCleanupAction;
  freedBytes: number;
  removedFiles: number;
  details: string[];
  overview: StorageOverview;
}

async function storageFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const storageApi = {
  getOverview(): Promise<{ ok: boolean; overview: StorageOverview }> {
    return storageFetch("/api/storage/overview");
  },
  runCleanup(
    action: StorageCleanupAction,
    opts?: { rewindKeepDays?: number; rewindKeepFiles?: number; capturesKeepCount?: number },
  ): Promise<StorageCleanupResult> {
    return storageFetch("/api/storage/cleanup", {
      method: "POST",
      body: JSON.stringify({ action, ...opts }),
    });
  },
};
