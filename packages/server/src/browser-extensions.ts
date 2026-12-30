import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { readResponseBytesCapped, safeFetchPublicUrl, UrlValidationError } from "./ssrf-guard.js";

export type BrowserExtensionPlatform = "chrome" | "edge" | "github" | "local";
export type BrowserExtensionCategory = "adblock" | "translate" | "dev" | "script" | "theme";

export interface BrowserExtensionRecord {
  id: string;
  name: string;
  version: string;
  description?: string;
  platform: BrowserExtensionPlatform;
  storeId?: string;
  homepageUrl?: string;
  unpackedPath: string;
  installedAt: number;
  manifestVersion?: number;
  permissions?: string[];
  hostPermissions?: string[];
  optionsPage?: string;
  popupPage?: string;
  sidePanelPage?: string;
  sizeBytes?: number;
  iconDataUrl?: string;
}

export interface BrowserExtensionSearchResult {
  id: string;
  name: string;
  description?: string;
  platform: "chrome" | "edge" | "github";
  storeUrl?: string;
  version?: string;
  publisher?: string;
  iconText?: string;
  category?: BrowserExtensionCategory;
}

export interface BrowserExtensionUpdateCheckItem {
  id: string;
  currentVersion: string;
  latestVersion?: string;
  hasUpdate: boolean;
  updateSourceUrl?: string;
}

export interface LocalBrowserExtensionCandidate {
  storeId: string;
  name: string;
  version: string;
  description?: string;
  browser: "chrome" | "edge";
  profile: string;
  unpackedPath: string;
  alreadyInstalled: boolean;
  iconDataUrl?: string;
}

export interface BrowserExtensionInstallInput {
  platform: BrowserExtensionPlatform;
  queryOrUrl?: string;
  unpackedDirPath?: string;
  fileName?: string;
  archiveBase64?: string;
}

export class BrowserExtensionError extends Error {
  constructor(
    message: string,
    public readonly status: 400 | 403 | 404 | 413 | 502 = 400,
  ) {
    super(message);
    this.name = "BrowserExtensionError";
  }
}

const MAX_ARCHIVE_BYTES = 250 * 1024 * 1024; // 250 MiB
const MAX_SINGLE_UNCOMPRESSED_BYTES = 250 * 1024 * 1024; // 250 MiB
const MAX_TOTAL_UNCOMPRESSED_BYTES = 600 * 1024 * 1024; // 600 MiB
const MAX_ZIP_ENTRIES = 20_000;
const NETWORK_TIMEOUT_MS = 30_000;
const ARCHIVE_CONNECT_TIMEOUT_MS = 45_000;
const ARCHIVE_IDLE_TIMEOUT_MS = 45_000;
const ARCHIVE_MAX_TOTAL_TIMEOUT_MS = 300_000; // 5 minutes hard ceiling
const SEARCH_TIMEOUT_MS = 10_000;

const CHROME_ID_RE = /^[a-p]{32}$/i;

export interface ParsedStoreInput {
  storeId: string;
  storeUrl: string;
  crxUrl: string;
}

export type NormalizedGitHubInput =
  | {
      kind: "repo";
      owner: string;
      repo: string;
      apiUrl: string;
      homepageUrl: string;
    }
  | {
      kind: "direct_url";
      url: string;
      homepageUrl: string;
    };

export interface ZipEntryMeta {
  fileName: string;
  method: number;
  flags: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
  isDirectory: boolean;
  isSymlink: boolean;
}

const CURATED_EXTENSIONS: BrowserExtensionSearchResult[] = [
  {
    id: "bpoadfkcbjbfhfodiogcnhhhpibjhbnh",
    name: "沉浸式翻译 (Immersive Translate)",
    description: "双语对照网页翻译、PDF 文献翻译与视频双语字幕神器。",
    platform: "chrome",
    storeUrl: "https://chromewebstore.google.com/detail/immersive-translate/bpoadfkcbjbfhfodiogcnhhhpibjhbnh",
    publisher: "Immersive Translate",
    iconText: "🌐",
    category: "translate",
  },
  {
    id: "amkbmndfnliijdhojkpoglbnaaahippg",
    name: "沉浸式翻译 (Edge)",
    description: "Microsoft Edge 官方商店版双语对照网页与文档翻译扩展。",
    platform: "edge",
    storeUrl: "https://microsoftedge.microsoft.com/addons/detail/immersive-translate/amkbmndfnliijdhojkpoglbnaaahippg",
    publisher: "Immersive Translate",
    iconText: "🌐",
    category: "translate",
  },
  {
    id: "ddkjiahejlhfcafbddmgiahcphecmpfh",
    name: "uBlock Origin Lite",
    description: "高效低占用的 Manifest V3 广告与追踪器拦截扩展。",
    platform: "chrome",
    storeUrl: "https://chromewebstore.google.com/detail/ublock-origin-lite/ddkjiahejlhfcafbddmgiahcphecmpfh",
    publisher: "Raymond Hill",
    iconText: "🛡️",
    category: "adblock",
  },
  {
    id: "odfafepnkmbhccpbejgmiehpchacaeak",
    name: "uBlock Origin (Edge)",
    description: "Microsoft Edge 官方商店版高效内容拦截器。",
    platform: "edge",
    storeUrl: "https://microsoftedge.microsoft.com/addons/detail/ublock-origin/odfafepnkmbhccpbejgmiehpchacaeak",
    publisher: "Raymond Hill",
    iconText: "🛡️",
    category: "adblock",
  },
  {
    id: "eimadpbcbfnmbkopoojfekhnkhdbieeh",
    name: "Dark Reader",
    description: "为任意网页实时生成护眼深色主题与对比度调节。",
    platform: "chrome",
    storeUrl: "https://chromewebstore.google.com/detail/dark-reader/eimadpbcbfnmbkopoojfekhnkhdbieeh",
    publisher: "Dark Reader Ltd",
    iconText: "🌙",
    category: "theme",
  },
  {
    id: "ifibfemgeogfhoebkmokieepdoobkbpo",
    name: "Dark Reader (Edge)",
    description: "Microsoft Edge 官方商店版深色主题护眼扩展。",
    platform: "edge",
    storeUrl: "https://microsoftedge.microsoft.com/addons/detail/dark-reader/ifibfemgeogfhoebkmokieepdoobkbpo",
    publisher: "Dark Reader Ltd",
    iconText: "🌙",
    category: "theme",
  },
  {
    id: "dhdgffkkebhmkfjojejmpbldmpobfkfo",
    name: "Tampermonkey",
    description: "最流行的用户脚本管理器，支持自定义网页增强脚本。",
    platform: "chrome",
    storeUrl: "https://chromewebstore.google.com/detail/tampermonkey/dhdgffkkebhmkfjojejmpbldmpobfkfo",
    publisher: "Jan Biniok",
    iconText: "🐒",
    category: "script",
  },
  {
    id: "iikmkjmpaadaobahmlepeloendndfphd",
    name: "Tampermonkey (Edge)",
    description: "Microsoft Edge 官方商店版用户脚本管理器。",
    platform: "edge",
    storeUrl: "https://microsoftedge.microsoft.com/addons/detail/tampermonkey/iikmkjmpaadaobahmlepeloendndfphd",
    publisher: "Jan Biniok",
    iconText: "🐒",
    category: "script",
  },
  {
    id: "fmkadmapgofadopljbjfkapdkoienihi",
    name: "React Developer Tools",
    description: "检查 React 组件树、Props、State 与性能火焰图。",
    platform: "chrome",
    storeUrl: "https://chromewebstore.google.com/detail/react-developer-tools/fmkadmapgofadopljbjfkapdkoienihi",
    publisher: "Meta",
    iconText: "⚛️",
    category: "dev",
  },
  {
    id: "lmhkpmbekcpmknklioeibfkpmmfibljd",
    name: "Redux DevTools",
    description: "时间旅行调试 Redux / Zustand 状态变化与 Action 日志。",
    platform: "chrome",
    storeUrl: "https://chromewebstore.google.com/detail/redux-devtools/lmhkpmbekcpmknklioeibfkpmmfibljd",
    publisher: "Redux",
    iconText: "🟣",
    category: "dev",
  },
  {
    id: "bcjindcccaagfpapjjmafapmmgkkhgoa",
    name: "JSON Formatter",
    description: "自动美化、折叠并高亮浏览 JSON 接口响应。",
    platform: "chrome",
    storeUrl: "https://chromewebstore.google.com/detail/json-formatter/bcjindcccaagfpapjjmafapmmgkkhgoa",
    publisher: "Callum Locke",
    iconText: "{}",
    category: "dev",
  },
  {
    id: "dbepggeogbaibhgnhhndojpepiihcmeb",
    name: "Vimium",
    description: "全键盘 Vim 快捷键网页导航与链接快速跳转。",
    platform: "chrome",
    storeUrl: "https://chromewebstore.google.com/detail/vimium/dbepggeogbaibhgnhhndojpepiihcmeb",
    publisher: "Phil Crosby",
    iconText: "⌨️",
    category: "script",
  },
  {
    id: "gorhill/uBlock",
    name: "gorhill/uBlock",
    description: "GitHub Releases 开源版 uBlock Origin / Lite 构建包。",
    platform: "github",
    storeUrl: "https://github.com/gorhill/uBlock",
    publisher: "gorhill",
    iconText: "🐙",
    category: "adblock",
  },
  {
    id: "refined-github/refined-github",
    name: "refined-github/refined-github",
    description: "增强 GitHub 界面交互与代码评审体验的开源扩展。",
    platform: "github",
    storeUrl: "https://github.com/refined-github/refined-github",
    publisher: "refined-github",
    iconText: "✨",
    category: "dev",
  },
  {
    id: "darkreader/darkreader",
    name: "darkreader/darkreader",
    description: "Dark Reader 开源仓库（Releases 含可直接解包的扩展包）。",
    platform: "github",
    storeUrl: "https://github.com/darkreader/darkreader",
    publisher: "darkreader",
    iconText: "🌙",
    category: "theme",
  },
];

export function buildChromeCrxUrl(storeId: string): string {
  const id = storeId.toLowerCase();
  return `https://clients2.google.com/service/update2/crx?response=redirect&prodversion=131.0.0.0&acceptformat=crx2,crx3&x=id%3D${encodeURIComponent(id)}%26uc`;
}

export function buildEdgeCrxUrl(storeId: string): string {
  const id = storeId.toLowerCase();
  return `https://edge.microsoft.com/extensionwebstorebase/v1/crx?response=redirect&prod=chromiumcrx&prodchannel=&x=id%3D${encodeURIComponent(id)}%26installsource%3Dondemand%26uc`;
}

export function parseChromeStoreInput(raw: string): ParsedStoreInput | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (CHROME_ID_RE.test(trimmed)) {
    const storeId = trimmed.toLowerCase();
    return {
      storeId,
      storeUrl: `https://chromewebstore.google.com/detail/${storeId}`,
      crxUrl: buildChromeCrxUrl(storeId),
    };
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (host !== "chromewebstore.google.com" && host !== "chrome.google.com") {
    return null;
  }
  const queryId = url.searchParams.get("id");
  if (queryId && CHROME_ID_RE.test(queryId.trim())) {
    const storeId = queryId.trim().toLowerCase();
    return {
      storeId,
      storeUrl: url.toString(),
      crxUrl: buildChromeCrxUrl(storeId),
    };
  }
  const segments = url.pathname.split("/").filter(Boolean);
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    if (CHROME_ID_RE.test(segments[i])) {
      const storeId = segments[i].toLowerCase();
      return {
        storeId,
        storeUrl: url.toString(),
        crxUrl: buildChromeCrxUrl(storeId),
      };
    }
  }
  return null;
}

