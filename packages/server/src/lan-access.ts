import crypto from "node:crypto";
import fs from "node:fs";
import type http from "node:http";
import os from "node:os";
import path from "node:path";
import { createAdaptorServer } from "@hono/node-server";
import type { GlobalSleepGuardMode } from "./sleep-guard.js";

export interface LanAccessConfig {
  enabled: boolean;
  passcode: string;
  sessionSecret: string;
  sleepGuardMode: GlobalSleepGuardMode;
  sleepGuardIdleMinutes: number;
  updatedAt: string;
}

export interface LanInterfaceEndpoint {
  interfaceName: string;
  ip: string;
  kind: "lan" | "tailscale" | "other";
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

export function isAllowedLocalOrLanOrigin(origin: string, lanEnabled: boolean): boolean {
  if (/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(origin)) {
    return true;
  }
  if (!lanEnabled) return false;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    const host = parsed.hostname;
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
      const kind = classifyIpv4Kind(host);
      return kind === "lan" || kind === "tailscale";
    }
    if (host.endsWith(".local") || host.endsWith(".ts.net")) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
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
        const loaded: LanAccessConfig = {
          enabled: Boolean(parsed.enabled),
          passcode,
          sessionSecret,
          sleepGuardMode: normalizeSleepGuardMode(parsed.sleepGuardMode),
          sleepGuardIdleMinutes: normalizeSleepGuardIdleMinutes(parsed.sleepGuardIdleMinutes),
          updatedAt:
            typeof parsed.updatedAt === "string" && parsed.updatedAt.trim()
              ? parsed.updatedAt
              : fallback.updatedAt,
        };
        if (
          passcode !== parsed.passcode ||
          sessionSecret !== parsed.sessionSecret ||
          loaded.sleepGuardMode !== parsed.sleepGuardMode ||
          loaded.sleepGuardIdleMinutes !== parsed.sleepGuardIdleMinutes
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
  }): LanAccessConfig {
    const next: LanAccessConfig = {
      ...this.config,
      ...(typeof patch.enabled === "boolean" ? { enabled: patch.enabled } : {}),
      ...(patch.sleepGuardMode !== undefined
        ? { sleepGuardMode: normalizeSleepGuardMode(patch.sleepGuardMode) }
        : {}),
      ...(patch.sleepGuardIdleMinutes !== undefined
        ? { sleepGuardIdleMinutes: normalizeSleepGuardIdleMinutes(patch.sleepGuardIdleMinutes) }
        : {}),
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
    authorizationHeader?: string | null;
    passcodeHeader?: string | null;
  }): boolean {
    const cookies = parseCookieHeader(params.cookieHeader);
    if (this.verifySessionCookieValue(cookies[LAN_SESSION_COOKIE_NAME])) {
      return true;
    }
    if (params.passcodeHeader && this.verifyPasscode(params.passcodeHeader)) {
      return true;
    }
    const auth = (params.authorizationHeader ?? "").trim();
    if (/^Bearer\s+/i.test(auth)) {
      const token = auth.replace(/^Bearer\s+/i, "").trim();
      if (this.verifyPasscode(token) || this.verifyPairingToken(token)) {
        return true;
      }
    }
    return false;
  }

  buildEndpoints(port: number): LanInterfaceEndpoint[] {
    const pairToken = this.getPairingToken();
    return listNonLoopbackIpv4Interfaces().map((iface) => {
      const url = `http://${iface.ip}:${port}`;
      return {
        interfaceName: iface.interfaceName,
        ip: iface.ip,
        kind: iface.kind,
        url,
        pairUrl: `${url}/?pair=${encodeURIComponent(pairToken)}`,
      };
    });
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
          (srv as { requestTimeout: number }).requestTimeout = 0;
        }
        if ("timeout" in srv) {
          (srv as { timeout: number }).timeout = 0;
        }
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
