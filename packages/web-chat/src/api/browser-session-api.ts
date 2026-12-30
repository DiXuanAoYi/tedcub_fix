import type { NativeBrowserCookieRecord } from "../shell-bridge";

export interface SessionJwtInsightDto {
  source: "cookie" | "localStorage";
  name: string;
  expiresAt: number | null;
  subject?: string;
  issuer?: string;
  expired: boolean;
  expiringSoon: boolean;
}

export interface SessionHealthSummaryDto {
  status: "healthy" | "expiring_soon" | "expired" | "empty";
  totalCookies: number;
  expiredCookies: number;
  expiringSoonCookies: number;
  sessionOnlyCookies: number;
  earliestExpiry: number | null;
  jwtInsights: SessionJwtInsightDto[];
}

export interface SessionSnapshotMetaDto {
  id: string;
  name: string;
  domain: string;
  profileId?: string;
  tags: string[];
  notes?: string;
  createdAt: number;
  updatedAt: number;
  cookieCount: number;
  localStorageCount: number;
  health: SessionHealthSummaryDto;
}

export interface SessionSnapshotPayloadDto {
  origin?: string;
  cookies: NativeBrowserCookieRecord[];
  localStorage?: Array<{ key: string; value: string }>;
  sessionStorage?: Array<{ key: string; value: string }>;
}

export interface PrivacyGuardConfigDto {
  enabled: boolean;
  blockAiPlaintextCookies: boolean;
  protectedDomains: string[];
}

export interface SessionAuditEntryDto {
  id: string;
  ts: number;
  actor: "user" | "mcp" | "cdp_sync" | "system";
  action: string;
  domain?: string;
  snapshotId?: string;
  allowed: boolean;
  detail?: string;
}

export interface SessionDiffResultDto {
  cookiesAdded: Array<{ name: string; domain: string; path: string }>;
  cookiesRemoved: Array<{ name: string; domain: string; path: string }>;
  cookiesChanged: Array<{ name: string; domain: string; path: string; fields: string[] }>;
  localStorageAdded: string[];
  localStorageRemoved: string[];
  localStorageChanged: string[];
}

export interface ExternalCdpBrowserInfoDto {
  port: number;
  browser: string;
  protocolVersion?: string;
  userAgent?: string;
  webSocketDebuggerUrl?: string;
  openTabsCount: number;
  sampleDomains: string[];
}

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as T & { ok?: boolean; error?: string };
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

export const browserSessionApi = {
  listSnapshots(domain?: string) {
    const q = domain ? `?domain=${encodeURIComponent(domain)}` : "";
    return req<{
      ok: boolean;
      snapshots: SessionSnapshotMetaDto[];
      privacyGuard: PrivacyGuardConfigDto;
    }>(`/api/browser/sessions${q}`);
  },

  saveSnapshot(input: {
    id?: string;
    name: string;
    domain: string;
    profileId?: string;
    tags?: string[];
    notes?: string;
    payload: SessionSnapshotPayloadDto;
  }) {
    return req<{ ok: boolean; snapshot: SessionSnapshotMetaDto }>("/api/browser/sessions", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  decryptSnapshot(id: string) {
    return req<{
      ok: boolean;
      meta: SessionSnapshotMetaDto;
      payload: SessionSnapshotPayloadDto;
    }>(`/api/browser/sessions/${encodeURIComponent(id)}/decrypt`, {
      method: "POST",
    });
  },

  deleteSnapshot(id: string) {
    return req<{ ok: boolean }>(`/api/browser/sessions/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  diffSnapshots(baseId: string, targetId: string) {
    return req<{ ok: boolean; diff: SessionDiffResultDto }>("/api/browser/sessions/diff", {
      method: "POST",
      body: JSON.stringify({ baseId, targetId }),
    });
  },

  getPrivacyGuard(limit = 50) {
    return req<{
      ok: boolean;
      privacyGuard: PrivacyGuardConfigDto;
      auditLog: SessionAuditEntryDto[];
    }>(`/api/browser/sessions/privacy-guard?limit=${limit}`);
  },

  updatePrivacyGuard(patch: Partial<PrivacyGuardConfigDto>) {
    return req<{ ok: boolean; privacyGuard: PrivacyGuardConfigDto }>(
      "/api/browser/sessions/privacy-guard",
      {
        method: "PUT",
        body: JSON.stringify(patch),
      },
    );
  },

  probeExternalCdp(ports?: number[]) {
    const q = ports?.length ? `?ports=${encodeURIComponent(ports.join(","))}` : "";
    return req<{ ok: boolean; browsers: ExternalCdpBrowserInfoDto[] }>(
      `/api/browser/sessions/external-cdp/probe${q}`,
    );
  },

  fetchExternalCdpCookies(port: number, domain?: string) {
    return req<{
      ok: boolean;
      browser: string;
      cookies: NativeBrowserCookieRecord[];
      domains: string[];
    }>("/api/browser/sessions/external-cdp/fetch-cookies", {
      method: "POST",
      body: JSON.stringify({ port, domain }),
    });
  },
};