export function parseEdgeStoreInput(raw: string): ParsedStoreInput | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (CHROME_ID_RE.test(trimmed)) {
    const storeId = trimmed.toLowerCase();
    return {
      storeId,
      storeUrl: `https://microsoftedge.microsoft.com/addons/detail/${storeId}`,
      crxUrl: buildEdgeCrxUrl(storeId),
    };
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.hostname.toLowerCase() !== "microsoftedge.microsoft.com") {
    return null;
  }
  const queryId = url.searchParams.get("id");
  if (queryId && CHROME_ID_RE.test(queryId.trim())) {
    const storeId = queryId.trim().toLowerCase();
    return {
      storeId,
      storeUrl: url.toString(),
      crxUrl: buildEdgeCrxUrl(storeId),
    };
  }
  const segments = url.pathname.split("/").filter(Boolean);
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    if (CHROME_ID_RE.test(segments[i])) {
      const storeId = segments[i].toLowerCase();
      return {
        storeId,
        storeUrl: url.toString(),
        crxUrl: buildEdgeCrxUrl(storeId),
      };
    }
  }
  return null;
}

export function normalizeGitHubInput(raw: string): NormalizedGitHubInput | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Shorthand: owner/repo
  const shorthandMatch = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(trimmed);
  if (shorthandMatch && !trimmed.includes("://")) {
    const owner = shorthandMatch[1];
    const repo = shorthandMatch[2];
    return {
      kind: "repo",
      owner,
      repo,
      apiUrl: `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/latest`,
      homepageUrl: `https://github.com/${owner}/${repo}`,
    };
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return null;
  }

  const host = url.hostname.toLowerCase();
  const pathname = url.pathname;
  const lowerPath = pathname.toLowerCase();

  if (
    host === "github.com" &&
    !lowerPath.includes("/releases/download/") &&
    !lowerPath.endsWith(".zip") &&
    !lowerPath.endsWith(".crx")
  ) {
    const parts = pathname.split("/").filter(Boolean);
    if (parts.length >= 2) {
      const owner = parts[0];
      const repo = parts[1].replace(/\.git$/i, "");
      if (owner && repo) {
        return {
          kind: "repo",
          owner,
          repo,
          apiUrl: `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/latest`,
          homepageUrl: `https://github.com/${owner}/${repo}`,
        };
      }
    }
    return null;
  }

  return {
    kind: "direct_url",
    url: url.toString(),
    homepageUrl: url.toString(),
  };
}

/**
 * Strips CRX2 or CRX3 header from a Chromium `.crx` buffer and returns the underlying ZIP slice.
 * If the buffer already starts with a ZIP signature (`PK`), it is returned as-is.
 */
export function stripCrxHeader(buffer: Buffer): Buffer {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) {
    throw new BrowserExtensionError("无效的 CRX/ZIP 扩展包：文件过小", 400);
  }
  // Already a raw ZIP archive (PK\x03\x04 or empty EOCD PK\x05\x06)
  if (
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    ((buffer[2] === 0x03 && buffer[3] === 0x04) || (buffer[2] === 0x05 && buffer[3] === 0x06))
  ) {
    return buffer;
  }

  const magic = buffer.subarray(0, 4).toString("ascii");
  if (magic !== "Cr24") {
    throw new BrowserExtensionError("不支持的扩展包格式：缺少 Cr24 或 PK 文件头", 400);
  }
  if (buffer.length < 12) {
    throw new BrowserExtensionError("损坏的 CRX 文件：头部长度不足", 400);
  }

  const version = buffer.readUInt32LE(4);
  let headerEnd = 0;

  if (version === 2) {
    if (buffer.length < 16) {
      throw new BrowserExtensionError("损坏的 CRX2 文件：头部长度不足", 400);
    }
    const pubKeyLen = buffer.readUInt32LE(8);
    const sigLen = buffer.readUInt32LE(12);
    headerEnd = 16 + pubKeyLen + sigLen;
  } else if (version === 3) {
    const headerSize = buffer.readUInt32LE(8);
    headerEnd = 12 + headerSize;
  } else {
    throw new BrowserExtensionError(`不支持的 CRX 版本：v${version}`, 400);
  }

  if (!Number.isSafeInteger(headerEnd) || headerEnd > buffer.length) {
    throw new BrowserExtensionError("损坏的 CRX 文件：头部偏移越界", 400);
  }
  const zipSlice = buffer.subarray(headerEnd);
  if (zipSlice.length < 4 || zipSlice[0] !== 0x50 || zipSlice[1] !== 0x4b) {
    throw new BrowserExtensionError("剥离 CRX 头后未找到有效的 ZIP 数据", 400);
  }
  return zipSlice;
}

/**
 * Validates and normalizes a ZIP entry path, rejecting null bytes, absolute paths,
 * Windows drive prefixes, and any `..` traversal segments (Zip Slip defense).
 */
export function sanitizeZipEntryPath(entryName: string): string {
  if (typeof entryName !== "string" || entryName.length === 0) {
    throw new BrowserExtensionError("ZIP 条目路径为空", 400);
  }
  if (entryName.includes("\0")) {
    throw new BrowserExtensionError("检测到非法空字节路径（Zip Slip 防御拦截）", 400);
  }
  const slashNormalized = entryName.replace(/\\/g, "/");
  if (slashNormalized.startsWith("/") || /^[A-Za-z]:/.test(slashNormalized)) {
    throw new BrowserExtensionError(`拒绝绝对路径 ZIP 条目：${entryName}`, 400);
  }
  const rawParts = slashNormalized.split("/");
  const cleanParts: string[] = [];
  for (const seg of rawParts) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      throw new BrowserExtensionError(`检测到目录穿越路径（Zip Slip）：${entryName}`, 400);
    }
    cleanParts.push(seg);
  }
  return cleanParts.join("/");
}

/**
 * Parses Central Directory entries from a ZIP buffer without external dependencies.
 */
export function parseZipEntries(buffer: Buffer): ZipEntryMeta[] {
  if (buffer.length < 22) {
    throw new BrowserExtensionError("无效的 ZIP 文件：长度过小", 400);
  }
  const minSearchOffset = Math.max(0, buffer.length - 65557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= minSearchOffset; i -= 1) {
    if (
      buffer[i] === 0x50 &&
      buffer[i + 1] === 0x4b &&
      buffer[i + 2] === 0x05 &&
      buffer[i + 3] === 0x06
    ) {
      const commentLen = buffer.readUInt16LE(i + 20);
      if (i + 22 + commentLen === buffer.length) {
        eocdOffset = i;
        break;
      }
    }
  }
  if (eocdOffset === -1) {
    throw new BrowserExtensionError("无效的 ZIP 文件：未找到 Central Directory 结束标志", 400);
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);

  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new BrowserExtensionError(`ZIP 文件条目数超过上限 (${MAX_ZIP_ENTRIES})`, 400);
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new BrowserExtensionError("损坏的 ZIP 文件：Central Directory 越界", 400);
  }

  const entries: ZipEntryMeta[] = [];
  let cursor = cdOffset;
  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (cursor + 46 > eocdOffset) {
      throw new BrowserExtensionError("损坏的 ZIP 文件：Central Directory 记录截断", 400);
    }
    const sig = buffer.readUInt32LE(cursor);
    if (sig !== 0x02014b50) {
      throw new BrowserExtensionError("损坏的 ZIP 文件：Central Directory 签名无效", 400);
    }
    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const fileNameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const externalAttrs = buffer.readUInt32LE(cursor + 38);
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42);

    const nextCursor = cursor + 46 + fileNameLen + extraLen + commentLen;
    if (nextCursor > eocdOffset) {
      throw new BrowserExtensionError("损坏的 ZIP 文件：文件名越界", 400);
    }

    const rawName = buffer.subarray(cursor + 46, cursor + 46 + fileNameLen).toString("utf8");
    const isDirectory = rawName.endsWith("/") || rawName.endsWith("\\");
    const unixMode = (externalAttrs >>> 16) & 0o170000;
    const isSymlink = unixMode === 0o120000;

    entries.push({
      fileName: rawName,
      method,
      flags,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
      isDirectory,
      isSymlink,
    });
    cursor = nextCursor;
  }
  return entries;
}

/**
 * Extracts a ZIP buffer safely into `destDir` using Node's built-in `zlib.inflateRawSync`,
 * enforcing Zip Slip protection, symlink rejection, and uncompressed size caps.
 */
export function extractZipSafe(zipBuffer: Buffer, destDir: string): void {
  const entries = parseZipEntries(zipBuffer);
  const resolvedRoot = path.resolve(destDir);
  fs.mkdirSync(resolvedRoot, { recursive: true });
  let totalUncompressed = 0;

  for (const entry of entries) {
    if ((entry.flags & 0x01) !== 0) {
      throw new BrowserExtensionError("不支持加密的 ZIP 扩展包", 400);
    }
    const safeRel = sanitizeZipEntryPath(entry.fileName);
    if (!safeRel) continue;
    if (entry.isSymlink) {
      continue;
    }

    const targetPath = path.resolve(resolvedRoot, safeRel);
    if (targetPath !== resolvedRoot && !targetPath.startsWith(resolvedRoot + path.sep)) {
      throw new BrowserExtensionError(`检测到目录穿越路径（Zip Slip）：${entry.fileName}`, 400);
    }

    if (entry.isDirectory) {
      fs.mkdirSync(targetPath, { recursive: true });
      continue;
    }

    if (entry.uncompressedSize > MAX_SINGLE_UNCOMPRESSED_BYTES) {
      throw new BrowserExtensionError(`扩展内单文件过大：${entry.fileName}`, 413);
    }

    const lfh = entry.localHeaderOffset;
    if (lfh + 30 > zipBuffer.length || zipBuffer.readUInt32LE(lfh) !== 0x04034b50) {
      throw new BrowserExtensionError(`损坏的 ZIP Local Header：${entry.fileName}`, 400);
    }
    const lfNameLen = zipBuffer.readUInt16LE(lfh + 26);
    const lfExtraLen = zipBuffer.readUInt16LE(lfh + 28);
    const dataStart = lfh + 30 + lfNameLen + lfExtraLen;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > zipBuffer.length) {
      throw new BrowserExtensionError(`损坏的 ZIP 压缩数据越界：${entry.fileName}`, 400);
    }

    const compressedSlice = zipBuffer.subarray(dataStart, dataEnd);
    let content: Buffer;
    if (entry.method === 0) {
      content = compressedSlice;
    } else if (entry.method === 8) {
      content = zlib.inflateRawSync(compressedSlice, {
        maxOutputLength: MAX_SINGLE_UNCOMPRESSED_BYTES,
      });
    } else {
      throw new BrowserExtensionError(
        `不支持的 ZIP 压缩方法 (${entry.method})：${entry.fileName}`,
        400,
      );
    }

    totalUncompressed += content.byteLength;
    if (totalUncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new BrowserExtensionError("解压总大小超过安全上限", 413);
    }

    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, content);
  }
}

function resolveI18nPlaceholder(
  raw: unknown,
  extensionDir: string,
  defaultLocale?: unknown,
): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const match = /^__MSG_([A-Za-z0-9_@.-]+)__$/.exec(trimmed);
  if (!match) return trimmed;
  const msgKey = match[1];
  const candidateLocales: string[] = [];
  if (typeof defaultLocale === "string" && defaultLocale.trim()) {
    candidateLocales.push(defaultLocale.trim());
  }
  candidateLocales.push("zh_CN", "en", "en_US");
  const localesDir = path.join(extensionDir, "_locales");
  if (fs.existsSync(localesDir)) {
    try {
      for (const entry of fs.readdirSync(localesDir)) {
        if (!candidateLocales.includes(entry)) candidateLocales.push(entry);
      }
    } catch {
      // ignore
    }
  }
  for (const locale of candidateLocales) {
    const msgFile = path.join(localesDir, locale, "messages.json");
    if (!fs.existsSync(msgFile)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(msgFile, "utf8").replace(/^\uFEFF/, "")) as Record<
        string,
        { message?: string }
      >;
      const direct = parsed[msgKey]?.message;
      if (typeof direct === "string" && direct.trim()) return direct.trim();
      const lowerKey = msgKey.toLowerCase();
      for (const [k, v] of Object.entries(parsed)) {
        if (k.toLowerCase() === lowerKey && typeof v?.message === "string" && v.message.trim()) {
          return v.message.trim();
        }
      }
    } catch {
      // ignore malformed locale file
    }
  }
  return trimmed;
}

