import zlib from "node:zlib";
import type { MiddlewareHandler } from "hono";
import { selectStaticEncoding, type SupportedCompressionEncoding } from "./static-compression.js";

const MIN_API_COMPRESS_BYTES = 1024;
const MAX_API_COMPRESS_BYTES = 32 * 1024 * 1024;

export function isCompressibleApiContentType(contentType: string | null | undefined): boolean {
  if (!contentType) return false;
  const mime = contentType.split(";")[0]?.trim().toLowerCase() || "";
  if (!mime) return false;
  if (mime === "text/event-stream") return false;
  if (mime === "application/json" || mime.endsWith("+json")) return true;
  if (mime === "application/javascript" || mime === "application/xml" || mime.endsWith("+xml")) {
    return true;
  }
  if (mime.startsWith("text/")) return true;
  return false;
}

export function compressApiPayload(
  raw: Buffer,
  encoding: SupportedCompressionEncoding,
): Buffer {
  if (encoding === "br") {
    return zlib.brotliCompressSync(raw, {
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: 4,
      },
    });
  }
  return zlib.gzipSync(raw, { level: 6 });
}

function appendVaryAcceptEncoding(headers: Headers): void {
  const existing = headers.get("vary");
  if (!existing) {
    headers.set("vary", "Accept-Encoding");
    return;
  }
  const parts = existing
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.some((p) => p.toLowerCase() === "accept-encoding" || p === "*")) {
    return;
  }
  headers.set("vary", [...parts, "Accept-Encoding"].join(", "));
}

/**
 * Streaming-safe HTTP compression middleware for dynamic `/api/*` JSON/text responses.
 * - Never buffers or compresses SSE (`text/event-stream`), binary downloads, or `no-transform` responses.
 * - Preserves `Vary: Origin`, `Set-Cookie`, status codes, and all custom headers.
 * - Negotiates `br` (quality 4, fast) or `gzip` (level 6) based on `Accept-Encoding`.
 */
export function createApiCompressionMiddleware(): MiddlewareHandler {
  return async (c, next) => {
    await next();

    if (c.req.method.toUpperCase() === "HEAD") return;
    const res = c.res;
    if (!res || !res.body) return;
    if (res.status < 200 || res.status === 204 || res.status === 206 || res.status === 304) return;
    if (res.headers.get("content-encoding") || res.headers.get("content-range")) return;

    const cacheControl = res.headers.get("cache-control") || "";
    if (/\bno-transform\b/i.test(cacheControl)) return;

    const contentType = res.headers.get("content-type");
    if (!isCompressibleApiContentType(contentType)) return;

    const encoding = selectStaticEncoding(c.req.header("accept-encoding"));
    if (!encoding) {
      appendVaryAcceptEncoding(res.headers);
      return;
    }

    const declaredLenRaw = res.headers.get("content-length");
    if (declaredLenRaw) {
      const declaredLen = Number.parseInt(declaredLenRaw, 10);
      if (Number.isFinite(declaredLen)) {
        if (declaredLen < MIN_API_COMPRESS_BYTES || declaredLen > MAX_API_COMPRESS_BYTES) {
          appendVaryAcceptEncoding(res.headers);
          return;
        }
      }
    }

    const arrayBuf = await res.arrayBuffer();
    const raw = Buffer.from(arrayBuf);
    const headers = new Headers(res.headers);
    appendVaryAcceptEncoding(headers);

    if (raw.byteLength < MIN_API_COMPRESS_BYTES || raw.byteLength > MAX_API_COMPRESS_BYTES) {
      headers.set("content-length", String(raw.byteLength));
      c.res = new Response(new Uint8Array(raw), {
        status: res.status,
        statusText: res.statusText,
        headers,
      });
      return;
    }

    const compressed = compressApiPayload(raw, encoding);
    if (compressed.byteLength >= raw.byteLength) {
      headers.set("content-length", String(raw.byteLength));
      c.res = new Response(new Uint8Array(raw), {
        status: res.status,
        statusText: res.statusText,
        headers,
      });
      return;
    }

    headers.set("content-encoding", encoding);
    headers.set("content-length", String(compressed.byteLength));
    headers.delete("etag");
    headers.delete("accept-ranges");
    c.res = new Response(new Uint8Array(compressed), {
      status: res.status,
      statusText: res.statusText,
      headers,
    });
  };
}
