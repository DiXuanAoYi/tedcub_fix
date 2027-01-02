import type { Model } from "@earendil-works/pi-ai";
import {
  getApiProtocolDescriptor,
  isApiProtocol,
  isValidApiVersion,
  mapEffortForPiHarness,
  type ApiProtocol,
  type ClientCompatibilityProfile,
  type ModelMetadataEntry,
  type ReasoningEffort,
} from "@chat-sop/provider-plugins";

/**
 * App version used in the default Tedcub User-Agent. Kept in sync with the root
 * package.json; intentionally a plain constant so the gateway has no file-system
 * dependency and can be bundled safely.
 */
export const TEDCUB_GATEWAY_VERSION = "1.1.0";

export const DEFAULT_CONTEXT_WINDOW = 128_000;
export const DEFAULT_MAX_TOKENS = 8_192;

export interface InferredModelDefaults {
  contextWindow: number;
  maxTokens: number;
  input: Array<"text" | "image">;
}

/**
 * Infers safe per-model contextWindow / maxTokens / input defaults when neither the
 * provider's discovery payload nor the user's explicit modelMetadata supplied an override.
 *
 * Key DeepSeek rules:
 * - `deepseek-reasoner` / `deepseek-r1` / `deepseek-*-thinking`: `reasoning_content` + `content`
 *   share `max_tokens`, so 8192 truncates mid-thought; 32768 matches DeepSeek's recommended
 *   default while staying within common third-party relay caps (user can raise to 65536).
 * - `deepseek-chat` / `deepseek-v3`: official `api.deepseek.com` enforces a hard 8192 ceiling
 *   (sending >8192 returns HTTP 400), and official DeepSeek V3/R1 endpoints are text-only.
 * - `deepseek-v4*` / `deepseek-flash`: 1M context, 32768 output, multimodal.
 * - Unknown/custom model IDs fall back to DEFAULT_CONTEXT_WINDOW (128K), DEFAULT_MAX_TOKENS (8192),
 *   and `["text", "image"]` so existing custom relays behave predictably.
 */
function matchKnownModelDefaults(
  modelId: string,
  baseUrl = "",
): InferredModelDefaults | null {
  const id = String(modelId || "").trim().toLowerCase();
  const host = (() => {
    try {
      return baseUrl ? new URL(baseUrl).hostname.toLowerCase() : "";
    } catch {
      return "";
    }
  })();

  if (id.includes("deepseek")) {
    if (/(?:deepseek-v4|deepseek-flash|deepseek-account\/)/i.test(id)) {
      return { contextWindow: 1_000_000, maxTokens: 32_768, input: ["text", "image"] };
    }
    if (/(?:reasoner|\br1\b|deepseek-r1|thinking|speciale)/i.test(id)) {
      return { contextWindow: 128_000, maxTokens: 32_768, input: ["text"] };
    }
    // deepseek-chat / deepseek-v3* (api.deepseek.com enforces max_tokens <= 8192)
    return { contextWindow: 128_000, maxTokens: 8_192, input: ["text"] };
  }

  if (/\bclaude-(?:3-7|3\.7|sonnet-[45]|opus-[45]|haiku-[45]|[45])/i.test(id)) {
    return { contextWindow: 200_000, maxTokens: 16_384, input: ["text", "image"] };
  }
  if (/\bgemini-(?:2\.5|3|4|pro-orchestrator)/i.test(id)) {
    return { contextWindow: 1_000_000, maxTokens: 32_768, input: ["text", "image"] };
  }
  if (/\b(?:gpt-[5-9]|o1|o3|o4|codex)/i.test(id)) {
    return { contextWindow: 200_000, maxTokens: 32_768, input: ["text", "image"] };
  }
  if (/\bgpt-4(?:\.1|o)/i.test(id)) {
    return { contextWindow: 128_000, maxTokens: 16_384, input: ["text", "image"] };
  }
  if (/\b(?:qwen3|qwq|kimi-k2|glm-4\.5|glm-5)/i.test(id)) {
    return { contextWindow: 128_000, maxTokens: 16_384, input: ["text", "image"] };
  }
  if (host.includes("deepseek.com")) {
    return { contextWindow: 128_000, maxTokens: 8_192, input: ["text"] };
  }
  return null;
}