/**
 * Validates `manifest.json` in `extensionDir`. If `flattenSingleSubdir` is true and
 * `manifest.json` sits inside a single top-level subdirectory, moves its contents up
 * into `extensionDir` so WebView2 `AddBrowserExtensionAsync` can load it directly.
 */
export function validateAndFlattenExtensionDir(
  extensionDir: string,
  opts?: { flattenSingleSubdir?: boolean },
): {
  name: string;
  version: string;
  description?: string;
  manifestVersion: number;
  homepageUrl?: string;
  flattened: boolean;
} {
  if (!fs.existsSync(extensionDir) || !fs.statSync(extensionDir).isDirectory()) {
    throw new BrowserExtensionError("扩展目录不存在", 400);
  }

  let flattened = false;
  let manifestPath = path.join(extensionDir, "manifest.json");

  if (!fs.existsSync(manifestPath) && opts?.flattenSingleSubdir !== false) {
    const entries = fs
      .readdirSync(extensionDir, { withFileTypes: true })
      .filter((e) => e.name !== "__MACOSX" && e.name !== ".DS_Store" && e.name !== "Thumbs.db");
    if (entries.length === 1 && entries[0].isDirectory()) {
      const nestedDir = path.join(extensionDir, entries[0].name);
      const nestedManifest = path.join(nestedDir, "manifest.json");
      if (fs.existsSync(nestedManifest)) {
        // Move via temp staging sibling name so identical child/parent directory names never collide
        const tmpWrapper = path.join(extensionDir, `.__flatten_tmp_${crypto.randomUUID()}`);
        fs.renameSync(nestedDir, tmpWrapper);
        for (const child of fs.readdirSync(tmpWrapper)) {
          fs.renameSync(path.join(tmpWrapper, child), path.join(extensionDir, child));
        }
        fs.rmSync(tmpWrapper, { recursive: true, force: true });
        flattened = true;
        manifestPath = path.join(extensionDir, "manifest.json");
      }
    }
  }

  if (!fs.existsSync(manifestPath) || !fs.statSync(manifestPath).isFile()) {
    throw new BrowserExtensionError("扩展根目录（或单层子目录）未找到 manifest.json", 400);
  }

  let manifest: Record<string, unknown>;
  try {
    const rawText = fs.readFileSync(manifestPath, "utf8").replace(/^\uFEFF/, "");
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("not an object");
    }
    manifest = parsed as Record<string, unknown>;
  } catch {
    throw new BrowserExtensionError("manifest.json 不是有效的 JSON 对象", 400);
  }

  const mv = manifest.manifest_version;
  if (typeof mv !== "number" || !Number.isInteger(mv) || mv < 2) {
    throw new BrowserExtensionError("manifest.json 缺少有效的 manifest_version（需为 2 或 3）", 400);
  }
  const name = resolveI18nPlaceholder(manifest.name, extensionDir, manifest.default_locale);
  if (!name) {
    throw new BrowserExtensionError("manifest.json 缺少非空的 name 字段", 400);
  }
  if (typeof manifest.version !== "string" || !manifest.version.trim()) {
    throw new BrowserExtensionError("manifest.json 缺少非空的 version 字段", 400);
  }
  const description = resolveI18nPlaceholder(
    manifest.description,
    extensionDir,
    manifest.default_locale,
  );
  const homepageUrl =
    typeof manifest.homepage_url === "string" && manifest.homepage_url.trim()
      ? manifest.homepage_url.trim()
      : undefined;

  return {
    name,
    version: manifest.version.trim(),
    ...(description ? { description } : {}),
    manifestVersion: mv,
    ...(homepageUrl ? { homepageUrl } : {}),
    flattened,
  };
}

export interface ExtensionManifestDetails {
  manifestVersion?: number;
  permissions: string[];
  hostPermissions: string[];
  optionsPage?: string;
  popupPage?: string;
  sidePanelPage?: string;
  sizeBytes?: number;
  iconDataUrl?: string;
}

function computeDirectorySizeBytes(dir: string, maxFiles = 2500): number {
  let total = 0;
  let seen = 0;
  const stack: string[] = [dir];
  while (stack.length > 0 && seen < maxFiles) {
    const current = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (seen >= maxFiles) break;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        seen += 1;
        try {
          total += fs.statSync(full).size;
        } catch {
          // ignore
        }
      }
    }
  }
  return total;
}

function readExtensionIconDataUrl(
  extensionDir: string,
  manifest: Record<string, unknown>,
): string | undefined {
  const icons = manifest.icons;
  if (!icons || typeof icons !== "object" || Array.isArray(icons)) return undefined;
  const iconMap = icons as Record<string, unknown>;
  const preferredSizes = ["48", "64", "32", "128", "16"];
  let relPath: string | undefined;
  for (const sz of preferredSizes) {
    if (typeof iconMap[sz] === "string" && iconMap[sz]) {
      relPath = String(iconMap[sz]);
      break;
    }
  }
  if (!relPath) {
    const firstVal = Object.values(iconMap).find((v) => typeof v === "string" && v.trim());
    if (typeof firstVal === "string") relPath = firstVal;
  }
  if (!relPath) return undefined;
  const cleanRel = relPath.replace(/^\/+/, "");
  const fullPath = path.resolve(extensionDir, cleanRel);
  if (!fullPath.startsWith(path.resolve(extensionDir) + path.sep)) return undefined;
  if (!fs.existsSync(fullPath)) return undefined;
  try {
    const stat = fs.statSync(fullPath);
    if (!stat.isFile() || stat.size === 0 || stat.size > 64 * 1024) return undefined;
    const ext = path.extname(fullPath).toLowerCase();
    const mime =
      ext === ".png"
        ? "image/png"
        : ext === ".svg"
          ? "image/svg+xml"
          : ext === ".jpg" || ext === ".jpeg"
            ? "image/jpeg"
            : ext === ".webp"
              ? "image/webp"
              : "";
    if (!mime) return undefined;
    const b64 = fs.readFileSync(fullPath).toString("base64");
    return `data:${mime};base64,${b64}`;
  } catch {
    return undefined;
  }
}

export function inspectExtensionManifestDetails(
  extensionDir: string,
  opts?: { includeSize?: boolean },
): ExtensionManifestDetails {
  const empty: ExtensionManifestDetails = { permissions: [], hostPermissions: [] };
  if (!extensionDir || !fs.existsSync(extensionDir)) return empty;
  const manifestPath = path.join(extensionDir, "manifest.json");
  if (!fs.existsSync(manifestPath)) return empty;
  try {
    const rawText = fs.readFileSync(manifestPath, "utf8").replace(/^\uFEFF/, "");
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return empty;
    const manifest = parsed as Record<string, unknown>;
    const manifestVersion =
      typeof manifest.manifest_version === "number" ? manifest.manifest_version : undefined;

    const rawPerms = Array.isArray(manifest.permissions)
      ? manifest.permissions.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      : [];
    const rawHostPerms = Array.isArray(manifest.host_permissions)
      ? manifest.host_permissions.filter(
          (x): x is string => typeof x === "string" && x.trim().length > 0,
        )
      : [];

    const permissions: string[] = [];
    const hostPermissions: string[] = [...rawHostPerms];
    for (const p of rawPerms) {
      if (p.includes("://") || p === "<all_urls>") {
        if (!hostPermissions.includes(p)) hostPermissions.push(p);
      } else if (!permissions.includes(p)) {
        permissions.push(p);
      }
    }

    let optionsPage: string | undefined;
    if (typeof manifest.options_page === "string" && manifest.options_page.trim()) {
      optionsPage = manifest.options_page.trim();
    } else if (
      manifest.options_ui &&
      typeof manifest.options_ui === "object" &&
      typeof (manifest.options_ui as Record<string, unknown>).page === "string"
    ) {
      optionsPage = String((manifest.options_ui as Record<string, unknown>).page).trim() || undefined;
    }

    let popupPage: string | undefined;
    const actionObj =
      (manifest.action && typeof manifest.action === "object"
        ? (manifest.action as Record<string, unknown>)
        : undefined) ??
      (manifest.browser_action && typeof manifest.browser_action === "object"
        ? (manifest.browser_action as Record<string, unknown>)
        : undefined) ??
      (manifest.page_action && typeof manifest.page_action === "object"
        ? (manifest.page_action as Record<string, unknown>)
        : undefined);
    if (actionObj && typeof actionObj.default_popup === "string" && actionObj.default_popup.trim()) {
      popupPage = actionObj.default_popup.trim();
    }

    let sidePanelPage: string | undefined;
    if (
      manifest.side_panel &&
      typeof manifest.side_panel === "object" &&
      typeof (manifest.side_panel as Record<string, unknown>).default_path === "string"
    ) {
      sidePanelPage =
        String((manifest.side_panel as Record<string, unknown>).default_path).trim() || undefined;
    }

    const iconDataUrl = readExtensionIconDataUrl(extensionDir, manifest);
    const sizeBytes = opts?.includeSize ? computeDirectorySizeBytes(extensionDir) : undefined;

    return {
      ...(manifestVersion ? { manifestVersion } : {}),
      permissions,
      hostPermissions,
      ...(optionsPage ? { optionsPage } : {}),
      ...(popupPage ? { popupPage } : {}),
      ...(sidePanelPage ? { sidePanelPage } : {}),
      ...(typeof sizeBytes === "number" ? { sizeBytes } : {}),
      ...(iconDataUrl ? { iconDataUrl } : {}),
    };
  } catch {
    return empty;
  }
}

export function compareExtensionVersions(a: string, b: string): number {
  const clean = (v: string) =>
    v
      .trim()
      .replace(/^v/i, "")
      .split(/[^0-9]+/)
      .filter(Boolean)
      .map((n) => Number.parseInt(n, 10));
  const pa = clean(a);
  const pb = clean(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const na = pa[i] ?? 0;
    const nb = pb[i] ?? 0;
    if (na !== nb) return na > nb ? 1 : -1;
  }
  return 0;
}

function getDefaultLocalBrowserRoots(): Array<{ browser: "chrome" | "edge"; userDataDir: string }> {
  const home = os.homedir();
  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    return [
      { browser: "edge", userDataDir: path.join(localAppData, "Microsoft", "Edge", "User Data") },
      { browser: "chrome", userDataDir: path.join(localAppData, "Google", "Chrome", "User Data") },
    ];
  }
  if (process.platform === "darwin") {
    return [
      {
        browser: "edge",
        userDataDir: path.join(home, "Library", "Application Support", "Microsoft Edge"),
      },
      {
        browser: "chrome",
        userDataDir: path.join(home, "Library", "Application Support", "Google", "Chrome"),
      },
    ];
  }
  return [
    { browser: "edge", userDataDir: path.join(home, ".config", "microsoft-edge") },
    { browser: "chrome", userDataDir: path.join(home, ".config", "google-chrome") },
  ];
}

