import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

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

export type CleanupAction =
  | "rewind-prune"
  | "captures-prune"
  | "diagnostics-prune"
  | "orphan-extensions"
  | "sqlite-optimize"
  | "all-safe";

export interface CleanupOptions {
  rewindKeepDays?: number;
  rewindKeepFiles?: number;
  capturesKeepCount?: number;
  checkpointDb?: () => void;
}

export interface CleanupResult {
  action: CleanupAction;
  freedBytes: number;
  removedFiles: number;
  details: string[];
  overview: StorageOverview;
}

interface ScannedFile {
  fullPath: string;
  size: number;
  mtimeMs: number;
}

interface SqliteStatementLike {
  get(): unknown;
}

interface SqliteDatabaseLike {
  exec(sql: string): void;
  prepare?(sql: string): SqliteStatementLike;
  close(): void;
}

interface SqliteModuleLike {
  DatabaseSync?: new (location: string) => SqliteDatabaseLike;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DEFAULT_REWIND_KEEP_DAYS = 7;
const DEFAULT_REWIND_KEEP_FILES = 200;
const DEFAULT_CAPTURES_KEEP_COUNT = 30;
const DEFAULT_CAPTURES_RECLAIM_DAYS = 14;
const DEFAULT_DIAGNOSTICS_KEEP_DAYS = 7;
const SQLITE_WAL_RECLAIM_THRESHOLD_BYTES = 1024 * 1024; // 1 MiB

const KNOWN_DIR_BUCKETS = new Set([
  "browser-extensions",
  "rewind-backups",
  "captures",
  "uploads",
  "plugins",
  "diagnostics",
]);

const CHAT_DB_FILES = ["chat.db", "chat.db-wal", "chat.db-shm"] as const;
const BROWSER_ARCHIVE_FILES = [
  "browser-archive.sqlite",
  "browser-archive.sqlite-wal",
  "browser-archive.sqlite-shm",
] as const;

const PROTECTED_ROOT_FILES = new Set([
  "chat.db",
  "chat.db-wal",
  "chat.db-shm",
  "browser-archive.sqlite",
  "browser-archive.sqlite-wal",
  "browser-archive.sqlite-shm",
  "context-config.json",
  "tedcub-api-keys.json",
]);

const TEMP_OR_STAGING_NAME_RE = /^(tmp-|\.staging)/i;
const ORPHAN_ARCHIVE_FILE_RE = /\.(crx|part|zip)$/i;

function normalizeKey(name: string): string {
  return process.platform === "win32" ? name.toLowerCase() : name;
}

function safeStat(targetPath: string): fs.Stats | null {
  try {
    return fs.statSync(targetPath);
  } catch {
    return null;
  }
}

function safeLstat(targetPath: string): fs.Stats | null {
  try {
    return fs.lstatSync(targetPath);
  } catch {
    return null;
  }
}

function safeReaddir(dirPath: string): string[] {
  try {
    return fs.readdirSync(dirPath);
  } catch {
    return [];
  }
}

function isPathStrictlyInside(parentDir: string, targetPath: string): boolean {
  const resolvedParent = path.resolve(parentDir);
  const resolvedTarget = path.resolve(targetPath);
  const rel = path.relative(resolvedParent, resolvedTarget);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function isProtectedRootFile(rootDir: string, targetPath: string): boolean {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  if (normalizeKey(path.dirname(resolvedTarget)) !== normalizeKey(resolvedRoot)) {
    return false;
  }
  const base = path.basename(resolvedTarget).toLowerCase();
  return PROTECTED_ROOT_FILES.has(base);
}

function collectFilesRecursive(dirPath: string, out: ScannedFile[] = []): ScannedFile[] {
  const dirStat = safeLstat(dirPath);
  if (!dirStat || !dirStat.isDirectory() || dirStat.isSymbolicLink()) {
    return out;
  }

  for (const name of safeReaddir(dirPath)) {
    const fullPath = path.join(dirPath, name);
    const st = safeLstat(fullPath);
    if (!st || st.isSymbolicLink()) {
      continue;
    }
    if (st.isDirectory()) {
      collectFilesRecursive(fullPath, out);
    } else if (st.isFile()) {
      out.push({ fullPath, size: st.size, mtimeMs: st.mtimeMs });
    }
  }
  return out;
}

function sumFileStats(files: ScannedFile[]): { bytes: number; fileCount: number } {
  let bytes = 0;
  for (const f of files) {
    bytes += f.size;
  }
  return { bytes, fileCount: files.length };
}

function sortNewestFirst(files: ScannedFile[]): ScannedFile[] {
  return [...files].sort((a, b) => {
    if (b.mtimeMs !== a.mtimeMs) {
      return b.mtimeMs - a.mtimeMs;
    }
    return a.fullPath.localeCompare(b.fullPath);
  });
}

function hasDirectManifest(dirPath: string): boolean {
  const manifestPath = path.join(dirPath, "manifest.json");
  const st = safeLstat(manifestPath);
  return Boolean(st && st.isFile() && !st.isSymbolicLink());
}

interface ExtensionOrphanScan {
  standaloneOrphanFiles: ScannedFile[];
  tempDirFiles: ScannedFile[];
  tempDirs: string[];
  emptyDirs: string[];
}

function scanBrowserExtensionOrphans(extRootDir: string): ExtensionOrphanScan {
  const result: ExtensionOrphanScan = {
    standaloneOrphanFiles: [],
    tempDirFiles: [],
    tempDirs: [],
    emptyDirs: [],
  };

  const rootStat = safeLstat(extRootDir);
  if (!rootStat || !rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    return result;
  }

  const walk = (dirPath: string, isRoot: boolean): boolean => {
    const entries = safeReaddir(dirPath);
    if (entries.length === 0) {
      if (!isRoot) {
        result.emptyDirs.push(dirPath);
      }
      return true; // empty
    }

    let remainingCount = 0;

    for (const name of entries) {
      const fullPath = path.join(dirPath, name);
      const st = safeLstat(fullPath);
      if (!st || st.isSymbolicLink()) {
        remainingCount += 1;
        continue;
      }

      if (TEMP_OR_STAGING_NAME_RE.test(name)) {
        if (st.isDirectory()) {
          result.tempDirs.push(fullPath);
          collectFilesRecursive(fullPath, result.tempDirFiles);
        } else if (st.isFile()) {
          result.standaloneOrphanFiles.push({ fullPath, size: st.size, mtimeMs: st.mtimeMs });
        }
        continue;
      }

      if (st.isDirectory()) {
        if (hasDirectManifest(fullPath)) {
          // Active unpacked extension — never touch anything inside.
          remainingCount += 1;
          continue;
        }
        const childWillBeEmpty = walk(fullPath, false);
        if (!childWillBeEmpty) {
          remainingCount += 1;
        }
        continue;
      }

      if (st.isFile()) {
        if (ORPHAN_ARCHIVE_FILE_RE.test(name)) {
          result.standaloneOrphanFiles.push({ fullPath, size: st.size, mtimeMs: st.mtimeMs });
        } else {
          remainingCount += 1;
        }
      } else {
        remainingCount += 1;
      }
    }

    if (!isRoot && remainingCount === 0) {
      result.emptyDirs.push(dirPath);
      return true;
    }
    return false;
  };

  walk(extRootDir, true);
  return result;
}

function measureNamedFiles(
  rootDir: string,
  names: readonly string[],
): { bytes: number; fileCount: number; sizes: Record<string, number> } {
  let bytes = 0;
  let fileCount = 0;
  const sizes: Record<string, number> = {};

  for (const name of names) {
    const fullPath = path.join(rootDir, name);
    const st = safeLstat(fullPath);
    if (st && st.isFile() && !st.isSymbolicLink()) {
      bytes += st.size;
      fileCount += 1;
      sizes[name] = st.size;
    } else {
      sizes[name] = 0;
    }
  }
  return { bytes, fileCount, sizes };
}

function measureOtherEntries(rootDir: string): { bytes: number; fileCount: number } {
  const rootStat = safeStat(rootDir);
  if (!rootStat || !rootStat.isDirectory()) {
    return { bytes: 0, fileCount: 0 };
  }

  const knownDirs = new Set(Array.from(KNOWN_DIR_BUCKETS, (n) => normalizeKey(n)));
  const knownFiles = new Set(
    [...CHAT_DB_FILES, ...BROWSER_ARCHIVE_FILES].map((n) => normalizeKey(n)),
  );

  let bytes = 0;
  let fileCount = 0;

  for (const name of safeReaddir(rootDir)) {
    const fullPath = path.join(rootDir, name);
    const st = safeLstat(fullPath);
    if (!st || st.isSymbolicLink()) {
      continue;
    }
    const key = normalizeKey(name);
    if (st.isDirectory()) {
      if (knownDirs.has(key)) {
        continue;
      }
      const files = collectFilesRecursive(fullPath);
      const totals = sumFileStats(files);
      bytes += totals.bytes;
      fileCount += totals.fileCount;
    } else if (st.isFile()) {
      if (knownFiles.has(key)) {
        continue;
      }
      bytes += st.size;
      fileCount += 1;
    }
  }

  return { bytes, fileCount };
}

function safeUnlinkFile(allowedParentDir: string, rootDir: string, targetPath: string): boolean {
  if (!isPathStrictlyInside(allowedParentDir, targetPath)) {
    return false;
  }
  if (!isPathStrictlyInside(rootDir, targetPath)) {
    return false;
  }
  if (isProtectedRootFile(rootDir, targetPath)) {
    return false;
  }
  const st = safeLstat(targetPath);
  if (!st || !st.isFile() || st.isSymbolicLink()) {
    return false;
  }
  try {
    fs.unlinkSync(targetPath);
    return true;
  } catch {
    return false;
  }
}

function pruneEmptySubdirs(rootDir: string, bucketDir: string, skipActiveExtension = false): number {
  const bucketStat = safeLstat(bucketDir);
  if (!bucketStat || !bucketStat.isDirectory() || bucketStat.isSymbolicLink()) {
    return 0;
  }

  let removedDirs = 0;

  const visit = (dirPath: string, isRoot: boolean): void => {
    for (const name of safeReaddir(dirPath)) {
      const fullPath = path.join(dirPath, name);
      const st = safeLstat(fullPath);
      if (!st || !st.isDirectory() || st.isSymbolicLink()) {
        continue;
      }
      if (skipActiveExtension && hasDirectManifest(fullPath)) {
        continue;
      }
      visit(fullPath, false);
    }

    if (isRoot) {
      return;
    }
    if (!isPathStrictlyInside(bucketDir, dirPath) || !isPathStrictlyInside(rootDir, dirPath)) {
      return;
    }
    if (safeReaddir(dirPath).length === 0) {
      try {
        fs.rmdirSync(dirPath);
        removedDirs += 1;
      } catch {
        // ignore locked or non-empty dir
      }
    }
  };

  visit(bucketDir, true);
  return removedDirs;
}

function removeDirSafely(
  allowedParentDir: string,
  rootDir: string,
  dirPath: string,
): { removedFiles: number; freedBytes: number; removedDir: boolean } {
  let removedFiles = 0;
  let freedBytes = 0;

  if (!isPathStrictlyInside(allowedParentDir, dirPath) || !isPathStrictlyInside(rootDir, dirPath)) {
    return { removedFiles, freedBytes, removedDir: false };
  }
  const dirStat = safeLstat(dirPath);
  if (!dirStat || !dirStat.isDirectory() || dirStat.isSymbolicLink()) {
    return { removedFiles, freedBytes, removedDir: false };
  }

  for (const name of safeReaddir(dirPath)) {
    const childPath = path.join(dirPath, name);
    const st = safeLstat(childPath);
    if (!st || st.isSymbolicLink()) {
      continue;
    }
    if (st.isDirectory()) {
      const sub = removeDirSafely(allowedParentDir, rootDir, childPath);
      removedFiles += sub.removedFiles;
      freedBytes += sub.freedBytes;
    } else if (st.isFile()) {
      if (safeUnlinkFile(allowedParentDir, rootDir, childPath)) {
        removedFiles += 1;
        freedBytes += st.size;
      }
    }
  }

  let removedDir = false;
  if (safeReaddir(dirPath).length === 0) {
    try {
      fs.rmdirSync(dirPath);
      removedDir = true;
    } catch {
      // ignore
    }
  }

  return { removedFiles, freedBytes, removedDir };
}

function loadNodeSqlite(): SqliteModuleLike | null {
  try {
    const proc = process as unknown as {
      getBuiltinModule?: (id: string) => unknown;
    };
    if (typeof proc.getBuiltinModule === "function") {
      const mod = proc.getBuiltinModule("node:sqlite") as SqliteModuleLike | undefined;
      if (mod && typeof mod.DatabaseSync === "function") {
        return mod;
      }
    }
  } catch {
    // fallback below
  }

  try {
    const req = createRequire(import.meta.url);
    const mod = req("node:sqlite") as SqliteModuleLike | undefined;
    if (mod && typeof mod.DatabaseSync === "function") {
      return mod;
    }
  } catch {
    // node:sqlite unavailable
  }

  return null;
}

export function inspectStorageOverview(dataDir: string): StorageOverview {
  const rootDir = path.resolve(dataDir);
  const now = Date.now();

  // 1. browser-extensions/
  const extDir = path.join(rootDir, "browser-extensions");
  const extFiles = collectFilesRecursive(extDir);
  const extTotals = sumFileStats(extFiles);
  const extOrphans = scanBrowserExtensionOrphans(extDir);
  const extReclaimable =
    sumFileStats(extOrphans.standaloneOrphanFiles).bytes +
    sumFileStats(extOrphans.tempDirFiles).bytes;

  // 2. rewind-backups/
  const rewindDir = path.join(rootDir, "rewind-backups");
  const rewindFiles = sortNewestFirst(collectFilesRecursive(rewindDir));
  const rewindTotals = sumFileStats(rewindFiles);
  const rewindCutoff = now - DEFAULT_REWIND_KEEP_DAYS * MS_PER_DAY;
  let rewindReclaimable = 0;
  for (let i = 0; i < rewindFiles.length; i++) {
    if (i >= DEFAULT_REWIND_KEEP_FILES || rewindFiles[i].mtimeMs < rewindCutoff) {
      rewindReclaimable += rewindFiles[i].size;
    }
  }

  // 3. captures/
  const capturesDir = path.join(rootDir, "captures");
  const captureFiles = sortNewestFirst(collectFilesRecursive(capturesDir));
  const captureTotals = sumFileStats(captureFiles);
  const captureCutoff = now - DEFAULT_CAPTURES_RECLAIM_DAYS * MS_PER_DAY;
  let captureReclaimable = 0;
  for (let i = 0; i < captureFiles.length; i++) {
    if (i >= DEFAULT_CAPTURES_KEEP_COUNT || captureFiles[i].mtimeMs < captureCutoff) {
      captureReclaimable += captureFiles[i].size;
    }
  }

  // 4. uploads/
  const uploadsDir = path.join(rootDir, "uploads");
  const uploadTotals = sumFileStats(collectFilesRecursive(uploadsDir));

  // 5. plugins/
  const pluginsDir = path.join(rootDir, "plugins");
  const pluginTotals = sumFileStats(collectFilesRecursive(pluginsDir));

  // 6. diagnostics/
  const diagDir = path.join(rootDir, "diagnostics");
  const diagFiles = collectFilesRecursive(diagDir);
  const diagTotals = sumFileStats(diagFiles);
  const diagCutoff = now - DEFAULT_DIAGNOSTICS_KEEP_DAYS * MS_PER_DAY;
  let diagReclaimable = 0;
  for (const f of diagFiles) {
    if (f.mtimeMs < diagCutoff) {
      diagReclaimable += f.size;
    }
  }

  // 7. chat-db
  const chatDbStats = measureNamedFiles(rootDir, CHAT_DB_FILES);
  const chatWalBytes = chatDbStats.sizes["chat.db-wal"] ?? 0;
  const chatDbReclaimable =
    chatWalBytes > SQLITE_WAL_RECLAIM_THRESHOLD_BYTES ? chatWalBytes : 0;

  // 8. browser-archive
  const browserArchiveStats = measureNamedFiles(rootDir, BROWSER_ARCHIVE_FILES);
  const browserArchiveWalBytes = browserArchiveStats.sizes["browser-archive.sqlite-wal"] ?? 0;

  // 9. other
  const otherStats = measureOtherEntries(rootDir);

  const buckets: StorageBucketStats[] = [
    {
      key: "browser-extensions",
      labelZh: "浏览器扩展",
      labelEn: "Browser Extensions",
      bytes: extTotals.bytes,
      fileCount: extTotals.fileCount,
      reclaimableBytes: extReclaimable,
      path: extDir,
      cleanable: true,
      hintZh: "可清理临时解压目录、未完成安装包及空版本目录，不影响已启用扩展。",
      hintEn: "Temp extraction dirs, archives, and empty version folders can be safely pruned.",
    },
    {
      key: "rewind-backups",
      labelZh: "时光回溯备份",
      labelEn: "Rewind Backups",
      bytes: rewindTotals.bytes,
      fileCount: rewindTotals.fileCount,
      reclaimableBytes: rewindReclaimable,
      path: rewindDir,
      cleanable: true,
      hintZh: "可清理超过 7 天或超出最新 200 份的历史回溯快照。",
      hintEn: "Backups older than 7 days or beyond the newest 200 files can be pruned.",
    },
    {
      key: "captures",
      labelZh: "页面截图与录制",
      labelEn: "Captures",
      bytes: captureTotals.bytes,
      fileCount: captureTotals.fileCount,
      reclaimableBytes: captureReclaimable,
      path: capturesDir,
      cleanable: true,
      hintZh: "可保留最新 30 份截图，清理较早的临时截图文件。",
      hintEn: "Captures beyond the newest 30 files (or older than 14 days) can be pruned.",
    },
    {
      key: "uploads",
      labelZh: "用户上传文件",
      labelEn: "Uploads",
      bytes: uploadTotals.bytes,
      fileCount: uploadTotals.fileCount,
      reclaimableBytes: 0,
      path: uploadsDir,
      cleanable: false,
      hintZh: "用户主动上传的附件，不会自动清理。",
      hintEn: "User-uploaded attachments are preserved and not auto-cleaned.",
    },
    {
      key: "plugins",
      labelZh: "本地插件",
      labelEn: "Plugins",
      bytes: pluginTotals.bytes,
      fileCount: pluginTotals.fileCount,
      reclaimableBytes: 0,
      path: pluginsDir,
      cleanable: false,
      hintZh: "已安装的本地插件目录，不会自动清理。",
      hintEn: "Installed local plugins are preserved and not auto-cleaned.",
    },
    {
      key: "diagnostics",
      labelZh: "诊断与日志",
      labelEn: "Diagnostics",
      bytes: diagTotals.bytes,
      fileCount: diagTotals.fileCount,
      reclaimableBytes: diagReclaimable,
      path: diagDir,
      cleanable: true,
      hintZh: "可清理超过 7 天的历史诊断报告与导出包。",
      hintEn: "Diagnostic artifacts older than 7 days can be safely removed.",
    },
    {
      key: "chat-db",
      labelZh: "会话数据库",
      labelEn: "Chat Database",
      bytes: chatDbStats.bytes,
      fileCount: chatDbStats.fileCount,
      reclaimableBytes: chatDbReclaimable,
      path: path.join(rootDir, "chat.db"),
      cleanable: true,
      hintZh: "仅执行 SQLite WAL 检查点截断与查询优化，不会删除会话数据。",
      hintEn: "Runs WAL checkpoint truncation and PRAGMA optimize without deleting chat data.",
    },
    {
      key: "browser-archive",
      labelZh: "网页归档库",
      labelEn: "Browser Archive",
      bytes: browserArchiveStats.bytes,
      fileCount: browserArchiveStats.fileCount,
      reclaimableBytes: 0,
      path: path.join(rootDir, "browser-archive.sqlite"),
      cleanable: false,
      hintZh: "已收藏的网页归档数据库，不会自动清理。",
      hintEn: "Saved browser archive database is preserved and not auto-cleaned.",
    },
    {
      key: "other",
      labelZh: "配置与其他数据",
      labelEn: "Config & Other",
      bytes: otherStats.bytes,
      fileCount: otherStats.fileCount,
      reclaimableBytes: 0,
      path: rootDir,
      cleanable: false,
      hintZh: "包含核心配置与密钥文件，受保护不会自动清理。",
      hintEn: "Contains core configuration and key files; protected from automatic cleanup.",
    },
  ];

  let totalBytes = 0;
  let totalFiles = 0;
  let reclaimableBytes = 0;
  for (const b of buckets) {
    totalBytes += b.bytes;
    totalFiles += b.fileCount;
    reclaimableBytes += b.reclaimableBytes;
  }

  return {
    dataDir: rootDir,
    totalBytes,
    totalFiles,
    reclaimableBytes,
    sqliteWalBytes: chatWalBytes + browserArchiveWalBytes,
    buckets,
    scannedAt: new Date(now).toISOString(),
  };
}

interface ActionStepResult {
  freedBytes: number;
  removedFiles: number;
  details: string[];
}

function normalizeNonNegative(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return fallback;
  }
  return value;
}

function runRewindPrune(rootDir: string, opts?: CleanupOptions): ActionStepResult {
  const rewindDir = path.join(rootDir, "rewind-backups");
  const keepDays = normalizeNonNegative(opts?.rewindKeepDays, DEFAULT_REWIND_KEEP_DAYS);
  const keepFiles = Math.floor(
    normalizeNonNegative(opts?.rewindKeepFiles, DEFAULT_REWIND_KEEP_FILES),
  );
  const cutoff = Date.now() - keepDays * MS_PER_DAY;

  const files = sortNewestFirst(collectFilesRecursive(rewindDir));
  let freedBytes = 0;
  let removedFiles = 0;

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    if (i >= keepFiles || file.mtimeMs < cutoff) {
      if (safeUnlinkFile(rewindDir, rootDir, file.fullPath)) {
        freedBytes += file.size;
        removedFiles += 1;
      }
    }
  }

