import fs from "node:fs";
import path from "node:path";

export interface GithubMirrorItem {
  id: string;
  label: string;
  prefix: string;
  enabled: boolean;
  builtin?: boolean;
}

export interface PersistedGithubMirrorsConfig {
  /** Preferred mirror ID to try first (defaults to "direct" for users with proxies / good network). */
  preferredMirrorId: string;
  /** Optional custom mirror prefix (e.g. https://my-gh-proxy.example.com/) */
  customPrefix?: string;
  mirrors: GithubMirrorItem[];
  updatedAt?: string;
}

export interface GithubCandidateUrl {
  mirrorId: string;
  mirrorLabel: string;
  url: string;
}

export const BUILTIN_GITHUB_MIRRORS: readonly GithubMirrorItem[] = [
  { id: "direct", label: "GitHub 官方直连（默认）", prefix: "", enabled: true, builtin: true },
  { id: "ghfast", label: "国内镜像 1 (ghfast.top)", prefix: "https://ghfast.top/", enabled: true, builtin: true },
  { id: "gh-proxy", label: "国内镜像 2 (gh-proxy.com)", prefix: "https://gh-proxy.com/", enabled: true, builtin: true },
  { id: "ghproxy-net", label: "国内镜像 3 (ghproxy.net)", prefix: "https://ghproxy.net/", enabled: true, builtin: true },
];

export function normalizeMirrorPrefix(raw?: string): string {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "";
  try {
    const u = new URL(trimmed);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    return trimmed.endsWith("/") ? trimmed : `${trimmed}/`;
  } catch {
    return "";
  }
}

export function isGithubUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl.trim()).hostname.toLowerCase();
    return (
      host === "github.com" ||
      host === "api.github.com" ||
      host === "raw.githubusercontent.com" ||
      host === "objects.githubusercontent.com" ||
      host === "release-assets.githubusercontent.com" ||
      host.endsWith(".githubusercontent.com")
    );
  } catch {
    return false;
  }
}

export function applyGithubMirrorPrefix(rawUrl: string, prefix: string): string {
  const cleanUrl = rawUrl.trim();
  const cleanPrefix = normalizeMirrorPrefix(prefix);
  if (!cleanPrefix || !isGithubUrl(cleanUrl)) return cleanUrl;
  return `${cleanPrefix}${cleanUrl}`;
}

export function defaultGithubMirrorsConfig(): PersistedGithubMirrorsConfig {
  return {
    preferredMirrorId: "direct",
    customPrefix: "",
    mirrors: BUILTIN_GITHUB_MIRRORS.map((m) => ({ ...m })),
  };
}

let globalGithubMirrorStoreRef: GithubMirrorConfigStore | null = null;
let cachedSpeedRanking: {
  ts: number;
  order: string[];
  latencies: Record<string, { ok: boolean; latencyMs: number }>;
} | null = null;

export function setGlobalGithubMirrorStore(store: GithubMirrorConfigStore): void {
  globalGithubMirrorStoreRef = store;
}

export function getGlobalGithubMirrorStore(): GithubMirrorConfigStore | null {
  return globalGithubMirrorStoreRef;
}

export function clearGithubMirrorSpeedCache(): void {
  cachedSpeedRanking = null;
}

export function buildGithubCandidateUrls(
  rawUrl: string,
  preferredMirrorId?: string,
  configOverride?: PersistedGithubMirrorsConfig,
): GithubCandidateUrl[] {
  const clean = rawUrl.trim();
  if (!isGithubUrl(clean)) {
    return [{ mirrorId: "direct", mirrorLabel: "直连", url: clean }];
  }
  const cfg = configOverride ?? globalGithubMirrorStoreRef?.load() ?? defaultGithubMirrorsConfig();
  const enabledList: GithubMirrorItem[] = [];
  const customPrefix = normalizeMirrorPrefix(cfg.customPrefix);
  if (customPrefix) {
    enabledList.push({
      id: "custom",
      label: `自定义镜像 (${new URL(customPrefix).host})`,
      prefix: customPrefix,
      enabled: true,
    });
  }
  for (const m of cfg.mirrors) {
    if (m.enabled) enabledList.push(m);
  }
  if (enabledList.length === 0) {
    enabledList.push(...BUILTIN_GITHUB_MIRRORS);
  }
  const prefer = preferredMirrorId || cfg.preferredMirrorId || "direct";
  const ordered = [
    ...enabledList.filter((m) => m.id === prefer),
    ...enabledList.filter((m) => m.id !== prefer),
  ];

  const seen = new Set<string>();
  const out: GithubCandidateUrl[] = [];
  for (const m of ordered) {
    const candidate = applyGithubMirrorPrefix(clean, m.prefix);
    if (!seen.has(candidate)) {
      seen.add(candidate);
      out.push({ mirrorId: m.id, mirrorLabel: m.label, url: candidate });
    }
  }
  return out;
}

