/**
 * Universal Backend Context-Window Probing, Caching & Overflow Error Parser.
 *
 * Works across llama.cpp, Ollama, vLLM, SGLang, LM Studio, ZenGate, 9Router, and OpenAI-compatible
 * remote/cloud APIs without hardcoding any vendor or model name.
 *
 * Precedence (strongest -> weakest):
 *   1. Authoritative runtime rejection parsed from an overflow error (`source: "error"`)
 *   2. Live backend metadata probe (`/models`, `/props`, Ollama `/api/ps` & `/api/show`)
 *   3. Catalog metadata from `availableModels`
 */

const MIN_VALID_CONTEXT_WINDOW = 2048;
const MAX_VALID_CONTEXT_WINDOW = 2_000_000;
const DEFAULT_OLLAMA_UNCONFIRMED_CAP = 32_768;

export const PROBE_POSITIVE_TTL_MS = 5 * 60 * 1000;
export const PROBE_MISS_TTL_MS = 60 * 1000;
export const ERROR_LIMIT_TTL_MS = 30 * 60 * 1000;

const KNOWN_CLOUD_SAAS_HOSTS = new Set([
  "api.openai.com",
  "api.anthropic.com",
  "generativelanguage.googleapis.com",
  "api.deepseek.com",
  "dashscope.aliyuncs.com",
  "dashscope-intl.aliyuncs.com",
  "openrouter.ai",
  "api.groq.com",
  "api.mistral.ai",
  "api.together.xyz",
  "api.fireworks.ai",
  "api.x.ai",
  "api.perplexity.ai",
  "api.moonshot.cn",
  "api.moonshot.ai",
  "open.bigmodel.cn",
  "ark.cn-beijing.volces.com",
]);

function normalizePositiveInt(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value.replace(/[,_\s]/g, "")) : NaN;
  if (!Number.isFinite(n)) return null;
  const rounded = Math.floor(n);
  if (rounded < MIN_VALID_CONTEXT_WINDOW || rounded > MAX_VALID_CONTEXT_WINDOW) return null;
  return rounded;
}

export function normalizeEndpointOrigin(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  return trimmed.replace(/\/v1(?:\/.*)?$/i, "").replace(/\/+$/, "");
}

export function buildContextWindowCacheKey(mode: string, baseUrl: string, model: string): string {
  const cleanMode = (mode || "unknown").trim().toLowerCase();
  const cleanBase = normalizeEndpointOrigin(baseUrl).toLowerCase() || "default";
  const cleanModel = (model || "default").trim().toLowerCase();
  return `${cleanMode}::${cleanBase}::${cleanModel}`;
}

/**
 * Skips `/props` probe on well-known cloud SaaS hosts (saves a wasted 404 round-trip),
 * while allowing loopback, LAN, IP, tunnel (`trycloudflare`, `ngrok`), and self-hosted domains.
 */
export function shouldProbePropsEndpoint(baseUrl: string): boolean {
  try {
    const parsed = new URL(baseUrl.trim());
    const host = parsed.hostname.toLowerCase();
    return !KNOWN_CLOUD_SAAS_HOSTS.has(host);
  } catch {
    return false;
  }
}

/**
 * Detects context-window overflow rejections across llama.cpp, vLLM, SGLang, Ollama,
 * OpenAI, Anthropic, Gemini, and OpenAI-compatible relays while avoiding TPM rate-limit 429s.
 */
