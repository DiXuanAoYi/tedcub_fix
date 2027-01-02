import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { promisify } from "node:util";
import type { Context, Hono } from "hono";
import type { SopKernel } from "@chat-sop/sop-kernel";
import type { ChatSopEngine } from "@chat-sop/harness-pi";
import type { BlenderStudioPluginManager } from "../blender-studio-plugin.js";
import {
  extractZipEntryBuffer,
  extractZipToDirectory,
  listArchiveEntries,
} from "../archive-preview.js";
import { isSensitiveSecretPath, isUncOrDevicePath } from "../lan-access.js";
import { computeAudioPeaks, extractVideoFrameThumb } from "../audio-peaks.js";
import {
  ARTIFACT_MIME_MAP,
  classifyPreviewKind,
  decodeFileUriToLocalPath,
  inferContentType,
  isMacOSPackagePath,
  isUnderDir,
  MAX_UPLOAD_BYTES,
  PREVIEW_AUDIO_EXTS,
  PREVIEW_IMAGE_EXTS,
  PREVIEW_VIDEO_EXTS,
  SAFE_INLINE_IMAGE_EXTS,
  TEXT_EXTS,
  TEXT_MIME_PREFIXES,
} from "../artifact-preview-paths.js";
import type { computeLineDiff } from "../diagnostics-export.js";

export interface ArtifactRouteDeps {
  kernel: SopKernel;
  engine: ChatSopEngine;
  prototypeRoot: string;
  defaultDataDir: string;
  computeLineDiff: typeof computeLineDiff;
  blenderStudioPlugin?: BlenderStudioPluginManager;
  isLocalDesktopRequest?: (c: Context) => boolean;
  isUploadInActiveTurn?: (storageName: string) => boolean;
}

/**
 * Uploads（/api/uploads*）与安全产物预览（/api/artifacts/*：meta / raw / reveal / diff）。
 * 逻辑与原 index.ts 内联实现逐字一致，仅把运行时路径与依赖改为 deps 注入。
 */
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface RoomDeliverableItem {
  id: string;
  kind: "asset" | "screenshot" | "code" | "document" | "other";
  name: string;
  path: string;
  exists: boolean;
  sizeBytes?: number;
  note?: string;
}

