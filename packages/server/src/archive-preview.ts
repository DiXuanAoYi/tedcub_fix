/**
 * Zero-dependency ZIP / Archive reader & safe extractor for Tedcub right-pane preview.
 * - Pure Node.js Buffer + zlib ZIP parser (supports Stored=0 and Deflate=8, UTF-8 names, zip-slip guard)
 * - Fallback to system `tar` for .tar / .tar.gz / .tgz / .7z when available
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import zlib from "node:zlib";
import { isUnderDir } from "./artifact-preview-paths.js";

const execFileAsync = promisify(execFile);

export interface ArchiveEntryItem {
  name: string;
  isDir: boolean;
  size: number;
  compressedSize: number;
  compressionMethod: number;
  ext: string;
  localHeaderOffset?: number;
}

export interface ArchiveListResult {
  format: string;
  archiveSize: number;
  totalUncompressed: number;
  totalCompressed: number;
  entries: ArchiveEntryItem[];
  truncated: boolean;
  note?: string;
}

const MAX_LIST_ENTRIES = 1000;
const MAX_EXTRACT_ENTRY_BYTES = 32 * 1024 * 1024;

function findZipEocdOffset(buf: Buffer): number {
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (
      buf[i] === 0x50 &&
      buf[i + 1] === 0x4b &&
      buf[i + 2] === 0x05 &&
      buf[i + 3] === 0x06
    ) {
      return i;
    }
  }
  return -1;
}

export function listZipEntriesFromBuffer(buf: Buffer): ArchiveListResult {
  const eocdOff = findZipEocdOffset(buf);
  if (eocdOff < 0) {
    throw new Error("无效的 ZIP 文件（未找到中央目录结束标记 EOCD）");
  }
  const cdSize = buf.readUInt32LE(eocdOff + 12);
  const cdOffset = buf.readUInt32LE(eocdOff + 16);
  const entries: ArchiveEntryItem[] = [];
  let offset = cdOffset;
  const cdEnd = Math.min(buf.length, cdOffset + cdSize);
  let totalUncompressed = 0;
  let totalCompressed = 0;
  let truncated = false;

  while (offset + 46 <= cdEnd) {
    if (buf.readUInt32LE(offset) !== 0x02014b50) break;
    const compressionMethod = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const uncompressedSize = buf.readUInt32LE(offset + 24);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localHeaderOffset = buf.readUInt32LE(offset + 42);

    const nameStart = offset + 46;
    const rawName = buf.subarray(nameStart, nameStart + nameLen).toString("utf8");
    const normName = rawName.replace(/\\/g, "/");
    const isDir = normName.endsWith("/");
    totalUncompressed += uncompressedSize;
    totalCompressed += compressedSize;

    if (entries.length < MAX_LIST_ENTRIES) {
      entries.push({
        name: normName,
        isDir,
        size: uncompressedSize,
        compressedSize,
        compressionMethod,
        ext: isDir ? "" : path.extname(normName).toLowerCase(),
        localHeaderOffset,
      });
    } else {
      truncated = true;
    }

    offset = nameStart + nameLen + extraLen + commentLen;
  }

  return {
    format: "zip",
    archiveSize: buf.length,
    totalUncompressed,
    totalCompressed,
    entries,
    truncated,
  };
}

export function extractZipEntryBuffer(filePath: string, entryName: string): {
  buffer: Buffer;
  entry: ArchiveEntryItem;
} {
  const buf = fs.readFileSync(filePath);
  const listed = listZipEntriesFromBuffer(buf);
  const normTarget = entryName.replace(/\\/g, "/").replace(/^\/+/, "");
  const entry = listed.entries.find((e) => e.name === normTarget);
  if (!entry || entry.isDir || entry.localHeaderOffset === undefined) {
    throw new Error(`压缩包内未找到文件：${entryName}`);
  }
  if (entry.size > MAX_EXTRACT_ENTRY_BYTES) {
    throw new Error(`目标文件体积 (${(entry.size / (1024 * 1024)).toFixed(1)} MB) 超出在线预览上限 (32 MB)`);
  }

  const lh = entry.localHeaderOffset;
  if (lh + 30 > buf.length || buf.readUInt32LE(lh) !== 0x04034b50) {
    throw new Error("ZIP 本地文件头损坏");
  }
  const nameLen = buf.readUInt16LE(lh + 26);
  const extraLen = buf.readUInt16LE(lh + 28);
  const dataStart = lh + 30 + nameLen + extraLen;
  const compressedSlice = buf.subarray(dataStart, dataStart + entry.compressedSize);

  let outBuf: Buffer;
  if (entry.compressionMethod === 0) {
    outBuf = Buffer.from(compressedSlice);
  } else if (entry.compressionMethod === 8) {
    outBuf = zlib.inflateRawSync(compressedSlice);
  } else {
    throw new Error(`暂不支持该 ZIP 压缩算法 (method=${entry.compressionMethod})，请使用一键解压后打开`);
  }
  return { buffer: outBuf, entry };
}

export function extractZipToDirectory(
  filePath: string,
  destDir: string,
): { destDir: string; extractedCount: number } {
  const buf = fs.readFileSync(filePath);
  const listed = listZipEntriesFromBuffer(buf);
  const resolvedDest = path.resolve(destDir);
  fs.mkdirSync(resolvedDest, { recursive: true });
  let extractedCount = 0;

  for (const entry of listed.entries) {
    const cleanRel = entry.name.replace(/^\/+/, "");
    if (!cleanRel || cleanRel.includes("..")) continue;
    const targetPath = path.resolve(resolvedDest, cleanRel);
    if (!isUnderDir(targetPath, resolvedDest)) continue;

    if (entry.isDir) {
      fs.mkdirSync(targetPath, { recursive: true });
      continue;
    }
    if (entry.localHeaderOffset === undefined) continue;
    const lh = entry.localHeaderOffset;
    if (lh + 30 > buf.length || buf.readUInt32LE(lh) !== 0x04034b50) continue;
    const nameLen = buf.readUInt16LE(lh + 26);
    const extraLen = buf.readUInt16LE(lh + 28);
    const dataStart = lh + 30 + nameLen + extraLen;
    const compressedSlice = buf.subarray(dataStart, dataStart + entry.compressedSize);

    let outBuf: Buffer;
    if (entry.compressionMethod === 0) {
      outBuf = compressedSlice;
    } else if (entry.compressionMethod === 8) {
      outBuf = zlib.inflateRawSync(compressedSlice);
    } else {
      continue;
    }
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, outBuf);
    extractedCount += 1;
  }

  return { destDir: resolvedDest, extractedCount };
}

export async function listArchiveEntries(filePath: string): Promise<ArchiveListResult> {
  const stat = fs.statSync(filePath);
  const lower = filePath.toLowerCase();

  if (lower.endsWith(".zip")) {
    const buf = fs.readFileSync(filePath);
    return listZipEntriesFromBuffer(buf);
  }

  if (lower.endsWith(".tar") || lower.endsWith(".tar.gz") || lower.endsWith(".tgz") || lower.endsWith(".7z")) {
    const format = lower.endsWith(".7z") ? "7z" : lower.endsWith(".tar") ? "tar" : "tar.gz";
    try {
      const args = format === "tar.gz" ? ["-tzf", filePath] : ["-tf", filePath];
      const { stdout } = await execFileAsync("tar", args, {
        timeout: 10_000,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
      });
      const lines = stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const entries: ArchiveEntryItem[] = lines.slice(0, MAX_LIST_ENTRIES).map((raw) => {
        const norm = raw.replace(/\\/g, "/");
        const isDir = norm.endsWith("/");
        return {
          name: norm,
          isDir,
          size: 0,
          compressedSize: 0,
          compressionMethod: 0,
          ext: isDir ? "" : path.extname(norm).toLowerCase(),
        };
      });
      return {
        format,
        archiveSize: stat.size,
        totalUncompressed: 0,
        totalCompressed: stat.size,
        entries,
        truncated: lines.length > MAX_LIST_ENTRIES,
      };
    } catch {
      return {
        format,
        archiveSize: stat.size,
        totalUncompressed: 0,
        totalCompressed: stat.size,
        entries: [],
        truncated: false,
        note: `当前系统 tar 无法直接列出 ${format.toUpperCase()} 内容，可点击「在文件夹中打开」使用本机解压工具查看。`,
      };
    }
  }

  return {
    format: path.extname(filePath).replace(/^\./, "").toLowerCase() || "archive",
    archiveSize: stat.size,
    totalUncompressed: 0,
    totalCompressed: stat.size,
    entries: [],
    truncated: false,
    note: "该压缩格式暂不支持内置列表解析，可点击「在文件夹中打开」使用系统工具解压。",
  };
}
