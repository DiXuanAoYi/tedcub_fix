import fs from "node:fs";
import path from "node:path";
import type { Hono } from "hono";
import { isSensitiveSecretPath, isUncOrDevicePath } from "../lan-access.js";
import { readResponseBytesCapped, safeFetchPublicUrl, UrlValidationError } from "../ssrf-guard.js";
import {
  computeFileFingerprint,
  type ArtifactAnnotationKind,
  type ArtifactAnnotationsStore,
  type ArtifactAnnotationStatus,
} from "../artifact-annotations-store.js";

const MAX_PROXY_IMAGE_BYTES = 10 * 1024 * 1024;
const ALLOWED_PROXY_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/bmp",
  "image/svg+xml",
]);

export interface ArtifactAnnotationRouteDeps {
  store: ArtifactAnnotationsStore;
  resolveLocalPath?: (rawPath: string) => string | null;
  blenderRaycast?: (params: {
    u: number;
    v: number;
    filePath?: string;
  }) => Promise<{
    ok: boolean;
    source?: string;
    objectName?: string | null;
    materialName?: string | null;
    location?: number[] | null;
    normal?: number[] | null;
    reason?: string;
    message?: string;
  }>;
}

function safeFingerprint(rawPath: string, resolveLocalPath?: (raw: string) => string | null): string | null {
  const trimmed = String(rawPath || "").trim();
  if (!trimmed || /^(?:https?:|data:)/i.test(trimmed)) return null;
  if (isUncOrDevicePath(trimmed)) return null;
  const abs = resolveLocalPath ? resolveLocalPath(trimmed) : path.isAbsolute(trimmed) ? trimmed : null;
  if (!abs || isSensitiveSecretPath(abs) || !fs.existsSync(abs)) return null;
  return computeFileFingerprint(abs);
}

