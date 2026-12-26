import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { Readable } from "node:stream";

export class UrlValidationError extends Error {
  constructor(
    message: string,
    public readonly status: 400 | 403,
  ) {
    super(message);
    this.name = "UrlValidationError";
  }
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
  "metadata.goog",
  "metadata",
  "instance-data",
]);

const LOOPBACK_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
]);

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split(".").map((p) => Number.parseInt(p, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT / Tailscale)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // IETF / TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmark)
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // Multicast & reserved (224.0.0.0/4, 240.0.0.0/4)
  return false;
}

function isLoopbackIpv4(ip: string): boolean {
  const parts = ip.split(".").map((p) => Number.parseInt(p, 10));
  return parts.length === 4 && parts[0] === 127 && parts.every((n) => Number.isFinite(n) && n >= 0 && n <= 255);
}

/** Parse any valid IPv6 literal (including IPv4-embedded suffixes) into 8 16-bit hextets. */
function parseIpv6ToHextets(ip: string): number[] | null {
  let working = ip.toLowerCase();
  const lastColon = working.lastIndexOf(":");
  if (lastColon !== -1 && working.slice(lastColon + 1).includes(".")) {
    const ipv4Tail = working.slice(lastColon + 1);
    if (net.isIP(ipv4Tail) !== 4) return null;
    const octets = ipv4Tail.split(".").map((p) => Number.parseInt(p, 10));
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    working = `${working.slice(0, lastColon + 1)}${hi}:${lo}`;
  }
  const halves = working.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  if (missing < 0 || (halves.length === 1 && left.length !== 8)) return null;
  const full = [...left, ...new Array<string>(missing).fill("0"), ...right];
  if (full.length !== 8) return null;
  const nums: number[] = [];
  for (const seg of full) {
    if (!/^[0-9a-f]{1,4}$/.test(seg)) return null;
    nums.push(Number.parseInt(seg, 16));
  }
  return nums;
}

function hextetsToIpv4(hi: number, lo: number): string {
  return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
}

export function isLoopbackIp(rawIp: string): boolean {
  const ip = rawIp.trim().replace(/^\[|\]$/g, "").split("%")[0].toLowerCase();
  const family = net.isIP(ip);
  if (family === 4) return isLoopbackIpv4(ip);
  if (family === 6) {
    const h = parseIpv6ToHextets(ip);
    if (!h) return false;
    if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0 && h[6] === 0 && h[7] === 1) {
      return true;
    }
    if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff) {
      return isLoopbackIpv4(hextetsToIpv4(h[6], h[7]));
    }
  }
  return false;
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().replace(/^\[|\]$/g, "").split("%")[0].toLowerCase();
  const family = net.isIP(ip);
  if (family === 4) {
    return isPrivateOrReservedIpv4(ip);
  }
  if (family === 6) {
    const h = parseIpv6ToHextets(ip);
    if (!h) return true;
    // ::/96 (unspecified ::, loopback ::1, deprecated IPv4-compatible ::a.b.c.d)
    if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) {
      return true;
    }
    // ::ffff:0:0/96 (IPv4-mapped IPv6)
    if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff) {
      return isPrivateOrReservedIpv4(hextetsToIpv4(h[6], h[7]));
    }
    // ::ffff:0:0:0/96 (IPv4-translated)
    if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0xffff && h[5] === 0) {
      return true;
    }
    // 64:ff9b::/96 and 64:ff9b:1::/48 (NAT64 well-known / local-use)
    if (h[0] === 0x0064 && h[1] === 0xff9b) {
      if ((h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) || h[2] === 0x0001) {
        return true;
      }
    }
    // 100::/64 (Discard-Only)
    if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) return true;
    // 2001::/32 (Teredo) and 2001:db8::/32 (Documentation)
    if (h[0] === 0x2001 && (h[1] === 0x0000 || h[1] === 0x0db8)) return true;
    // 2002::/16 (6to4 embeds IPv4 in h[1], h[2])
    if (h[0] === 0x2002) return true;
    // fc00::/7 (Unique local), fe80::/10 (Link-local), fec0::/10 (Deprecated site-local), ff00::/8 (Multicast)
    if ((h[0] & 0xfe00) === 0xfc00) return true;
    if ((h[0] & 0xffc0) === 0xfe80) return true;
    if ((h[0] & 0xffc0) === 0xfec0) return true;
    if ((h[0] & 0xff00) === 0xff00) return true;
    return false;
  }
  return true;
}