export function inferKnownModelDefaults(
  modelId: string,
  baseUrl = "",
): InferredModelDefaults {
  return (
    matchKnownModelDefaults(modelId, baseUrl) ?? {
      contextWindow: DEFAULT_CONTEXT_WINDOW,
      maxTokens: DEFAULT_MAX_TOKENS,
      input: ["text", "image"],
    }
  );
}

/**
 * Pure lookup for known model context windows: returns the exact known window ONLY when the
 * model ID (or official host) matches a known rule, and `null` for unknown/custom models
 * instead of fabricating a `DEFAULT_CONTEXT_WINDOW` guess.
 */
export function resolveKnownModelContextWindow(
  modelId: string,
  baseUrl = "",
): number | null {
  return matchKnownModelDefaults(modelId, baseUrl)?.contextWindow ?? null;
}

function isOfficialOpenAiHost(baseUrl: string): boolean {
  try {
    const host = new URL(baseUrl).hostname.toLowerCase();
    return host === "api.openai.com" || host.endsWith(".openai.com");
  } catch {
    return false;
  }
}

export const CLIENT_USER_AGENTS: Readonly<Record<ClientCompatibilityProfile, string>> = {
  default: `Tedcub/${TEDCUB_GATEWAY_VERSION}`,
  "claude-code": "claude-cli/2.1.0 (external, cli)",
  "codex-cli": "codex_cli_rs/0.98.0",
  "gemini-cli": "GeminiCLI/0.1.0",
};

const MAX_CUSTOM_HEADER_COUNT = 32;
const MAX_CUSTOM_HEADER_NAME_LENGTH = 128;
const MAX_CUSTOM_HEADER_VALUE_LENGTH = 8_192;
const MAX_CUSTOM_HEADER_TOTAL_BYTES = 16_384;

const RFC_TOKEN_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
// CR, LF, NUL and every other control character except horizontal tab are rejected.
// Non ISO-8859-1 characters are rejected as well because Fetch header values are ByteStrings.
const INVALID_HEADER_VALUE_RE = /[\u0000-\u0008\u000a-\u001f\u007f]|[^\u0000-\u00ff]/;

/** Headers owned by the transport layer or by the wire protocol's authentication scheme. */
export const RESERVED_CUSTOM_HEADERS: ReadonlySet<string> = new Set([
  "host",
  "content-length",
  "transfer-encoding",
  "connection",
  "keep-alive",
  "proxy-connection",
  "proxy-authenticate",
  "proxy-authorization",
  "upgrade",
  "te",
  "trailer",
  "cookie",
  "set-cookie",
  "authorization",
  "x-api-key",
  "api-key",
  "x-goog-api-key",
  "anthropic-version",
  "content-type",
  "accept-encoding",
]);

export interface SanitizeCustomHeadersResult {
  headers: Record<string, string>;
  errors: string[];
}

/**
 * Validates user supplied extra request headers: names must be RFC tokens, values must
 * not contain CR/LF/control characters, transport/auth-managed headers are rejected, and
 * duplicates are de-duplicated case-insensitively (last one wins). Error messages never
 * include the header value so secrets cannot leak into API responses or logs.
 */
