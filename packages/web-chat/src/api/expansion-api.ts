/**
 * Domain API client for 100x Expansion capabilities (QW-1~4, SE-2/4, NS-1~6).
 * Kept modular outside the 4,391-line monolith api.ts (SE-1).
 */

async function jsonReq<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string })?.error || `HTTP ${res.status}`);
  }
  return data as T;
}

export interface StructuredSearchHit {
  roomId: string;
  roomName: string;
  roomModel?: string;
  messageId: string;
  role: string;
  senderName?: string;
  excerpt: string;
  createdAt: number;
}

export interface TurnTraceSummary {
  traceId: string;
  roomId: string;
  turnId: string;
  provider?: string;
  model?: string;
  startedAt: string;
  totalDurationMs: number;
  ttftMs?: number;
  kvCacheHitRate?: number;
  spans: Array<{
    spanId: string;
    name: string;
    category: string;
    startMs: number;
    endMs: number;
    durationMs: number;
    status: "ok" | "error";
  }>;
}

export interface EvalSuiteSummary {
  id: string;
  name: string;
  description: string;
  builtin?: boolean;
  cases: Array<{ id: string; name: string; prompt: string }>;
}

export interface EvalRunSummary {
  runId: string;
  suiteId: string;
  suiteName: string;
  modelLabel: string;
  startedAt: string;
  totalCases: number;
  passedCases: number;
  passRate: number;
  avgDurationMs: number;
}

export interface HubBundleSummary {
  id: string;
  name: string;
  version: string;
  author: string;
  category: string;
  description: string;
  tags: string[];
  capabilities: Record<string, boolean | undefined>;
}

export const expansionApi = {
  getPluginRuntimeStatus: () =>
    jsonReq<{
      activeSkillCount: number;
      activeHookCount: number;
      activeMcpCount: number;
      skillPromptBytes: number;
      recentHookRuns: Array<{ pluginName: string; event: string; ok: boolean; durationMs: number; error?: string }>;
    }>("/api/local-plugins/runtime-status"),

  searchStructured: (q: string, limit = 40) =>
    jsonReq<{ total: number; hits: StructuredSearchHit[] }>(
      `/api/archive/search-structured?q=${encodeURIComponent(q)}&limit=${limit}`,
    ),

  getRoomTraces: (roomId: string) =>
    jsonReq<{ roomId: string; total: number; traces: TurnTraceSummary[] }>(
      `/api/rooms/${encodeURIComponent(roomId)}/traces`,
    ),

  timeTravelFork: (roomId: string, body: { upToMessageId?: string; name?: string }) =>
    jsonReq<{ ok: boolean; forkedMessageCount: number; room: { id: string; name: string } }>(
      `/api/rooms/${encodeURIComponent(roomId)}/time-travel-fork`,
      { method: "POST", body: JSON.stringify(body) },
    ),

  getGatewayStatus: () =>
    jsonReq<{
      ok: boolean;
      protocols: string[];
      endpoints: Record<string, string>;
      activeProvider?: string;
      activeModel?: string;
      modelCount: number;
    }>("/api/gateway/status"),

  listEvalSuites: () => jsonReq<{ suites: EvalSuiteSummary[] }>("/api/eval/suites"),

  listEvalRuns: () => jsonReq<{ runs: EvalRunSummary[] }>("/api/eval/runs"),

  runEvalSuite: (suiteId: string, outputsByCaseId?: Record<string, string>) =>
    jsonReq<{ ok: boolean; report: EvalRunSummary }>(
      `/api/eval/suites/${encodeURIComponent(suiteId)}/run`,
      { method: "POST", body: JSON.stringify(outputsByCaseId ? { outputsByCaseId } : {}) },
    ),

  listHubCatalog: (q?: string) =>
    jsonReq<{ total: number; bundles: HubBundleSummary[] }>(
      `/api/hub/catalog${q ? `?q=${encodeURIComponent(q)}` : ""}`,
    ),

  installHubBundle: (bundleId: string) =>
    jsonReq<{ ok: boolean; name: string; version: string; highRiskCapabilities: string[] }>(
      "/api/hub/install",
      { method: "POST", body: JSON.stringify({ bundleId }) },
    ),

  getSyncStatus: () =>
    jsonReq<{
      ok: boolean;
      algorithm: string;
      zeroPlaintextCloud: boolean;
      lastRevision: string | null;
      lastSyncedAt: string | null;
      roomCount: number;
    }>("/api/sync/status"),

  encryptSyncSnapshot: (passphrase: string) =>
    jsonReq<{ ok: boolean; envelope: Record<string, unknown> }>("/api/sync/encrypt-snapshot", {
      method: "POST",
      body: JSON.stringify({ passphrase }),
    }),
};