export function buildDeliverablesHtmlReport(input: {
  roomName: string;
  goal?: string;
  exportedAt: string;
  deliverables: RoomDeliverableItem[];
  keyFindings: Array<{ role: string; createdAt: string; text: string }>;
}): string {
  const rows = input.deliverables
    .map(
      (d) =>
        `<tr><td><code>${escapeHtml(d.kind)}</code></td><td><strong>${escapeHtml(d.name)}</strong></td><td><code>${escapeHtml(d.path)}</code></td><td>${d.exists ? (typeof d.sizeBytes === "number" ? `${Math.max(1, Math.round(d.sizeBytes / 1024))} KB` : "存在") : "已移动/不存在"}</td></tr>`,
    )
    .join("\n");
  const findings = input.keyFindings
    .map(
      (f) =>
        `<article class="card"><header><strong>${escapeHtml(f.role)}</strong><span>${escapeHtml(f.createdAt)}</span></header><pre>${escapeHtml(f.text)}</pre></article>`,
    )
    .join("\n");
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(input.roomName)} · Tedcub Deliverables</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; max-width: 960px; margin: 32px auto; padding: 0 20px; color: #0f172a; background: #f8fafc; line-height: 1.6; }
  h1 { margin: 0 0 8px; font-size: 24px; }
  .meta { color: #64748b; font-size: 13px; margin-bottom: 24px; }
  table { width: 100%; border-collapse: collapse; background: #fff; border-radius: 10px; overflow: hidden; box-shadow: 0 1px 3px rgba(15,23,42,.08); margin-bottom: 28px; }
  th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid #e2e8f0; font-size: 13px; }
  th { background: #f1f5f9; font-weight: 600; }
  .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 14px 16px; margin-bottom: 14px; }
  .card header { display: flex; justify-content: space-between; font-size: 12px; color: #475569; margin-bottom: 8px; }
  pre { white-space: pre-wrap; word-break: break-word; margin: 0; font-family: inherit; font-size: 13.5px; }
</style>
</head>
<body>
  <h1>${escapeHtml(input.roomName)}</h1>
  <div class="meta">导出时间：${escapeHtml(input.exportedAt)}${input.goal ? ` · 目标：${escapeHtml(input.goal)}` : ""}</div>
  <h2>交付产物清单（${input.deliverables.length}）</h2>
  ${input.deliverables.length ? `<table><thead><tr><th>类型</th><th>名称</th><th>路径</th><th>状态</th></tr></thead><tbody>${rows}</tbody></table>` : `<p class="meta">暂无已登记产物文件。</p>`}
  <h2>关键过程与结论摘录（${input.keyFindings.length}）</h2>
  ${findings || `<p class="meta">暂无对话摘录。</p>`}
</body>
</html>`;
}

export function registerArtifactRoutes(app: Hono, deps: ArtifactRouteDeps): void {
  const {
    kernel,
    engine,
    prototypeRoot,
    defaultDataDir,
    computeLineDiff,
    isLocalDesktopRequest,
    isUploadInActiveTurn,
  } = deps;

  // ==================== Uploads (Images & Files) ====================

  app.post("/api/uploads", async (c) => {
    let body: Record<string, unknown>;
    try {
      const parsed = await c.req.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return c.json({ error: "Invalid JSON object upload payload" }, 400);
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return c.json({ error: "Invalid JSON upload payload" }, 400);
    }
    const name = String(body.name || "attachment").trim();
    const mimeType = String(body.mimeType || "application/octet-stream").trim();
    const base64Data = String(body.base64Data || "").trim();
    if (!base64Data) {
      return c.json({ error: "base64Data is required" }, 400);
    }
    if (base64Data.length > Math.ceil(MAX_UPLOAD_BYTES * 1.45)) {
      return c.json({ error: "单个文件不能超过 10MB" }, 413);
    }

    const cleaned = base64Data.includes(",") ? base64Data.split(",").pop() || "" : base64Data;
    const buffer = Buffer.from(cleaned, "base64");
    if (buffer.length === 0) {
      return c.json({ error: "Empty upload payload" }, 400);
    }
    if (buffer.length > MAX_UPLOAD_BYTES) {
      return c.json({ error: "单个文件不能超过 10MB" }, 413);
    }

    const isImage = mimeType.startsWith("image/") && mimeType !== "image/svg+xml";
    const ext = path.extname(name).toLowerCase();
    const isTextLike =
      !isImage &&
      (TEXT_MIME_PREFIXES.some((p) => mimeType.startsWith(p)) || TEXT_EXTS.has(ext));
    const textExcerpt = isTextLike ? buffer.toString("utf8").slice(0, 4000) : undefined;

    const attachment = kernel.saveUpload({
      name,
      mimeType,
      buffer,
      kind: isImage ? "image" : "file",
      textExcerpt,
    });
    return c.json({ attachment }, 201);
  });

  app.get("/api/uploads/:name", (c) => {
    const storageName = c.req.param("name");
    const fullPath = kernel.resolveUploadPath(storageName);
    if (!fullPath) {
      return c.json({ error: "Attachment not found" }, 404);
    }
    const buf = fs.readFileSync(fullPath);
    const ext = path.extname(fullPath).toLowerCase();
    const safeInline = SAFE_INLINE_IMAGE_EXTS.has(ext);
    c.header("Content-Type", safeInline ? inferContentType(fullPath) : "application/octet-stream");
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Content-Security-Policy", "default-src 'none'; sandbox");
    if (!safeInline) {
      const downloadName = path.basename(fullPath).replace(/["\r\n]/g, "_");
      c.header("Content-Disposition", `attachment; filename="${downloadName}"`);
    }
    c.header("Cache-Control", "public, max-age=31536000, immutable");
    return c.body(buf);
  });

  app.delete("/api/uploads/:name", (c) => {
    const storageName = c.req.param("name");
    const safe = path.basename(storageName || "");
    if (
      !safe ||
      safe !== storageName ||
      safe.includes("..") ||
      safe.includes("/") ||
      safe.includes("\\")
    ) {
      return c.json({ deleted: false, reason: "invalid", error: "Invalid attachment name" }, 400);
    }
    if (isUploadInActiveTurn?.(safe)) {
      return c.json(
        {
          deleted: false,
          reason: "referenced",
          error: "该附件正在使用中，仅移除输入框引用",
        },
        409,
      );
    }
    const result = kernel.deleteUploadIfUnreferenced(safe);
    if (result.status === "invalid") {
      return c.json({ deleted: false, reason: "invalid", error: "Invalid attachment name" }, 400);
    }
    if (result.status === "not_found") {
      return c.json({ deleted: false, reason: "not_found", error: "Attachment not found" }, 404);
    }
    if (result.status === "referenced") {
      return c.json(
        {
          deleted: false,
          reason: "referenced",
          error: "该附件已被历史消息引用，仅移除输入框引用",
        },
        409,
      );
    }
    return c.json({ deleted: true, storageName: result.storageName });
  });

  // ==================== Safe Artifact Preview ====================

  function resolveSafeArtifactPath(
    rawInput: string,
  ): { ok: true; absPath: string } | { ok: false; error: string; status: 400 | 403 | 404 } {
    let trimmed = rawInput.trim();
    if (!trimmed) {
      return { ok: false, error: "path 不能为空", status: 400 };
    }
    // Reject UNC / Win32 device paths BEFORE any existsSync/realpathSync probe.
    const rejectUnsafePath = (): { ok: false; error: string; status: 400 } => ({
      ok: false,
      error: "安全策略拒绝 UNC 或设备路径",
      status: 400,
    });
    if (isUncOrDevicePath(trimmed)) {
      return rejectUnsafePath();
    }
    if (/^file:\/\//i.test(trimmed)) {
      trimmed = decodeFileUriToLocalPath(trimmed);
      if (isUncOrDevicePath(trimmed)) {
        return rejectUnsafePath();
      }
    }
    if (!trimmed.startsWith("/api/uploads/")) {
      trimmed = trimmed.replace(/#L\d+(?:-L?\d+)?$/i, "");
    }

    // Support /api/uploads/<storageName> URLs seamlessly
    const uploadMatch = trimmed.match(/\/api\/uploads\/([^/?#]+)$/);
    let candidate = "";
    if (uploadMatch) {
      let decodedName: string;
      try {
        decodedName = decodeURIComponent(uploadMatch[1]);
      } catch {
        return { ok: false, error: "上传附件路径编码无效", status: 400 };
      }
      const resolvedUpload = kernel.resolveUploadPath(decodedName);
      if (!resolvedUpload) {
        return { ok: false, error: "上传附件不存在", status: 404 };
      }
      candidate = resolvedUpload;
    } else if (trimmed === "~" || trimmed.startsWith("~/")) {
      candidate = path.resolve(os.homedir(), trimmed.slice(2));
    } else if (path.isAbsolute(trimmed)) {
      candidate = path.resolve(trimmed);
    } else {
      const bases = [
        kernel.getConfig().sopHubDir,
        prototypeRoot,
        defaultDataDir,
      ].filter((b): b is string => Boolean(b));
      candidate = path.resolve(bases[0] || prototypeRoot, trimmed);
      for (const b of bases) {
        const p = path.resolve(b, trimmed);
        if (fs.existsSync(p)) {
          candidate = p;
          break;
        }
      }
    }

    if (isSensitiveSecretPath(candidate)) {
      return { ok: false, error: "安全策略禁止预览密钥/凭证类敏感文件", status: 403 };
    }

    if (!fs.existsSync(candidate)) {
      return { ok: false, error: `文件不存在：${candidate}`, status: 404 };
    }

    const realPath = fs.realpathSync(candidate);
    if (isSensitiveSecretPath(realPath)) {
      return { ok: false, error: "安全策略禁止预览密钥/凭证类敏感文件", status: 403 };
    }

    const policy = engine.authManager.getPolicy();
    const cfg = kernel.getConfig();
    const allowedRoots = [
      path.join(defaultDataDir, "uploads"),
      path.join(defaultDataDir, "temp-workspaces"),
      kernel.getFallbackWorkspaceDir({ ensure: false }),
      prototypeRoot,
      os.tmpdir(),
      "/tmp",
      "/private/tmp",
      ...(cfg.sopHubDir ? [cfg.sopHubDir] : []),
      ...(cfg.workspaceRootDir ? [cfg.workspaceRootDir] : []),
      ...policy.allowedDirectories,
    ];
    if (typeof kernel.listRooms === "function") {
      for (const room of kernel.listRooms()) {
        if (room.authState?.allowedDirectories) {
          allowedRoots.push(...room.authState.allowedDirectories);
        }
        if (typeof kernel.resolveDefaultWorkDir === "function") {
          const defDir = kernel.resolveDefaultWorkDir(room.id);
          if (defDir) allowedRoots.push(defDir);
        }
      }
    }
    const inAllowedRoot = allowedRoots.some((root) => isUnderDir(realPath, root));
    if (!inAllowedRoot && policy.preset !== "full-auto") {
      return {
        ok: false,
        error: "文件不在可预览目录范围内",
        status: 403,
      };
    }

    return { ok: true, absPath: realPath };
  }

  app.get("/api/artifacts/meta", (c) => {
    const rawPath = c.req.query("path") || "";
    const resolved = resolveSafeArtifactPath(rawPath);
    if (!resolved.ok) {
      return c.json({ error: resolved.error }, resolved.status);
    }
    const absPath = resolved.absPath;
    const stat = fs.statSync(absPath);
    const rawIsDir = stat.isDirectory();
    const isPackage = rawIsDir && isMacOSPackagePath(absPath);
    const isDirectory = rawIsDir && !isPackage;
    const ext = isDirectory ? "" : path.extname(absPath).toLowerCase();
    const previewKind =
      isDirectory || isPackage
        ? "unsupported"
        : classifyPreviewKind(ext, path.basename(absPath));
    const mimeType = isDirectory
      ? "inode/directory"
      : isPackage && ext === ".app"
        ? "application/x-apple-application"
        : isPackage
          ? "application/x-apple-package"
          : ARTIFACT_MIME_MAP[ext] || "application/octet-stream";

    let textContent: string | undefined;
    let truncated = false;
    const MAX_TEXT_PREVIEW_BYTES = 512 * 1024;
    if (
      !isDirectory &&
      !isPackage &&
      ["markdown", "html", "json", "code", "text"].includes(previewKind)
    ) {
      const readBytes = Math.min(stat.size, MAX_TEXT_PREVIEW_BYTES);
      const buf = Buffer.alloc(readBytes);
      let bytesRead = 0;
      if (readBytes > 0) {
        const fd = fs.openSync(absPath, "r");
        try {
          bytesRead = fs.readSync(fd, buf, 0, readBytes, 0);
        } finally {
          fs.closeSync(fd);
        }
      }
      textContent = buf.subarray(0, bytesRead).toString("utf8");
      truncated = stat.size > MAX_TEXT_PREVIEW_BYTES;
    }

    return c.json({
      artifact: {
        name: path.basename(absPath),
        path: absPath,
        dirPath: isDirectory ? absPath : path.dirname(absPath),
        ext,
        isDirectory,
        isPackage,
        size: stat.size,
        mtime: stat.mtime.toISOString(),
        mimeType,
        previewKind,
        textContent,
        truncated,
        rawUrl: `/api/artifacts/raw?path=${encodeURIComponent(absPath)}`,
      },
    });
  });

  app.get("/api/artifacts/raw", async (c) => {
    const rawPath = c.req.query("path") || "";
    const resolved = resolveSafeArtifactPath(rawPath);
    if (!resolved.ok) {
      return c.json({ error: resolved.error }, resolved.status);
    }
    const absPath = resolved.absPath;
    const stat = fs.statSync(absPath);
    if (stat.isDirectory()) {
      return c.json({ error: "Cannot stream a directory" }, 400);
    }
    const ext = path.extname(absPath).toLowerCase();
    const isMedia = PREVIEW_VIDEO_EXTS.has(ext) || PREVIEW_AUDIO_EXTS.has(ext);
    const maxBytes = isMedia ? 512 * 1024 * 1024 : 50 * 1024 * 1024;
    if (stat.size > maxBytes) {
      return c.json({ error: "文件体积超出内置预览上限" }, 413);
    }
    const mime = ARTIFACT_MIME_MAP[ext] || "application/octet-stream";

    // Support HTTP Byte-Range requests so WKWebView / Safari <video> & <audio> players stream and scrub smoothly
    const MAX_RANGE_CHUNK_BYTES = 4 * 1024 * 1024;
    const rangeHeader = c.req.header("range");
    if (rangeHeader && stat.size > 0) {
      const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
      if (match && (match[1] || match[2])) {
        let start: number;
        let requestedEnd: number;
        if (!match[1] && match[2]) {
          // Suffix-byte-range-spec: bytes=-N means last N bytes
          const suffixLen = Number.parseInt(match[2], 10);
          if (!Number.isFinite(suffixLen) || suffixLen <= 0 || stat.size === 0) {
            return new Response(null, {
              status: 416,
              headers: { "Content-Range": `bytes */${stat.size}`, "Accept-Ranges": "bytes" },
            });
          }
          start = Math.max(0, stat.size - suffixLen);
          requestedEnd = stat.size - 1;
        } else {
          start = Number.parseInt(match[1], 10);
          requestedEnd = match[2]
            ? Number.parseInt(match[2], 10)
            : stat.size - 1;
        }
        const end = Math.min(stat.size - 1, requestedEnd, start + MAX_RANGE_CHUNK_BYTES - 1);
        if (
          Number.isNaN(start) ||
          Number.isNaN(end) ||
          start < 0 ||
          start > end ||
          start >= stat.size ||
          (match[2] && match[1] && Number.parseInt(match[2], 10) < start)
        ) {
          return new Response(null, {
            status: 416,
            headers: { "Content-Range": `bytes */${stat.size}`, "Accept-Ranges": "bytes" },
          });
        }
        const chunkLen = end - start + 1;
        const chunk = Buffer.alloc(chunkLen);
        let bytesRead = 0;
        const fh = await fs.promises.open(absPath, "r");
        try {
          const readRes = await fh.read(chunk, 0, chunkLen, start);
          bytesRead = readRes.bytesRead;
        } finally {
          await fh.close();
        }
        const actual = chunk.subarray(0, bytesRead);
        const actualEnd = bytesRead > 0 ? start + bytesRead - 1 : start;
        const sandboxCsp =
          ext === ".html" || ext === ".htm"
            ? "sandbox allow-scripts allow-forms"
            : ext === ".svg"
              ? "sandbox"
              : undefined;
        return new Response(actual, {
          status: 206,
          headers: {
            "Content-Type": mime,
            "Content-Range": `bytes ${start}-${actualEnd}/${stat.size}`,
            "Accept-Ranges": "bytes",
            "Content-Length": String(actual.length),
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store",
            ...(sandboxCsp ? { "Content-Security-Policy": sandboxCsp } : {}),
          },
        });
      }
      if (/^bytes=/i.test(rangeHeader.trim())) {
        return new Response(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${stat.size}`, "Accept-Ranges": "bytes" },
        });
      }
    }

    const sandboxCsp =
      ext === ".html" || ext === ".htm"
        ? "sandbox allow-scripts allow-forms"
        : ext === ".svg"
          ? "sandbox"
          : undefined;
    const stream = fs.createReadStream(absPath);
    const webStream = Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>;
    return new Response(webStream, {
      status: 200,
      headers: {
        "Content-Type": mime,
        "Accept-Ranges": "bytes",
        "Content-Length": String(stat.size),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
        ...(sandboxCsp ? { "Content-Security-Policy": sandboxCsp } : {}),
      },
    });
  });

  app.get("/api/artifacts/audio-peaks", async (c) => {
    const rawPath = c.req.query("path") || "";
    const resolved = resolveSafeArtifactPath(rawPath);
    if (!resolved.ok) {
      return c.json({ error: resolved.error }, resolved.status);
    }
    const absPath = resolved.absPath;
    const stat = fs.statSync(absPath);
    if (stat.isDirectory()) {
      return c.json({ error: "Cannot extract audio peaks from a directory" }, 400);
    }
    const ext = path.extname(absPath).toLowerCase();
    if (!PREVIEW_AUDIO_EXTS.has(ext) && !PREVIEW_VIDEO_EXTS.has(ext)) {
      return c.json({ error: "Unsupported media extension for peaks" }, 400);
    }
    const rawBins = Number.parseInt(c.req.query("bins") || "800", 10);
    const bins = Number.isFinite(rawBins) ? Math.max(64, Math.min(2048, rawBins)) : 800;
    const result = await computeAudioPeaks({
      absPath,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      bins,
    });
    if (!result) {
      return c.json({
        ok: true,
        peaks: null,
        durationSec: null,
        rmsDb: null,
        peakDb: null,
        bins,
        source: "unavailable",
      });
    }
    return c.json({
      ok: true,
      peaks: result.peaks,
      durationSec: result.durationSec,
      rmsDb: result.rmsDb,
      peakDb: result.peakDb,
      bins: result.bins,
      source: result.source,
    });
  });

  app.get("/api/artifacts/video-frame", async (c) => {
    const rawPath = c.req.query("path") || "";
    const resolved = resolveSafeArtifactPath(rawPath);
    if (!resolved.ok) {
      return c.json({ error: resolved.error }, resolved.status);
    }
    const absPath = resolved.absPath;
    const stat = fs.statSync(absPath);
    if (stat.isDirectory()) {
      return c.json({ error: "Cannot extract frame from a directory" }, 400);
    }
    const ext = path.extname(absPath).toLowerCase();
    if (!PREVIEW_VIDEO_EXTS.has(ext)) {
      return c.json({ error: "Unsupported extension for video frame" }, 400);
    }
    const rawTime = Number.parseFloat(c.req.query("t") || "0");
    const timeSec = Number.isFinite(rawTime) && rawTime >= 0 ? rawTime : 0;
    const rawWidth = Number.parseInt(c.req.query("w") || "160", 10);
    const width = Number.isFinite(rawWidth) ? Math.max(80, Math.min(320, rawWidth)) : 160;
    const buf = await extractVideoFrameThumb({
      absPath,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      timeSec,
      width,
    });
    if (!buf) {
      return new Response(null, { status: 204 });
    }
    return new Response(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type": "image/jpeg",
        "Content-Length": String(buf.length),
        "Cache-Control": "private, max-age=300",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });

  const SUBTITLE_EXTS = new Set([".srt", ".vtt"]);

  app.get("/api/artifacts/siblings", (c) => {
    const rawPath = c.req.query("path") || "";
    const resolved = resolveSafeArtifactPath(rawPath);
    if (!resolved.ok) {
      return c.json({ error: resolved.error }, resolved.status);
    }
    const absPath = resolved.absPath;
    const stat = fs.statSync(absPath);
    if (stat.isDirectory()) {
      return c.json({ error: "Expected a file path" }, 400);
    }
    const dirPath = path.dirname(absPath);
    const curExt = path.extname(absPath).toLowerCase();
    const curBase = path.basename(absPath, curExt).toLowerCase();
    const curKind: "image" | "audio" | "video" | "other" =
      PREVIEW_IMAGE_EXTS.has(curExt) || curExt === ".svg"
        ? "image"
        : PREVIEW_AUDIO_EXTS.has(curExt)
          ? "audio"
          : PREVIEW_VIDEO_EXTS.has(curExt)
            ? "video"
            : "other";

    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch {
      return c.json({ ok: true, kind: curKind, siblings: [], subtitles: [] });
    }

    const matchesSameKind = (ext: string) => {
      if (curKind === "image") return PREVIEW_IMAGE_EXTS.has(ext) || ext === ".svg";
      if (curKind === "audio") return PREVIEW_AUDIO_EXTS.has(ext);
      if (curKind === "video") return PREVIEW_VIDEO_EXTS.has(ext);
      return false;
    };

    const stemNorm = (name: string) =>
      name
        .toLowerCase()
        .replace(/[_\-. ]*(?:v\d+|ver\d+|draft\d*|final\d*|rev\d*|copy\d*|bak|new|old)$/i, "")
        .trim();
    const curStem = stemNorm(curBase);

    const siblings: Array<{
      name: string;
      path: string;
      rawUrl: string;
      ext: string;
      size: number;
      mtimeMs: number;
      isCurrent: boolean;
      score: number;
    }> = [];
    const subtitles: Array<{
      name: string;
      path: string;
      rawUrl: string;
      ext: string;
      matched: boolean;
    }> = [];

    for (const entry of entries) {
      if (!entry.isFile() || entry.name.startsWith(".")) continue;
      const fullPath = path.join(dirPath, entry.name);
      if (isSensitiveSecretPath(fullPath)) continue;
      const ext = path.extname(entry.name).toLowerCase();
      const base = path.basename(entry.name, ext).toLowerCase();

      if (curKind === "video" && SUBTITLE_EXTS.has(ext)) {
        const matched =
          base === curBase ||
          base.startsWith(`${curBase}.`) ||
          base.startsWith(`${curBase}_`) ||
          base.startsWith(`${curBase}-`) ||
          (curStem.length >= 2 && stemNorm(base) === curStem);
        subtitles.push({
          name: entry.name,
          path: fullPath,
          rawUrl: `/api/artifacts/raw?path=${encodeURIComponent(fullPath)}`,
          ext,
          matched,
        });
        continue;
      }

      if (!matchesSameKind(ext)) continue;
      let st: fs.Stats;
      try {
        st = fs.statSync(fullPath);
      } catch {
        continue;
      }
      const isCurrent = fullPath.toLowerCase() === absPath.toLowerCase();
      const sameStem = curStem.length >= 2 && stemNorm(base) === curStem;
      const score = isCurrent ? 3 : sameStem ? 2 : 1;
      siblings.push({
        name: entry.name,
        path: fullPath,
        rawUrl: `/api/artifacts/raw?path=${encodeURIComponent(fullPath)}`,
        ext,
        size: st.size,
        mtimeMs: Math.floor(st.mtimeMs),
        isCurrent,
        score,
      });
    }

    siblings.sort((a, b) => {
      if (a.score !== b.score) return b.score - a.score;
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
    });
    subtitles.sort((a, b) => {
      if (a.matched !== b.matched) return a.matched ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
    });

    return c.json({
      ok: true,
      kind: curKind,
      siblings: siblings.slice(0, 60).map(({ score: _score, ...rest }) => rest),
      subtitles: subtitles.slice(0, 30),
    });
  });

  app.post("/api/artifacts/reveal", async (c) => {
    if (isLocalDesktopRequest && !isLocalDesktopRequest(c)) {
      return c.json({ error: "仅允许本机桌面端打开系统文件夹" }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as { path?: string };
    let rawPath = String(body.path || "").trim();
    if (!rawPath) return c.json({ error: "path is required" }, 400);

    if (isUncOrDevicePath(rawPath)) {
      return c.json({ error: "安全策略拒绝 UNC 或设备路径" }, 400);
    }
    if (/^file:\/\//i.test(rawPath)) {
      rawPath = decodeFileUriToLocalPath(rawPath);
      if (isUncOrDevicePath(rawPath)) {
        return c.json({ error: "安全策略拒绝 UNC 或设备路径" }, 400);
      }
    }

    let target = rawPath;
    const uploadMatch = target.match(/\/api\/uploads\/([^/?#]+)$/);
    if (uploadMatch) {
      let decodedName: string;
      try {
        decodedName = decodeURIComponent(uploadMatch[1]);
      } catch {
        return c.json({ error: "上传附件路径编码无效" }, 400);
      }
      const resolvedUpload = kernel.resolveUploadPath(decodedName);
      if (!resolvedUpload) {
        return c.json({ error: `上传附件不存在：${rawPath}` }, 404);
      }
      target = resolvedUpload;
    } else if (target === "~" || target.startsWith("~/")) {
      target = path.resolve(os.homedir(), target.slice(2));
    } else if (path.isAbsolute(target)) {
      target = path.resolve(target);
    } else {
      const bases = [
        kernel.getConfig().sopHubDir,
        prototypeRoot,
        defaultDataDir,
      ].filter((b): b is string => Boolean(b));
      let matched = path.resolve(bases[0] || prototypeRoot, target);
      for (const b of bases) {
        const candidate = path.resolve(b, target);
        if (fs.existsSync(candidate)) {
          matched = candidate;
          break;
        }
      }
      target = matched;
    }

    let revealTarget = target;
    let openedParentFallback = false;
    if (!fs.existsSync(revealTarget)) {
      openedParentFallback = true;
      const rootDir = path.parse(target).root;
      let cursor = path.dirname(target);
      let found = "";
      while (cursor && cursor !== rootDir) {
        if (fs.existsSync(cursor)) {
          found = cursor;
          break;
        }
        const next = path.dirname(cursor);
        if (next === cursor) break;
        cursor = next;
      }
      if (!found) {
        return c.json({ error: `路径不存在：${target}` }, 404);
      }
      revealTarget = found;
    }

    try {
      revealTarget = fs.realpathSync(revealTarget);
    } catch {
      // keep resolved path if realpath fails
    }

    const isDir = fs.statSync(revealTarget).isDirectory();
    const revealAsFolder = isDir && !isMacOSPackagePath(revealTarget);
    const cmd =
      process.platform === "darwin"
        ? { bin: "open", args: revealAsFolder ? [revealTarget] : ["-R", revealTarget] }
        : process.platform === "win32"
          ? { bin: "explorer", args: revealAsFolder ? [revealTarget] : [`/select,${revealTarget}`] }
          : {
              bin: "xdg-open",
              args: [revealAsFolder ? revealTarget : path.dirname(revealTarget)],
            };

    const execError = await new Promise<(Error & { code?: string | number }) | null>((resolve) => {
      execFile(cmd.bin, cmd.args, { windowsHide: false }, (err) => resolve(err || null));
    });
    // Windows explorer.exe frequently exits with code 1 even after successfully opening the folder/selection
    const isBenignWinExplorerExit =
      process.platform === "win32" &&
      execError &&
      execError.code === 1;
    if (execError && !isBenignWinExplorerExit) {
      return c.json({ error: `无法打开文件夹：${execError.message}` }, 500);
    }
    return c.json({ ok: true, revealedPath: revealTarget, openedParentFallback });
  });

  app.get("/api/artifacts/diff", (c) => {
    const MAX_DIFF_BYTES = 2 * 1024 * 1024;
    const targetPath = (c.req.query("path") || "").trim();
    const backupPath = (c.req.query("backupPath") || "").trim();
    if (!targetPath) return c.json({ ok: false, error: "Missing path" }, 400);
    if (isUncOrDevicePath(targetPath) || (backupPath && isUncOrDevicePath(backupPath))) {
      return c.json({ ok: false, error: "安全策略拒绝 UNC 或设备路径" }, 400);
    }
    try {
      const safeTarget = resolveSafeArtifactPath(targetPath);
      if (!safeTarget.ok) {
        // Allow diffing a deleted file ONLY if its resolved path is non-sensitive and inside allowed roots
        if (safeTarget.status !== 404) {
          return c.json({ ok: false, error: safeTarget.error }, safeTarget.status);
        }
        const cand = path.resolve(targetPath);
        if (isSensitiveSecretPath(cand)) {
          return c.json({ ok: false, error: "安全策略禁止查看密钥/凭证类敏感文件 Diff" }, 403);
        }
      }
      const resolvedTarget = safeTarget.ok ? safeTarget.absPath : path.resolve(targetPath);
      let afterText = "";
      if (safeTarget.ok) {
        const st = fs.statSync(resolvedTarget);
        if (st.isFile()) {
          if (st.size > MAX_DIFF_BYTES) {
            return c.json({ ok: false, error: "文件过大，超出 Diff 上限（2MB）" }, 413);
          }
          afterText = fs.readFileSync(resolvedTarget, "utf8");
        }
      }
      let beforeText = "";
      let backupExists = false;
      if (backupPath) {
        const allowedBackupRoot = path.resolve(path.join(defaultDataDir, "rewind-backups"));
        if (fs.existsSync(allowedBackupRoot)) {
          const realBackupRoot = fs.realpathSync(allowedBackupRoot);
          const candidateBackup = path.resolve(backupPath);
          if (fs.existsSync(candidateBackup)) {
            const realBackup = fs.realpathSync(candidateBackup);
            if (
              realBackup.startsWith(realBackupRoot + path.sep) &&
              fs.statSync(realBackup).isFile()
            ) {
              const bStat = fs.statSync(realBackup);
              if (bStat.size > MAX_DIFF_BYTES) {
                return c.json({ ok: false, error: "备份文件过大，超出 Diff 上限（2MB）" }, 413);
              }
              beforeText = fs.readFileSync(realBackup, "utf8");
              backupExists = true;
            }
          }
        }
      }
      const diff = computeLineDiff(beforeText, afterText);
      return c.json({
        ok: true,
        path: resolvedTarget,
        hasBackup: backupExists,
        added: diff.added,
        removed: diff.removed,
        lines: diff.lines,
      });
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "Diff failed" }, 500);
    }
  });

  // ==================== Deliverables Inbox & Offline HTML Bundle Export (SE-3) ====================
  const collectRoomDeliverables = (roomId: string) => {
    const room = kernel.getRoom(roomId);
    if (!room) return null;
    const seen = new Set<string>();
    const deliverables: RoomDeliverableItem[] = [];
    const assets = Array.isArray(room.assets) ? room.assets : [];
    for (let i = 0; i < assets.length; i += 1) {
      const rawPath = String(assets[i]?.location || "").trim();
      if (!rawPath || seen.has(rawPath) || isSensitiveSecretPath(rawPath)) continue;
      seen.add(rawPath);
      const ext = path.extname(rawPath).toLowerCase();
      let exists = false;
      let sizeBytes: number | undefined;
      try {
        const st = fs.statSync(rawPath);
        if (st.isFile()) {
          exists = true;
          sizeBytes = st.size;
        }
      } catch {
        exists = false;
      }
      const kind: RoomDeliverableItem["kind"] = PREVIEW_IMAGE_EXTS.has(ext)
        ? "screenshot"
        : ext === ".md" || ext === ".pdf" || ext === ".docx" || ext === ".html"
          ? "document"
          : TEXT_EXTS.has(ext)
            ? "code"
            : "asset";
      deliverables.push({
        id: `dlv_${i + 1}`,
        kind,
        name: assets[i]?.label || path.basename(rawPath),
        path: rawPath,
        exists,
        ...(sizeBytes !== undefined ? { sizeBytes } : {}),
      });
    }
    const seg = kernel.getSegmentMessages(roomId);
    const messages = Array.isArray(seg?.messages) ? seg.messages : [];
    const keyFindings = messages
      .filter((m) => m.role === "assistant" && typeof m.content === "string" && m.content.trim().length > 0)
      .slice(-12)
      .map((m) => ({
        role: m.personaName || "Assistant",
        createdAt: m.createdAt || "",
        text: m.content.slice(0, 4000),
      }));
    return { room, deliverables, keyFindings };
  };

  app.get("/api/rooms/:id/deliverables", (c) => {
    const collected = collectRoomDeliverables(c.req.param("id"));
    if (!collected) return c.json({ error: "房间不存在" }, 404);
    return c.json({
      roomId: collected.room.id,
      roomName: collected.room.name,
      deliverables: collected.deliverables,
      findingCount: collected.keyFindings.length,
    });
  });

  app.get("/api/rooms/:id/deliverables/export.html", (c) => {
    const collected = collectRoomDeliverables(c.req.param("id"));
    if (!collected) return c.json({ error: "房间不存在" }, 404);
    const html = buildDeliverablesHtmlReport({
      roomName: collected.room.name || collected.room.id,
      goal: collected.room.runState?.goal,
      exportedAt: new Date().toISOString(),
      deliverables: collected.deliverables,
      keyFindings: collected.keyFindings,
    });
    const safeName = (collected.room.name || collected.room.id).replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, "_").slice(0, 48);
    return new Response(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Disposition": `attachment; filename="${encodeURIComponent(safeName || "tedcub")}-deliverables.html"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      },
    });
  });

  // ==================== Archive (.zip / .tar / .7z) Preview & Extract ====================
  app.get("/api/artifacts/archive-list", async (c) => {
    const rawPath = c.req.query("path") || "";
    const resolved = resolveSafeArtifactPath(rawPath);
    if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status);
    try {
      const result = await listArchiveEntries(resolved.absPath);
      return c.json(result);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.get("/api/artifacts/archive-entry", (c) => {
    const rawPath = c.req.query("path") || "";
    const entryName = c.req.query("entry") || "";
    const resolved = resolveSafeArtifactPath(rawPath);
    if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status);
    if (!entryName.trim()) return c.json({ error: "缺少 entry 参数" }, 400);
    try {
      const { buffer, entry } = extractZipEntryBuffer(resolved.absPath, entryName);
      const mime = ARTIFACT_MIME_MAP[entry.ext] || "application/octet-stream";
      return new Response(new Uint8Array(buffer), {
        status: 200,
        headers: {
          "Content-Type": mime,
          "Content-Length": String(buffer.length),
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "no-store",
        },
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post("/api/artifacts/archive-extract-entry", async (c) => {
    if (deps.isLocalDesktopRequest && !deps.isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "仅允许本机桌面端执行解压" }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as { path?: string; entry?: string };
    const resolved = resolveSafeArtifactPath(body.path || "");
    if (!resolved.ok) return c.json({ ok: false, error: resolved.error }, resolved.status);
    if (!body.entry?.trim()) return c.json({ ok: false, error: "缺少 entry 参数" }, 400);
    try {
      const { buffer, entry } = extractZipEntryBuffer(resolved.absPath, body.entry);
      const cacheKey = crypto
        .createHash("sha256")
        .update(`${resolved.absPath}::${entry.name}`)
        .digest("hex")
        .slice(0, 16);
      const outDir = path.join(deps.defaultDataDir, "cache", "archive-preview", cacheKey);
      fs.mkdirSync(outDir, { recursive: true });
      const safeBase = path.basename(entry.name) || "entry.bin";
      const outPath = path.join(outDir, safeBase);
      fs.writeFileSync(outPath, buffer);
      return c.json({ ok: true, extractedPath: outPath });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post("/api/artifacts/archive-extract", async (c) => {
    if (deps.isLocalDesktopRequest && !deps.isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "仅允许本机桌面端执行解压" }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as { path?: string };
    const resolved = resolveSafeArtifactPath(body.path || "");
    if (!resolved.ok) return c.json({ ok: false, error: resolved.error }, resolved.status);
    try {
      const base = path.basename(resolved.absPath, path.extname(resolved.absPath));
      const destDir = path.join(path.dirname(resolved.absPath), `${base}_extracted`);
      const res = extractZipToDirectory(resolved.absPath, destDir);
      return c.json({ ok: true, ...res });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  // ==================== .blend -> Cached .glb Showroom Preview ====================
  const execFileAsync = promisify(execFile);
  const inflightBlendConversions = new Map<string, Promise<string>>();

  app.get("/api/artifacts/blend-glb", async (c) => {
    const rawPath = c.req.query("path") || "";
    const resolved = resolveSafeArtifactPath(rawPath);
    if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status);
    const absPath = resolved.absPath;
    if (path.extname(absPath).toLowerCase() !== ".blend") {
      return c.json({ error: "仅支持 .blend 文件转换预览" }, 400);
    }

    const stat = fs.statSync(absPath);
    const cacheKey = crypto
      .createHash("sha256")
      .update(`${absPath}::${Math.floor(stat.mtimeMs)}::${stat.size}`)
      .digest("hex")
      .slice(0, 24);
    const cacheDir = path.join(deps.defaultDataDir, "cache", "blend-preview");
    const cachedGlbPath = path.join(cacheDir, `${cacheKey}.glb`);

    try {
      if (!fs.existsSync(cachedGlbPath)) {
        let pending = inflightBlendConversions.get(cacheKey);
        if (!pending) {
          pending = (async () => {
            fs.mkdirSync(cacheDir, { recursive: true });
            const status = deps.blenderStudioPlugin
              ? await deps.blenderStudioPlugin.getStatus(false)
              : null;
            const blenderBin = status?.blenderPath || "blender";
            const tmpOut = `${cachedGlbPath}.tmp.${Date.now()}.glb`;
            const pyExpr = [
              "import bpy",
              `bpy.ops.export_scene.gltf(filepath=${JSON.stringify(tmpOut)}, export_format='GLB', export_apply=True, use_visible=True)`,
            ].join("; ");
            try {
              await execFileAsync(
                blenderBin,
                ["--background", absPath, "--python-expr", pyExpr],
                { timeout: 120_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
              );
            } catch (runErr) {
              if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
              const msg = runErr instanceof Error ? runErr.message : String(runErr);
              if (/ENOENT|not found|不是内部或外部命令/i.test(msg)) {
                throw new Error(
                  "未检测到本机 Blender，无法转换 .blend 文件；请在「设置 → 插件与能力中心 → Blender AI Studio」配置 Blender 路径后再试。",
                );
              }
              throw new Error(`Blender 转换 .blend 失败：${msg.slice(0, 260)}`);
            }
            if (!fs.existsSync(tmpOut)) {
              throw new Error("Blender 已执行但未产出 GLB 预览文件（可能场景中无可见网格）");
            }
            fs.renameSync(tmpOut, cachedGlbPath);
            return cachedGlbPath;
          })();
          inflightBlendConversions.set(cacheKey, pending);
          pending.finally(() => inflightBlendConversions.delete(cacheKey));
        }
        await pending;
      }

      const glbBuf = fs.readFileSync(cachedGlbPath);
      return new Response(new Uint8Array(glbBuf), {
        status: 200,
        headers: {
          "Content-Type": "model/gltf-binary",
          "Content-Length": String(glbBuf.length),
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "private, max-age=300",
        },
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 422);
    }
  });
}