export function isFakeIpBenchmarkIp(rawIp: string): boolean {
  const ip = rawIp.trim().replace(/^\[|\]$/g, "").split("%")[0].toLowerCase();
  const family = net.isIP(ip);
  if (family === 4) {
    const parts = ip.split(".").map((p) => Number.parseInt(p, 10));
    return (
      parts.length === 4 &&
      parts.every((n) => Number.isFinite(n) && n >= 0 && n <= 255) &&
      parts[0] === 198 &&
      (parts[1] === 18 || parts[1] === 19)
    );
  }
  if (family === 6) {
    const h = parseIpv6ToHextets(ip);
    if (!h) return false;
    // ::ffff:198.18.0.0/111 (IPv4-mapped Fake-IP range)
    if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff) {
      const hi = h[6];
      const a = (hi >> 8) & 255;
      const b = hi & 255;
      return a === 198 && (b === 18 || b === 19);
    }
  }
  return false;
}

export interface ValidatedHttpTarget {
  url: URL;
  pinnedIp: string;
  pinnedFamily: 4 | 6;
}

export interface UrlValidationOptions {
  allowLoopback?: boolean;
  /**
   * Allow public hostnames whose DNS resolves to RFC 2544 Fake-IP range (198.18.0.0/15),
   * commonly used by Clash/Mihomo/Surge/sing-box TUN mode. Literal IPs remain blocked.
   * Defaults to true unless TEDCUB_BLOCK_FAKE_IP=1.
   */
  allowFakeIp?: boolean;
}

async function resolveAndValidateHostTarget(
  rawHost: string,
  options?: UrlValidationOptions,
): Promise<{ pinnedIp: string; pinnedFamily: 4 | 6 }> {
  const host = rawHost.trim().toLowerCase().replace(/\.$/, "");
  if (!host) throw new UrlValidationError("缺少主机名", 400);

  const allowLoopback = Boolean(options?.allowLoopback);
  const allowFakeIp = options?.allowFakeIp ?? process.env.TEDCUB_BLOCK_FAKE_IP !== "1";
  const isBlockedHostname =
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal");

  if (isBlockedHostname) {
    const isLoopbackHost = LOOPBACK_HOSTNAMES.has(host) || host.endsWith(".localhost");
    if (!allowLoopback || !isLoopbackHost) {
      throw new UrlValidationError("禁止访问本机或内网保留地址", 403);
    }
  }

  const unbracketed = host.replace(/^\[|\]$/g, "");
  const ipFamily = net.isIP(unbracketed);
  if (ipFamily === 4 || ipFamily === 6) {
    if (isPrivateOrReservedIp(unbracketed) && !(allowLoopback && isLoopbackIp(unbracketed))) {
      throw new UrlValidationError("禁止访问本机、私网或保留 IP 地址", 403);
    }
    return { pinnedIp: unbracketed, pinnedFamily: ipFamily };
  }

  let resolved: Array<{ address: string; family: number }>;
  try {
    resolved = await dns.lookup(host, { all: true, verbatim: true });
  } catch {
    throw new Error(`无法解析域名：${host}`);
  }
  if (!resolved || resolved.length === 0) {
    throw new Error(`域名未返回有效 IP：${host}`);
  }
  for (const entry of resolved) {
    if (!isPrivateOrReservedIp(entry.address)) continue;
    if (allowLoopback && isLoopbackIp(entry.address)) continue;
    if (allowFakeIp && !isBlockedHostname && isFakeIpBenchmarkIp(entry.address)) continue;
    throw new UrlValidationError("目标域名解析到本机或内网地址，已被安全策略拦截", 403);
  }
  const first = resolved[0];
  const family = (first.family === 6 || net.isIP(first.address) === 6 ? 6 : 4) as 4 | 6;
  return { pinnedIp: first.address, pinnedFamily: family };
}