export function isContextOverflowError(errorText?: string | null): boolean {
  const msg = String(errorText || "").trim();
  if (!msg) return false;
  if (/\b429\b|rate.?limit|per\s+minute|\btpm\b/i.test(msg)) return false;
  return (
    /exceeds?\s+(?:the\s+)?(?:available\s+)?(?:max(?:imum)?\s+)?context\s+(?:size|window|length)/i.test(msg) ||
    /context[_\s-]?length[_\s-]?exceeded/i.test(msg) ||
    /maximum\s+context\s+(?:length|size|window)\s+(?:is|of)/i.test(msg) ||
    /prompt\s+(?:is\s+)?too\s+long/i.test(msg) ||
    /input\s+(?:length|tokens?)\s+exceeds?\s+(?:the\s+)?(?:max|maximum|limit|context)/i.test(msg) ||
    /request\s+\(\d[\d,]*\s*tokens?\)\s+exceeds/i.test(msg) ||
    /tokens?\s+exceed(?:s|ed)?\s+(?:the\s+)?(?:available|maximum|max|model'?s?)?\s*(?:context|limit|window)/i.test(msg) ||
    /please\s+reduce\s+(?:the\s+length\s+of\s+)?(?:the\s+)?(?:messages|prompt|input)/i.test(msg) ||
    /range\s+of\s+input\s+length\s+should\s+be/i.test(msg) ||
    /n_ctx\s+(?:exceeded|is\s+too\s+small)/i.test(msg)
  );
}

/**
 * Extracts the server-reported hard context window size (e.g. `32768`) from an overflow error message.
 */
export function parseContextWindowFromError(errorText?: string | null): number | null {
  const msg = String(errorText || "").trim();
  if (!msg || !isContextOverflowError(msg)) return null;
  const patterns: RegExp[] = [
    /exceeds?\s+(?:the\s+)?(?:available\s+)?(?:max(?:imum)?\s+)?context\s+(?:size|window|length)\s*\(\s*([\d,]+)\s*(?:tokens?)?\s*\)/i,
    /maximum\s+context\s+(?:length|size|window)\s+(?:is|of)\s*([\d,]+)/i,
    /prompt\s+(?:is\s+)?too\s+long\s*:\s*[\d,]+\s*tokens?\s*>\s*([\d,]+)/i,
    /exceeds?\s+(?:the\s+)?(?:max(?:imum)?\s+)?(?:context|limit|window)(?:\s+size|\s+length)?\s*(?:of|:)?\s*([\d,]+)\s*tokens?/i,
    /range\s+of\s+input\s+length\s+should\s+be\s*\[?\s*\d+\s*,\s*([\d,]+)\s*\]?/i,
  ];
  for (const re of patterns) {
    const m = msg.match(re);
    if (m?.[1]) {
      const parsed = normalizePositiveInt(m[1]);
      if (parsed !== null) return parsed;
    }
  }
  return null;
}

/**
 * Reads the real active context window from an individual `/v1/models` entry.
 * Deliberately prefers runtime `n_ctx` / `loaded_context_length` / `max_model_len` over
 * `n_ctx_train` (training max is often much larger than the loaded server window).
 */
export function extractContextWindowFromModelEntry(entry: Record<string, unknown>): number | null {
  const meta =
    entry.meta && typeof entry.meta === "object" && !Array.isArray(entry.meta)
      ? (entry.meta as Record<string, unknown>)
      : null;
  const limit =
    entry.limit && typeof entry.limit === "object" && !Array.isArray(entry.limit)
      ? (entry.limit as Record<string, unknown>)
      : null;
  const topProvider =
    entry.top_provider && typeof entry.top_provider === "object" && !Array.isArray(entry.top_provider)
      ? (entry.top_provider as Record<string, unknown>)
      : null;

  const candidates = [
    entry.loaded_context_length,
    meta?.n_ctx,
    entry.n_ctx,
    entry.max_model_len,
    entry.context_window,
    entry.context_length,
    entry.max_context_length,
    entry.max_input_tokens,
    limit?.context,
    topProvider?.context_length,
  ];
  for (const raw of candidates) {
    const parsed = normalizePositiveInt(raw);
    if (parsed !== null) return parsed;
  }
  return null;
}

/**
 * Extracts active `n_ctx` from llama.cpp `/props` response.
 */
export function extractContextWindowFromProps(payload: Record<string, unknown>): number | null {
  const dgs =
    payload.default_generation_settings &&
    typeof payload.default_generation_settings === "object" &&
    !Array.isArray(payload.default_generation_settings)
      ? (payload.default_generation_settings as Record<string, unknown>)
      : null;
  const candidates = [dgs?.n_ctx, payload.n_ctx, payload.context_window, payload.max_model_len];
  for (const raw of candidates) {
    const parsed = normalizePositiveInt(raw);
    if (parsed !== null) return parsed;
  }
  return null;
}

function normalizeModelTag(id: string): string {
  const clean = id.trim().toLowerCase();
  if (!clean) return "";
  return clean.includes(":") ? clean : `${clean}:latest`;
}

/**
 * Extracts exact live loaded `context_length` from Ollama `/api/ps` for `modelId`.
 */
export function extractContextWindowFromOllamaPs(
  payload: Record<string, unknown>,
  modelId?: string,
): number | null {
  const models = Array.isArray(payload.models) ? payload.models : [];
  if (models.length === 0) return null;
  const rawTarget = modelId ? modelId.trim().toLowerCase() : "";
  const target = rawTarget ? normalizeModelTag(rawTarget) : "";
  let match: unknown;
  if (target) {
    match = models.find((item) => {
      if (!item || typeof item !== "object") return false;
      const rec = item as Record<string, unknown>;
      const name = String(rec.name || rec.model || "");
      return normalizeModelTag(name) === target;
    });
    if (!match && !rawTarget.includes(":")) {
      const baseMatches = models.filter((item) => {
        if (!item || typeof item !== "object") return false;
        const rec = item as Record<string, unknown>;
        const name = String(rec.name || rec.model || "").trim().toLowerCase();
        return name.split(":")[0] === rawTarget;
      });
      if (baseMatches.length === 1) match = baseMatches[0];
    }
  } else if (models.length === 1) {
    match = models[0];
  }
  if (!match || typeof match !== "object") return null;
  const rec = match as Record<string, unknown>;
  return normalizePositiveInt(rec.context_length ?? rec.n_ctx ?? rec.num_ctx);
}

/**
 * Extracts context window from Ollama `/api/show`.
 * Explicit `num_ctx` in `parameters` is trusted verbatim; otherwise `model_info.*.context_length`
 * is conservatively capped at 32,768 because Ollama's runtime default may be far below training max.
 */
export function extractContextWindowFromOllamaShow(
  payload: Record<string, unknown>,
  unconfirmedCap = DEFAULT_OLLAMA_UNCONFIRMED_CAP,
): number | null {
  if (typeof payload.parameters === "string") {
    const m = payload.parameters.match(/^\s*num_ctx\s+(\d+)/im);
    if (m?.[1]) {
      const explicit = normalizePositiveInt(m[1]);
      if (explicit !== null) return explicit;
    }
  }
  const info =
    payload.model_info && typeof payload.model_info === "object" && !Array.isArray(payload.model_info)
      ? (payload.model_info as Record<string, unknown>)
      : null;
  if (info) {
    for (const [k, v] of Object.entries(info)) {
      if (k.toLowerCase().endsWith(".context_length")) {
        const trained = normalizePositiveInt(v);
        if (trained !== null) {
          return Math.min(trained, unconfirmedCap);
        }
      }
    }
  }
  return null;
}

export interface ProbeContextWindowParams {
  mode: string;
  baseUrl: string;
  apiKey?: string;
  model: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

function buildAuthHeaders(apiKey?: string): Record<string, string> {
  const clean = (apiKey || "").trim();
  if (!clean || clean === "local-no-key" || clean === "ollama-local") return {};
  return { Authorization: `Bearer ${clean}` };
}

export async function probeEndpointContextWindow(
  params: ProbeContextWindowParams,
): Promise<number | null> {
  const baseUrl = params.baseUrl.trim().replace(/\/+$/, "");
  if (!baseUrl) return null;
  const origin = normalizeEndpointOrigin(baseUrl);
  const fetchImpl = params.fetchFn ?? fetch;
  const timeoutMs = Math.max(300, Math.min(5000, params.timeoutMs ?? 1800));

  const fetchJson = async (url: string, init?: RequestInit): Promise<Record<string, unknown> | null> => {
    try {
      const res = await fetchImpl(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) return null;
      const json = await res.json();
      return json && typeof json === "object" && !Array.isArray(json)
        ? (json as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  };

  if (params.mode === "ollama") {
    if (!origin) return null;
    const ps = await fetchJson(`${origin}/api/ps`);
    if (ps) {
      const liveCtx = extractContextWindowFromOllamaPs(ps, params.model);
      if (liveCtx !== null) return liveCtx;
    }
    if (params.model.trim()) {
      const show = await fetchJson(`${origin}/api/show`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: params.model.trim() }),
      });
      if (show) {
        const showCtx = extractContextWindowFromOllamaShow(show);
        if (showCtx !== null) return showCtx;
      }
    }
    return null;
  }

  // OpenAI-compatible / llama.cpp / vLLM / SGLang / LM Studio / custom proxies
  const headers = buildAuthHeaders(params.apiKey);
  const modelsUrl = /\/models$/i.test(baseUrl) ? baseUrl : `${baseUrl}/models`;
  const modelsPayload = await fetchJson(modelsUrl, { headers });
  if (modelsPayload) {
    const rawList = Array.isArray(modelsPayload.data)
      ? modelsPayload.data
      : Array.isArray(modelsPayload.models)
        ? modelsPayload.models
        : [];
    const targetLower = params.model.trim().toLowerCase();
    const matched =
      (targetLower
        ? rawList.find((item) => {
            if (!item || typeof item !== "object") return false;
            const rec = item as Record<string, unknown>;
            const id = String(rec.id || rec.name || rec.model || "").trim().toLowerCase();
            return id === targetLower;
          })
        : undefined) ?? (rawList.length === 1 ? rawList[0] : undefined);
    if (matched && typeof matched === "object") {
      const ctx = extractContextWindowFromModelEntry(matched as Record<string, unknown>);
      if (ctx !== null) return ctx;
    }
  }

  if (origin && shouldProbePropsEndpoint(baseUrl)) {
    const propsPayload = await fetchJson(`${origin}/props`, { headers });
    if (propsPayload) {
      const ctx = extractContextWindowFromProps(propsPayload);
      if (ctx !== null) return ctx;
    }
  }

  return null;
}

export interface CachedContextWindow {
  contextWindow: number;
  source: "probe" | "error";
  updatedAt: number;
}

interface CacheEntry {
  contextWindow: number | null;
  source: "probe" | "error" | "miss";
  expiresAt: number;
  updatedAt: number;
}

export class ContextWindowCache {
  private readonly entries = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, Promise<number | null>>();
  private readonly now: () => number;

  constructor(options?: { now?: () => number }) {
    this.now = options?.now ?? (() => Date.now());
  }

  get(mode: string, baseUrl: string, model: string): CachedContextWindow | null {
    const key = buildContextWindowCacheKey(mode, baseUrl, model);
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (this.now() >= entry.expiresAt) {
      this.entries.delete(key);
      return null;
    }
    if (entry.contextWindow === null || entry.source === "miss") return null;
    return {
      contextWindow: entry.contextWindow,
      source: entry.source,
      updatedAt: entry.updatedAt,
    };
  }

  /**
   * Stores an authoritative runtime rejection cap parsed from a server overflow error.
   * Always takes the tighter (smaller) limit if a probe previously reported a higher number.
   */
  recordErrorLimit(mode: string, baseUrl: string, model: string, rawLimit: number): number | null {
    const valid = normalizePositiveInt(rawLimit);
    if (valid === null) return null;
    const key = buildContextWindowCacheKey(mode, baseUrl, model);
    const existing = this.entries.get(key);
    const ts = this.now();
    const effective =
      existing && existing.contextWindow !== null && ts < existing.expiresAt && existing.source === "error"
        ? Math.min(existing.contextWindow, valid)
        : valid;
    this.entries.set(key, {
      contextWindow: effective,
      source: "error",
      updatedAt: ts,
      expiresAt: ts + ERROR_LIMIT_TTL_MS,
    });
    return effective;
  }

  setProbe(mode: string, baseUrl: string, model: string, rawLimit: number | null): void {
    const key = buildContextWindowCacheKey(mode, baseUrl, model);
    const ts = this.now();
    const existing = this.entries.get(key);
    if (existing && existing.source === "error" && ts < existing.expiresAt) {
      // Never let a stale metadata probe override a tighter runtime error limit.
      if (rawLimit === null || (existing.contextWindow !== null && rawLimit >= existing.contextWindow)) {
        return;
      }
    }
    const valid = rawLimit !== null ? normalizePositiveInt(rawLimit) : null;
    this.entries.set(key, {
      contextWindow: valid,
      source: valid !== null ? "probe" : "miss",
      updatedAt: ts,
      expiresAt: ts + (valid !== null ? PROBE_POSITIVE_TTL_MS : PROBE_MISS_TTL_MS),
    });
  }

  clear(): void {
    this.entries.clear();
    this.inFlight.clear();
  }

  async resolve(params: ProbeContextWindowParams): Promise<number | null> {
    const key = buildContextWindowCacheKey(params.mode, params.baseUrl, params.model);
    const existing = this.entries.get(key);
    const ts = this.now();
    if (existing && ts < existing.expiresAt) {
      return existing.contextWindow;
    }
    const inflight = this.inFlight.get(key);
    if (inflight) return inflight;

    const promise = probeEndpointContextWindow(params)
      .then((probed) => {
        this.setProbe(params.mode, params.baseUrl, params.model, probed);
        return this.get(params.mode, params.baseUrl, params.model)?.contextWindow ?? null;
      })
      .finally(() => {
        this.inFlight.delete(key);
      });
    this.inFlight.set(key, promise);
    return promise;
  }
}
