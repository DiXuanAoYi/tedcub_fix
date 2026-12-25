import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { readResponseBytesCapped, safeFetchPublicUrl, UrlValidationError } from "./ssrf-guard.js";

export type BrowserExtensionPlatform = "chrome" | "edge" | "github" | "local";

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

const MAX_ARCHIVE_BYTES = 50 * 1024 * 1024; // 50 MiB
const MAX_SINGLE_UNCOMPRESSED_BYTES = 50 * 1024 * 1024; // 50 MiB
const MAX_TOTAL_UNCOMPRESSED_BYTES = 150 * 1024 * 1024; // 150 MiB
const MAX_ZIP_ENTRIES = 5000;
const NETWORK_TIMEOUT_MS = 20_000;
const SEARCH_TIMEOUT_MS = 5_000;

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
    id: "ddkjiahejlhfcafbddmgiahcphecmpfh",
    name: "uBlock Origin Lite",
    description: "高效低占用的 Manifest V3 广告与追踪器拦截扩展。",
    platform: "chrome",
    storeUrl: "https://chromewebstore.google.com/detail/ublock-origin-lite/ddkjiahejlhfcafbddmgiahcphecmpfh",
    publisher: "Raymond Hill",
    iconText: "🛡️",
  },
  {
    id: "fmkadmapgofadopljbjfkapdkoienihi",
    name: "React Developer Tools",
    description: "检查 React 组件树、Props、State 与性能火焰图。",
    platform: "chrome",
    storeUrl: "https://chromewebstore.google.com/detail/react-developer-tools/fmkadmapgofadopljbjfkapdkoienihi",
    publisher: "Meta",
    iconText: "⚛️",
  },
  {
    id: "lmhkpmbekcpmknklioeibfkpmmfibljd",
    name: "Redux DevTools",
    description: "时间旅行调试 Redux / Zustand 状态变化与 Action 日志。",
    platform: "chrome",
    storeUrl: "https://chromewebstore.google.com/detail/redux-devtools/lmhkpmbekcpmknklioeibfkpmmfibljd",
    publisher: "Redux",
    iconText: "🟣",
  },
  {
    id: "bcjindcccaagfpapjjmafapmmgkkhgoa",
    name: "JSON Formatter",
    description: "自动美化、折叠并高亮浏览 JSON 接口响应。",
    platform: "chrome",
    storeUrl: "https://chromewebstore.google.com/detail/json-formatter/bcjindcccaagfpapjjmafapmmgkkhgoa",
    publisher: "Callum Locke",
    iconText: "{}",
  },
  {
    id: "eimadpbcbfnmbkopoojfekhnkhdbieeh",
    name: "Dark Reader",
    description: "为任意网页实时生成护眼深色主题与对比度调节。",
    platform: "chrome",
    storeUrl: "https://chromewebstore.google.com/detail/dark-reader/eimadpbcbfnmbkopoojfekhnkhdbieeh",
    publisher: "Dark Reader Ltd",
    iconText: "🌙",
  },
  {
    id: "dhdgffkkebhmkfjojejmpbldmpobfkfo",
    name: "Tampermonkey",
    description: "最流行的用户脚本管理器，支持自定义网页增强脚本。",
    platform: "chrome",
    storeUrl: "https://chromewebstore.google.com/detail/tampermonkey/dhdgffkkebhmkfjojejmpbldmpobfkfo",
    publisher: "Jan Biniok",
    iconText: "🐒",
  },
  {
    id: "dbepggeogbaibhgnhhndojpepiihcmeb",
    name: "Vimium",
    description: "全键盘 Vim 快捷键网页导航与链接快速跳转。",
    platform: "chrome",
    storeUrl: "https://chromewebstore.google.com/detail/vimium/dbepggeogbaibhgnhhndojpepiihcmeb",
    publisher: "Phil Crosby",
    iconText: "⌨️",
  },
  {
    id: "odfafepnkmbhccpbejgmiehpchacaeak",
    name: "uBlock Origin (Edge)",
    description: "Microsoft Edge 官方商店版高效内容拦截器。",
    platform: "edge",
    storeUrl: "https://microsoftedge.microsoft.com/addons/detail/ublock-origin/odfafepnkmbhccpbejgmiehpchacaeak",
    publisher: "Raymond Hill",
    iconText: "🛡️",
  },
  {
    id: "iikmkjmpaadaobahmlepeloendndfphd",
    name: "Tampermonkey (Edge)",
    description: "Microsoft Edge 官方商店版用户脚本管理器。",
    platform: "edge",
    storeUrl: "https://microsoftedge.microsoft.com/addons/detail/tampermonkey/iikmkjmpaadaobahmlepeloendndfphd",
    publisher: "Jan Biniok",
    iconText: "🐒",
  },
  {
    id: "ifibfemgeogfhoebkmokieepdoobkbpo",
    name: "Dark Reader (Edge)",
    description: "Microsoft Edge 官方商店版深色主题护眼扩展。",
    platform: "edge",
    storeUrl: "https://microsoftedge.microsoft.com/addons/detail/dark-reader/ifibfemgeogfhoebkmokieepdoobkbpo",
    publisher: "Dark Reader Ltd",
    iconText: "🌙",
  },
  {
    id: "gorhill/uBlock",
    name: "gorhill/uBlock",
    description: "GitHub Releases 开源版 uBlock Origin / Lite 构建包。",
    platform: "github",
    storeUrl: "https://github.com/gorhill/uBlock",
    publisher: "gorhill",
    iconText: "🐙",
  },
  {
    id: "refined-github/refined-github",
    name: "refined-github/refined-github",
    description: "增强 GitHub 界面交互与代码评审体验的开源扩展。",
    platform: "github",
    storeUrl: "https://github.com/refined-github/refined-github",
    publisher: "refined-github",
    iconText: "✨",
  },
  {
    id: "darkreader/darkreader",
    name: "darkreader/darkreader",
    description: "Dark Reader 开源仓库（Releases 含可直接解包的扩展包）。",
    platform: "github",
    storeUrl: "https://github.com/darkreader/darkreader",
    publisher: "darkreader",
    iconText: "🌙",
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

  public listInstalled(): BrowserExtensionRecord[] {
    return this.readRegistry();
  }

  public getInstalled(id: string): BrowserExtensionRecord | undefined {
    return this.readRegistry().find((item) => item.id === id);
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
    const timer = setTimeout(() => ctrl.abort(), NETWORK_TIMEOUT_MS);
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
      const { buffer, truncated } = await readResponseBytesCapped(response, MAX_ARCHIVE_BYTES);
      if (truncated) {
        throw new BrowserExtensionError("扩展包超过 50 MiB 安全大小限制", 413);
      }
      return buffer;
    } catch (err) {
      if (err instanceof BrowserExtensionError) throw err;
      if (err instanceof UrlValidationError) {
        throw new BrowserExtensionError(err.message, err.status);
      }
      const msg = (err as Error)?.name === "AbortError"
        ? "下载扩展包超时（20 秒）"
        : (err as Error)?.message || "网络请求失败";
      throw new BrowserExtensionError(msg, 502);
    } finally {
      clearTimeout(timer);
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
          throw new BrowserExtensionError("上传的扩展包超过 50 MiB 上限", 413);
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
  ): Promise<BrowserExtensionSearchResult[]> {
    const q = query.trim();
    const qLower = q.toLowerCase();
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