export async function resolveAndValidateTcpTarget(
  rawHost: string,
  port: number,
  options?: UrlValidationOptions,
): Promise<{ pinnedIp: string; pinnedFamily: 4 | 6; port: number }> {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new UrlValidationError("端口无效", 400);
  }
  const { pinnedIp, pinnedFamily } = await resolveAndValidateHostTarget(rawHost, options);
  return { pinnedIp, pinnedFamily, port };
}

async function resolveAndValidateHttpTarget(
  rawUrl: string,
  options?: UrlValidationOptions,
): Promise<ValidatedHttpTarget> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new UrlValidationError("URL 格式不正确", 400);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new UrlValidationError("仅支持 http:// 或 https:// 协议", 400);
  }
  const { pinnedIp, pinnedFamily } = await resolveAndValidateHostTarget(parsed.hostname, options);
  return { url: parsed, pinnedIp, pinnedFamily };
}

export async function assertSafePublicHttpUrl(
  rawUrl: string,
  options?: UrlValidationOptions,
): Promise<URL> {
  const validated = await resolveAndValidateHttpTarget(rawUrl, options);
  return validated.url;
}

function normalizeRequestHeaders(headersInit?: HeadersInit): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headersInit) return out;
  const h = new Headers(headersInit);
  h.forEach((value, key) => {
    out[key] = value;
  });
  return out;
}

/** Performs a single HTTP/HTTPS request pinned directly to the pre-validated IP (prevents DNS rebinding TOCTOU). */
function requestPinnedHttp(target: ValidatedHttpTarget, init: RequestInit): Promise<Response> {
  return new Promise((resolve, reject) => {
    const { url, pinnedIp, pinnedFamily } = target;
    const isHttps = url.protocol === "https:";
    const headers = normalizeRequestHeaders(init.headers);
    if (!Object.keys(headers).some((k) => k.toLowerCase() === "host")) {
      headers.Host = url.host;
    }

    const reqOptions: https.RequestOptions = {
      protocol: url.protocol,
      hostname: url.hostname.replace(/^\[|\]$/g, ""),
      port: url.port ? Number(url.port) : isHttps ? 443 : 80,
      path: `${url.pathname}${url.search}`,
      method: (init.method || "GET").toUpperCase(),
      headers,
      // Pin DNS resolution directly to the validated IP so undici/OS cannot rebind to a private IP
      lookup: ((_hostname: string, opts: unknown, cb: (...args: any[]) => void) => {
        const callback = typeof opts === "function" ? (opts as (...args: any[]) => void) : cb;
        if (typeof opts === "object" && opts !== null && (opts as { all?: boolean }).all) {
          callback(null, [{ address: pinnedIp, family: pinnedFamily }]);
        } else {
          callback(null, pinnedIp, pinnedFamily);
        }
      }) as http.RequestOptions["lookup"],
      ...(isHttps && net.isIP(url.hostname.replace(/^\[|\]$/g, "")) === 0
        ? { servername: url.hostname }
        : {}),
    };

    const transport = isHttps ? https : http;
    let settled = false;
    const onAbort = () => {
      const err = new Error("This operation was aborted");
      err.name = "AbortError";
      req.destroy(err);
    };

    const req = transport.request(reqOptions, (res) => {
      if (settled) return;
      settled = true;
      init.signal?.removeEventListener("abort", onAbort);

      const status = res.statusCode ?? 502;
      const resHeaders = new Headers();
      for (const [k, v] of Object.entries(res.headers)) {
        if (v === undefined) continue;
        if (Array.isArray(v)) {
          for (const item of v) resHeaders.append(k, item);
        } else {
          resHeaders.set(k, v);
        }
      }

      const method = (init.method || "GET").toUpperCase();
      const nullBodyStatus = status === 101 || status === 204 || status === 205 || status === 304;
      if (nullBodyStatus || method === "HEAD") {
        res.resume();
        resolve(new Response(null, { status, statusText: res.statusMessage || "", headers: resHeaders }));
        return;
      }

      const webStream = Readable.toWeb(res) as ReadableStream<Uint8Array>;
      if (init.signal) {
        const abortBody = () => {
          res.destroy();
        };
        init.signal.addEventListener("abort", abortBody, { once: true });
        res.once("close", () => init.signal?.removeEventListener("abort", abortBody));
      }
      resolve(new Response(webStream, { status, statusText: res.statusMessage || "", headers: resHeaders }));
    });

    req.on("error", (err) => {
      init.signal?.removeEventListener("abort", onAbort);
      if (!settled) {
        settled = true;
        reject(err);
      }
    });

    if (init.signal) {
      if (init.signal.aborted) {
        onAbort();
        return;
      }
      init.signal.addEventListener("abort", onAbort, { once: true });
    }

    if (init.body !== undefined && init.body !== null) {
      if (typeof init.body === "string" || init.body instanceof Uint8Array || Buffer.isBuffer(init.body)) {
        req.write(init.body);
        req.end();
      } else {
        void new Response(init.body)
          .arrayBuffer()
          .then((ab) => {
            if (!req.destroyed) {
              req.write(Buffer.from(ab));
              req.end();
            }
          })
          .catch((err) => req.destroy(err as Error));
      }
    } else {
      req.end();
    }
  });
}

