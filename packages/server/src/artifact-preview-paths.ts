/**
 * Pure upload / artifact-preview path & MIME helpers, split out of server index.ts (P6 结构治理).
 * No kernel / engine / fs access here: everything is deterministic and unit-testable.
 */
import path from "node:path";

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const TEXT_MIME_PREFIXES = ["text/", "application/json", "application/xml", "application/javascript", "application/typescript"];
export const TEXT_EXTS = new Set([
  ".txt", ".md", ".markdown", ".json", ".yaml", ".yml", ".toml", ".csv",
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py", ".go", ".rs",
  ".html", ".css", ".sql", ".sh", ".xml", ".log", ".ini", ".env", ".sculta",
]);

export function inferContentType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".pdf": "application/pdf",
    ".json": "application/json; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
    ".csv": "text/csv; charset=utf-8",
  };
  return map[ext] || "application/octet-stream";
}

export const SAFE_INLINE_IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp"]);

export const ARTIFACT_MIME_MAP: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".ogv": "video/ogg",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".xls": "application/vnd.ms-excel",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".obj": "text/plain; charset=utf-8",
  ".stl": "model/stl",
  ".ply": "application/octet-stream",
  ".off": "text/plain; charset=utf-8",
  ".blend": "application/octet-stream",
  ".zip": "application/zip",
  ".tar": "application/x-tar",
  ".tgz": "application/gzip",
  ".gz": "application/gzip",
  ".7z": "application/x-7z-compressed",
  ".rar": "application/vnd.rar",
  ".urdf": "application/xml; charset=utf-8",
  ".mjcf": "application/xml; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".markdown": "text/markdown; charset=utf-8",
  ".mdx": "text/markdown; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".jsonl": "application/json; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".tsv": "text/tab-separated-values; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".log": "text/plain; charset=utf-8",
  ".srt": "text/plain; charset=utf-8",
  ".vtt": "text/vtt; charset=utf-8",
  ".ass": "text/plain; charset=utf-8",
  ".ssa": "text/plain; charset=utf-8",
  ".lrc": "text/plain; charset=utf-8",
  ".sub": "text/plain; charset=utf-8",
  ".sculta": "text/plain; charset=utf-8",
};

export const PREVIEW_CODE_EXTS = new Set([
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py", ".rb", ".swift", ".go", ".rs",
  ".java", ".kt", ".c", ".cpp", ".h", ".hpp", ".cs", ".php", ".sh", ".zsh", ".bash", ".sql", ".css",
  ".scss", ".less", ".xml", ".plist", ".yaml", ".yml", ".toml", ".ini", ".conf", ".diff", ".patch",
  ".vue", ".svelte", ".astro", ".sculta",
]);

export const PREVIEW_IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico", ".avif"]);
export const PREVIEW_VIDEO_EXTS = new Set([".mp4", ".mov", ".webm", ".m4v", ".ogv"]);
export const PREVIEW_AUDIO_EXTS = new Set([".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac"]);
export const PREVIEW_SPREADSHEET_EXTS = new Set([".xlsx", ".xls", ".csv", ".tsv"]);
export const PREVIEW_MODEL3D_EXTS = new Set([".glb", ".gltf", ".obj", ".stl", ".ply", ".off", ".blend"]);
export const PREVIEW_ARCHIVE_EXTS = new Set([".zip", ".tar", ".tgz", ".gz", ".7z", ".rar"]);
export const PREVIEW_ROBOTICS_EXTS = new Set([".urdf", ".mjcf"]);

export function isUnderDir(target: string, dir: string): boolean {
  const rel = path.relative(path.resolve(dir), path.resolve(target));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export const MACOS_PACKAGE_EXTS = new Set([
  ".app",
  ".bundle",
  ".framework",
  ".xcodeproj",
  ".xcworkspace",
  ".playground",
  ".pkg",
  ".mpkg",
  ".prefpane",
  ".qlgenerator",
  ".saver",
  ".plugin",
  ".appex",
  ".kext",
  ".rtfd",
  ".pages",
  ".numbers",
]);

export function isMacOSPackagePath(targetPath: string): boolean {
  if (process.platform !== "darwin") return false;
  return MACOS_PACKAGE_EXTS.has(path.extname(targetPath).toLowerCase());
}

export function decodeFileUriToLocalPath(raw: string): string {
  const withoutScheme = raw.replace(/^file:\/\//i, "");
  let decoded: string;
  try {
    decoded = decodeURIComponent(withoutScheme);
  } catch {
    decoded = withoutScheme;
  }
  // Preserve non-empty remote authority (e.g. file://evil/share/a.txt) as a UNC path
  // so downstream UNC/device security guards reject it with 400 instead of resolving it relatively.
  if (decoded && !decoded.startsWith("/") && !decoded.startsWith("\\")) {
    if (/^localhost(?:[\\/]|$)/i.test(decoded)) {
      decoded = decoded.replace(/^localhost/i, "") || "/";
    } else {
      return `\\\\${decoded.replace(/\//g, "\\")}`;
    }
  }
  // Windows file:///C:/... URIs have a leading slash before the drive letter
  if (process.platform === "win32" && /^\/[a-zA-Z]:[\\/]/.test(decoded)) {
    decoded = decoded.slice(1);
  }
  return decoded;
}

export function classifyPreviewKind(
  ext: string,
  fileName = "",
):
  | "markdown"
  | "html"
  | "image"
  | "svg"
  | "pdf"
  | "video"
  | "audio"
  | "docx"
  | "spreadsheet"
  | "model3d"
  | "archive"
  | "robotics"
  | "json"
  | "code"
  | "text"
  | "unsupported" {
  if (ext === ".md" || ext === ".markdown" || ext === ".mdx") return "markdown";
  if (ext === ".html" || ext === ".htm") return "html";
  if (PREVIEW_IMAGE_EXTS.has(ext)) return "image";
  if (ext === ".svg") return "svg";
  if (ext === ".pdf") return "pdf";
  if (PREVIEW_VIDEO_EXTS.has(ext)) return "video";
  if (PREVIEW_AUDIO_EXTS.has(ext)) return "audio";
  if (ext === ".docx") return "docx";
  if (PREVIEW_SPREADSHEET_EXTS.has(ext)) return "spreadsheet";
  if (PREVIEW_MODEL3D_EXTS.has(ext)) return "model3d";
  if (PREVIEW_ARCHIVE_EXTS.has(ext) || fileName.toLowerCase().endsWith(".tar.gz")) return "archive";
  if (
    PREVIEW_ROBOTICS_EXTS.has(ext) ||
    fileName.toLowerCase().endsWith(".lerobot.json") ||
    fileName.toLowerCase().endsWith(".mjcf.xml") ||
    fileName.toLowerCase().endsWith(".urdf.xml")
  ) {
    return "robotics";
  }
  if (ext === ".json" || ext === ".jsonl") return "json";
  if (PREVIEW_CODE_EXTS.has(ext)) return "code";
  if ([".txt", ".log", ".srt", ".vtt", ".ass", ".ssa", ".lrc", ".sub"].includes(ext)) return "text";
  if (!ext && fileName) {
    const lowerName = fileName.toLowerCase();
    if (lowerName === "readme") return "markdown";
    if (
      ["license", "notice", "copying", "authors", "changelog", "contributing", "security"].includes(
        lowerName,
      )
    ) {
      return "text";
    }
  }
  return "unsupported";
}