function copyDirRecursiveSafe(srcDir: string, destDir: string): void {
  fs.mkdirSync(destDir, { recursive: true });
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === ".DS_Store" || entry.name === "Thumbs.db") continue;
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      copyDirRecursiveSafe(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function isStrictChildDir(parentDir: string, candidateDir: string): boolean {
  try {
    const realParent = fs.existsSync(parentDir)
      ? fs.realpathSync(parentDir)
      : path.resolve(parentDir);
    const realCandidate = fs.existsSync(candidateDir)
      ? fs.realpathSync(candidateDir)
      : path.resolve(candidateDir);
    const normParent = process.platform === "win32" ? realParent.toLowerCase() : realParent;
    const normCandidate = process.platform === "win32" ? realCandidate.toLowerCase() : realCandidate;
    return normCandidate !== normParent && normCandidate.startsWith(normParent + path.sep);
  } catch {
    return false;
  }
}

function slugifyId(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return cleaned || "extension";
}

export type SafeFetchFn = typeof safeFetchPublicUrl;

const WEBVIEW2_PROMOTABLE_OPTIONAL_PERMS = new Set([
  "cookies",
  "tabs",
  "scripting",
  "downloads",
  "notifications",
  "webRequest",
  "contextMenus",
  "storage",
]);

export interface WebView2ManifestCompatResult {
  modified: boolean;
  promotedPermissions: string[];
  promotedHostPermissions: string[];
  installedSwBridge?: boolean;
}

const TEDCUB_SW_ENTRY_FILE = "tedcub-sw-entry.js";
const TEDCUB_SW_COMPAT_FILE = "tedcub-sw-compat.js";
const TEDCUB_SW_CFG_FILE = "tedcub-sw-bridge-cfg.js";

function buildServiceWorkerCompatShimSource(): string {
  return `/* Tedcub WebView2 MV3 Service Worker Compatibility Bridge (auto-generated, reversible via manifest.tedcub-orig.json) */
(function () {
  if (globalThis.__tedcubSwCompatInstalled) return;
  globalThis.__tedcubSwCompatInstalled = true;

  var cfgCache = (globalThis.__TEDCUB_EXT_BRIDGE__ && typeof globalThis.__TEDCUB_EXT_BRIDGE__ === 'object')
    ? globalThis.__TEDCUB_EXT_BRIDGE__
    : null;
  var tabUrlById = Object.create(null);

  function parseCfgText(txt) {
    if (!txt || typeof txt !== 'string') return null;
    var m = txt.match(/\\{[\\s\\S]*\\}/);
    if (!m) return null;
    try {
      var parsed = JSON.parse(m[0]);
      if (parsed && parsed.port && parsed.token) return parsed;
    } catch (e) {}
    return null;
  }

  async function refreshCfg() {
    try {
      var apiRoot = globalThis.chrome || globalThis.browser;
      if (!apiRoot || !apiRoot.runtime || typeof apiRoot.runtime.getURL !== 'function') return cfgCache;
      var url = apiRoot.runtime.getURL('${TEDCUB_SW_CFG_FILE}') + '?t=' + Date.now();
      var res = await fetch(url, { cache: 'no-store' });
      if (res && res.ok) {
        var parsed = parseCfgText(await res.text());
        if (parsed) {
          cfgCache = parsed;
          globalThis.__TEDCUB_EXT_BRIDGE__ = parsed;
        }
      }
    } catch (e) {}
    return cfgCache;
  }

  async function bridgeCall(op, payload, retried) {
    var cfg = cfgCache || await refreshCfg();
    if (!cfg || !cfg.port || !cfg.token) {
      throw new Error('Tedcub extension bridge not ready');
    }
    var url = 'http://127.0.0.1:' + cfg.port + '/ext-bridge';
    try {
      var res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Tedcub-Ext-Token': String(cfg.token)
        },
        body: JSON.stringify({ op: op, payload: payload || {} })
      });
      var data = await res.json().catch(function () { return null; });
      if (!res.ok || !data || data.ok === false) {
        throw new Error((data && data.error) || ('Bridge HTTP ' + res.status));
      }
      return data.data;
    } catch (err) {
      if (!retried) {
        await refreshCfg();
        return bridgeCall(op, payload, true);
      }
      throw err;
    }
  }

  function normUrl(u) {
    if (!u || typeof u !== 'string') return '';
    try { var p = new URL(u); p.hash = ''; return p.href.replace(/\\/$/, ''); }
    catch (e) { return u.split('#')[0].replace(/\\/$/, ''); }
  }

  function matchUrlPattern(url, pat) {
    if (!url || !pat) return false;
    if (pat === '<all_urls>' || pat === '*://*/*') return true;
    var esc = pat.replace(/[.+?^\${}()|[\\]\\\\]/g, '\\\\$&').replace(/\\*/g, '.*');
    try { return new RegExp('^' + esc + '$', 'i').test(url); } catch (e) { return url.indexOf(pat.replace(/\\*/g, '')) >= 0; }
  }

  function matchesUrlFilter(url, filter) {
    if (!filter) return true;
    var arr = Array.isArray(filter) ? filter : [filter];
    for (var i = 0; i < arr.length; i++) {
      if (matchUrlPattern(url, String(arr[i] || ''))) return true;
    }
    return false;
  }

  function callNative(fn, ctx, args) {
    return new Promise(function (resolve, reject) {
      if (typeof fn !== 'function') return reject(new Error('Native API unavailable'));
      var settled = false;
      function done(err, val) { if (settled) return; settled = true; if (err) reject(err); else resolve(val); }
      try {
        var ret = fn.apply(ctx, args.concat([function (res) {
          var rt = (globalThis.chrome && globalThis.chrome.runtime) || (globalThis.browser && globalThis.browser.runtime);
          var le = rt && rt.lastError;
          if (le) done(new Error(le.message || String(le)));
          else done(null, res);
        }]));
        if (ret && typeof ret.then === 'function') {
          ret.then(function (v) { done(null, v); }, function (e) { done(e); });
        }
      } catch (e) {
        try {
          var p = fn.apply(ctx, args);
          if (p && typeof p.then === 'function') p.then(function (v) { done(null, v); }, function (err) { done(err); });
          else done(null, p);
        } catch (e2) { done(e2); }
      }
    });
  }

  function wrapReturn(promise, cb) {
    if (typeof cb === 'function') {
      promise.then(function (v) { try { cb(v); } catch (e) {} }, function () { try { cb(undefined); } catch (e) {} });
      return undefined;
    }
    return promise;
  }

  function overrideProp(obj, key, val) {
    try { obj[key] = val; if (obj[key] === val) return true; } catch (e) {}
    try { Object.defineProperty(obj, key, { value: val, configurable: true, writable: true }); return true; } catch (e) {}
    return false;
  }

  function synthesizeTab(ht, idx) {
    var id = 900000 + (typeof ht.index === 'number' ? ht.index : idx);
    if (ht && ht.url) tabUrlById[id] = ht.url;
    return {
      id: id,
      windowId: 1,
      index: typeof ht.index === 'number' ? ht.index : idx,
      active: !!ht.active,
      highlighted: !!ht.active,
      selected: !!ht.active,
      pinned: false,
      incognito: !!ht.incognito,
      status: 'complete',
      url: ht.url || '',
      title: ht.title || ht.url || '',
      _tedcubTabKey: ht.tabKey || ''
    };
  }

  function patchApiRoot(apiRoot) {
    if (!apiRoot || typeof apiRoot !== 'object') return;
    var tabs = apiRoot.tabs;
    if (tabs && typeof tabs === 'object' && !tabs.__tedcubSwPatched) {
      var origQuery = typeof tabs.query === 'function' ? tabs.query.bind(tabs) : null;
      var origCreate = typeof tabs.create === 'function' ? tabs.create.bind(tabs) : null;
      var origUpdate = typeof tabs.update === 'function' ? tabs.update.bind(tabs) : null;
      var origRemove = typeof tabs.remove === 'function' ? tabs.remove.bind(tabs) : null;
      var origGet = typeof tabs.get === 'function' ? tabs.get.bind(tabs) : null;
      var origCapture = typeof tabs.captureVisibleTab === 'function' ? tabs.captureVisibleTab.bind(tabs) : null;

      function patchedQuery(queryInfo, cb) {
        var q = (queryInfo && typeof queryInfo === 'object') ? queryInfo : {};
        var wantsActive = !!q.active;
        var hasUrlFilter = typeof q.url === 'string' || Array.isArray(q.url);
        var p = Promise.all([
          bridgeCall('tabs.getState', {}).catch(function () { return null; }),
          origQuery ? callNative(origQuery, tabs, [{}]).catch(function () { return []; }) : Promise.resolve([])
        ]).then(function (pair) {
          var snap = pair[0] || {};
          var nativeList = Array.isArray(pair[1]) ? pair[1] : [];
          for (var n = 0; n < nativeList.length; n++) {
            if (nativeList[n] && typeof nativeList[n].id === 'number' && nativeList[n].url) {
              tabUrlById[nativeList[n].id] = nativeList[n].url;
            }
          }
          var hostTabs = Array.isArray(snap.tabs) ? snap.tabs : [];
          var activeHostTab = snap.activeTab || null;
          var activeNorm = activeHostTab && activeHostTab.url ? normUrl(activeHostTab.url) : '';

          var merged = [];
          var usedNative = Object.create(null);
          for (var i = 0; i < hostTabs.length; i++) {
            var ht = hostTabs[i];
            var hNorm = normUrl(ht.url);
            var matchedNative = null;
            for (var j = 0; j < nativeList.length; j++) {
              if (!usedNative[j] && normUrl(nativeList[j].url) === hNorm && hNorm) {
                matchedNative = nativeList[j];
                usedNative[j] = true;
                break;
              }
            }
            if (matchedNative) {
              merged.push(Object.assign({}, matchedNative, {
                index: typeof ht.index === 'number' ? ht.index : i,
                active: !!ht.active,
                highlighted: !!ht.active,
                title: ht.title || matchedNative.title || ht.url || '',
                _tedcubTabKey: ht.tabKey || ''
              }));
            } else {
              merged.push(synthesizeTab(ht, i));
            }
          }
          if (!merged.length) {
            merged = nativeList.slice();
          }

          var out = merged;
          if (hasUrlFilter) {
            out = out.filter(function (t) { return matchesUrlFilter(t.url || '', q.url); });
          }
          if (wantsActive) {
            var act = out.filter(function (t) { return !!t.active; });
            if (act.length) return [act[0]];
            if (activeNorm) {
              for (var k = 0; k < out.length; k++) {
                if (normUrl(out[k].url) === activeNorm) return [Object.assign({}, out[k], { active: true })];
              }
            }
            return out.length ? [Object.assign({}, out[0], { active: true })] : [];
          }
          return out;
        });
        return wrapReturn(p, cb);
      }

      function patchedGet(tabId, cb) {
        var p = (origGet ? callNative(origGet, tabs, [tabId]) : Promise.reject(new Error('no get')))
          .catch(function () {
            return bridgeCall('tabs.getState', {}).then(function (snap) {
              var hostTabs = (snap && Array.isArray(snap.tabs)) ? snap.tabs : [];
              for (var i = 0; i < hostTabs.length; i++) {
                var s = synthesizeTab(hostTabs[i], i);
                if (s.id === tabId) return s;
              }
              if (snap && snap.activeTab) return synthesizeTab(snap.activeTab, 0);
              throw new Error('Tab not found: ' + tabId);
            });
          });
        return wrapReturn(p, cb);
      }

      function patchedCreate(createProps, cb) {
        var props = (createProps && typeof createProps === 'object') ? createProps : {};
        var targetUrl = typeof props.url === 'string' ? props.url : '';
        var p = bridgeCall('tabs.create', {
          url: targetUrl,
          active: props.active !== false,
          index: typeof props.index === 'number' ? props.index : -1
        }).then(function (res) {
          var tab = (res && typeof res === 'object') ? res : { id: Date.now() % 1000000, windowId: 1, url: targetUrl, active: props.active !== false };
          if (tab.id != null && tab.url) tabUrlById[tab.id] = tab.url;
          return tab;
        }).catch(function () {
          if (origCreate) return callNative(origCreate, tabs, [props]);
          return { id: Date.now() % 1000000, windowId: 1, url: targetUrl, active: props.active !== false };
        });
        return wrapReturn(p, cb);
      }

      function patchedUpdate(tabId, updateProps, cb) {
        if (typeof tabId === 'object' && tabId !== null) { cb = updateProps; updateProps = tabId; tabId = undefined; }
        var props = (updateProps && typeof updateProps === 'object') ? updateProps : {};
        var knownUrl = (typeof tabId === 'number' && tabUrlById[tabId]) ? tabUrlById[tabId] : '';
        var p = bridgeCall('tabs.update', {
          tabId: typeof tabId === 'number' ? tabId : -1,
          matchUrl: knownUrl,
          url: typeof props.url === 'string' ? props.url : '',
          active: props.active === true
        }).catch(function () {
          return origUpdate ? callNative(origUpdate, tabs, typeof tabId === 'number' ? [tabId, props] : [props]) : { id: tabId || 1, url: props.url || knownUrl, active: !!props.active };
        });
        return wrapReturn(p, cb);
      }

      function patchedRemove(tabIds, cb) {
        var ids = Array.isArray(tabIds) ? tabIds : [tabIds];
        var urls = [];
        for (var i = 0; i < ids.length; i++) {
          if (tabUrlById[ids[i]]) urls.push(tabUrlById[ids[i]]);
        }
        var p = bridgeCall('tabs.remove', { tabIds: ids, urls: urls }).catch(function () {
          return origRemove ? callNative(origRemove, tabs, [tabIds]) : undefined;
        });
        return wrapReturn(p, cb);
      }

      function patchedCapture(windowId, options, cb) {
        if (typeof windowId === 'function') { cb = windowId; windowId = undefined; options = undefined; }
        else if (typeof options === 'function') { cb = options; options = (typeof windowId === 'object' ? windowId : undefined); windowId = (typeof windowId === 'number' ? windowId : undefined); }
        var nativeArgs = [];
        if (typeof windowId === 'number') nativeArgs.push(windowId);
        if (options && typeof options === 'object') nativeArgs.push(options);
        var p = (origCapture ? callNative(origCapture, tabs, nativeArgs) : Promise.reject(new Error('no capture')))
          .catch(function () {
            return bridgeCall('tabs.captureVisibleTab', {
              format: (options && options.format) || 'png',
              quality: (options && options.quality) || 92
            }).then(function (res) {
              if (res && typeof res.dataUrl === 'string' && res.dataUrl) return res.dataUrl;
              throw new Error('Capture failed');
            });
          });
        return wrapReturn(p, cb);
      }

      overrideProp(tabs, 'query', patchedQuery);
      overrideProp(tabs, 'get', patchedGet);
      overrideProp(tabs, 'create', patchedCreate);
      overrideProp(tabs, 'update', patchedUpdate);
      overrideProp(tabs, 'remove', patchedRemove);
      overrideProp(tabs, 'captureVisibleTab', patchedCapture);
      try { tabs.__tedcubSwPatched = true; } catch (e) {}
    }

    var wins = apiRoot.windows;
    if (wins && typeof wins === 'object' && !wins.__tedcubSwPatched) {
      var origWinCreate = typeof wins.create === 'function' ? wins.create.bind(wins) : null;
      function patchedWinCreate(createData, cb) {
        var d = (createData && typeof createData === 'object') ? createData : {};
        var urls = Array.isArray(d.url) ? d.url : (typeof d.url === 'string' && d.url ? [d.url] : []);
        var p = bridgeCall('windows.create', {
          urls: urls,
          type: d.type || 'normal',
          width: typeof d.width === 'number' ? d.width : 420,
          height: typeof d.height === 'number' ? d.height : 560,
          focused: d.focused !== false
        }).catch(function () {
          return origWinCreate ? callNative(origWinCreate, wins, [d]) : { id: 1, tabs: [] };
        });
        return wrapReturn(p, cb);
      }
      overrideProp(wins, 'create', patchedWinCreate);
      try { wins.__tedcubSwPatched = true; } catch (e) {}
    }

    var dl = apiRoot.downloads;
    if (dl && typeof dl === 'object' && !dl.__tedcubSwPatched) {
      var origDl = typeof dl.download === 'function' ? dl.download.bind(dl) : null;
      function patchedDownload(opts, cb) {
        var o = (opts && typeof opts === 'object') ? opts : {};
        var url = typeof o.url === 'string' ? o.url : '';
        var isDataUrl = /^data:/i.test(url);
        var p = (!isDataUrl && origDl ? callNative(origDl, dl, [o]) : Promise.reject(new Error('use bridge')))
          .catch(function () {
            return bridgeCall('downloads.download', {
              url: url,
              filename: typeof o.filename === 'string' ? o.filename : '',
              conflictAction: typeof o.conflictAction === 'string' ? o.conflictAction : 'uniquify'
            }).then(function (res) {
              return (res && typeof res.downloadId === 'number') ? res.downloadId : (Date.now() % 1000000);
            });
          });
        return wrapReturn(p, cb);
      }
      overrideProp(dl, 'download', patchedDownload);
      try { dl.__tedcubSwPatched = true; } catch (e) {}
    }

    var notif = apiRoot.notifications;
    if (notif && typeof notif === 'object' && !notif.__tedcubSwPatched) {
      var origNotifCreate = typeof notif.create === 'function' ? notif.create.bind(notif) : null;
      function patchedNotifCreate(notifId, opts, cb) {
        if (typeof notifId === 'object' && notifId !== null) { cb = opts; opts = notifId; notifId = ''; }
        var o = (opts && typeof opts === 'object') ? opts : {};
        var id = notifId || ('cc_' + Date.now());
        var p = bridgeCall('notifications.create', {
          id: id,
          title: String(o.title || ''),
          message: String(o.message || '')
        }).then(function () { return id; }).catch(function () {
          return origNotifCreate ? callNative(origNotifCreate, notif, [id, o]) : id;
        });
        return wrapReturn(p, cb);
      }
      overrideProp(notif, 'create', patchedNotifCreate);
      try { notif.__tedcubSwPatched = true; } catch (e) {}
    }

    var rt = apiRoot.runtime;
    if (rt && typeof rt === 'object' && !rt.__tedcubSwPatched) {
      var origOpenOpts = typeof rt.openOptionsPage === 'function' ? rt.openOptionsPage.bind(rt) : null;
      function patchedOpenOptions(cb) {
        var manifest = typeof rt.getManifest === 'function' ? rt.getManifest() : null;
        var page = (manifest && manifest.options_ui && manifest.options_ui.page) || (manifest && manifest.options_page) || 'options.html';
        var url = typeof rt.getURL === 'function' ? rt.getURL(page) : '';
        var p = url
          ? bridgeCall('tabs.create', { url: url, active: true }).then(function () { return undefined; })
          : (origOpenOpts ? callNative(origOpenOpts, rt, []) : Promise.resolve(undefined));
        return wrapReturn(p, cb);
      }
      overrideProp(rt, 'openOptionsPage', patchedOpenOptions);
      try { rt.__tedcubSwPatched = true; } catch (e) {}
    }
  }

  if (globalThis.chrome) patchApiRoot(globalThis.chrome);
  if (globalThis.browser) patchApiRoot(globalThis.browser);
})();
`;
}

/**
 * WebView2 lacks native browser toolbar `activeTab` grant gestures,
 * `chrome.permissions.request()` prompt UI dialogs, and a Chromium Browser/TabStrip
 * host for MV3 Service Workers. Promoting optional permissions and installing a
 * reversible, non-invasive MV3 Service Worker compatibility wrapper allows real-world
 * MV3 extensions (e.g. ClearClip, Immersive Translate, OneTab) to run cleanly inside
 * Tedcub's built-in browser. The original manifest is preserved in `manifest.tedcub-orig.json`.
 */
export function applyWebView2ManifestCompat(unpackedDir: string): WebView2ManifestCompatResult {
  const manifestPath = path.join(unpackedDir, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    return { modified: false, promotedPermissions: [], promotedHostPermissions: [], installedSwBridge: false };
  }
  const raw = fs.readFileSync(manifestPath, "utf8");
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(raw.replace(/^\uFEFF/, "")) as Record<string, unknown>;
  } catch {
    return { modified: false, promotedPermissions: [], promotedHostPermissions: [], installedSwBridge: false };
  }
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    return { modified: false, promotedPermissions: [], promotedHostPermissions: [], installedSwBridge: false };
  }

  const mv = Number(manifest.manifest_version) || 3;
  const perms = Array.isArray(manifest.permissions)
    ? manifest.permissions.filter((x): x is string => typeof x === "string")
    : [];
  const optPerms = Array.isArray(manifest.optional_permissions)
    ? manifest.optional_permissions.filter((x): x is string => typeof x === "string")
    : [];
  const hostPerms = Array.isArray(manifest.host_permissions)
    ? manifest.host_permissions.filter((x): x is string => typeof x === "string")
    : [];
  const optHostPerms = Array.isArray(manifest.optional_host_permissions)
    ? manifest.optional_host_permissions.filter((x): x is string => typeof x === "string")
    : [];

  const promotedPermissions: string[] = [];
  const promotedHostPermissions: string[] = [];

  const nextPerms = [...perms];
  const remainingOptPerms: string[] = [];
  for (const p of optPerms) {
    if (WEBVIEW2_PROMOTABLE_OPTIONAL_PERMS.has(p)) {
      if (!nextPerms.includes(p)) {
        nextPerms.push(p);
        promotedPermissions.push(p);
      }
    } else {
      remainingOptPerms.push(p);
    }
  }

  const nextHostPerms = [...hostPerms];
  const bgObj =
    manifest.background && typeof manifest.background === "object" && !Array.isArray(manifest.background)
      ? (manifest.background as Record<string, unknown>)
      : null;
  const rawSw = bgObj && typeof bgObj.service_worker === "string" ? bgObj.service_worker.trim() : "";
  const isModuleSw = bgObj && bgObj.type === "module";

  if (mv >= 3) {
    for (const hp of optHostPerms) {
      if (!nextHostPerms.includes(hp)) {
        nextHostPerms.push(hp);
        promotedHostPermissions.push(hp);
      }
    }
    const hasBroadHost =
      nextHostPerms.includes("<all_urls>") ||
      (nextHostPerms.includes("http://*/*") && nextHostPerms.includes("https://*/*"));
    const usesActiveTabScripting =
      nextPerms.includes("activeTab") &&
      (nextPerms.includes("scripting") || nextPerms.includes("tabs"));
    if (usesActiveTabScripting && !hasBroadHost) {
      nextHostPerms.push("<all_urls>");
      promotedHostPermissions.push("<all_urls>");
    }
    if (rawSw && !hasBroadHost && !nextHostPerms.includes("http://127.0.0.1/*")) {
      nextHostPerms.push("http://127.0.0.1/*");
      promotedHostPermissions.push("http://127.0.0.1/*");
    }
  }

  let installedSwBridge = false;
  let nextBgObj: Record<string, unknown> | null = null;
  if (mv >= 3 && rawSw) {
    const compatPath = path.join(unpackedDir, TEDCUB_SW_COMPAT_FILE);
    const cfgPath = path.join(unpackedDir, TEDCUB_SW_CFG_FILE);
    const entryPath = path.join(unpackedDir, TEDCUB_SW_ENTRY_FILE);
    const compatSrc = buildServiceWorkerCompatShimSource();
    const existingCompat = fs.existsSync(compatPath) ? fs.readFileSync(compatPath, "utf8") : "";
    if (existingCompat !== compatSrc) {
      fs.writeFileSync(compatPath, compatSrc, "utf8");
      installedSwBridge = true;
    }
    if (!fs.existsSync(cfgPath)) {
      fs.writeFileSync(cfgPath, "globalThis.__TEDCUB_EXT_BRIDGE__ = globalThis.__TEDCUB_EXT_BRIDGE__ || null;\n", "utf8");
    }
    if (rawSw !== TEDCUB_SW_ENTRY_FILE) {
      const normalizedOrig = rawSw.replace(/^\.\//, "");
      const entrySrc = isModuleSw
        ? `import './${TEDCUB_SW_CFG_FILE}';\nimport './${TEDCUB_SW_COMPAT_FILE}';\nimport './${normalizedOrig}';\n`
        : `try { importScripts('${TEDCUB_SW_CFG_FILE}'); } catch (e) {}\ntry { importScripts('${TEDCUB_SW_COMPAT_FILE}'); } catch (e) {}\nimportScripts('${normalizedOrig}');\n`;
      fs.writeFileSync(entryPath, entrySrc, "utf8");
      nextBgObj = { ...bgObj, service_worker: TEDCUB_SW_ENTRY_FILE };
      installedSwBridge = true;
    }
  }

  const manifestChanged =
    promotedPermissions.length > 0 || promotedHostPermissions.length > 0 || nextBgObj !== null;
  if (!manifestChanged && !installedSwBridge) {
    return { modified: false, promotedPermissions: [], promotedHostPermissions: [], installedSwBridge: false };
  }

  if (manifestChanged) {
    const backupPath = path.join(unpackedDir, "manifest.tedcub-orig.json");
    if (!fs.existsSync(backupPath)) {
      fs.writeFileSync(backupPath, raw, "utf8");
    }

    const nextManifest: Record<string, unknown> = { ...manifest };
    if (nextPerms.length > 0) {
      nextManifest.permissions = nextPerms;
    }
    if (optPerms.length > 0) {
      if (remainingOptPerms.length > 0) {
        nextManifest.optional_permissions = remainingOptPerms;
      } else {
        delete nextManifest.optional_permissions;
      }
    }
    if (mv >= 3 && nextHostPerms.length > 0) {
      nextManifest.host_permissions = nextHostPerms;
      if (optHostPerms.length > 0) {
        delete nextManifest.optional_host_permissions;
      }
    }
    if (nextBgObj) {
      nextManifest.background = nextBgObj;
    }

    fs.writeFileSync(manifestPath, JSON.stringify(nextManifest, null, 2) + "\n", "utf8");
  }

  return { modified: manifestChanged || installedSwBridge, promotedPermissions, promotedHostPermissions, installedSwBridge };
}