export async function safeFetchPublicUrl(
  rawUrl: string,
  init: RequestInit & { maxRedirects?: number; allowLoopback?: boolean; allowFakeIp?: boolean } = {},
): Promise<{ response: Response; finalUrl: string }> {
  const maxRedirects = init.maxRedirects ?? 5;
  const validationOpts: UrlValidationOptions = {
    allowLoopback: init.allowLoopback,
    allowFakeIp: init.allowFakeIp,
  };
  let currentTarget = await resolveAndValidateHttpTarget(rawUrl, validationOpts);

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const res = await requestPinnedHttp(currentTarget, init);
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) {
        return { response: res, finalUrl: currentTarget.url.toString() };
      }
      if (hop >= maxRedirects) {
        try {
          await res.body?.cancel();
        } catch {
          // ignore
        }
        throw new Error("重定向次数过多");
      }
      const nextUrl = new URL(location, currentTarget.url.toString()).toString();
      try {
        await res.body?.cancel();
      } catch {
        // ignore
      }
      currentTarget = await resolveAndValidateHttpTarget(nextUrl, validationOpts);
      continue;
    }
    return { response: res, finalUrl: currentTarget.url.toString() };
  }
  throw new Error("重定向次数过多");
}

export async function readResponseBytesCapped(
  res: Response,
  maxBytes: number,
): Promise<{ buffer: Buffer; truncated: boolean }> {
  const reader = res.body?.getReader();
  if (!reader) {
    const ab = await res.arrayBuffer();
    const buf = Buffer.from(ab);
    if (buf.byteLength > maxBytes) {
      return { buffer: buf.subarray(0, maxBytes), truncated: true };
    }
    return { buffer: buf, truncated: false };
  }
  const chunks: Buffer[] = [];
  let total = 0;
  let truncated = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      const remaining = maxBytes - total;
      if (value.byteLength > remaining) {
        if (remaining > 0) {
          chunks.push(Buffer.from(value.buffer, value.byteOffset, remaining));
          total += remaining;
        }
        truncated = true;
        try {
          await reader.cancel();
        } catch {
          // ignore
        }
        break;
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
  return { buffer: Buffer.concat(chunks, total), truncated };
}