  const prunedDirs = pruneEmptySubdirs(rootDir, rewindDir);
  const details = [
    `rewind-prune: removed ${removedFiles} file(s) (${freedBytes} bytes), pruned ${prunedDirs} empty dir(s) [keepDays=${keepDays}, keepFiles=${keepFiles}]`,
  ];
  return { freedBytes, removedFiles, details };
}

function runCapturesPrune(rootDir: string, opts?: CleanupOptions): ActionStepResult {
  const capturesDir = path.join(rootDir, "captures");
  const keepCount = Math.floor(
    normalizeNonNegative(opts?.capturesKeepCount, DEFAULT_CAPTURES_KEEP_COUNT),
  );

  const files = sortNewestFirst(collectFilesRecursive(capturesDir));
  let freedBytes = 0;
  let removedFiles = 0;

  for (let i = keepCount; i < files.length; i++) {
    const file = files[i];
    if (safeUnlinkFile(capturesDir, rootDir, file.fullPath)) {
      freedBytes += file.size;
      removedFiles += 1;
    }
  }

  const prunedDirs = pruneEmptySubdirs(rootDir, capturesDir);
  const details = [
    `captures-prune: removed ${removedFiles} file(s) (${freedBytes} bytes), pruned ${prunedDirs} empty dir(s) [keepCount=${keepCount}]`,
  ];
  return { freedBytes, removedFiles, details };
}

