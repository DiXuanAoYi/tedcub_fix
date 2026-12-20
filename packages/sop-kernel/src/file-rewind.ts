import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  ChatMessage,
  FileMutationAction,
  FileMutationRecord,
  FileMutationSource,
  RewindFileActionResult,
  RewindFilePreviewItem,
} from "./types.js";

export const MAX_REWIND_BACKUP_BYTES = 5 * 1024 * 1024;

const DIRECT_FILE_WRITE_TOOL_RE =
  /^(?:write_file|write_to_file|edit_file|edit|write|replace_file_content|multi_replace_file_content|file_change|create_file|delete_file|remove_file|rename_file|move_file|patch_file|apply_patch|multi_edit|multiedit|notebook_edit|notebookedit|save_file)$/i;

const COMMAND_MUTATION_TOOL_RE = /^(?:run_command|bash|shell|command_execution|terminal)$/i;

export function isDirectFileWriteToolName(toolName: string): boolean {
  return DIRECT_FILE_WRITE_TOOL_RE.test(toolName.trim());
}

export function isMutatingToolName(toolName: string): boolean {
  const clean = toolName.trim();
  return DIRECT_FILE_WRITE_TOOL_RE.test(clean) || COMMAND_MUTATION_TOOL_RE.test(clean);
}

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]+/g, "_") || "room";
}