/**
 * Smart GitHub mirror failover iterator:
 * 1) Always attempts the preferred source first (defaults to GitHub Direct so proxy users stay fast).
 * 2) If the primary source fails (network timeout, blocked, 404/no resource), automatically runs a
 *    concurrent speed probe across all remaining enabled mirrors (cached 5 min), sorts reachable
 *    mirrors fastest-first, and lets the caller try them sequentially until one succeeds.
 */
export async function iterateSmartGithubMirrors<T>(
  rawUrl: string,
  attempt: (candidate: GithubCandidateUrl, meta: { isPrimary: boolean; speedTested: boolean }) => Promise<T>,
  options?: {
    preferredMirrorId?: string;
    onSpeedTestStart?: () => void;
    onMirrorFallback?: (failedLabel: string, reason: string, nextLabel?: string) => void;
  },
): Promise<{ result: T; used: GithubCandidateUrl }> {
  const allCandidates = buildGithubCandidateUrls(rawUrl, options?.preferredMirrorId);
  if (allCandidates.length === 0) {
    throw new Error("未找到可用的下载源");
  }

  const primary = allCandidates[0];
  let lastError: unknown = null;

  try {
    const result = await attempt(primary, { isPrimary: true, speedTested: false });
    return { result, used: primary };
  } catch (err) {
    lastError = err;
  }

  const remaining = allCandidates.slice(1);
  if (remaining.length === 0) {
    throw lastError instanceof Error ? lastError : new Error(String(lastError || "下载失败"));
  }

  // Primary failed -> run or reuse 5-minute cached auto-speed-test to sort fallback mirrors fastest-first!
  let orderedFallbacks = [...remaining];
  if (isGithubUrl(rawUrl)) {
    const cacheValid = cachedSpeedRanking && Date.now() - cachedSpeedRanking.ts < 5 * 60_000;
    let speedMap: Record<string, { ok: boolean; latencyMs: number }>;
    if (cacheValid && cachedSpeedRanking) {
      speedMap = cachedSpeedRanking.latencies;
    } else {
      options?.onSpeedTestStart?.();
      const probed = await probeGithubMirrors();
      speedMap = {};
      for (const r of probed) {
        speedMap[r.id] = { ok: r.ok, latencyMs: r.latencyMs };
      }
      cachedSpeedRanking = {
        ts: Date.now(),
        order: probed
          .slice()
          .sort((a, b) => (a.ok === b.ok ? a.latencyMs - b.latencyMs : a.ok ? -1 : 1))
          .map((r) => r.id),
        latencies: speedMap,
      };
    }

    orderedFallbacks.sort((a, b) => {
      const sa = speedMap[a.mirrorId];
      const sb = speedMap[b.mirrorId];
      const aOk = sa?.ok ? 1 : 0;
      const bOk = sb?.ok ? 1 : 0;
      if (aOk !== bOk) return bOk - aOk;
      return (sa?.latencyMs ?? 99999) - (sb?.latencyMs ?? 99999);
    });
  }

  options?.onMirrorFallback?.(
    primary.mirrorLabel,
    lastError instanceof Error ? lastError.message : String(lastError || "失败"),
    orderedFallbacks[0]?.mirrorLabel,
  );

  for (let i = 0; i < orderedFallbacks.length; i++) {
    const cand = orderedFallbacks[i];
    try {
      const result = await attempt(cand, { isPrimary: false, speedTested: true });
      return { result, used: cand };
    } catch (err) {
      lastError = err;
      options?.onMirrorFallback?.(
        cand.mirrorLabel,
        err instanceof Error ? err.message : String(err || "失败"),
        orderedFallbacks[i + 1]?.mirrorLabel,
      );
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError || "所有镜像源均失败"));
}

