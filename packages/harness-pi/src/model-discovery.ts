import {
  getApiProtocolDescriptor,
  isApiProtocol,
  type ApiProtocol,
  type ClientCompatibilityProfile,
} from "@chat-sop/provider-plugins";
import { normalizeBaseUrlForProtocol, resolveClientHeaders, sanitizeCustomHeaders } from "./model-gateway.js";
import { isHeaderSafeCredential } from "./error-redaction.js";

export type ModelDiscoveryErrorCode =
  | "unauthorized"
  | "not_found"
  | "unsupported"
  | "rate_limited"
  | "network"
  | "invalid_response";

export class ModelDiscoveryError extends Error {
  readonly code: ModelDiscoveryErrorCode;
  readonly status?: number;

  constructor(code: ModelDiscoveryErrorCode, message: string, status?: number) {
    super(message);
    this.name = "ModelDiscoveryError";
    this.code = code;
    if (typeof status === "number") this.status = status;
  }
}

export interface DiscoveredModel {
  id: string;
  name?: string;
  contextWindow?: number;
  maxTokens?: number;
  reasoning?: boolean;
}

export interface DiscoverModelsInput {
  apiProtocol: ApiProtocol;
  baseUrl: string;
  apiKey: string;
  apiVersion?: string;
  headers?: Record<string, string>;
  clientCompatibility?: ClientCompatibilityProfile;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface DiscoverModelsResult {
  endpoint: string;
  models: DiscoveredModel[];
  warnings?: string[];
}

const DEFAULT_DISCOVERY_TIMEOUT_MS = 12_000;
const MAX_DISCOVERY_PAGES = 50;

function pickPositiveInt(raw: unknown): number | undefined {
  return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : undefined;
}

function pickString(raw: unknown): string | undefined {
  return typeof raw === "string" && raw.trim() ? raw.trim() : undefined;
}

function mapStatusToError(status: number, statusText: string): ModelDiscoveryError {
  const suffix = statusText ? ` ${statusText}` : "";
  if (status === 401 || status === 403) {
    return new ModelDiscoveryError(
      "unauthorized",
      `Model discovery unauthorized (HTTP ${status}${suffix}). Check the API key and its permissions.`,
      status,
    );
  }
  if (status === 404 || status === 405) {
    return new ModelDiscoveryError(
      "unsupported",
      `This endpoint does not support model discovery (HTTP ${status}${suffix}). Enter models manually.`,
      status,
    );
  }
  if (status === 429) {
    return new ModelDiscoveryError(
      "rate_limited",
      `Model discovery was rate limited (HTTP 429${suffix}). Try again later.`,
      status,
    );
  }
  return new ModelDiscoveryError(
    "invalid_response",
    `Model discovery failed with HTTP ${status}${suffix}.`,
    status,
  );
}

function extractOptionalCapabilities(entry: Record<string, unknown>): Partial<DiscoveredModel> {
  const out: Partial<DiscoveredModel> = {};
  const contextWindow =
    pickPositiveInt(entry.contextWindow) ??
    pickPositiveInt(entry.context_window) ??
    pickPositiveInt(entry.context_length) ??
    pickPositiveInt(entry.max_context_length) ??
    pickPositiveInt(entry.max_input_tokens) ??
    pickPositiveInt(entry.max_model_len);
  if (contextWindow !== undefined) out.contextWindow = contextWindow;
  const maxTokens =
    pickPositiveInt(entry.maxTokens) ??
    pickPositiveInt(entry.max_tokens) ??
    pickPositiveInt(entry.max_output_tokens) ??
    pickPositiveInt(entry.max_completion_tokens);
  if (maxTokens !== undefined) out.maxTokens = maxTokens;
  if (typeof entry.reasoning === "boolean") out.reasoning = entry.reasoning;
  return out;
}

function parseOpenAiModelList(json: unknown): DiscoveredModel[] {
  const container = json as Record<string, unknown> | unknown[] | null;
  const list: unknown[] | null = Array.isArray(container)
    ? container
    : container && typeof container === "object"
      ? Array.isArray((container as Record<string, unknown>).data)
        ? ((container as Record<string, unknown>).data as unknown[])
        : Array.isArray((container as Record<string, unknown>).models)
          ? ((container as Record<string, unknown>).models as unknown[])
          : null
      : null;
  if (!list) {
    throw new ModelDiscoveryError("invalid_response", "Unexpected model list response shape from provider.");
  }
  const models: DiscoveredModel[] = [];
  for (const raw of list) {
    if (typeof raw === "string") {
      const id = raw.trim();
      if (id) models.push({ id });
      continue;
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const entry = raw as Record<string, unknown>;
    const id = pickString(entry.id) ?? pickString(entry.model);
    if (!id) continue;
    const name = pickString(entry.name) ?? pickString(entry.display_name) ?? pickString(entry.displayName);
    const model: DiscoveredModel = { id, ...extractOptionalCapabilities(entry) };
    if (name) model.name = name;
    models.push(model);
  }
  return models;
}

function parseAnthropicModelList(json: unknown): {
  models: DiscoveredModel[];
  hasMore: boolean;
  lastId?: string;
} {
  const container = json as Record<string, unknown> | null;
  const list = container && Array.isArray(container.data) ? (container.data as unknown[]) : null;
  if (!list) {
    throw new ModelDiscoveryError("invalid_response", "Unexpected Anthropic model list response shape from provider.");
  }
  const models: DiscoveredModel[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const entry = raw as Record<string, unknown>;
    const id = pickString(entry.id);
    if (!id) continue;
    const name = pickString(entry.display_name) ?? pickString(entry.name) ?? pickString(entry.displayName);
    const model: DiscoveredModel = { id, ...extractOptionalCapabilities(entry) };
    if (name) model.name = name;
    models.push(model);
  }
  const lastFromList = list.length > 0 && list[list.length - 1] && typeof list[list.length - 1] === "object"
    ? pickString((list[list.length - 1] as Record<string, unknown>).id)
    : undefined;
  const lastId = pickString(container?.last_id) ?? lastFromList;
  const hasMore = container?.has_more === true && Boolean(lastId);
  return { models, hasMore, lastId };
}

function parseGeminiModelList(json: unknown): {
  models: DiscoveredModel[];
  nextPageToken?: string;
} {
  const container = json as Record<string, unknown> | null;
  const list = container && Array.isArray(container.models) ? (container.models as unknown[]) : null;
  if (!list) {
    throw new ModelDiscoveryError("invalid_response", "Unexpected Gemini model list response shape from provider.");
  }
  const models: DiscoveredModel[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const entry = raw as Record<string, unknown>;
    const methods = entry.supportedGenerationMethods;
    // Include only when the field is ABSENT, or when it is an array containing generateContent.
    // A present non-array value (string/object/null) is never treated as chat-capable.
    if (methods !== undefined) {
      if (!Array.isArray(methods) || !methods.map(String).includes("generateContent")) continue;
    }
    const rawName = pickString(entry.name) ?? pickString(entry.id) ?? pickString(entry.model);
    if (!rawName) continue;
    const id = rawName.replace(/^models\//, "").trim();
    if (!id) continue;
    // Fallback display name must also strip the `models/` resource prefix.
    const name = pickString(entry.displayName) ?? pickString(entry.display_name) ?? id;
    const model: DiscoveredModel = { id, ...extractOptionalCapabilities(entry) };
    const contextWindow = pickPositiveInt(entry.inputTokenLimit) ?? pickPositiveInt(entry.contextWindow);
    const maxTokens = pickPositiveInt(entry.outputTokenLimit) ?? pickPositiveInt(entry.maxTokens);
    if (contextWindow !== undefined) model.contextWindow = contextWindow;
    if (maxTokens !== undefined) model.maxTokens = maxTokens;
    if (name) model.name = name;
    models.push(model);
  }
  const nextPageToken = pickString(container?.nextPageToken);
  return { models, nextPageToken };
}

function dedupeModels(models: DiscoveredModel[]): DiscoveredModel[] {
  const seen = new Set<string>();
  const out: DiscoveredModel[] = [];
  for (const model of models) {
    if (!model.id || seen.has(model.id)) continue;
    seen.add(model.id);
    out.push(model);
  }
  return out;
}

/**
 * Discovers candidate models from a provider using its native model-list endpoint.
 * Discovery never mutates persisted selection and never echoes credentials in errors.
 */
export async function discoverModels(input: DiscoverModelsInput): Promise<DiscoverModelsResult> {
  const protocol: ApiProtocol = isApiProtocol(input.apiProtocol) ? input.apiProtocol : "openai-completions";
  const descriptor = getApiProtocolDescriptor(protocol);
  const apiKey = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
  if (apiKey && !isHeaderSafeCredential(apiKey)) {
    // Never echo the value: fetch would put an invalid Authorization header (and the key)
    // into its TypeError message, and callers surface discovery errors to the settings UI.
    throw new ModelDiscoveryError(
      "invalid_response",
      "API key contains characters that are not allowed in an HTTP header value (control characters or non-Latin-1 text).",
    );
  }
  const apiVersion =
    typeof input.apiVersion === "string" && input.apiVersion.trim()
      ? input.apiVersion.trim()
      : descriptor.defaultApiVersion;
  let base: string;
  try {
    base = normalizeBaseUrlForProtocol(input.baseUrl || "", protocol, input.apiVersion);
  } catch (err) {
    throw new ModelDiscoveryError(
      "invalid_response",
      err instanceof Error ? err.message : "Base URL 无效",
    );
  }
  if (!base) {
    throw new ModelDiscoveryError("invalid_response", "A valid Base URL is required for model discovery.");
  }
  const firstEndpoint =
    descriptor.modelListMode === "openai"
      ? `${base}/models`
      : descriptor.modelListMode === "anthropic"
        ? `${base}/v1/models?limit=1000`
        : `${base}/models?pageSize=1000`;

  const sanitized = sanitizeCustomHeaders(input.headers ?? {});
  if (sanitized.errors.length > 0) {
    throw new ModelDiscoveryError("invalid_response", sanitized.errors.join("; "));
  }
  const headers: Record<string, string> = {
    ...resolveClientHeaders(input.clientCompatibility ?? "default", sanitized.headers),
    Accept: "application/json",
  };
  if (apiKey) {
    if (descriptor.modelListMode === "openai") {
      headers.Authorization = `Bearer ${apiKey}`;
    } else if (descriptor.modelListMode === "anthropic") {
      headers["x-api-key"] = apiKey;
      headers["anthropic-version"] = apiVersion || "2023-06-01";
    } else {
      headers["x-goog-api-key"] = apiKey;
    }
  }

  const fetchImpl = input.fetchImpl ?? fetch;
  const timeoutMs =
    typeof input.timeoutMs === "number" && Number.isFinite(input.timeoutMs) && input.timeoutMs > 0
      ? input.timeoutMs
      : DEFAULT_DISCOVERY_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  // Do not keep the Node event loop alive solely because of a discovery timer.
  if (typeof (timer as { unref?: () => void }).unref === "function") {
    (timer as { unref?: () => void }).unref?.();
  }

  const timeoutError = (): ModelDiscoveryError =>
    new ModelDiscoveryError("network", `Model discovery timed out after ${timeoutMs}ms.`);
  // Even an injected fetchImpl that ignores AbortSignal must not exceed the total timeout.
  const withAbort = <T>(promise: Promise<T>): Promise<T> => {
    if (controller.signal.aborted) return Promise.reject(timeoutError());
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const onAbort = () => {
        if (settled) return;
        settled = true;
        reject(timeoutError());
      };
      controller.signal.addEventListener("abort", onAbort, { once: true });
      promise.then(
        (value) => {
          if (settled) return;
          settled = true;
          controller.signal.removeEventListener("abort", onAbort);
          resolve(value);
        },
        (err) => {
          if (settled) return;
          settled = true;
          controller.signal.removeEventListener("abort", onAbort);
          reject(err);
        },
      );
    });
  };

  const requestJson = async (url: string): Promise<unknown> => {
    let response: Response;
    try {
      response = await withAbort(
        fetchImpl(url, { method: "GET", headers, signal: controller.signal }),
      );
    } catch (err) {
      if (err instanceof ModelDiscoveryError) throw err;
      if (timedOut || controller.signal.aborted) throw timeoutError();
      const cause = (err as { cause?: { code?: unknown }; code?: unknown })?.cause?.code ?? (err as { code?: unknown })?.code;
      const safeCause = typeof cause === "string" && /^[A-Z0-9_]+$/.test(cause) ? ` (${cause})` : "";
      throw new ModelDiscoveryError("network", `Network error during model discovery${safeCause}.`);
    }
    if (!response.ok) {
      throw mapStatusToError(response.status, response.statusText || "");
    }
    try {
      return await withAbort(response.json());
    } catch (err) {
      if (err instanceof ModelDiscoveryError) throw err;
      if (timedOut || controller.signal.aborted) throw timeoutError();
      throw new ModelDiscoveryError(
        "invalid_response",
        "Provider returned a non-JSON model list response.",
      );
    }
  };

  try {
    const models: DiscoveredModel[] = [];
    const warnings: string[] = [];

    if (descriptor.modelListMode === "openai") {
      const json = await requestJson(firstEndpoint);
      models.push(...parseOpenAiModelList(json));
    } else if (descriptor.modelListMode === "anthropic") {
      let afterId: string | undefined;
      for (let page = 0; ; page += 1) {
        if (page >= MAX_DISCOVERY_PAGES) {
          warnings.push(`Model list truncated after ${MAX_DISCOVERY_PAGES} pages of pagination.`);
          break;
        }
        const url = new URL(firstEndpoint);
        if (afterId) url.searchParams.set("after_id", afterId);
        const json = await requestJson(url.toString());
        const parsed = parseAnthropicModelList(json);
        models.push(...parsed.models);
        if (!parsed.hasMore || !parsed.lastId) break;
        afterId = parsed.lastId;
      }
    } else {
      let pageToken: string | undefined;
      for (let page = 0; ; page += 1) {
        if (page >= MAX_DISCOVERY_PAGES) {
          warnings.push(`Model list truncated after ${MAX_DISCOVERY_PAGES} pages of pagination.`);
          break;
        }
        const url = new URL(firstEndpoint);
        if (pageToken) url.searchParams.set("pageToken", pageToken);
        const json = await requestJson(url.toString());
        const parsed = parseGeminiModelList(json);
        models.push(...parsed.models);
        if (!parsed.nextPageToken) break;
        pageToken = parsed.nextPageToken;
      }
    }

    const result: DiscoverModelsResult = {
      endpoint: firstEndpoint,
      models: dedupeModels(models),
    };
    if (warnings.length > 0) result.warnings = warnings;
    return result;
  } finally {
    clearTimeout(timer);
  }
}
