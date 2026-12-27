import crypto from "node:crypto";
import fs from "node:fs";
import type http from "node:http";
import { isIP } from "node:net";
import os from "node:os";
import path from "node:path";
import { createAdaptorServer } from "@hono/node-server";
import { isSensitiveSecretPath as sharedIsSensitiveSecretPath } from "@chat-sop/harness-auth";
import type { GlobalSleepGuardMode } from "./sleep-guard.js";

export interface LanAccessConfig {
  enabled: boolean;
  passcode: string;
  sessionSecret: string;
  sleepGuardMode: GlobalSleepGuardMode;
  sleepGuardIdleMinutes: number;
  customRemoteUrl: string;
  updatedAt: string;
}

export interface LanInterfaceEndpoint {
  interfaceName: string;
  ip: string;
  kind: "lan" | "tailscale" | "custom" | "other";
  url: string;
  pairUrl: string;
}

export interface LanListenerStatus {
  boundIps: string[];
  errors: Record<string, string>;
}

export const LAN_SESSION_COOKIE_NAME = "tedcub_lan_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function generateSixDigitPasscode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

function generateSecret(): string {
  return crypto.randomBytes(32).toString("hex");
}

export const DEFAULT_SLEEP_GUARD_IDLE_MINUTES = 120;

/** Maximum time (ms) allowed to receive a complete HTTP request (body included). */
export const LAN_HTTP_REQUEST_TIMEOUT_MS = 300_000;
/** Maximum time (ms) allowed to receive the request headers. */
export const LAN_HTTP_HEADERS_TIMEOUT_MS = 30_000;
/** Vite dev server port (packages/web-chat/vite.config.*). */
const VITE_DEV_SERVER_PORT = 5178;
/** Env var holding a comma-separated allowlist of reverse-proxy IPs trusted for XFF. */
export const TRUSTED_PROXY_IPS_ENV = "TEDCUB_TRUSTED_PROXY_IPS";
/**
 * Optional env var selecting the single client-IP header a trusted proxy sets.
 * Default: x-forwarded-for. Supported: x-forwarded-for, cf-connecting-ip,
 * true-client-ip, x-real-ip. Other headers (e.g. CF-Connecting-IP from a generic
 * nginx that does not overwrite it) are never read unless explicitly selected here.
 */
export const TRUSTED_PROXY_CLIENT_HEADER_ENV = "TEDCUB_TRUSTED_PROXY_CLIENT_HEADER";
const TRUSTED_PROXY_CLIENT_HEADERS = [
  "x-forwarded-for",
  "cf-connecting-ip",
  "true-client-ip",
  "x-real-ip",
] as const;

function resolveTrustedProxyClientHeader(raw: string | null | undefined): string {
  const normalized = (raw ?? "").trim().toLowerCase();
  return (TRUSTED_PROXY_CLIENT_HEADERS as readonly string[]).includes(normalized)
    ? normalized
    : "x-forwarded-for";
}

const REVERSE_PROXY_HEADER_NAMES = [
  "x-forwarded-for",
  "forwarded",
  "cf-connecting-ip",
  "true-client-ip",
  "x-real-ip",
  "x-forwarded-host",
  "x-forwarded-proto",
  "tailscale-user-login",
] as const;

export function normalizeCustomRemoteUrl(raw: unknown): { value: string; error?: string } {
  if (raw === undefined || raw === null) return { value: "" };
  if (typeof raw !== "string") {
    return { value: "", error: "自定义远程地址必须是有效 URL 字符串" };
  }
  const trimmed = raw.trim();
  if (!trimmed) return { value: "" };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      value: "",
      error: "地址格式无效，请输入完整 http:// 或 https:// 地址（如 https://tedcub.example.com）",
    };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { value: "", error: "仅支持 http:// 或 https:// 协议" };
  }
  if (parsed.username || parsed.password) {
    return { value: "", error: "远程地址不能包含内嵌账号密码" };
  }
  if (parsed.pathname && parsed.pathname !== "/") {
    return {
      value: "",
      error: "请只填写协议 + 域名/IP（可选端口），不要包含子路径（Tedcub 需挂载在站点根路径）",
    };
  }
  if (parsed.search || parsed.hash) {
    return { value: "", error: "远程地址不要包含查询参数或锚点" };
  }
  const hostLower = parsed.hostname.toLowerCase();
  if (
    hostLower === "localhost" ||
    hostLower === "127.0.0.1" ||
    hostLower === "::1" ||
    hostLower === "[::1]" ||
    hostLower === "0.0.0.0" ||
    hostLower.startsWith("127.")
  ) {
    return {
      value: "",
      error: "自定义远程地址不能填本机回环地址（127.0.0.1 / localhost），请填写手机实际访问的域名或公网/穿透地址",
    };
  }
  return { value: parsed.origin };
}

function normalizeSleepGuardMode(raw: unknown): GlobalSleepGuardMode {
  if (raw === "off" || raw === "ac-only" || raw === "always") {
    return raw;
  }
  return "ac-only";
}

function normalizeSleepGuardIdleMinutes(raw: unknown): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    if (raw <= 0) return 0;
    return Math.min(1440, Math.round(raw));
  }
  return DEFAULT_SLEEP_GUARD_IDLE_MINUTES;
}