export function sanitizeCustomHeaders(input: unknown): SanitizeCustomHeadersResult {
  const headers: Record<string, string> = {};
  const errors: string[] = [];
  if (input === undefined || input === null) return { headers, errors };
  if (typeof input !== "object" || Array.isArray(input)) {
    errors.push("自定义请求头必须是以名称为键、字符串为值的对象");
    return { headers, errors };
  }
  const entries = Object.entries(input as Record<string, unknown>);
  const deduped = new Map<string, { name: string; value: string }>();
  let totalBytes = 0;
  for (const [rawName, rawValue] of entries) {
    const name = String(rawName);
    const lower = name.toLowerCase();
    if (
      !name ||
      name.length > MAX_CUSTOM_HEADER_NAME_LENGTH ||
      !RFC_TOKEN_RE.test(name) ||
      lower === "__proto__"
    ) {
      errors.push(`请求头名称不合法：「${name.slice(0, 40)}」`);
      continue;
    }
    if (RESERVED_CUSTOM_HEADERS.has(lower)) {
      errors.push(`请求头「${name}」由传输层或协议管理，不允许自定义覆盖`);
      continue;
    }
    if (typeof rawValue !== "string") {
      errors.push(`请求头「${name}」的值必须是字符串`);
      continue;
    }
    if (rawValue.length > MAX_CUSTOM_HEADER_VALUE_LENGTH) {
      errors.push(`请求头「${name}」的值过长（上限 ${MAX_CUSTOM_HEADER_VALUE_LENGTH} 字符）`);
      continue;
    }
    if (INVALID_HEADER_VALUE_RE.test(rawValue)) {
      errors.push(`请求头「${name}」的值包含换行或非法控制字符`);
      continue;
    }
    const entryBytes = Buffer.byteLength(name, "utf8") + Buffer.byteLength(rawValue, "utf8") + 4;
    if (deduped.size >= MAX_CUSTOM_HEADER_COUNT && !deduped.has(lower)) {
      errors.push(`自定义请求头数量超过上限（${MAX_CUSTOM_HEADER_COUNT} 个）`);
      continue;
    }
    const previous = deduped.get(lower);
    const previousBytes = previous
      ? Buffer.byteLength(previous.name, "utf8") + Buffer.byteLength(previous.value, "utf8") + 4
      : 0;
    const candidateTotalBytes = totalBytes - previousBytes + entryBytes;
    if (candidateTotalBytes > MAX_CUSTOM_HEADER_TOTAL_BYTES) {
      errors.push(`自定义请求头总长度超过上限（${MAX_CUSTOM_HEADER_TOTAL_BYTES} 字节）`);
      continue;
    }
    if (previous) {
      deduped.delete(lower);
    }
    totalBytes = candidateTotalBytes;
    deduped.set(lower, { name, value: rawValue });
  }
  for (const { name, value } of deduped.values()) headers[name] = value;
  return { headers, errors };
}

export interface ClientHeaderOptions {
  clientCompatibility?: ClientCompatibilityProfile;
  headers?: Record<string, string>;
}

/**
 * Resolves the outbound request headers for a client compatibility preset.
 *
 * - `default`: `User-Agent: Tedcub/<version>`
 * - `claude-code`: `claude-cli/2.1.0 (external, cli)`
 * - `codex-cli`: `codex_cli_rs/0.98.0`
 * - `gemini-cli`: `GeminiCLI/0.1.0`
 *
 * Only request headers change; these presets are NOT OAuth logins. Allowed custom
 * `provider.headers` are merged last, so an explicit `User-Agent` custom header overrides
 * the preset. Reserved/invalid headers are dropped (they are rejected when persisted).
 */
export function resolveClientHeaders(
  profile?: ClientCompatibilityProfile | ClientHeaderOptions | null,
  customHeaders?: Record<string, string> | null,
): Record<string, string> {
  const compat =
    typeof profile === "string" ? profile : profile && typeof profile === "object" ? profile.clientCompatibility : undefined;
  const rawHeaders =
    customHeaders !== undefined
      ? customHeaders
      : profile && typeof profile === "object"
        ? profile.headers
        : undefined;
  const presetUa =
    compat && Object.prototype.hasOwnProperty.call(CLIENT_USER_AGENTS, compat)
      ? CLIENT_USER_AGENTS[compat]
      : CLIENT_USER_AGENTS.default;
  const headers: Record<string, string> = { "User-Agent": presetUa };
  const { headers: clean } = sanitizeCustomHeaders(rawHeaders ?? {});
  for (const [name, value] of Object.entries(clean)) {
    if (name.toLowerCase() === "user-agent") {
      headers["User-Agent"] = value;
    } else {
      headers[name] = value;
    }
  }
  return headers;
}

function originOfUrl(raw: string): string {
  try {
    return new URL(raw.trim()).origin;
  } catch {
    return "";
  }
}

/** True when both URLs are valid http(s) URLs with different origins (scheme/host/port). */
export function baseUrlOriginChanged(previousBaseUrl?: string, nextBaseUrl?: string): boolean {
  const previous = originOfUrl(previousBaseUrl || "");
  const next = originOfUrl(nextBaseUrl || "");
  if (!previous && !next) return false;
  return previous !== next;
}