export function registerArtifactAnnotationRoutes(
  app: Hono,
  deps: ArtifactAnnotationRouteDeps,
): void {
  const { store, resolveLocalPath, blenderRaycast } = deps;

  app.get("/api/artifacts/annotations", (c) => {
    const filePath = (c.req.query("path") || "").trim();
    if (!filePath) return c.json({ ok: false, error: "Missing path" }, 400);
    if (isUncOrDevicePath(filePath)) {
      return c.json({ ok: false, error: "安全策略拒绝 UNC 或设备路径" }, 400);
    }
    const currentFingerprint = safeFingerprint(filePath, resolveLocalPath);
    const { record, counts } = store.get(filePath, currentFingerprint);
    const annotations = (record?.annotations ?? []).map((ann) => ({
      ...ann,
      stale: Boolean(
        currentFingerprint &&
          ann.versionFingerprint &&
          ann.versionFingerprint !== currentFingerprint,
      ),
    }));
    return c.json({
      ok: true,
      path: record?.filePath ?? filePath,
      kind: record?.kind ?? "image",
      currentFingerprint,
      storedFingerprint: record?.fingerprint ?? null,
      width: record?.width ?? null,
      height: record?.height ?? null,
      counts,
      annotations,
    });
  });

  app.get("/api/artifacts/annotations/list", (c) => {
    const kind = (c.req.query("kind") || "").trim() as ArtifactAnnotationKind | "";
    const onlyUnresolved = c.req.query("unresolved") === "1" || c.req.query("unresolved") === "true";
    const files = store.listFiles({
      kind: kind || undefined,
      onlyUnresolved,
    });
    return c.json({ ok: true, files });
  });

  app.get("/api/artifacts/annotations/summary", (c) => {
    const rawPaths = c.req.query("paths") || "";
    const paths = rawPaths
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    const summary = store.getSummary(paths);
    return c.json({ ok: true, summary });
  });

  app.put("/api/artifacts/annotations", async (c) => {
    let body: Record<string, unknown>;
    try {
      const parsed = await c.req.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return c.json({ ok: false, error: "Invalid JSON body" }, 400);
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return c.json({ ok: false, error: "Invalid JSON body" }, 400);
    }

    const filePath = String(body.path || "").trim();
    if (!filePath) return c.json({ ok: false, error: "Missing path" }, 400);
    if (isUncOrDevicePath(filePath)) {
      return c.json({ ok: false, error: "安全策略拒绝 UNC 或设备路径" }, 400);
    }
    const annotations = Array.isArray(body.annotations) ? body.annotations : null;
    if (!annotations) {
      return c.json({ ok: false, error: "annotations array is required" }, 400);
    }

    const kind = (typeof body.kind === "string" ? body.kind : "image") as ArtifactAnnotationKind;
    const currentFingerprint = safeFingerprint(filePath, resolveLocalPath);
    const incomingFingerprint =
      typeof body.fingerprint === "string" && body.fingerprint.trim()
        ? body.fingerprint.trim()
        : currentFingerprint;

    const { record, counts } = store.set({
      filePath,
      kind,
      fingerprint: incomingFingerprint,
      width: typeof body.width === "number" ? body.width : undefined,
      height: typeof body.height === "number" ? body.height : undefined,
      annotations,
    });
    return c.json({
      ok: true,
      path: record?.filePath ?? filePath,
      currentFingerprint,
      storedFingerprint: record?.fingerprint ?? null,
      counts,
      annotations: record?.annotations ?? [],
    });
  });

  app.post("/api/artifacts/annotations/status", async (c) => {
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ ok: false, error: "Invalid JSON body" }, 400);
    }
    const filePath = String(body.path || "").trim();
    if (!filePath) return c.json({ ok: false, error: "Missing path" }, 400);
    const status = String(body.status || "resolved") as ArtifactAnnotationStatus;
    const ids = Array.isArray(body.ids)
      ? body.ids.map((id) => String(id)).filter(Boolean)
      : undefined;
    const reviewNote = typeof body.reviewNote === "string" ? body.reviewNote : undefined;
    const currentFingerprint = safeFingerprint(filePath, resolveLocalPath);
    const res = store.updateStatus({
      filePath,
      ids,
      status,
      reviewNote,
      currentFingerprint,
    });
    return c.json({ ok: true, ...res, currentFingerprint });
  });

  app.delete("/api/artifacts/annotations", (c) => {
    const filePath = (c.req.query("path") || "").trim();
    if (!filePath) return c.json({ ok: false, error: "Missing path" }, 400);
    const deleted = store.clear(filePath);
    return c.json({ ok: true, deleted });
  });

  // SSRF-safe remote image proxy so annotated composite PNG export never hits canvas CORS taint
  app.get("/api/artifacts/proxy-image", async (c) => {
    const rawUrl = (c.req.query("url") || "").trim();
    if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
      return c.json({ ok: false, error: "仅支持 http/https 远程图片地址" }, 400);
    }
    try {
      const { response } = await safeFetchPublicUrl(rawUrl, {
        method: "GET",
        headers: {
          Accept: "image/*,*/*;q=0.8",
          "User-Agent": "TedcubImageProxy/1.0",
        },
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) {
        return c.json({ ok: false, error: `远程图片返回 HTTP ${response.status}` }, 502);
      }
      const rawMime = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
      if (!ALLOWED_PROXY_IMAGE_MIMES.has(rawMime)) {
        return c.json({ ok: false, error: `不支持的远程内容类型：${rawMime || "unknown"}` }, 415);
      }
      const { buffer, truncated } = await readResponseBytesCapped(response, MAX_PROXY_IMAGE_BYTES);
      if (truncated) {
        return c.json({ ok: false, error: "远程图片体积超过 10MB 代理上限" }, 413);
      }
      const isSvg = rawMime === "image/svg+xml";
      return new Response(new Uint8Array(buffer), {
        status: 200,
        headers: {
          "Content-Type": rawMime,
          "Content-Length": String(buffer.length),
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "private, max-age=300",
          ...(isSvg ? { "Content-Security-Policy": "sandbox" } : {}),
        },
      });
    } catch (err) {
      if (err instanceof UrlValidationError) {
        return c.json({ ok: false, error: err.message }, err.status);
      }
      return c.json({ ok: false, error: (err as Error)?.message || "远程图片代理失败" }, 502);
    }
  });

  // North Star semantic element resolver (live Blender bridge raycast; honest error when offline)
  app.post("/api/artifacts/resolve-element", async (c) => {
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ ok: false, error: "Invalid JSON body" }, 400);
    }
    const filePath = String(body.path || "").trim();
    const u = Number(body.u);
    const v = Number(body.v);
    if (!Number.isFinite(u) || !Number.isFinite(v) || u < 0 || u > 1 || v < 0 || v > 1) {
      return c.json({ ok: false, error: "u/v 归一化坐标必须在 0..1 范围内" }, 400);
    }
    if (filePath && isUncOrDevicePath(filePath)) {
      return c.json({ ok: false, error: "安全策略拒绝 UNC 或设备路径" }, 400);
    }
    if (!blenderRaycast) {
      return c.json({
        ok: false,
        reason: "bridge_offline",
        message: "当前未连接语义定位桥接（Blender 实时视口桥接未启用或离线）。",
      });
    }
    try {
      const res = await blenderRaycast({ u, v, filePath: filePath || undefined });
      return c.json(res);
    } catch (err) {
      return c.json({
        ok: false,
        reason: "bridge_offline",
        message: (err as Error)?.message || "Blender 实时桥接射线查询失败",
      });
    }
  });
}
