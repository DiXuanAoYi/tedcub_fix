/**
 * Domain API client for Built-in Browser 100x Expansion routes (`/api/builtin-browser/*`).
 */

export interface AdblockConfigDto {
  enabled: boolean;
  blockTrackers: boolean;
  cosmeticFilter: boolean;
  customBlockRules: string[];
  allowlistedSites: string[];
}

export interface AdblockStatsDto {
  totalBlocked: number;
  byDomain: Record<string, number>;
  lastBlockedAt: number | null;
}

export interface AdblockNativePayloadDto {
  enabled: boolean;
  blockDomains: string[];
  allowSites: string[];
  cosmeticCss: string;
}

export interface UserscriptRecordDto {
  id: string;
  enabled: boolean;
  builtin?: boolean;
  code: string;
  meta: {
    name: string;
    namespace: string;
    version: string;
    description: string;
    matches: string[];
    excludes: string[];
    runAt: "document-start" | "document-end" | "document-idle";
    grants: string[];
  };
  updatedAt: number;
}

export interface NetworkMockRuleDto {
  id: string;
  enabled: boolean;
  name: string;
  urlPattern: string;
  method: string;
  status: number;
  responseHeaders: Record<string, string>;
  responseBody: string;
  delayMs: number;
  updatedAt: number;
}

export interface CapturedNetworkEntryDto {
  id: string;
  url: string;
  method: string;
  status: number;
  durationMs: number;
  contentType?: string;
  requestHeaders?: Record<string, string>;
  requestBody?: string;
  responseHeaders?: Record<string, string>;
  responseBody?: string;
  mocked?: boolean;
  startedAt: number;
}

export interface PageWatchChangeEventDto {
  id: string;
  watchId: string;
  detectedAt: number;
  addedLines: number;
  removedLines: number;
  beforeSnippet: string;
  afterSnippet: string;
  summary: string;
}

export interface PageWatchRecordDto {
  id: string;
  url: string;
  label: string;
  selector: string;
  intervalMinutes: number;
  enabled: boolean;
  lastHash: string | null;
  lastText: string;
  lastCheckedAt: number | null;
  lastChangedAt: number | null;
  unreadChanges: number;
  history: PageWatchChangeEventDto[];
  createdAt: number;
}

export interface BrowserArchiveHitDto {
  id: string;
  url: string;
  title: string;
  domain: string;
  excerpt: string;
  tags: string[];
  savedAt: number;
  highlightCount: number;
}

export interface BrowserArchiveDetailDto extends BrowserArchiveHitDto {
  markdown: string;
  highlights: Array<{ id: string; text: string; note?: string; createdAt: number }>;
  updatedAt: number;
}

export interface MultiTabComparisonRowDto {
  tabId: string;
  title: string;
  url: string;
  domain: string;
  wordCount: number;
  headings: string[];
  keyMetrics: string[];
  excerpt: string;
}

export interface MultiTabMatrixDto {
  question: string;
  generatedAt: number;
  rows: MultiTabComparisonRowDto[];
  markdownTable: string;
}

async function jsonReq<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
  return data as T;
}