function timingSafeEqualText(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function classifyIpv4Kind(ip: string): "lan" | "tailscale" | "other" {
  const parts = ip.split(".").map((p) => Number.parseInt(p, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return "other";
  const [a, b] = parts;
  if (a === 192 && b === 168) return "lan";
  if (a === 10) return "lan";
  if (a === 172 && b >= 16 && b <= 31) return "lan";
  // Tailscale / CGNAT 100.64.0.0/10
  if (a === 100 && b >= 64 && b <= 127) return "tailscale";
  return "other";
}

function isProxyTunnelFakeIp(ip: string): boolean {
  const parts = ip.split(".").map((p) => Number.parseInt(p, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return false;
  const [a, b] = parts;
  // RFC 2544 benchmarking / proxy TUN fake-IP range (Clash, Mihomo, Surge, Sing-box)
  return a === 198 && (b === 18 || b === 19);
}

export function isReachableLanInterfaceEntry(interfaceName: string, ip: string): boolean {
  if (!ip || ip.startsWith("169.254.") || isProxyTunnelFakeIp(ip)) return false;
  const kind = classifyIpv4Kind(ip);
  // Skip non-LAN, non-Tailscale utun virtual interfaces (e.g. local proxy TUN adapters)
  if (/^utun\d*$/i.test(interfaceName) && kind === "other") return false;
  return true;
}

export function listNonLoopbackIpv4Interfaces(): Array<{
  interfaceName: string;
  ip: string;
  kind: "lan" | "tailscale" | "other";
}> {
  const ifaces = os.networkInterfaces();
  const out: Array<{
    interfaceName: string;
    ip: string;
    kind: "lan" | "tailscale" | "other";
  }> = [];
  const seen = new Set<string>();
  for (const [name, entries] of Object.entries(ifaces)) {
    if (!entries) continue;
    for (const item of entries) {
      if (item.family !== "IPv4" || item.internal) continue;
      if (!isReachableLanInterfaceEntry(name, item.address)) continue;
      if (seen.has(item.address)) continue;
      seen.add(item.address);
      out.push({
        interfaceName: name,
        ip: item.address,
        kind: classifyIpv4Kind(item.address),
      });
    }
  }
  const rank = (entry: { interfaceName: string; kind: "lan" | "tailscale" | "other" }): number => {
    if (entry.kind === "lan") {
      if (entry.interfaceName === "en0") return 0;
      if (/^(en|wlan|eth|Wi-Fi)/i.test(entry.interfaceName)) return 1;
      return 2;
    }
    if (entry.kind === "tailscale") return 3;
    return 4;
  };
  out.sort((a, b) => rank(a) - rank(b) || a.interfaceName.localeCompare(b.interfaceName));
  return out;
}

export function isLoopbackRemoteAddress(remoteAddress: string | undefined | null): boolean {
  const raw = (remoteAddress ?? "").trim();
  // Fail closed when remoteAddress is missing on a live socket.
  if (!raw) return false;
  return (
    raw === "127.0.0.1" ||
    raw === "::1" ||
    raw === "::ffff:127.0.0.1" ||
    raw.startsWith("127.")
  );
}

export function isLoopbackHostHeader(hostHeader: string | undefined | null): boolean {
  const raw = (hostHeader ?? "").trim().toLowerCase();
  if (!raw) return true;
  let hostname = raw;
  let port: string | undefined;
  if (raw.startsWith("[")) {
    const end = raw.indexOf("]");
    if (end < 0) return false;
    hostname = raw.slice(0, end + 1);
    const rest = raw.slice(end + 1);
    if (rest) {
      if (!/^:\d{1,5}$/.test(rest)) return false;
      port = rest.slice(1);
    }
  } else {
    const colonIdx = raw.lastIndexOf(":");
    if (colonIdx >= 0) {
      hostname = raw.slice(0, colonIdx);
      port = raw.slice(colonIdx + 1);
    }
  }
  if (hostname !== "127.0.0.1" && hostname !== "localhost" && hostname !== "[::1]") {
    return false;
  }
  if (port !== undefined) {
    if (!/^\d{1,5}$/.test(port)) return false;
    const portNum = Number(port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) return false;
  }
  return true;
}

function getHostHeaderPort(hostHeader: string | undefined | null): string | undefined {
  const raw = (hostHeader ?? "").trim();
  if (!raw) return undefined;
  if (raw.startsWith("[")) {
    const end = raw.indexOf("]");
    if (end < 0) return undefined;
    const rest = raw.slice(end + 1);
    return /^:\d{1,5}$/.test(rest) ? rest.slice(1) : undefined;
  }
  const colonIdx = raw.lastIndexOf(":");
  if (colonIdx < 0) return undefined;
  const port = raw.slice(colonIdx + 1);
  return /^\d{1,5}$/.test(port) ? port : undefined;
}

function isLoopbackHostname(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]" || hostname === "::1";
}

/**
 * Validates a browser Origin header for local-desktop trust.
 *
 * - A missing/empty Origin is tolerated only for non-browser clients (curl, native shells).
 * - The literal `"null"` Origin (sandboxed iframes, data:/file: pages) is never trusted.
 * - A present Origin must be an http(s) loopback origin whose port equals the service port
 *   (`expectedPort`, derived from the Host header) or the Vite dev server port 5178.
 *   When `expectedPort` is omitted only the Vite dev server port is accepted.
 */
export function isLoopbackOriginHeader(
  originHeader: string | undefined | null,
  expectedPort?: number | string | null,
): boolean {
  const raw = (originHeader ?? "").trim();
  if (!raw) return true;
  if (raw.toLowerCase() === "null") return false;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;
  if (parsed.search || parsed.hash) return false;
  if (parsed.pathname !== "/" && parsed.pathname !== "") return false;
  if (!isLoopbackHostname(parsed.hostname.toLowerCase())) return false;
  const port = parsed.port || (parsed.protocol === "https:" ? "443" : "80");
  const allowedPorts = new Set<string>([String(VITE_DEV_SERVER_PORT)]);
  if (expectedPort !== undefined && expectedPort !== null) {
    const expected = String(expectedPort).trim();
    if (/^\d{1,5}$/.test(expected)) {
      allowedPorts.add(String(Number(expected)));
    }
  }
  return allowedPorts.has(port);
}

/**
 * Distinguishes genuine local desktop requests from traffic forwarded through a local
 * reverse proxy / tunnel (cloudflared, frpc, tailscale funnel, nginx, caddy) bound to 127.0.0.1.
 * Any forwarding header or non-loopback Host/Origin forces remote authentication.
 */
export function isDirectLoopbackRequest(params: {
  remoteAddress: string | undefined | null;
  hostHeader?: string | null;
  originHeader?: string | null;
  /**
   * Effective port the Tedcub server is listening on. When provided it is authoritative
   * for Origin validation (the Host header is client-controlled); without it the explicit
   * port from `hostHeader` is used as a fallback.
   */
  expectedPort?: number | string | null;
  getHeader?: (name: string) => string | undefined | null;
}): boolean {
  if (!isLoopbackRemoteAddress(params.remoteAddress)) return false;
  if (params.getHeader) {
    for (const name of REVERSE_PROXY_HEADER_NAMES) {
      const val = params.getHeader(name);
      if (typeof val === "string" && val.trim().length > 0) {
        return false;
      }
    }
    const secFetchSite = params.getHeader("sec-fetch-site");
    if (typeof secFetchSite === "string" && secFetchSite.trim().toLowerCase() === "cross-site") {
      return false;
    }
  }
  if (!isLoopbackHostHeader(params.hostHeader)) return false;
  const expectedPort = params.expectedPort ?? getHostHeaderPort(params.hostHeader);
  if (!isLoopbackOriginHeader(params.originHeader, expectedPort)) return false;
  return true;
}

function normalizeIpAddress(raw: string): string {
  let ip = raw.trim().toLowerCase();
  if (ip.startsWith("[") && ip.endsWith("]")) ip = ip.slice(1, -1);
  // Strip an IPv6 zone identifier (fe80::1%eth0 -> fe80::1).
  const zoneIdx = ip.indexOf("%");
  if (zoneIdx > 0) ip = ip.slice(0, zoneIdx);
  // IPv4-mapped IPv6 and IPv4 share one bucket (::ffff:127.0.0.1 -> 127.0.0.1).
  if (ip.startsWith("::ffff:") && isIP(ip.slice(7)) === 4) ip = ip.slice(7);
  return ip;
}

/**
 * Parses one forwarded address into a canonical IP literal, or returns null when the
 * value is not a well-formed IPv4/IPv6 address. Accepts optional brackets, an optional
 * port and optional surrounding quotes; hostnames/garbage are rejected.
 */
function sanitizeForwardedIp(raw: string | undefined | null): string | null {
  let s = (raw ?? "").trim();
  if (!s || s.length > 128) return null;
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) s = s.slice(1, -1).trim();
  if (!s) return null;
  let host = s;
  let port: string | undefined;
  if (s.startsWith("[")) {
    const end = s.indexOf("]");
    if (end < 0) return null;
    host = s.slice(1, end);
    const rest = s.slice(end + 1);
    if (rest) {
      if (!/^:\d{1,5}$/.test(rest)) return null;
      port = rest.slice(1);
    }
  } else {
    const firstColon = s.indexOf(":");
    const lastColon = s.lastIndexOf(":");
    if (firstColon >= 0 && firstColon === lastColon) {
      const maybeHost = s.slice(0, lastColon);
      const maybePort = s.slice(lastColon + 1);
      if (isIP(maybeHost) === 4 && /^\d{1,5}$/.test(maybePort)) {
        host = maybeHost;
        port = maybePort;
      }
    }
  }
  if (port !== undefined) {
    const portNum = Number(port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) return null;
  }
  const version = isIP(host);
  if (version !== 4 && version !== 6) return null;
  return normalizeIpAddress(host);
}

/**
 * Normalizes a trusted-proxy allowlist from a comma-separated env string or an array.
 * Invalid entries are ignored; duplicates are removed. Supports exact IPv4/IPv6 only
 * (no CIDR ranges, no hostnames, no wildcards).
 */
export function parseTrustedProxyIps(
  raw: string | readonly string[] | null | undefined,
): string[] {
  if (!raw) return [];
  const parts = typeof raw === "string" ? raw.split(",") : raw;
  const out: string[] = [];
  for (const part of parts) {
    const ip = sanitizeForwardedIp(part);
    if (ip && !out.includes(ip)) out.push(ip);
  }
  return out;
}

export function extractClientKeyForRateLimit(params: {
  remoteAddress: string | undefined | null;
  getHeader?: (name: string) => string | undefined | null;
  /**
   * Explicit trusted reverse-proxy IPs (comma-separated string or array). When omitted,
   * `env[TRUSTED_PROXY_IPS_ENV]` is used. Default (empty) trusts the socket only.
   */
  trustedProxies?: string | readonly string[] | null;
  /** Optional env bag, e.g. `process.env`, read for TEDCUB_TRUSTED_PROXY_IPS. */
  env?: Record<string, string | undefined> | null;
  /**
   * Exact single client-IP header to read from a trusted proxy. When omitted,
   * `env[TRUSTED_PROXY_CLIENT_HEADER_ENV]` is used; when that is unset/unsupported the
   * default is `x-forwarded-for`. Only this header is ever consulted.
   */
  clientHeader?: string | null;
}): string {
  // Only the socket peer address is trustworthy by default. Client-supplied
  // X-Forwarded-For / CF-Connecting-IP / X-Real-IP headers can be rotated freely and
  // must never split a single attacker into many independent rate-limit buckets.
  const remote = normalizeIpAddress(params.remoteAddress ?? "") || "unknown";
  const configured =
    params.trustedProxies !== undefined
      ? params.trustedProxies
      : params.env?.[TRUSTED_PROXY_IPS_ENV];
  const trusted = parseTrustedProxyIps(configured);
  if (trusted.length === 0 || !trusted.includes(remote)) {
    // Untrusted (or default socket-only): forwarded headers are ignored completely.
    return remote;
  }
  const getHeader = params.getHeader;
  if (!getHeader) return remote;

  // The immediate peer is an explicitly trusted reverse proxy. By default only
  // X-Forwarded-For is consumed; other forwarding headers (CF-Connecting-IP,
  // True-Client-IP, X-Real-IP) are ignored because a generic proxy may pass attacker
  // supplied values straight through. An operator who knows their proxy sets one of
  // those headers must opt in explicitly via clientHeader / TEDCUB_TRUSTED_PROXY_CLIENT_HEADER.
  const clientHeader = resolveTrustedProxyClientHeader(
    params.clientHeader !== undefined
      ? params.clientHeader
      : params.env?.[TRUSTED_PROXY_CLIENT_HEADER_ENV],
  );
  const rawClientIdentity = getHeader(clientHeader);
  if (typeof rawClientIdentity === "string" && rawClientIdentity.trim()) {
    const hops = rawClientIdentity
      .split(",")
      .map((hop) => sanitizeForwardedIp(hop))
      .filter((hop): hop is string => hop !== null);
    // Walk the chain right-to-left (closest to our trusted proxy first), skipping hops
    // that are themselves trusted proxies. The first other valid address is the client;
    // attacker-prepended entries on the left never win over the proxy-appended right.
    for (let i = hops.length - 1; i >= 0; i -= 1) {
      if (!trusted.includes(hops[i])) return hops[i];
    }
  }
  // No usable forwarded identity: fall back to the socket peer (the proxy itself).
  return remote;
}

export class LanLoginRateLimiter {
  private readonly perClient = new Map<
    string,
    { failures: number; windowStartMs: number; lockedUntilMs: number }
  >();
  private globalFailures = 0;
  private globalWindowStartMs = 0;
  private globalLockedUntilMs = 0;

  private readonly windowMs: number;
  private readonly maxFailuresBeforeLock: number;
  private readonly baseLockMs: number;
  private readonly maxLockMs: number;
  private readonly globalWindowMs: number;
  private readonly globalMaxFailures: number;
  private readonly globalBaseLockMs: number;
  private readonly globalMaxLockMs: number;

  constructor(opts?: {
    windowMs?: number;
    maxFailuresBeforeLock?: number;
    baseLockMs?: number;
    maxLockMs?: number;
    globalWindowMs?: number;
    globalMaxFailures?: number;
    globalBaseLockMs?: number;
    globalMaxLockMs?: number;
  }) {
    this.windowMs = opts?.windowMs ?? 15 * 60_000;
    this.maxFailuresBeforeLock = opts?.maxFailuresBeforeLock ?? 5;
    this.baseLockMs = opts?.baseLockMs ?? 30_000;
    this.maxLockMs = opts?.maxLockMs ?? 15 * 60_000;
    this.globalWindowMs = opts?.globalWindowMs ?? 10 * 60_000;
    this.globalMaxFailures = opts?.globalMaxFailures ?? 20;
    this.globalBaseLockMs = opts?.globalBaseLockMs ?? 60_000;
    this.globalMaxLockMs = opts?.globalMaxLockMs ?? 5 * 60_000;
  }

  check(clientKey: string, nowMs = Date.now()): { allowed: boolean; retryAfterSec: number } {
    let waitMs = 0;
    if (this.globalLockedUntilMs > nowMs) {
      waitMs = Math.max(waitMs, this.globalLockedUntilMs - nowMs);
    }
    const entry = this.perClient.get(clientKey);
    if (entry && entry.lockedUntilMs > nowMs) {
      waitMs = Math.max(waitMs, entry.lockedUntilMs - nowMs);
    }
    if (waitMs > 0) {
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(waitMs / 1000)) };
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  recordFailure(clientKey: string, nowMs = Date.now()): { locked: boolean; retryAfterSec: number } {
    this.prune(nowMs);

    // Per-client failure window & exponential backoff
    let entry = this.perClient.get(clientKey);
    if (!entry || nowMs - entry.windowStartMs > this.windowMs) {
      entry = { failures: 0, windowStartMs: nowMs, lockedUntilMs: 0 };
    }
    entry.failures += 1;
    let waitMs = 0;
    if (entry.failures >= this.maxFailuresBeforeLock) {
      const over = entry.failures - this.maxFailuresBeforeLock;
      const lockMs = Math.min(this.maxLockMs, this.baseLockMs * 2 ** Math.min(over, 6));
      entry.lockedUntilMs = Math.max(entry.lockedUntilMs, nowMs + lockMs);
      waitMs = Math.max(waitMs, entry.lockedUntilMs - nowMs);
    }
    this.perClient.set(clientKey, entry);

    // Global anti-XFF-spoofing failure bucket
    if (nowMs - this.globalWindowStartMs > this.globalWindowMs) {
      this.globalFailures = 0;
      this.globalWindowStartMs = nowMs;
    }
    this.globalFailures += 1;
    if (this.globalFailures >= this.globalMaxFailures) {
      const globalOver = Math.floor((this.globalFailures - this.globalMaxFailures) / 5);
      const gLockMs = Math.min(this.globalMaxLockMs, this.globalBaseLockMs * 2 ** Math.min(globalOver, 4));
      this.globalLockedUntilMs = Math.max(this.globalLockedUntilMs, nowMs + gLockMs);
      waitMs = Math.max(waitMs, this.globalLockedUntilMs - nowMs);
    }

    if (waitMs > 0) {
      return { locked: true, retryAfterSec: Math.max(1, Math.ceil(waitMs / 1000)) };
    }
    return { locked: false, retryAfterSec: 0 };
  }

  recordSuccess(clientKey: string): void {
    this.perClient.delete(clientKey);
    this.globalFailures = 0;
    this.globalLockedUntilMs = 0;
  }

  resetAll(): void {
    this.perClient.clear();
    this.globalFailures = 0;
    this.globalWindowStartMs = 0;
    this.globalLockedUntilMs = 0;
  }

  private prune(nowMs: number): void {
    if (this.perClient.size < 256) return;
    for (const [key, entry] of this.perClient.entries()) {
      if (nowMs - entry.windowStartMs > this.windowMs && entry.lockedUntilMs <= nowMs) {
        this.perClient.delete(key);
      }
    }
    // Deliberately no size-based eviction here: entries that are still locked or whose
    // failure window has not expired yet are the only brute-force protection we have.
    // Evicting them would hand an attacker a fresh failure budget (and clear locks).
  }
}

export function isAllowedLocalOrLanOrigin(
  origin: string,
  lanEnabled: boolean,
  customRemoteUrl?: string | null,
  expectedPort?: number | string | null,
): boolean {
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  // Loopback origins (including CORS preflight from a local browser page) use the same
  // strict allowlist as local-desktop trust: only the actual service port (or its
  // scheme-default form) and the Vite dev port 5178. Arbitrary localhost ports must
  // never be reflected with credentials, even when LAN access is enabled.
  if (isLoopbackHostname(parsed.hostname.toLowerCase())) {
    return isLoopbackOriginHeader(origin, expectedPort);
  }
  if (!lanEnabled) return false;
  if (customRemoteUrl) {
    try {
      const customParsed = new URL(customRemoteUrl);
      if (parsed.origin === customParsed.origin) {
        return true;
      }
    } catch {
      // ignore invalid stored custom URL
    }
  }
  const host = parsed.hostname;
  const originPort = parsed.port || (parsed.protocol === "https:" ? "443" : "80");
  const expectedPortStr = expectedPort ? String(expectedPort) : "";
  const portMatches =
    !expectedPortStr ||
    originPort === expectedPortStr ||
    originPort === "5178" ||
    originPort === "80" ||
    originPort === "443";
  if (!portMatches) return false;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    const kind = classifyIpv4Kind(host);
    return kind === "lan" || kind === "tailscale";
  }
  if (host.endsWith(".local") || host.endsWith(".ts.net")) {
    return true;
  }
  return false;
}

export function parseCookieHeader(cookieHeader: string | undefined | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

/**
 * Returns true for paths pointing into well-known credential directories, regardless of
 * whether they use POSIX ("/") or Windows ("\\") separators. Case variants are folded
 * to lower-case before matching.
 */
export function isSensitiveSecretPath(absPath: string): boolean {
  return sharedIsSensitiveSecretPath(absPath);
}

const LAN_ALLOWED_EXACT_GET = new Set([
  "/api/health",
  "/api/lan/status",
  "/api/runtime/capabilities",
  "/api/runtime/traffic-light",
  "/api/providers",
  "/api/models",
  "/api/personas",
  "/api/skills",
  "/api/sops",
  "/api/templates",
  "/api/workflows",
  "/api/search/messages",
  "/api/trails",
  "/api/browser/proxy",
  "/api/artifacts/meta",
  "/api/artifacts/content",
  "/api/artifacts/raw",
  "/api/plugins/ios-simulator/status",
  "/api/plugins/android-emulator/status",
  "/api/plugins/blender-studio/status",
]);

const LAN_ALLOWED_EXACT_POST = new Set([
  "/api/lan/login",
  "/api/lan/logout",
  "/api/chats/draft/messages/stream",
  "/api/prompts/optimize",
  "/api/prompts/next-steps",
]);

/**
 * Centralized default-deny LAN route capability policy for non-loopback requests.
 * Any route NOT explicitly allowed here fails closed with HTTP 403 for LAN clients,
 * preventing host-mutating routes (archive, git, setup, plugins, diagnostics, auth,
 * workspace root binding, terminal, extensions, config) from ever leaking to LAN.
 */
export function isLanRouteAllowed(rawMethod: string, rawPath: string): boolean {
  const method = rawMethod.toUpperCase();
  const reqPath = rawPath.split("?")[0];

  if (method === "GET" && LAN_ALLOWED_EXACT_GET.has(reqPath)) return true;
  if (method === "POST" && LAN_ALLOWED_EXACT_POST.has(reqPath)) return true;

  // Scoped OpenAPI v1 routes enforce their own token RBAC & room allowlists.
  if (reqPath === "/api/v1/openapi.json" || reqPath.startsWith("/api/v1/")) return true;
  // Inbound webhooks enforce their own HMAC-SHA256 + exposeToNetwork + rate/body limits.
  if (method === "POST" && reqPath.startsWith("/api/hooks/in/")) return true;

  // Uploads & voice transcription
  if (reqPath === "/api/uploads" || reqPath.startsWith("/api/uploads/")) {
    return method === "GET" || method === "POST" || method === "DELETE";
  }
  if (reqPath.startsWith("/api/asr/")) {
    return method === "GET" || method === "POST";
  }

  // Read-only metadata / usage / schedules / goals / squads / personas
  if (
    method === "GET" &&
    (reqPath.startsWith("/api/personas/") ||
      reqPath.startsWith("/api/usage") ||
      reqPath.startsWith("/api/schedules") ||
      reqPath.startsWith("/api/goals") ||
      reqPath.startsWith("/api/squads") ||
      reqPath.startsWith("/api/templates/") ||
      reqPath.startsWith("/api/workflows/") ||
      reqPath.startsWith("/api/skills/"))
  ) {
    return true;
  }

  // Chat rooms & messaging (explicitly excluding desktop-only host workspace & room auth mutation)
  if (reqPath === "/api/rooms" || reqPath.startsWith("/api/rooms/")) {
    if (
      /^\/api\/rooms\/[^/]+\/workspace(?:\/|$)/.test(reqPath) &&
      method !== "GET"
    ) {
      return false;
    }
    if (/^\/api\/rooms\/[^/]+\/auth(?:\/|$)/.test(reqPath) && method !== "GET") {
      return false;
    }
    return (
      method === "GET" ||
      method === "POST" ||
      method === "PATCH" ||
      method === "PUT" ||
      method === "DELETE"
    );
  }

  // Fork / A-B compare & room schedules/goals actions
  if (
    (reqPath.startsWith("/api/schedules/") ||
      reqPath.startsWith("/api/goals/") ||
      reqPath.startsWith("/api/squads/")) &&
    (method === "POST" || method === "PATCH" || method === "DELETE")
  ) {
    return true;
  }

  return false;
}

/**
 * Validates Origin / Sec-Fetch-Site headers on mutating LAN-cookie requests to block
 * cross-site and same-host cross-port CSRF (since SameSite=Lax cookies are shared across ports).
 */
export function isValidLanCsrfOrigin(input: {
  originHeader?: string;
  secFetchSiteHeader?: string;
  hostHeader?: string;
}): boolean {
  const sfs = (input.secFetchSiteHeader || "").trim().toLowerCase();
  if (sfs && sfs !== "same-origin" && sfs !== "none") {
    return false;
  }
  const origin = (input.originHeader || "").trim();
  if (origin) {
    const host = (input.hostHeader || "").trim().toLowerCase();
    if (!host) return false;
    try {
      const parsed = new URL(origin);
      if (parsed.host.toLowerCase() !== host) {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * True for UNC paths ("\\server\share", "//server/share") and Win32 device /
 * extended-length paths ("\\?\C:\...", "\\.\PhysicalDrive0", "\??\C:\...").
 * These must be rejected before any filesystem probe (existsSync/realpathSync), because
 * probing them can trigger SMB authentication or device I/O.
 */
export function isUncOrDevicePath(rawPath: string): boolean {
  const trimmed = rawPath.trim();
  if (!trimmed) return false;
  // Any two leading separators (in any combination) form a UNC path or device prefix.
  if (/^[\\/]{2}/.test(trimmed)) return true;
  // NT object-manager device paths such as \??\C:\...
  if (/^\\\?\?\\/.test(trimmed)) return true;
  return false;
}

export class LanAccessManager {
  private readonly filePath: string;
  private config: LanAccessConfig;

  constructor(dataDir: string) {
    this.filePath = path.join(dataDir, "lan-access.json");
    this.config = this.loadOrInit();
  }

  private loadOrInit(): LanAccessConfig {
    const fallback: LanAccessConfig = {
      enabled: false,
      passcode: generateSixDigitPasscode(),
      sessionSecret: generateSecret(),
      sleepGuardMode: "ac-only",
      sleepGuardIdleMinutes: DEFAULT_SLEEP_GUARD_IDLE_MINUTES,
      customRemoteUrl: "",
      updatedAt: new Date().toISOString(),
    };
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8")) as Partial<LanAccessConfig>;
        const passcode =
          typeof parsed.passcode === "string" && /^\d{4,12}$/.test(parsed.passcode.trim())
            ? parsed.passcode.trim()
            : fallback.passcode;
        const sessionSecret =
          typeof parsed.sessionSecret === "string" && parsed.sessionSecret.trim().length >= 32
            ? parsed.sessionSecret.trim()
            : fallback.sessionSecret;
        const customUrlNorm = normalizeCustomRemoteUrl(parsed.customRemoteUrl);
        const customRemoteUrl = customUrlNorm.error ? "" : customUrlNorm.value;
        const loaded: LanAccessConfig = {
          enabled: Boolean(parsed.enabled),
          passcode,
          sessionSecret,
          sleepGuardMode: normalizeSleepGuardMode(parsed.sleepGuardMode),
          sleepGuardIdleMinutes: normalizeSleepGuardIdleMinutes(parsed.sleepGuardIdleMinutes),
          customRemoteUrl,
          updatedAt:
            typeof parsed.updatedAt === "string" && parsed.updatedAt.trim()
              ? parsed.updatedAt
              : fallback.updatedAt,
        };
        if (
          passcode !== parsed.passcode ||
          sessionSecret !== parsed.sessionSecret ||
          loaded.sleepGuardMode !== parsed.sleepGuardMode ||
          loaded.sleepGuardIdleMinutes !== parsed.sleepGuardIdleMinutes ||
          loaded.customRemoteUrl !== parsed.customRemoteUrl
        ) {
          this.persist(loaded);
        }
        return loaded;
      }
    } catch {
      // fall back to fresh defaults
    }
    this.persist(fallback);
    return fallback;
  }

  private persist(next: LanAccessConfig): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(next, null, 2), { mode: 0o600 });
    } catch {
      // non-fatal if directory is temporarily read-only
    }
  }

  getConfig(): LanAccessConfig {
    return { ...this.config };
  }

  getEffectiveSleepGuardMode(): GlobalSleepGuardMode {
    return this.config.enabled ? this.config.sleepGuardMode : "off";
  }

  getEffectiveSleepGuardIdleMs(): number {
    if (!this.config.enabled || this.config.sleepGuardMode === "off") return 0;
    return this.config.sleepGuardIdleMinutes * 60_000;
  }

  updateConfig(patch: {
    enabled?: boolean;
    sleepGuardMode?: GlobalSleepGuardMode;
    sleepGuardIdleMinutes?: number;
    customRemoteUrl?: string;
  }): LanAccessConfig {
    let nextCustomRemoteUrl = this.config.customRemoteUrl;
    if (patch.customRemoteUrl !== undefined) {
      const normalized = normalizeCustomRemoteUrl(patch.customRemoteUrl);
      if (normalized.error) {
        throw new Error(normalized.error);
      }
      nextCustomRemoteUrl = normalized.value;
    }
    const next: LanAccessConfig = {
      ...this.config,
      ...(typeof patch.enabled === "boolean" ? { enabled: patch.enabled } : {}),
      ...(patch.sleepGuardMode !== undefined
        ? { sleepGuardMode: normalizeSleepGuardMode(patch.sleepGuardMode) }
        : {}),
      ...(patch.sleepGuardIdleMinutes !== undefined
        ? { sleepGuardIdleMinutes: normalizeSleepGuardIdleMinutes(patch.sleepGuardIdleMinutes) }
        : {}),
      customRemoteUrl: nextCustomRemoteUrl,
      updatedAt: new Date().toISOString(),
    };
    this.config = next;
    this.persist(next);
    return { ...next };
  }

  rotatePasscode(): LanAccessConfig {
    const next: LanAccessConfig = {
      ...this.config,
      passcode: generateSixDigitPasscode(),
      sessionSecret: generateSecret(),
      updatedAt: new Date().toISOString(),
    };
    this.config = next;
    this.persist(next);
    return { ...next };
  }

  getPairingToken(): string {
    return crypto
      .createHmac("sha256", this.config.sessionSecret)
      .update(`pair:${this.config.passcode}`)
      .digest("hex")
      .slice(0, 24);
  }

  verifyPasscode(input: string): boolean {
    const trimmed = input.trim();
    if (!trimmed) return false;
    return timingSafeEqualText(trimmed, this.config.passcode);
  }

  verifyPairingToken(input: string): boolean {
    const trimmed = input.trim();
    if (!trimmed) return false;
    return timingSafeEqualText(trimmed, this.getPairingToken());
  }

  issueSessionCookieValue(nowMs = Date.now()): string {
    const expMs = nowMs + SESSION_TTL_MS;
    const sig = crypto
      .createHmac("sha256", this.config.sessionSecret)
      .update(`session:${expMs}`)
      .digest("hex");
    return `${expMs}.${sig}`;
  }

  verifySessionCookieValue(raw: string | undefined | null, nowMs = Date.now()): boolean {
    if (!raw) return false;
    const dot = raw.indexOf(".");
    if (dot <= 0) return false;
    const expStr = raw.slice(0, dot);
    const sig = raw.slice(dot + 1);
    const expMs = Number.parseInt(expStr, 10);
    if (!Number.isFinite(expMs) || expMs <= nowMs) return false;
    const expected = crypto
      .createHmac("sha256", this.config.sessionSecret)
      .update(`session:${expMs}`)
      .digest("hex");
    return timingSafeEqualText(sig, expected);
  }

  isRequestAuthenticated(params: {
    cookieHeader?: string | null;
  }): boolean {
    // Ordinary LAN API calls are authenticated ONLY by the HMAC-signed session cookie
    // issued by POST /api/lan/login. The 6-digit passcode and pairToken are never
    // accepted as a general-purpose bearer/header credential.
    const cookies = parseCookieHeader(params.cookieHeader);
    return this.verifySessionCookieValue(cookies[LAN_SESSION_COOKIE_NAME]);
  }

  buildEndpoints(port: number): LanInterfaceEndpoint[] {
    const pairToken = this.getPairingToken();
    const endpoints: LanInterfaceEndpoint[] = listNonLoopbackIpv4Interfaces().map((iface) => {
      const url = `http://${iface.ip}:${port}`;
      return {
        interfaceName: iface.interfaceName,
        ip: iface.ip,
        kind: iface.kind,
        url,
        pairUrl: `${url}/?pair=${encodeURIComponent(pairToken)}`,
      };
    });
    if (this.config.customRemoteUrl) {
      const customUrl = this.config.customRemoteUrl;
      endpoints.push({
        interfaceName: "custom",
        ip: "custom",
        kind: "custom",
        url: customUrl,
        pairUrl: `${customUrl}/?pair=${encodeURIComponent(pairToken)}`,
      });
    }
    return endpoints;
  }
}

export class LanListenerManager {
  private readonly servers = new Map<string, http.Server>();
  private readonly errors = new Map<string, string>();
  private refreshTimer: NodeJS.Timeout | null = null;
  private disposed = false;

  constructor(
    private readonly opts: {
      fetch: (req: Request, env?: unknown) => Response | Promise<Response>;
      port: number;
      mainBindHost: string;
      logger?: Pick<Console, "log" | "warn">;
      onServerCreated?: (server: http.Server) => void;
    },
  ) {}

  private isMainWildcard(): boolean {
    const h = this.opts.mainBindHost.trim();
    return h === "0.0.0.0" || h === "::";
  }

  sync(enabled: boolean): LanListenerStatus {
    if (this.disposed) {
      return { boundIps: [], errors: {} };
    }
    if (!enabled) {
      this.stopRefreshTimer();
      this.closeAll();
      return { boundIps: [], errors: {} };
    }
    if (this.isMainWildcard()) {
      this.stopRefreshTimer();
      return {
        boundIps: listNonLoopbackIpv4Interfaces().map((i) => i.ip),
        errors: {},
      };
    }

    this.ensureRefreshTimer();
    const desiredIps = new Set(listNonLoopbackIpv4Interfaces().map((i) => i.ip));

    for (const [ip, srv] of this.servers.entries()) {
      if (!desiredIps.has(ip)) {
        this.closeServer(ip, srv);
      }
    }
    for (const ip of Array.from(this.errors.keys())) {
      if (!desiredIps.has(ip)) {
        this.errors.delete(ip);
      }
    }

    for (const ip of desiredIps) {
      if (this.servers.has(ip)) continue;
      try {
        const srv = createAdaptorServer({
          fetch: this.opts.fetch,
          hostname: ip,
        }) as http.Server;
        if ("requestTimeout" in srv) {
          (srv as { requestTimeout: number }).requestTimeout = LAN_HTTP_REQUEST_TIMEOUT_MS;
        }
        if ("headersTimeout" in srv) {
          (srv as { headersTimeout: number }).headersTimeout = LAN_HTTP_HEADERS_TIMEOUT_MS;
        }
        if ("timeout" in srv) {
          (srv as { timeout: number }).timeout = 0;
        }
        this.opts.onServerCreated?.(srv);
        srv.on("error", (err: NodeJS.ErrnoException) => {
          const msg = err?.message || String(err);
          this.errors.set(ip, msg);
          this.opts.logger?.warn?.(`[LanAccess] Failed to bind ${ip}:${this.opts.port}: ${msg}`);
          if (this.servers.get(ip) === srv) {
            this.servers.delete(ip);
          }
        });
        srv.listen(this.opts.port, ip, () => {
          this.errors.delete(ip);
          this.opts.logger?.log?.(`[LanAccess] Listening on http://${ip}:${this.opts.port}`);
        });
        this.servers.set(ip, srv);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.errors.set(ip, msg);
      }
    }

    return this.getStatus();
  }

  getStatus(): LanListenerStatus {
    return {
      boundIps: Array.from(this.servers.keys()),
      errors: Object.fromEntries(this.errors.entries()),
    };
  }

  dispose(): void {
    this.disposed = true;
    this.stopRefreshTimer();
    this.closeAll();
  }

  private ensureRefreshTimer(): void {
    if (this.refreshTimer) return;
    this.refreshTimer = setInterval(() => {
      if (!this.disposed) {
        this.sync(true);
      }
    }, 15_000);
    this.refreshTimer.unref?.();
  }

  private stopRefreshTimer(): void {
    if (!this.refreshTimer) return;
    clearInterval(this.refreshTimer);
    this.refreshTimer = null;
  }

  private closeServer(ip: string, srv: http.Server): void {
    this.servers.delete(ip);
    try {
      (srv as unknown as { closeAllConnections?: () => void }).closeAllConnections?.();
      srv.close();
    } catch {
      // ignore
    }
  }

  private closeAll(): void {
    for (const [ip, srv] of this.servers.entries()) {
      this.closeServer(ip, srv);
    }
    this.errors.clear();
  }
}