function sha256Buffer(buf: Buffer): string {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function normalizePathKey(absPath: string): string {
  const resolved = path.resolve(absPath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isInsideDir(candidate: string, rootDir: string): boolean {
  const rel = path.relative(normalizePathKey(rootDir), normalizePathKey(candidate));
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function isRegularFile(absPath: string): boolean {
  try {
    const st = fs.lstatSync(absPath);
    return !st.isSymbolicLink() && st.isFile();
  } catch {
    return false;
  }
}

function resolveSafeBackupPath(dataDir: string, rawBackupPath?: string): string | null {
  if (!rawBackupPath) return null;
  try {
    const backupRoot = path.resolve(dataDir, "rewind-backups");
    const candidate = path.resolve(rawBackupPath);
    if (!isInsideDir(candidate, backupRoot)) return null;
    const lst = fs.lstatSync(candidate);
    if (lst.isSymbolicLink() || !lst.isFile()) return null;
    const realRoot = fs.realpathSync(backupRoot);
    const realCandidate = fs.realpathSync(candidate);
    if (!isInsideDir(realCandidate, realRoot)) return null;
    return realCandidate;
  } catch {
    return null;
  }
}

function computeFileHashIfSmall(absPath: string): string | undefined {
  try {
    const st = fs.lstatSync(absPath);
    if (st.isSymbolicLink() || !st.isFile() || st.size > MAX_REWIND_BACKUP_BYTES) return undefined;
    return sha256Buffer(fs.readFileSync(absPath));
  } catch {
    return undefined;
  }
}

export function shouldSkipRewindTracking(absPath: string, dataDir: string): boolean {
  const rawNorm = path.resolve(absPath).replace(/\\/g, "/");
  const rawData = path.resolve(dataDir).replace(/\\/g, "/");
  const norm = process.platform === "win32" ? rawNorm.toLowerCase() : rawNorm;
  const normData = process.platform === "win32" ? rawData.toLowerCase() : rawData;
  if (
    norm.startsWith(`${normData}/rewind-backups/`) ||
    norm === `${normData}/rewind-backups` ||
    norm.startsWith(`${normData}/rewind-trash/`) ||
    norm === `${normData}/rewind-trash` ||
    norm === `${normData}/chat.db` ||
    norm.startsWith(`${normData}/chat.db-`)
  ) {
    return true;
  }
  return (
    norm.includes("/.tedcub/") ||
    norm.includes("/.gemini/antigravity/brain/") ||
    norm.includes("/node_modules/") ||
    norm.includes("/.git/")
  );
}

/**
 * Captures a lightweight pre-write snapshot (or marks as `created` if absent) before a file mutation.
 * Never throws: returns `null` only for internal/ignored paths or directories.
 */
function canonicalizePathPreservingLeaf(rawPath: string): string {
  const resolved = path.resolve(rawPath);
  const tail: string[] = [path.basename(resolved)];
  let cur = path.dirname(resolved);
  while (cur && cur !== path.dirname(cur)) {
    try {
      const realAncestor = fs.realpathSync(cur);
      return path.join(realAncestor, ...tail.reverse());
    } catch {
      tail.push(path.basename(cur));
      cur = path.dirname(cur);
    }
  }
  return resolved;
}

/**
 * Verifies that no existing ancestor directory of `targetPath` has been swapped for a symlink
 * pointing elsewhere (allowing macOS `/tmp` -> `/private/tmp` and `/var` -> `/private/var` legacy entries).
 */
function hasUnsafeSymlinkAncestor(targetPath: string): boolean {
  const parentDir = path.dirname(path.resolve(targetPath));
  let cur = parentDir;
  const missingTail: string[] = [];
  while (cur && cur !== path.dirname(cur)) {
    try {
      const realCur = fs.realpathSync(cur);
      const expected = normalizePathKey(cur);
      const actual = normalizePathKey(realCur);
      if (actual === expected) {
        return false;
      }
      // On macOS, legacy entries recorded before canonicalization may start with /tmp or /var -> /private/...
      if (process.platform === "darwin" && actual === normalizePathKey(`/private${cur}`)) {
        return false;
      }
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
        return true;
      }
      missingTail.push(path.basename(cur));
      cur = path.dirname(cur);
    }
  }
  return false;
}

export function captureFilePreImage(
  dataDir: string,
  roomId: string,
  rawPath: string,
  source: FileMutationSource,
  toolName?: string,
): FileMutationRecord | null {
  const absPath = canonicalizePathPreservingLeaf(rawPath);
  if (shouldSkipRewindTracking(absPath, dataDir)) {
    return null;
  }

  try {
    let st: fs.Stats | null = null;
    try {
      st = fs.lstatSync(absPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
        throw err;
      }
    }
    if (!st) {
      return {
        path: absPath,
        action: "created",
        source,
        toolName,
      };
    }

    if (st.isSymbolicLink() || !st.isFile()) {
      return null;
    }

    if (st.size > MAX_REWIND_BACKUP_BYTES) {
      return {
        path: absPath,
        action: "touched",
        source,
        toolName,
      };
    }

    const buf = fs.readFileSync(absPath);
    const preHash = sha256Buffer(buf);
    const backupDir = path.join(dataDir, "rewind-backups", sanitizeId(roomId));
    fs.mkdirSync(backupDir, { recursive: true });
    const backupPath = path.join(backupDir, `${preHash}.bak`);
    if (!fs.existsSync(backupPath)) {
      fs.writeFileSync(backupPath, buf);
    }

    return {
      path: absPath,
      action: "modified",
      backupPath,
      preHash,
      source,
      toolName,
    };
  } catch {
    return {
      path: absPath,
      action: "touched",
      source,
      toolName,
    };
  }
}

/**
 * Deduplicates turn file mutations (preserving earliest pre-edit state per path)
 * and records final end-of-turn hashes for later conflict detection.
 */
export function finalizeTurnFileMutations(
  mutations: FileMutationRecord[],
): FileMutationRecord[] {
  const byPath = new Map<string, FileMutationRecord>();
  for (const mut of mutations) {
    if (!mut?.path) continue;
    const absPath = path.resolve(mut.path);
    const key = normalizePathKey(absPath);
    if (!byPath.has(key)) {
      byPath.set(key, {
        ...mut,
        path: absPath,
      });
    }
  }
  const finalized: FileMutationRecord[] = [];
  for (const rec of byPath.values()) {
    const postHash = rec.postHash || computeFileHashIfSmall(rec.path);
    finalized.push({
      ...rec,
      ...(postHash ? { postHash } : {}),
    });
  }
  return finalized;
}

interface CollapsedMutation {
  path: string;
  action: FileMutationAction;
  backupPath?: string;
  preHash?: string;
  latestPostHash?: string;
  source: FileMutationSource;
  toolName?: string;
}

export interface CollapsedFileRewindPlan {
  previewItems: RewindFilePreviewItem[];
  entriesByPath: Map<string, CollapsedMutation>;
}

/**
 * Collapses chronological `fileMutations` across messages about to be withdrawn into
 * the net rollback action per file path (earliest pre-image + latest post-turn hash).
 */
export function collapseFileMutationsForMessages(
  messages: ChatMessage[],
): CollapsedFileRewindPlan {
  const entriesByPath = new Map<string, CollapsedMutation>();

  for (const msg of messages) {
    const list = msg.meta?.fileMutations;
    if (!Array.isArray(list) || list.length === 0) continue;
    for (const raw of list) {
      if (!raw?.path) continue;
      const absPath = path.resolve(raw.path);
      const key = normalizePathKey(absPath);
      const existing = entriesByPath.get(key);
      if (!existing) {
        entriesByPath.set(key, {
          path: absPath,
          action: raw.action,
          backupPath: raw.backupPath,
          preHash: raw.preHash,
          latestPostHash: raw.postHash,
          source: raw.source,
          toolName: raw.toolName,
        });
      } else {
        if (raw.postHash) {
          existing.latestPostHash = raw.postHash;
        }
        if (raw.toolName) {
          existing.toolName = raw.toolName;
        }
      }
    }
  }

  const previewItems: RewindFilePreviewItem[] = [];
  for (const entry of entriesByPath.values()) {
    let diskStat: fs.Stats | null = null;
    try {
      diskStat = fs.lstatSync(entry.path);
    } catch {
      diskStat = null;
    }
    const existsNow = diskStat !== null;
    let conflict = false;
    let conflictKind: "modified" | "deleted" | undefined;

    if (entry.latestPostHash) {
      if (!diskStat) {
        conflict = true;
        conflictKind = "deleted";
      } else if (diskStat.isSymbolicLink() || !diskStat.isFile()) {
        conflict = true;
        conflictKind = "modified";
      } else {
        const diskHash = computeFileHashIfSmall(entry.path);
        // If diskHash is undefined here (e.g. file grew > MAX_REWIND_BACKUP_BYTES or became unreadable),
        // treat as modified conflict instead of silently overwriting/trashing user data.
        if (!diskHash || diskHash !== entry.latestPostHash) {
          conflict = true;
          conflictKind = "modified";
        }
      }
    }

    const reversible =
      entry.action === "created"
        ? Boolean(diskStat && !diskStat.isSymbolicLink() && diskStat.isFile())
        : entry.action === "modified"
          ? Boolean(entry.backupPath && isRegularFile(entry.backupPath))
          : false;

    previewItems.push({
      path: entry.path,
      action: entry.action,
      reversible,
      ...(conflict ? { conflict: true, conflictKind } : {}),
      source: entry.source,
      ...(entry.toolName ? { toolName: entry.toolName } : {}),
      existsNow,
    });
  }

  return { previewItems, entriesByPath };
}

function moveFileToSafeTrash(
  dataDir: string,
  roomId: string,
  absPath: string,
  customTrashDir?: string,
): string {
  const uniqueName = `${Date.now()}_${crypto.randomBytes(3).toString("hex")}_${path.basename(absPath)}`;
  const candidates: string[] = [];
  if (customTrashDir) {
    candidates.push(path.join(customTrashDir, uniqueName));
  } else {
    const normAbs = path.resolve(absPath);
    const normTmp = path.resolve(os.tmpdir());
    const isTmpPath =
      normAbs.startsWith(`${normTmp}${path.sep}`) ||
      normAbs.startsWith("/tmp/") ||
      normAbs.startsWith("/private/tmp/");
    if (process.platform === "darwin" && !isTmpPath) {
      candidates.push(path.join(os.homedir(), ".Trash", uniqueName));
    }
    candidates.push(path.join(dataDir, "rewind-trash", sanitizeId(roomId), uniqueName));
  }

  let lastErr: unknown;
  for (const destPath of candidates) {
    try {
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      try {
        fs.renameSync(absPath, destPath);
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code === "EXDEV") {
          fs.copyFileSync(absPath, destPath);
          fs.unlinkSync(absPath);
        } else {
          throw err;
        }
      }
      return destPath;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Failed to move file to trash");
}

export function applyFileRewind(
  dataDir: string,
  roomId: string,
  plan: CollapsedFileRewindPlan,
  revertPaths: string[],
  options?: { trashDir?: string },
): {
  revertedCount: number;
  trashedCount: number;
  restoredCount: number;
  skippedCount: number;
  results: RewindFileActionResult[];
} {
  const wantedByKey = new Map<string, string>();
  for (const p of revertPaths) {
    const resolved = path.resolve(p);
    const key = normalizePathKey(resolved);
    if (!wantedByKey.has(key)) wantedByKey.set(key, resolved);
  }
  const previewByKey = new Map(
    plan.previewItems.map((item) => [normalizePathKey(item.path), item]),
  );

  let trashedCount = 0;
  let restoredCount = 0;
  let skippedCount = 0;
  const results: RewindFileActionResult[] = [];

  for (const [key, requestedPath] of wantedByKey) {
    const entry = plan.entriesByPath.get(key);
    const preview = previewByKey.get(key);
    const targetPath = entry?.path ?? requestedPath;
    if (!entry || !preview || !preview.reversible) {
      skippedCount += 1;
      results.push({
        path: targetPath,
        status: "skipped",
        reason: preview ? "No reversible pre-image available" : "File not in rewind scope",
      });
      continue;
    }

    try {
      if (hasUnsafeSymlinkAncestor(targetPath)) {
        skippedCount += 1;
        results.push({
          path: targetPath,
          status: "skipped",
          reason: "Refusing rewind: parent directory contains unexpected symlink redirection",
        });
        continue;
      }
      if (entry.action === "created") {
        let targetStat: fs.Stats | null = null;
        try {
          targetStat = fs.lstatSync(targetPath);
        } catch (err) {
          if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
            throw err;
          }
        }
        if (!targetStat) {
          skippedCount += 1;
          results.push({ path: targetPath, status: "skipped", reason: "File already absent" });
          continue;
        }
        if (targetStat.isSymbolicLink() || !targetStat.isFile()) {
          skippedCount += 1;
          results.push({
            path: targetPath,
            status: "skipped",
            reason: "Refusing to trash symlink or non-regular file",
          });
          continue;
        }
        const dest = moveFileToSafeTrash(dataDir, roomId, targetPath, options?.trashDir);
        trashedCount += 1;
        results.push({ path: targetPath, status: "trashed", reason: dest });
      } else if (entry.action === "modified") {
        const safeBackupPath = resolveSafeBackupPath(dataDir, entry.backupPath);
        if (!safeBackupPath) {
          skippedCount += 1;
          results.push({
            path: targetPath,
            status: "skipped",
            reason: "Backup missing or outside rewind-backups",
          });
          continue;
        }
        let targetStat: fs.Stats | null = null;
        try {
          targetStat = fs.lstatSync(targetPath);
        } catch (err) {
          if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
            throw err;
          }
        }
        if (targetStat && (targetStat.isSymbolicLink() || !targetStat.isFile())) {
          skippedCount += 1;
          results.push({
            path: targetPath,
            status: "skipped",
            reason: "Refusing to overwrite symlink or non-regular file",
          });
          continue;
        }
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        fs.copyFileSync(safeBackupPath, targetPath);
        restoredCount += 1;
        results.push({ path: targetPath, status: "restored" });
      } else {
        skippedCount += 1;
        results.push({ path: targetPath, status: "skipped", reason: "Backup missing" });
      }
    } catch (err) {
      results.push({
        path: targetPath,
        status: "error",
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return {
    revertedCount: trashedCount + restoredCount,
    trashedCount,
    restoredCount,
    skippedCount,
    results,
  };
}