export class GithubMirrorConfigStore {
  constructor(public readonly filePath: string) {}

  load(): PersistedGithubMirrorsConfig {
    const base = defaultGithubMirrorsConfig();
    try {
      if (!fs.existsSync(this.filePath)) return base;
      const raw = JSON.parse(fs.readFileSync(this.filePath, "utf8")) as Record<string, any>;
      if (!raw || typeof raw !== "object") return base;
      const rawMirrors: GithubMirrorItem[] = Array.isArray(raw.mirrors)
        ? raw.mirrors
            .filter((m: any) => m && typeof m.id === "string" && typeof m.label === "string")
            .map((m: any) => ({
              id: String(m.id).trim(),
              label: String(m.label).trim().slice(0, 64),
              prefix: m.id === "direct" ? "" : normalizeMirrorPrefix(m.prefix),
              enabled: m.enabled !== false,
              builtin: Boolean(m.builtin),
            }))
        : base.mirrors;
      const merged = [...rawMirrors];
      for (const b of BUILTIN_GITHUB_MIRRORS) {
        if (!merged.some((m) => m.id === b.id)) merged.push({ ...b });
      }
      return {
        preferredMirrorId:
          typeof raw.preferredMirrorId === "string" && raw.preferredMirrorId.trim()
            ? raw.preferredMirrorId.trim()
            : base.preferredMirrorId,
        customPrefix: normalizeMirrorPrefix(raw.customPrefix),
        mirrors: merged,
        updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : undefined,
      };
    } catch {
      return base;
    }
  }

  save(patch: Partial<PersistedGithubMirrorsConfig>): PersistedGithubMirrorsConfig {
    const prev = this.load();
    const nextMirrors = Array.isArray(patch.mirrors)
      ? patch.mirrors
          .filter((m) => m && typeof m.id === "string")
          .map((m) => ({
            id: m.id.trim(),
            label: (m.label || m.id).trim().slice(0, 64),
            prefix: m.id === "direct" ? "" : normalizeMirrorPrefix(m.prefix),
            enabled: m.enabled !== false,
            builtin: Boolean(m.builtin),
          }))
      : prev.mirrors;
    const next: PersistedGithubMirrorsConfig = {
      preferredMirrorId:
        typeof patch.preferredMirrorId === "string" && patch.preferredMirrorId.trim()
          ? patch.preferredMirrorId.trim()
          : prev.preferredMirrorId,
      customPrefix:
        patch.customPrefix !== undefined
          ? normalizeMirrorPrefix(patch.customPrefix)
          : prev.customPrefix,
      mirrors: nextMirrors.length > 0 ? nextMirrors : defaultGithubMirrorsConfig().mirrors,
      updatedAt: new Date().toISOString(),
    };
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, `${JSON.stringify(next, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    clearGithubMirrorSpeedCache();
    return next;
  }
}

export async function probeGithubMirrors(
  config?: PersistedGithubMirrorsConfig,
): Promise<Array<{ id: string; label: string; ok: boolean; latencyMs: number; status?: number }>> {
  const testTarget = "https://raw.githubusercontent.com/octocat/Hello-World/master/README";
  const candidates = buildGithubCandidateUrls(testTarget, undefined, config);
  return Promise.all(
    candidates.map(async (c) => {
      const t0 = Date.now();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      try {
        const res = await fetch(c.url, {
          method: "HEAD",
          headers: { "User-Agent": "Tedcub-Mirror-Probe/1.0" },
          signal: ctrl.signal,
        });
        clearTimeout(timer);
        return {
          id: c.mirrorId,
          label: c.mirrorLabel,
          ok: res.ok,
          status: res.status,
          latencyMs: Date.now() - t0,
        };
      } catch {
        clearTimeout(timer);
        return {
          id: c.mirrorId,
          label: c.mirrorLabel,
          ok: false,
          latencyMs: Date.now() - t0,
        };
      }
    }),
  );
}