/**
 * Normalizes a base URL for the given wire protocol:
 * - only http/https URLs are accepted (otherwise throws);
 * - trailing slashes are removed;
 * - OpenAI protocols keep `/v1` and add it for host-only URLs;
 * - Anthropic strips a trailing `/v1` because the SDK appends it itself;
 * - Gemini adds `/v1beta` (or the explicit API version) for host-only URLs.
 */
export function normalizeBaseUrlForProtocol(
  baseUrl: string,
  protocol: ApiProtocol,
  apiVersion?: string,
): string {
  const trimmed = String(baseUrl || "").trim();
  if (!trimmed) return "";
  if (apiVersion !== undefined && apiVersion !== "") {
    if (!isValidApiVersion(String(apiVersion).trim())) {
      throw new Error("API Version 格式不合法（仅允许 1-32 位字母、数字、点、下划线、连字符）");
    }
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error("Base URL 必须是有效的 http(s) 地址");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Base URL 仅支持 http:// 或 https:// 协议");
  }
  let pathname = url.pathname.replace(/\/+$/, "");
  if (protocol === "openai-completions") {
    pathname = pathname.replace(/\/chat\/completions$/i, "");
    if (!pathname) pathname = "/v1";
  } else if (protocol === "openai-responses") {
    pathname = pathname.replace(/\/responses$/i, "");
    if (!pathname) pathname = "/v1";
  } else if (protocol === "anthropic-messages") {
    pathname = pathname.replace(/\/v1\/messages$/i, "").replace(/\/messages$/i, "");
    if (pathname === "/v1" || pathname.endsWith("/v1")) {
      pathname = pathname.slice(0, -3);
    }
  } else if (protocol === "google-generative-ai") {
    if (!pathname) {
      const version = (apiVersion || "").trim().replace(/^\/+|\/+$/g, "") || "v1beta";
      pathname = `/${version}`;
    }
  }
  return `${url.protocol}//${url.host}${pathname}`;
}

/** Shape consumed by pi-ai (`Model`), satisfied by the engine's runtime config. */
export interface ModelGatewayConfig {
  apiProtocol: ApiProtocol;
  baseUrl: string;
  model: string;
  apiVersion?: string;
  clientCompatibility?: ClientCompatibilityProfile;
  headers?: Record<string, string>;
  modelMetadata?: Record<string, ModelMetadataEntry>;
  reasoningEffort?: ReasoningEffort;
}

/** Maps a wire protocol to the `api` / `provider` pair pi-ai expects. */
export function toPiProtocolBinding(protocol: ApiProtocol): {
  api: ApiProtocol;
  provider: "openai" | "anthropic" | "google";
} {
  switch (protocol) {
    case "anthropic-messages":
      return { api: protocol, provider: "anthropic" };
    case "google-generative-ai":
      return { api: protocol, provider: "google" };
    case "openai-responses":
    case "openai-completions":
    default:
      return { api: protocol, provider: "openai" };
  }
}

function positiveInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : undefined;
}

/** Normalizes persisted/user supplied per-model capability overrides. */
export function normalizeModelMetadata(
  input: unknown,
): Record<string, ModelMetadataEntry> | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;
  const entries: Array<[string, ModelMetadataEntry]> = [];
  for (const [rawId, rawMeta] of Object.entries(input as Record<string, unknown>)) {
    const id = rawId.trim();
    if (!id || id === "__proto__" || id === "constructor" || id === "prototype") continue;
    if (!rawMeta || typeof rawMeta !== "object" || Array.isArray(rawMeta)) continue;
    const meta = rawMeta as Record<string, unknown>;
    const entry: ModelMetadataEntry = {};
    const contextWindow = positiveInt(meta.contextWindow);
    const maxTokens = positiveInt(meta.maxTokens);
    if (contextWindow !== undefined) entry.contextWindow = contextWindow;
    if (maxTokens !== undefined) entry.maxTokens = maxTokens;
    if (Array.isArray(meta.input)) {
      const validInput = meta.input.filter(
        (item): item is "text" | "image" => item === "text" || item === "image",
      );
      if (validInput.length > 0) entry.input = Array.from(new Set(validInput));
    }
    if (Object.keys(entry).length > 0) entries.push([id, entry]);
  }
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