function runDiagnosticsPrune(rootDir: string): ActionStepResult {
  const diagDir = path.join(rootDir, "diagnostics");
  const cutoff = Date.now() - DEFAULT_DIAGNOSTICS_KEEP_DAYS * MS_PER_DAY;

  const files = collectFilesRecursive(diagDir);
  let freedBytes = 0;
  let removedFiles = 0;

  for (const file of files) {
    if (file.mtimeMs < cutoff) {
      if (safeUnlinkFile(diagDir, rootDir, file.fullPath)) {
        freedBytes += file.size;
        removedFiles += 1;
      }
    }
  }

  const prunedDirs = pruneEmptySubdirs(rootDir, diagDir);
  const details = [
    `diagnostics-prune: removed ${removedFiles} file(s) (${freedBytes} bytes), pruned ${prunedDirs} empty dir(s) [keepDays=${DEFAULT_DIAGNOSTICS_KEEP_DAYS}]`,
  ];
  return { freedBytes, removedFiles, details };
}

function runOrphanExtensionsCleanup(rootDir: string): ActionStepResult {
  const extDir = path.join(rootDir, "browser-extensions");
  const scan = scanBrowserExtensionOrphans(extDir);

  let freedBytes = 0;
  let removedFiles = 0;
  let removedTempDirs = 0;

  // 1. Remove temp / staging directories completely
  for (const tempDir of scan.tempDirs) {
    const res = removeDirSafely(extDir, rootDir, tempDir);
    freedBytes += res.freedBytes;
    removedFiles += res.removedFiles;
    if (res.removedDir) {
      removedTempDirs += 1;
    }
  }

  // 2. Remove standalone orphan archive/temp files
  for (const file of scan.standaloneOrphanFiles) {
    if (safeUnlinkFile(extDir, rootDir, file.fullPath)) {
      freedBytes += file.size;
      removedFiles += 1;
    }
  }

  // 3. Prune empty version / orphan directories while preserving active unpacked extensions
  const prunedDirs = pruneEmptySubdirs(rootDir, extDir, true);
  const details = [
    `orphan-extensions: removed ${removedFiles} file(s) (${freedBytes} bytes), removed ${removedTempDirs} temp dir(s), pruned ${prunedDirs} empty dir(s)`,
  ];
  return { freedBytes, removedFiles, details };
}

