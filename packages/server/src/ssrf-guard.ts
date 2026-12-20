import dns from "node:dns/promises";
import net from "node:net";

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

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().replace(/^\[|\]$/g, "").split("%")[0].toLowerCase();
  const family = net.isIP(ip);
  if (family === 4) {
    return isPrivateOrReservedIpv4(ip);
  }
  if (family === 6) {
    if (ip === "::" || ip === "::1") return true;
    // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
    if (ip.startsWith("::ffff:")) {
      const tail = ip.slice(7);
      if (net.isIP(tail) === 4) return isPrivateOrReservedIpv4(tail);
      const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail);
      if (hexMatch) {
        const hi = Number.parseInt(hexMatch[1], 16);
        const lo = Number.parseInt(hexMatch[2], 16);
        return isPrivateOrReservedIpv4(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`);
      }
      return true;
    }
    // Unique local (fc00::/7), link-local (fe80::/10), multicast (ff00::/8)
    if (/^(?:fc|fd|fe[89ab]|ff)/i.test(ip)) return true;
    return false;
  }
  return true;
}

export async function assertSafePublicHttpUrl(
  rawUrl: string,
  options?: { allowLoopback?: boolean },
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("URL 格式不正确");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("仅支持 http:// 或 https:// 协议");
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) throw new Error("URL 缺少主机名");

  if (!options?.allowLoopback) {
    if (
      BLOCKED_HOSTNAMES.has(host) ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal")
    ) {
      throw new Error("禁止访问本机或内网保留地址");
    }
    if (net.isIP(host.replace(/^\[|\]$/g, ""))) {
      if (isPrivateOrReservedIp(host)) {
        throw new Error("禁止访问本机、私网或保留 IP 地址");
      }
      return parsed;
    }
    let resolved: Array<{ address: string }>;
    try {
      resolved = await dns.lookup(host, { all: true, verbatim: true });
    } catch {
      throw new Error(`无法解析域名：${host}`);
    }
    if (!resolved || resolved.length === 0) {
      throw new Error(`域名未返回有效 IP：${host}`);
    }
    for (const entry of resolved) {
      if (isPrivateOrReservedIp(entry.address)) {
        throw new Error("目标域名解析到本机或内网地址，已被安全策略拦截");
      }
    }
  }
  return parsed;
}

export async function safeFetchPublicUrl(
  rawUrl: string,
  init: RequestInit & { maxRedirects?: number; allowLoopback?: boolean } = {},
): Promise<{ response: Response; finalUrl: string }> {
  const maxRedirects = init.maxRedirects ?? 5;
  let currentUrl = (await assertSafePublicHttpUrl(rawUrl, { allowLoopback: init.allowLoopback })).toString();

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const res = await fetch(currentUrl, {
      ...init,
      redirect: "manual",
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) {
        return { response: res, finalUrl: currentUrl };
      }
      if (hop >= maxRedirects) {
        throw new Error("重定向次数过多");
      }
      const nextUrl = new URL(location, currentUrl).toString();
      currentUrl = (await assertSafePublicHttpUrl(nextUrl, { allowLoopback: init.allowLoopback })).toString();
      // Drain/cancel unused redirect body so sockets don't leak
      try {
        await res.body?.cancel();
      } catch {
        // ignore
      }
      continue;
    }
    return { response: res, finalUrl: currentUrl };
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