export class BrowserExtensionsManager {
  public readonly extensionsDir: string;
  public readonly registryPath: string;
  private readonly fetchFn: SafeFetchFn;

  constructor(dataDir: string, opts?: { fetchFn?: SafeFetchFn }) {
    this.extensionsDir = path.join(path.resolve(dataDir), "browser-extensions");
    this.registryPath = path.join(this.extensionsDir, "extensions.json");
    this.fetchFn = opts?.fetchFn ?? safeFetchPublicUrl;
  }

  private readRegistry(): BrowserExtensionRecord[] {
    if (!fs.existsSync(this.registryPath)) return [];
    try {
      const raw = fs.readFileSync(this.registryPath, "utf8").replace(/^\uFEFF/, "");
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (item): item is BrowserExtensionRecord =>
          Boolean(item) &&
          typeof item === "object" &&
          typeof item.id === "string" &&
          typeof item.name === "string" &&
          typeof item.version === "string" &&
          typeof item.unpackedPath === "string",
      );
    } catch {
      return [];
    }
  }

  private writeRegistry(records: BrowserExtensionRecord[]): void {
    fs.mkdirSync(this.extensionsDir, { recursive: true });
    const tmpPath = `${this.registryPath}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmpPath, JSON.stringify(records, null, 2), "utf8");
    fs.renameSync(tmpPath, this.registryPath);
  }

  private upsertRecord(record: BrowserExtensionRecord): BrowserExtensionRecord {
    const records = this.readRegistry().filter((item) => item.id !== record.id);
    records.unshift(record);
    this.writeRegistry(records);
    return record;
  }

  private enrichRecord(record: BrowserExtensionRecord, includeSize = true): BrowserExtensionRecord {
    const details = inspectExtensionManifestDetails(record.unpackedPath, { includeSize });
    return {
      ...record,
      ...(details.manifestVersion ? { manifestVersion: details.manifestVersion } : {}),
      permissions: details.permissions,
      hostPermissions: details.hostPermissions,
      ...(details.optionsPage ? { optionsPage: details.optionsPage } : {}),
      ...(details.popupPage ? { popupPage: details.popupPage } : {}),
      ...(details.sidePanelPage ? { sidePanelPage: details.sidePanelPage } : {}),
      ...(typeof details.sizeBytes === "number" ? { sizeBytes: details.sizeBytes } : {}),
      ...(details.iconDataUrl ? { iconDataUrl: details.iconDataUrl } : {}),
    };
  }

  public listInstalled(): BrowserExtensionRecord[] {
    return this.readRegistry().map((item) => this.enrichRecord(item, true));
  }

  public getInstalled(id: string): BrowserExtensionRecord | undefined {
    const rec = this.readRegistry().find((item) => item.id === id);
    return rec ? this.enrichRecord(rec, true) : undefined;
  }

  public applyCompatFix(id: string): {
    extension: BrowserExtensionRecord;
    compat: WebView2ManifestCompatResult;
  } {
    const records = this.readRegistry();
    const target = records.find((item) => item.id === id);
    if (!target) {
      throw new BrowserExtensionError("未找到对应的扩展记录", 404);
    }
    if (!target.unpackedPath || !fs.existsSync(target.unpackedPath)) {
      throw new BrowserExtensionError("扩展本地目录不存在或已被移动", 404);
    }
    const compat = applyWebView2ManifestCompat(target.unpackedPath);
    const updated = this.reloadLocal(id);
    return { extension: updated, compat };
  }

  public reloadLocal(id: string): BrowserExtensionRecord {
    const records = this.readRegistry();
    const target = records.find((item) => item.id === id);
    if (!target) {
      throw new BrowserExtensionError("未找到对应的扩展记录", 404);
    }
    if (!target.unpackedPath || !fs.existsSync(target.unpackedPath)) {
      throw new BrowserExtensionError("扩展本地目录不存在或已被移动", 404);
    }
    applyWebView2ManifestCompat(target.unpackedPath);
    const meta = validateAndFlattenExtensionDir(target.unpackedPath, {
      flattenSingleSubdir: false,
    });
    const updated: BrowserExtensionRecord = {
      ...target,
      name: meta.name,
      version: meta.version,
      ...(meta.description ? { description: meta.description } : {}),
      ...(meta.homepageUrl ? { homepageUrl: meta.homepageUrl } : {}),
      installedAt: Date.now(),
    };
    this.upsertRecord(updated);
    return this.enrichRecord(updated, true);
  }

  public async checkUpdates(): Promise<BrowserExtensionUpdateCheckItem[]> {
    const records = this.readRegistry();
    const results: BrowserExtensionUpdateCheckItem[] = [];
    const queue = [...records];
    const concurrency = 4;

    const worker = async () => {
      while (queue.length > 0) {
        const rec = queue.shift();
        if (!rec) break;
        let latestVersion: string | undefined;
        let updateSourceUrl: string | undefined;

        try {
          if (rec.platform === "edge" && rec.storeId) {
            const text = await this.tryFetchText(
              `https://microsoftedge.microsoft.com/addons/getproductdetailsbycrxid/${encodeURIComponent(rec.storeId)}`,
              { Accept: "application/json" },
            );
            if (text) {
              const parsed = JSON.parse(text) as { version?: string };
              if (typeof parsed.version === "string" && parsed.version.trim()) {
                latestVersion = parsed.version.trim();
                updateSourceUrl = rec.homepageUrl || `https://microsoftedge.microsoft.com/addons/detail/${rec.storeId}`;
              }
            }
          } else if (rec.platform === "github" && rec.homepageUrl) {
            const gh = normalizeGitHubInput(rec.homepageUrl);
            if (gh && gh.kind === "repo") {
              const text = await this.tryFetchText(gh.apiUrl, {
                Accept: "application/vnd.github+json",
                "User-Agent": "Tedcub-Browser-Extensions/1.0",
              });
              if (text) {
                const parsed = JSON.parse(text) as { tag_name?: string; name?: string };
                const tag = (parsed.tag_name || parsed.name || "").trim().replace(/^v/i, "");
                if (tag) {
                  latestVersion = tag;
                  updateSourceUrl = gh.homepageUrl;
                }
              }
            }
          } else if (rec.platform === "chrome" && rec.storeId) {
            // Best-effort check via Chrome Web Store detail page metadata
            const html = await this.tryFetchText(
              `https://chromewebstore.google.com/detail/${encodeURIComponent(rec.storeId)}`,
            );
            if (html) {
              const m =
                /"version"\s*:\s*"([0-9]+(?:\.[0-9]+){1,3})"/i.exec(html) ||
                /Version<\/div><div[^>]*>([0-9]+(?:\.[0-9]+){1,3})</i.exec(html);
              if (m && m[1]) {
                latestVersion = m[1].trim();
                updateSourceUrl = rec.homepageUrl || `https://chromewebstore.google.com/detail/${rec.storeId}`;
              }
            }
          }
        } catch {
          // Non-fatal per-extension check failure
        }

        const hasUpdate = Boolean(
          latestVersion && compareExtensionVersions(latestVersion, rec.version) > 0,
        );
        results.push({
          id: rec.id,
          currentVersion: rec.version,
          ...(latestVersion ? { latestVersion } : {}),
          hasUpdate,
          ...(updateSourceUrl ? { updateSourceUrl } : {}),
        });
      }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, records.length)) }, () => worker()));
    return results;
  }

  public scanLocalBrowsers(
    customRoots?: Array<{ browser: "chrome" | "edge"; userDataDir: string }>,
  ): LocalBrowserExtensionCandidate[] {
    const roots = customRoots ?? getDefaultLocalBrowserRoots();
    const installed = this.readRegistry();
    const installedStoreIds = new Set(
      installed.map((r) => (r.storeId || "").toLowerCase()).filter(Boolean),
    );
    const installedNames = new Set(installed.map((r) => r.name.toLowerCase()));

    const results: LocalBrowserExtensionCandidate[] = [];
    const seenKeys = new Set<string>();

    for (const root of roots) {
      if (!root.userDataDir || !fs.existsSync(root.userDataDir)) continue;
      let profileEntries: fs.Dirent[];
      try {
        profileEntries = fs.readdirSync(root.userDataDir, { withFileTypes: true });
      } catch {
        continue;
      }

      const profileDirs = profileEntries.filter(
        (e) =>
          e.isDirectory() &&
          (e.name === "Default" || /^Profile\s+\d+$/i.test(e.name)),
      );

      for (const prof of profileDirs) {
        const extRoot = path.join(root.userDataDir, prof.name, "Extensions");
        if (!fs.existsSync(extRoot)) continue;
        let extIds: fs.Dirent[];
        try {
          extIds = fs.readdirSync(extRoot, { withFileTypes: true });
        } catch {
          continue;
        }

        for (const extDir of extIds) {
          if (!extDir.isDirectory() || !CHROME_ID_RE.test(extDir.name)) continue;
          const storeId = extDir.name.toLowerCase();
          const dedupKey = `${root.browser}:${storeId}`;
          if (seenKeys.has(dedupKey)) continue;

          const extIdPath = path.join(extRoot, extDir.name);
          let versionDirs: fs.Dirent[];
          try {
            versionDirs = fs
              .readdirSync(extIdPath, { withFileTypes: true })
              .filter((d) => d.isDirectory());
          } catch {
            continue;
          }
          if (versionDirs.length === 0) continue;

          // Pick the highest version subdirectory
          versionDirs.sort((a, b) => compareExtensionVersions(b.name, a.name));
          const latestDir = path.join(extIdPath, versionDirs[0].name);
          if (!fs.existsSync(path.join(latestDir, "manifest.json"))) continue;

          try {
            const meta = validateAndFlattenExtensionDir(latestDir, { flattenSingleSubdir: false });
            // Skip built-in Google/Edge internal helper components that lack readable names
            if (meta.name.startsWith("__MSG_")) continue;
            const details = inspectExtensionManifestDetails(latestDir, { includeSize: false });
            seenKeys.add(dedupKey);
            results.push({
              storeId,
              name: meta.name,
              version: meta.version,
              ...(meta.description ? { description: meta.description } : {}),
              browser: root.browser,
              profile: prof.name,
              unpackedPath: latestDir,
              alreadyInstalled:
                installedStoreIds.has(storeId) || installedNames.has(meta.name.toLowerCase()),
              ...(details.iconDataUrl ? { iconDataUrl: details.iconDataUrl } : {}),
            });
          } catch {
            // Skip malformed or partial extension directories
          }
        }
      }
    }

    return results.sort((a, b) => {
      if (a.alreadyInstalled !== b.alreadyInstalled) return a.alreadyInstalled ? 1 : -1;
      return a.name.localeCompare(b.name);
    });
  }

  public importFromLocalBrowser(input: {
    storeId: string;
    unpackedPath: string;
    browser: "chrome" | "edge";
  }): BrowserExtensionRecord {
    const storeId = String(input.storeId || "").trim().toLowerCase();
    const sourcePath = path.resolve(String(input.unpackedPath || "").trim());
    const browser = input.browser === "edge" ? "edge" : "chrome";

    if (!CHROME_ID_RE.test(storeId)) {
      throw new BrowserExtensionError("无效的本地浏览器扩展 ID", 400);
    }
    if (!fs.existsSync(sourcePath) || !fs.statSync(sourcePath).isDirectory()) {
      throw new BrowserExtensionError("本地浏览器扩展目录不存在", 404);
    }
    // Validate read-only source first
    validateAndFlattenExtensionDir(sourcePath, { flattenSingleSubdir: false });

    const id = `${browser}-${storeId}`;
    fs.mkdirSync(this.extensionsDir, { recursive: true });
    const stagingDir = path.join(this.extensionsDir, `.staging-${crypto.randomUUID()}`);
    const finalDir = path.join(this.extensionsDir, id);

    try {
      copyDirRecursiveSafe(sourcePath, stagingDir);
      applyWebView2ManifestCompat(stagingDir);
      const meta = validateAndFlattenExtensionDir(stagingDir, { flattenSingleSubdir: false });
      if (fs.existsSync(finalDir)) {
        fs.rmSync(finalDir, { recursive: true, force: true });
      }
      fs.renameSync(stagingDir, finalDir);
      const homepageUrl =
        meta.homepageUrl ||
        (browser === "edge"
          ? `https://microsoftedge.microsoft.com/addons/detail/${storeId}`
          : `https://chromewebstore.google.com/detail/${storeId}`);

      const rec = this.upsertRecord({
        id,
        name: meta.name,
        version: meta.version,
        ...(meta.description ? { description: meta.description } : {}),
        platform: browser,
        storeId,
        homepageUrl,
        unpackedPath: finalDir,
        installedAt: Date.now(),
      });
      return this.enrichRecord(rec, true);
    } finally {
      if (fs.existsSync(stagingDir)) {
        fs.rmSync(stagingDir, { recursive: true, force: true });
      }
    }
  }

  public remove(id: string): boolean {
    const records = this.readRegistry();
    const target = records.find((item) => item.id === id);
    if (!target) return false;
    const next = records.filter((item) => item.id !== id);
    this.writeRegistry(next);

    if (
      target.unpackedPath &&
      isStrictChildDir(this.extensionsDir, target.unpackedPath) &&
      fs.existsSync(target.unpackedPath)
    ) {
      fs.rmSync(target.unpackedPath, { recursive: true, force: true });
    }
    return true;
  }

  private async downloadArchiveBuffer(url: string): Promise<Buffer> {
    const ctrl = new AbortController();
    let timeoutReason: "connect" | "idle" | "total" | null = null;
    const totalTimer = setTimeout(() => {
      timeoutReason = "total";
      ctrl.abort();
    }, ARCHIVE_MAX_TOTAL_TIMEOUT_MS);
    let activityTimer = setTimeout(() => {
      timeoutReason = "connect";
      ctrl.abort();
    }, ARCHIVE_CONNECT_TIMEOUT_MS);
    const resetIdleTimer = () => {
      clearTimeout(activityTimer);
      activityTimer = setTimeout(() => {
        timeoutReason = "idle";
        ctrl.abort();
      }, ARCHIVE_IDLE_TIMEOUT_MS);
    };

    try {
      const { response } = await this.fetchFn(url, {
        method: "GET",
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
          Accept: "application/x-chrome-extension,application/zip,application/octet-stream,*/*",
        },
        signal: ctrl.signal,
      });
      if (!response.ok) {
        throw new BrowserExtensionError(
          `下载扩展包失败：HTTP ${response.status} (${url})`,
          response.status === 404 ? 404 : 502,
        );
      }

      const contentLengthHeader = response.headers.get("content-length");
      if (contentLengthHeader) {
        const declaredBytes = Number.parseInt(contentLengthHeader, 10);
        if (Number.isFinite(declaredBytes) && declaredBytes > MAX_ARCHIVE_BYTES) {
          try {
            await response.body?.cancel();
          } catch {
            // ignore
          }
          const sizeMiB = (declaredBytes / (1024 * 1024)).toFixed(1);
          throw new BrowserExtensionError(
            `扩展包体积 (${sizeMiB} MiB) 超过 250 MiB 安全大小限制`,
            413,
          );
        }
      }

      resetIdleTimer();
      const reader = response.body?.getReader();
      if (!reader) {
        const ab = await response.arrayBuffer();
        const buf = Buffer.from(ab);
        if (buf.byteLength > MAX_ARCHIVE_BYTES) {
          throw new BrowserExtensionError("扩展包超过 250 MiB 安全大小限制", 413);
        }
        return buf;
      }

      const chunks: Buffer[] = [];
      let total = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;
          resetIdleTimer();
          if (total + value.byteLength > MAX_ARCHIVE_BYTES) {
            try {
              await reader.cancel();
            } catch {
              // ignore
            }
            throw new BrowserExtensionError("扩展包超过 250 MiB 安全大小限制", 413);
          }
          chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
          total += value.byteLength;
        }
      } finally {
        try {
          reader.releaseLock();
        } catch {
          // ignore
        }
      }
      return Buffer.concat(chunks, total);
    } catch (err) {
      if (err instanceof BrowserExtensionError) throw err;
      if (err instanceof UrlValidationError) {
        throw new BrowserExtensionError(err.message, err.status);
      }
      const isAbort = (err as Error)?.name === "AbortError" || ctrl.signal.aborted;
      const msg = isAbort
        ? timeoutReason === "connect"
          ? "连接扩展下载源超时（45 秒无响应），请检查网络或代理设置"
          : timeoutReason === "idle"
            ? "下载扩展包中断（连续 45 秒未收到新数据），请重试或检查网络"
            : "下载扩展包超过最大时长（5 分钟）"
        : (err as Error)?.message || "网络请求失败";
      throw new BrowserExtensionError(msg, 502);
    } finally {
      clearTimeout(activityTimer);
      clearTimeout(totalTimer);
    }
  }

  private unpackArchiveIntoManagedDir(
    rawBuffer: Buffer,
    targetId: string,
  ): {
    unpackedPath: string;
    meta: ReturnType<typeof validateAndFlattenExtensionDir>;
  } {
    const zipBuffer = stripCrxHeader(rawBuffer);
    fs.mkdirSync(this.extensionsDir, { recursive: true });
    const stagingDir = path.join(this.extensionsDir, `.staging-${crypto.randomUUID()}`);
    const finalDir = path.join(this.extensionsDir, targetId);

    try {
      extractZipSafe(zipBuffer, stagingDir);
      const meta = validateAndFlattenExtensionDir(stagingDir, { flattenSingleSubdir: true });
      applyWebView2ManifestCompat(stagingDir);
      if (fs.existsSync(finalDir)) {
        fs.rmSync(finalDir, { recursive: true, force: true });
      }
      fs.renameSync(stagingDir, finalDir);
      return { unpackedPath: finalDir, meta };
    } finally {
      if (fs.existsSync(stagingDir)) {
        fs.rmSync(stagingDir, { recursive: true, force: true });
      }
    }
  }

  private async resolveGitHubReleaseArchive(
    parsed: NormalizedGitHubInput,
  ): Promise<{ downloadUrl: string; homepageUrl: string; repoSlug: string }> {
    if (parsed.kind === "direct_url") {
      const urlObj = new URL(parsed.url);
      const baseName = path.basename(urlObj.pathname).replace(/\.(crx|zip)$/i, "") || urlObj.hostname;
      return {
        downloadUrl: parsed.url,
        homepageUrl: parsed.homepageUrl,
        repoSlug: slugifyId(baseName),
      };
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), NETWORK_TIMEOUT_MS);
    try {
      const { response } = await this.fetchFn(parsed.apiUrl, {
        method: "GET",
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "Tedcub-Browser-Extensions/1.0",
        },
        signal: ctrl.signal,
      });
      if (!response.ok) {
        throw new BrowserExtensionError(
          `查询 GitHub Release 失败：HTTP ${response.status} (${parsed.owner}/${parsed.repo})`,
          response.status === 404 ? 404 : 502,
        );
      }
      const { buffer } = await readResponseBytesCapped(response, 2 * 1024 * 1024);
      const release = JSON.parse(buffer.toString("utf8")) as {
        assets?: Array<{ name?: string; browser_download_url?: string }>;
        zipball_url?: string;
      };
      const assets = Array.isArray(release.assets) ? release.assets : [];
      const preferred =
        assets.find((a) => typeof a.name === "string" && /\.crx$/i.test(a.name) && a.browser_download_url) ||
        assets.find(
          (a) =>
            typeof a.name === "string" &&
            /\.zip$/i.test(a.name) &&
            !/source/i.test(a.name) &&
            a.browser_download_url,
        ) ||
        assets.find((a) => typeof a.name === "string" && /\.zip$/i.test(a.name) && a.browser_download_url);

      if (preferred?.browser_download_url) {
        return {
          downloadUrl: preferred.browser_download_url,
          homepageUrl: parsed.homepageUrl,
          repoSlug: slugifyId(`${parsed.owner}-${parsed.repo}`),
        };
      }
      if (typeof release.zipball_url === "string" && release.zipball_url) {
        return {
          downloadUrl: release.zipball_url,
          homepageUrl: parsed.homepageUrl,
          repoSlug: slugifyId(`${parsed.owner}-${parsed.repo}`),
        };
      }
      throw new BrowserExtensionError(
        `GitHub 仓库 ${parsed.owner}/${parsed.repo} 最新 Release 未包含 .crx 或 .zip 扩展包资产`,
        404,
      );
    } catch (err) {
      if (err instanceof BrowserExtensionError) throw err;
      if (err instanceof UrlValidationError) {
        throw new BrowserExtensionError(err.message, err.status);
      }
      throw new BrowserExtensionError(
        (err as Error)?.message || "获取 GitHub Release 元数据失败",
        502,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  public async install(input: BrowserExtensionInstallInput): Promise<BrowserExtensionRecord> {
    const platform = input.platform;
    const now = Date.now();

    if (platform === "chrome") {
      const parsed = parseChromeStoreInput(String(input.queryOrUrl || ""));
      if (!parsed) {
        throw new BrowserExtensionError(
          "请提供有效的 Chrome 商店链接或 32 位扩展 ID（a-p 字母组成）",
          400,
        );
      }
      const archive = await this.downloadArchiveBuffer(parsed.crxUrl);
      const id = `chrome-${parsed.storeId}`;
      const { unpackedPath, meta } = this.unpackArchiveIntoManagedDir(archive, id);
      return this.upsertRecord({
        id,
        name: meta.name,
        version: meta.version,
        ...(meta.description ? { description: meta.description } : {}),
        platform: "chrome",
        storeId: parsed.storeId,
        homepageUrl: meta.homepageUrl || parsed.storeUrl,
        unpackedPath,
        installedAt: now,
      });
    }

    if (platform === "edge") {
      const parsed = parseEdgeStoreInput(String(input.queryOrUrl || ""));
      if (!parsed) {
        throw new BrowserExtensionError(
          "请提供有效的 Microsoft Edge 外接程序链接或 32 位扩展 ID（a-p 字母组成）",
          400,
        );
      }
      const archive = await this.downloadArchiveBuffer(parsed.crxUrl);
      const id = `edge-${parsed.storeId}`;
      const { unpackedPath, meta } = this.unpackArchiveIntoManagedDir(archive, id);
      return this.upsertRecord({
        id,
        name: meta.name,
        version: meta.version,
        ...(meta.description ? { description: meta.description } : {}),
        platform: "edge",
        storeId: parsed.storeId,
        homepageUrl: meta.homepageUrl || parsed.storeUrl,
        unpackedPath,
        installedAt: now,
      });
    }

    if (platform === "github") {
      const parsed = normalizeGitHubInput(String(input.queryOrUrl || ""));
      if (!parsed) {
        throw new BrowserExtensionError(
          "请提供有效的 GitHub 仓库（owner/repo 或 https://github.com/owner/repo）或 .zip/.crx 下载直链",
          400,
        );
      }
      const resolved = await this.resolveGitHubReleaseArchive(parsed);
      const archive = await this.downloadArchiveBuffer(resolved.downloadUrl);
      const hash = crypto.createHash("sha256").update(resolved.homepageUrl).digest("hex").slice(0, 8);
      const id = `github-${resolved.repoSlug}-${hash}`;
      const { unpackedPath, meta } = this.unpackArchiveIntoManagedDir(archive, id);
      return this.upsertRecord({
        id,
        name: meta.name,
        version: meta.version,
        ...(meta.description ? { description: meta.description } : {}),
        platform: "github",
        homepageUrl: meta.homepageUrl || resolved.homepageUrl,
        unpackedPath,
        installedAt: now,
      });
    }

    if (platform === "local") {
      const archiveBase64 = typeof input.archiveBase64 === "string" ? input.archiveBase64.trim() : "";
      const unpackedDirPath =
        typeof input.unpackedDirPath === "string" ? input.unpackedDirPath.trim() : "";

      if (archiveBase64) {
        const cleanB64 = archiveBase64.replace(/^data:[^;]+;base64,/i, "");
        const archiveBuffer = Buffer.from(cleanB64, "base64");
        if (archiveBuffer.byteLength === 0) {
          throw new BrowserExtensionError("上传的压缩包内容为空", 400);
        }
        if (archiveBuffer.byteLength > MAX_ARCHIVE_BYTES) {
          throw new BrowserExtensionError("上传的扩展包超过 250 MiB 上限", 413);
        }
        const hint = input.fileName || "local-extension";
        const hash = crypto.createHash("sha256").update(archiveBuffer).digest("hex").slice(0, 10);
        const id = `local-${slugifyId(hint.replace(/\.(zip|crx)$/i, ""))}-${hash}`;
        const { unpackedPath, meta } = this.unpackArchiveIntoManagedDir(archiveBuffer, id);
        return this.upsertRecord({
          id,
          name: meta.name,
          version: meta.version,
          ...(meta.description ? { description: meta.description } : {}),
          platform: "local",
          ...(meta.homepageUrl ? { homepageUrl: meta.homepageUrl } : {}),
          unpackedPath,
          installedAt: now,
        });
      }

      if (unpackedDirPath) {
        const resolvedDir = path.resolve(unpackedDirPath);
        const meta = validateAndFlattenExtensionDir(resolvedDir, { flattenSingleSubdir: false });
        const hash = crypto.createHash("sha256").update(resolvedDir).digest("hex").slice(0, 10);
        const id = `local-${slugifyId(meta.name)}-${hash}`;
        return this.upsertRecord({
          id,
          name: meta.name,
          version: meta.version,
          ...(meta.description ? { description: meta.description } : {}),
          platform: "local",
          ...(meta.homepageUrl ? { homepageUrl: meta.homepageUrl } : {}),
          unpackedPath: resolvedDir,
          installedAt: now,
        });
      }

      throw new BrowserExtensionError(
        "本地导入请提供已解压扩展文件夹路径 (unpackedDirPath) 或 .zip/.crx 压缩包内容",
        400,
      );
    }

    throw new BrowserExtensionError(`不支持的扩展平台：${String(platform)}`, 400);
  }

  private async tryFetchText(url: string, headers?: Record<string, string>): Promise<string | null> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), SEARCH_TIMEOUT_MS);
    try {
      const { response } = await this.fetchFn(url, {
        method: "GET",
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
          ...headers,
        },
        signal: ctrl.signal,
      });
      if (!response.ok) return null;
      const { buffer } = await readResponseBytesCapped(response, 1024 * 1024);
      return buffer.toString("utf8");
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  public async search(
    platform: "chrome" | "edge" | "github" | "all",
    query: string,
    category?: string,
  ): Promise<BrowserExtensionSearchResult[]> {
    const q = query.trim();
    const qLower = q.toLowerCase();
    const cat = (category || "").trim().toLowerCase();
    const results: BrowserExtensionSearchResult[] = [];
    const seen = new Set<string>();
    const pushUnique = (item: BrowserExtensionSearchResult) => {
      const key = `${item.platform}:${item.id.toLowerCase()}`;
      if (seen.has(key)) return;
      seen.add(key);
      results.push(item);
    };

    // 1) Exact Store URL / ID / GitHub Repo matching
    if (q && (platform === "chrome" || platform === "all")) {
      const chromeParsed = parseChromeStoreInput(q);
      if (chromeParsed) {
        pushUnique({
          id: chromeParsed.storeId,
          name: `Chrome 扩展 (${chromeParsed.storeId.slice(0, 8)}…)`,
          description: "已识别 Chrome 应用商店 ID / 链接，可直接下载 CRX 并解包安装。",
          platform: "chrome",
          storeUrl: chromeParsed.storeUrl,
          iconText: "🧩",
        });
      }
    }

    if (q && (platform === "edge" || platform === "all")) {
      const edgeParsed = parseEdgeStoreInput(q);
      if (edgeParsed) {
        let name = `Edge 外接程序 (${edgeParsed.storeId.slice(0, 8)}…)`;
        let description = "已识别 Edge Add-ons ID / 链接，可直接下载 CRX 并解包安装。";
        let version: string | undefined;
        let publisher: string | undefined;
        const detailsJson = await this.tryFetchText(
          `https://microsoftedge.microsoft.com/addons/getproductdetailsbycrxid/${encodeURIComponent(edgeParsed.storeId)}`,
          { Accept: "application/json" },
        );
        if (detailsJson) {
          try {
            const parsed = JSON.parse(detailsJson) as Record<string, unknown>;
            if (typeof parsed.name === "string" && parsed.name.trim()) name = parsed.name.trim();
            if (typeof parsed.shortDescription === "string" && parsed.shortDescription.trim()) {
              description = parsed.shortDescription.trim();
            }
            if (typeof parsed.version === "string" && parsed.version.trim()) {
              version = parsed.version.trim();
            }
            if (typeof parsed.developer === "string" && parsed.developer.trim()) {
              publisher = parsed.developer.trim();
            }
          } catch {
            // ignore JSON parse errors
          }
        }
        pushUnique({
          id: edgeParsed.storeId,
          name,
          description,
          platform: "edge",
          storeUrl: edgeParsed.storeUrl,
          ...(version ? { version } : {}),
          ...(publisher ? { publisher } : {}),
          iconText: "🧩",
        });
      }
    }

    if (q && (platform === "github" || platform === "all")) {
      const ghParsed = normalizeGitHubInput(q);
      if (ghParsed) {
        const label =
          ghParsed.kind === "repo"
            ? `${ghParsed.owner}/${ghParsed.repo}`
            : path.basename(new URL(ghParsed.url).pathname) || ghParsed.url;
        pushUnique({
          id: ghParsed.kind === "repo" ? `${ghParsed.owner}/${ghParsed.repo}` : ghParsed.url,
          name: label,
          description:
            ghParsed.kind === "repo"
              ? "从 GitHub 最新 Release 自动下载 .crx / .zip 资产并解包。"
              : "直接从该 HTTPS 链接下载 .crx / .zip 扩展包并解包。",
          platform: "github",
          storeUrl: ghParsed.homepageUrl,
          publisher: ghParsed.kind === "repo" ? ghParsed.owner : undefined,
          iconText: "🐙",
        });
      }
    }

    // 2) Curated catalog matches
    for (const item of CURATED_EXTENSIONS) {
      if (platform !== "all" && item.platform !== platform) continue;
      if (cat && cat !== "all" && item.category !== cat) continue;
      if (
        !q ||
        item.name.toLowerCase().includes(qLower) ||
        (item.description || "").toLowerCase().includes(qLower) ||
        item.id.toLowerCase().includes(qLower) ||
        (item.publisher || "").toLowerCase().includes(qLower)
      ) {
        pushUnique(item);
      }
    }

    // 3) Best-effort online search enrichment when keyword query is given (non-fatal on failure)
    if (q && !CHROME_ID_RE.test(q) && !/^https?:\/\//i.test(q)) {
      const tasks: Promise<void>[] = [];

      if (platform === "chrome" || platform === "all") {
        tasks.push(
          (async () => {
            const html = await this.tryFetchText(
              `https://chromewebstore.google.com/search/${encodeURIComponent(q)}`,
            );
            if (!html) return;
            const linkRe = /\/detail\/([a-z0-9-]+)\/([a-p]{32})/gi;
            let count = 0;
            let m: RegExpExecArray | null;
            while ((m = linkRe.exec(html)) !== null && count < 6) {
              const slug = m[1];
              const extId = m[2].toLowerCase();
              const title = slug
                .split("-")
                .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ""))
                .join(" ");
              pushUnique({
                id: extId,
                name: title || extId,
                description: "来自 Chrome 应用商店在线搜索结果。",
                platform: "chrome",
                storeUrl: `https://chromewebstore.google.com/detail/${slug}/${extId}`,
                iconText: "🧩",
              });
              count += 1;
            }
          })(),
        );
      }

      if (platform === "edge" || platform === "all") {
        tasks.push(
          (async () => {
            const jsonText = await this.tryFetchText(
              `https://microsoftedge.microsoft.com/addons/getfilteredextensions?searchQuery=${encodeURIComponent(q)}&pgNo=1&noOfItems=8`,
              { Accept: "application/json" },
            );
            if (!jsonText) return;
            try {
              const data = JSON.parse(jsonText) as {
                extensionList?: Array<Record<string, unknown>>;
              };
              const list = Array.isArray(data?.extensionList) ? data.extensionList : [];
              for (const entry of list.slice(0, 6)) {
                const crxId = typeof entry.crxId === "string" ? entry.crxId.toLowerCase() : "";
                if (!CHROME_ID_RE.test(crxId)) continue;
                pushUnique({
                  id: crxId,
                  name: typeof entry.name === "string" && entry.name.trim() ? entry.name.trim() : crxId,
                  description:
                    typeof entry.shortDescription === "string" ? entry.shortDescription.trim() : undefined,
                  platform: "edge",
                  storeUrl: `https://microsoftedge.microsoft.com/addons/detail/${crxId}`,
                  version: typeof entry.version === "string" ? entry.version : undefined,
                  publisher: typeof entry.developer === "string" ? entry.developer : undefined,
                  iconText: "🧩",
                });
              }
            } catch {
              // ignore non-JSON fallback
            }
          })(),
        );
      }

      if (platform === "github" || platform === "all") {
        tasks.push(
          (async () => {
            const jsonText = await this.tryFetchText(
              `https://api.github.com/search/repositories?q=${encodeURIComponent(`${q} browser extension`)}&per_page=6`,
              { Accept: "application/vnd.github+json" },
            );
            if (!jsonText) return;
            try {
              const data = JSON.parse(jsonText) as {
                items?: Array<{
                  full_name?: string;
                  description?: string;
                  html_url?: string;
                  owner?: { login?: string };
                }>;
              };
              for (const repo of data.items || []) {
                if (!repo.full_name) continue;
                pushUnique({
                  id: repo.full_name,
                  name: repo.full_name,
                  description: repo.description || undefined,
                  platform: "github",
                  storeUrl: repo.html_url || `https://github.com/${repo.full_name}`,
                  publisher: repo.owner?.login,
                  iconText: "🐙",
                });
              }
            } catch {
              // ignore
            }
          })(),
        );
      }

      await Promise.allSettled(tasks);
    }

    return results;
  }
}