function runSqliteOptimize(rootDir: string, opts?: CleanupOptions): ActionStepResult {
  const before = measureNamedFiles(rootDir, CHAT_DB_FILES);
  const beforeWal = before.sizes["chat.db-wal"] ?? 0;
  const details: string[] = [];

  if (typeof opts?.checkpointDb === "function") {
    try {
      opts.checkpointDb();
      details.push("sqlite-optimize: invoked custom checkpointDb hook");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      details.push(`sqlite-optimize: custom checkpointDb failed safely (${msg})`);
    }
  } else {
    const chatDbPath = path.join(rootDir, "chat.db");
    const dbStat = safeLstat(chatDbPath);
    if (!dbStat || !dbStat.isFile() || dbStat.isSymbolicLink()) {
      details.push("sqlite-optimize: chat.db not found, skipped");
      return { freedBytes: 0, removedFiles: 0, details };
    }

    const sqlite = loadNodeSqlite();
    if (!sqlite?.DatabaseSync) {
      details.push("sqlite-optimize: node:sqlite unavailable, skipped");
      return { freedBytes: 0, removedFiles: 0, details };
    }

    let db: SqliteDatabaseLike | null = null;
    try {
      db = new sqlite.DatabaseSync(chatDbPath);
      db.exec("PRAGMA busy_timeout = 2000;");
      if (typeof db.prepare === "function") {
        const row = db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get() as
          | { busy?: number; log?: number; checkpointed?: number }
          | undefined;
        db.exec("PRAGMA optimize;");
        if (row && row.busy) {
          details.push(
            `sqlite-optimize: wal_checkpoint(TRUNCATE) partial/busy (busy=${row.busy}, log=${row.log ?? 0}, checkpointed=${row.checkpointed ?? 0}); ran PRAGMA optimize`,
          );
        } else {
          details.push("sqlite-optimize: executed PRAGMA wal_checkpoint(TRUNCATE) and PRAGMA optimize");
        }
      } else {
        db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA optimize;");
        details.push("sqlite-optimize: executed PRAGMA wal_checkpoint(TRUNCATE) and PRAGMA optimize");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      details.push(`sqlite-optimize: skipped due to SQLite lock/error (${msg})`);
    } finally {
      if (db) {
        try {
          db.close();
        } catch {
          // ignore close errors
        }
      }
    }
  }

  const after = measureNamedFiles(rootDir, CHAT_DB_FILES);
  const afterWal = after.sizes["chat.db-wal"] ?? 0;
  const freedBytes = Math.max(0, before.bytes - after.bytes);
  const walReclaimed = Math.max(0, beforeWal - afterWal);

  details.push(
    `sqlite-optimize: wal ${beforeWal} -> ${afterWal} bytes (walReclaimed=${walReclaimed}, netFreed=${freedBytes})`,
  );
  return { freedBytes, removedFiles: 0, details };
}

export function runStorageCleanup(
  dataDir: string,
  action: CleanupAction,
  opts?: CleanupOptions,
): CleanupResult {
  const rootDir = path.resolve(dataDir);
  let freedBytes = 0;
  let removedFiles = 0;
  const details: string[] = [];

  const applyStep = (step: ActionStepResult) => {
    freedBytes += step.freedBytes;
    removedFiles += step.removedFiles;
    details.push(...step.details);
  };

  switch (action) {
    case "rewind-prune":
      applyStep(runRewindPrune(rootDir, opts));
      break;
    case "captures-prune":
      applyStep(runCapturesPrune(rootDir, opts));
      break;
    case "diagnostics-prune":
      applyStep(runDiagnosticsPrune(rootDir));
      break;
    case "orphan-extensions":
      applyStep(runOrphanExtensionsCleanup(rootDir));
      break;
    case "sqlite-optimize":
      applyStep(runSqliteOptimize(rootDir, opts));
      break;
    case "all-safe":
      applyStep(runRewindPrune(rootDir, opts));
      applyStep(runCapturesPrune(rootDir, opts));
      applyStep(runDiagnosticsPrune(rootDir));
      applyStep(runOrphanExtensionsCleanup(rootDir));
      applyStep(runSqliteOptimize(rootDir, opts));
      break;
    default:
      details.push(`unknown cleanup action: ${String(action)}`);
      break;
  }

  return {
    action,
    freedBytes,
    removedFiles,
    details,
    overview: inspectStorageOverview(rootDir),
  };
}