export const browserExpansionApi = {
  // Adblock
  getAdblock: () =>
    jsonReq<{ ok: boolean; config: AdblockConfigDto; stats: AdblockStatsDto; nativePayload: AdblockNativePayloadDto }>(
      "/api/builtin-browser/adblock",
    ),
  updateAdblock: (patch: Partial<AdblockConfigDto>) =>
    jsonReq<{ ok: boolean; config: AdblockConfigDto; nativePayload: AdblockNativePayloadDto }>(
      "/api/builtin-browser/adblock",
      { method: "PUT", body: JSON.stringify(patch) },
    ),
  toggleAdblockAllowlist: (site: string) =>
    jsonReq<{ ok: boolean; allowlisted: boolean; config: AdblockConfigDto; nativePayload: AdblockNativePayloadDto }>(
      "/api/builtin-browser/adblock/allowlist-toggle",
      { method: "POST", body: JSON.stringify({ site }) },
    ),
  recordAdblockHit: (domain: string, count = 1) =>
    jsonReq<{ ok: boolean; stats: AdblockStatsDto }>("/api/builtin-browser/adblock/record-blocked", {
      method: "POST",
      body: JSON.stringify({ domain, count }),
    }),

  // Userscripts
  listUserscripts: () => jsonReq<{ ok: boolean; scripts: UserscriptRecordDto[] }>("/api/builtin-browser/userscripts"),
  matchUserscripts: (url: string) =>
    jsonReq<{ ok: boolean; payloads: Array<{ id: string; name: string; runAt: string; payload: string }> }>(
      `/api/builtin-browser/userscripts/match?url=${encodeURIComponent(url)}`,
    ),
  saveUserscript: (input: { id?: string; code: string; enabled?: boolean }) =>
    jsonReq<{ ok: boolean; script?: UserscriptRecordDto; error?: string }>("/api/builtin-browser/userscripts", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  toggleUserscript: (id: string, enabled: boolean) =>
    jsonReq<{ ok: boolean; script?: UserscriptRecordDto }>(`/api/builtin-browser/userscripts/${encodeURIComponent(id)}/toggle`, {
      method: "PATCH",
      body: JSON.stringify({ enabled }),
    }),
  deleteUserscript: (id: string) =>
    jsonReq<{ ok: boolean }>(`/api/builtin-browser/userscripts/${encodeURIComponent(id)}`, { method: "DELETE" }),

  // Bilingual translate
  translateSegments: (
    segments: string[],
    targetLang = "zh-CN",
    options?: {
      engine?: "auto" | "edge" | "google" | "mymemory" | "custom";
      customUrl?: string;
      customKey?: string;
      customModel?: string;
    },
  ) =>
    jsonReq<{
      ok: boolean;
      targetLang: string;
      engineUsed?: string;
      translations: string[];
      error?: string;
    }>("/api/builtin-browser/translate", {
      method: "POST",
      body: JSON.stringify({ segments, targetLang, ...(options ?? {}) }),
    }),

  // Video subtitles server-side fetcher (bypasses page CORS for VTT / SRT / YouTube timedtext)
  fetchSubtitles: (url: string) =>
    jsonReq<{
      ok: boolean;
      cues: Array<{ start: number; end?: number; text: string }>;
      error?: string;
    }>("/api/builtin-browser/subtitles/fetch", {
      method: "POST",
      body: JSON.stringify({ url }),
    }),

  // Multi-Tab Research
  synthesizeMultiTab: (pages: Array<{ tabId: string; title: string; url: string; text: string }>, question?: string) =>
    jsonReq<{ ok: boolean; matrix: MultiTabMatrixDto }>("/api/builtin-browser/research/synthesize", {
      method: "POST",
      body: JSON.stringify({ pages, question }),
    }),

  // Network Studio
  listNetworkMocks: () =>
    jsonReq<{ ok: boolean; rules: NetworkMockRuleDto[]; hookScript: string }>("/api/builtin-browser/network/mocks"),
  saveNetworkMock: (rule: Partial<NetworkMockRuleDto> & { urlPattern: string }) =>
    jsonReq<{ ok: boolean; rule?: NetworkMockRuleDto; hookScript?: string; error?: string }>(
      "/api/builtin-browser/network/mocks",
      { method: "POST", body: JSON.stringify(rule) },
    ),
  deleteNetworkMock: (id: string) =>
    jsonReq<{ ok: boolean; hookScript?: string }>(`/api/builtin-browser/network/mocks/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  generateNetworkCode: (payload: { entry?: CapturedNetworkEntryDto; entries?: CapturedNetworkEntryDto[]; rootName?: string }) =>
    jsonReq<{ ok: boolean; curl: string; typescript: string; har?: Record<string, unknown> }>(
      "/api/builtin-browser/network/codegen",
      { method: "POST", body: JSON.stringify(payload) },
    ),

  // Page Watch
  listWatches: () => jsonReq<{ ok: boolean; watches: PageWatchRecordDto[] }>("/api/builtin-browser/watches"),
  createWatch: (input: {
    url: string;
    label?: string;
    selector?: string;
    intervalMinutes?: number;
    initialText?: string;
    triggerSopId?: string;
    triggerRoomId?: string;
    triggerPrompt?: string;
  }) =>
    jsonReq<{ ok: boolean; watch?: PageWatchRecordDto; error?: string }>("/api/builtin-browser/watches", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  checkWatchNow: (id: string, text?: string) =>
    jsonReq<{ ok: boolean; watch?: PageWatchRecordDto; changed?: boolean; event?: PageWatchChangeEventDto | null; error?: string }>(
      `/api/builtin-browser/watches/${encodeURIComponent(id)}/check`,
      { method: "POST", body: JSON.stringify({ text }) },
    ),
  deleteWatch: (id: string) =>
    jsonReq<{ ok: boolean }>(`/api/builtin-browser/watches/${encodeURIComponent(id)}`, { method: "DELETE" }),

  // Read-Later Archive (SQLite FTS5)
  searchArchive: (q = "", limit = 40) =>
    jsonReq<{ ok: boolean; items: BrowserArchiveHitDto[] }>(
      `/api/builtin-browser/archive?q=${encodeURIComponent(q)}&limit=${limit}`,
    ),
  getArchiveItem: (id: string) =>
    jsonReq<{ ok: boolean; item?: BrowserArchiveDetailDto }>(`/api/builtin-browser/archive/${encodeURIComponent(id)}`),
  saveArchiveSnapshot: (input: {
    url: string;
    title?: string;
    markdown: string;
    excerpt?: string;
    tags?: string[];
    highlight?: { text: string; note?: string };
  }) =>
    jsonReq<{ ok: boolean; item?: BrowserArchiveDetailDto; error?: string }>("/api/builtin-browser/archive", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  deleteArchiveItem: (id: string) =>
    jsonReq<{ ok: boolean }>(`/api/builtin-browser/archive/${encodeURIComponent(id)}`, { method: "DELETE" }),

  // Browser MCP JSON-RPC, security config & Multi-Profile isolation verification
  callMcpRpc: (method: string, params: Record<string, unknown> = {}) =>
    jsonReq<Record<string, unknown>>("/api/builtin-browser/mcp", {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method, params }),
    }),
  getMcpConfig: () =>
    jsonReq<{
      ok: boolean;
      mcpUrl: string;
      toolRpcUrl: string;
      toolCount: number;
      security: { readOnly: boolean; requireToken: boolean; token: string };
      activeClients: Array<{ clientName: string; lastAction: string; tabId?: string; profileId?: string; ts: number }>;
      snippets: { claudeCode: string; codexCli: string; geminiCli: string };
    }>("/api/builtin-browser/mcp/config"),
  updateMcpSecurity: (patch: { readOnly?: boolean; requireToken?: boolean; rotateToken?: boolean }) =>
    jsonReq<{ ok: boolean; security: { readOnly: boolean; requireToken: boolean; token: string } }>(
      "/api/builtin-browser/mcp/security",
      { method: "PUT", body: JSON.stringify(patch) },
    ),
  verifyProfileIsolation: () =>
    jsonReq<{
      ok: boolean;
      checkedAt: string;
      totalProfiles: number;
      isolatedAll: boolean;
      allProxied: boolean;
      checks: Array<{
        profileId: string;
        provider: string;
        accountId: string;
        hasDedicatedProxy: boolean;
        isolatedStorage: boolean;
        risk: "low" | "medium" | "high";
        note: string;
      }>;
    }>("/api/builtin-browser/profiles/verify-isolation", { method: "POST" }),
};