/** True when a runtime config resolves to a live, callable model API endpoint. */
function isLoopbackBaseUrl(raw?: string): boolean {
  if (!raw) return false;
  try {
    const host = new URL(raw.trim()).hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}

export function isLiveModelApiConfig(config: {
  mode: string;
  baseUrl?: string;
  apiKey?: string;
}): boolean {
  if (
    config.mode !== "ninerouter" &&
    config.mode !== "zengate" &&
    config.mode !== "ollama" &&
    config.mode !== "openai-compatible"
  ) {
    return false;
  }
  if (!config.baseUrl) return false;
  if (config.mode === "ollama" || isLoopbackBaseUrl(config.baseUrl)) {
    return true;
  }
  return Boolean(config.apiKey);
}

/**
 * Builds the pi-ai `Model` descriptor for any of the four wire protocols.
 * The per-model metadata override (when present) controls contextWindow and maxTokens;
 * otherwise safe defaults (128k context, 8192 max output) apply and reasoning is disabled
 * so the upstream provider manages its own default reasoning behavior.
 */
export function buildPiModel(config: ModelGatewayConfig): Model<any> {
  const protocol: ApiProtocol = isApiProtocol(config.apiProtocol)
    ? config.apiProtocol
    : "openai-completions";
  const descriptor = getApiProtocolDescriptor(protocol);
  const binding = toPiProtocolBinding(protocol);
  const defaultModel =
    protocol === "anthropic-messages"
      ? "claude-sonnet-4-5"
      : protocol === "google-generative-ai"
        ? "gemini-2.5-flash"
        : "gpt-4o-mini";
  const modelId = (config.model || "").trim() || defaultModel;
  const metadata = config.modelMetadata?.[modelId];
  if (config.apiVersion !== undefined && config.apiVersion !== "") {
    if (!isValidApiVersion(String(config.apiVersion).trim())) {
      throw new Error("API Version 格式不合法（仅允许 1-32 位字母、数字、点、下划线、连字符）");
    }
  }
  const rawBaseUrl = String(config.baseUrl ?? "").trim();
  // Only an ABSENT base URL may use the vendor default. A non-empty invalid URL must fail
  // closed (throw) — falling back to api.openai.com/anthropic.com would send the stored key
  // to an unrelated vendor endpoint.
  const baseUrl = rawBaseUrl
    ? normalizeBaseUrlForProtocol(rawBaseUrl, protocol, config.apiVersion)
    : descriptor.defaultBaseUrl;
  const headers = resolveClientHeaders(
    config.clientCompatibility ?? "default",
    config.headers,
  );
  if (protocol === "anthropic-messages" && config.apiVersion && config.apiVersion.trim()) {
    headers["anthropic-version"] = config.apiVersion.trim();
  }
  const inferred = inferKnownModelDefaults(modelId, baseUrl);
  // For non-OpenAI `openai-completions` endpoints (DeepSeek, SiliconFlow, Volcengine, OneAPI/NewAPI,
  // Ollama/vLLM, etc.), explicitly send `max_tokens` instead of `max_completion_tokens` and disable
  // `store` / `developer` role so relays never silently ignore max_completion_tokens and fall back to 4K.
  const openAiCompat =
    protocol === "openai-completions" && !isOfficialOpenAiHost(baseUrl)
      ? {
          maxTokensField: "max_tokens" as const,
          supportsStore: false,
          supportsDeveloperRole: false,
        }
      : undefined;
  const piThinkingLevel =
    config.reasoningEffort && config.reasoningEffort !== "default"
      ? mapEffortForPiHarness(config.reasoningEffort)
      : "off";
  return {
    id: modelId,
    name: modelId,
    api: binding.api,
    provider: binding.provider,
    baseUrl,
    reasoning: piThinkingLevel !== "off",
    input: metadata?.input && metadata.input.length > 0 ? metadata.input : inferred.input,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: positiveInt(metadata?.contextWindow) ?? inferred.contextWindow,
    maxTokens: positiveInt(metadata?.maxTokens) ?? inferred.maxTokens,
    headers,
    ...(openAiCompat ? { compat: openAiCompat } : {}),
  };
}
