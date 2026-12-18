import fs from "node:fs";
import path from "node:path";
import {
  isApiProtocol,
  isClientCompatibilityProfile,
  isReasoningLevel,
  type ApiProtocol,
  type ClientCompatibilityProfile,
  type ModelMetadataEntry,
  type ProviderModuleConfig,
  type ProviderPluginId,
  type ReasoningLevel,
  type StandaloneApiProviderConfig,
} from "@chat-sop/provider-plugins";

/**
 * Persisted shape of `tedcub-llm-config.json`.
 *
 * This module is the single place that knows how the LLM selection survives a server restart:
 * reading, field normalization, merging patches and writing. `index.ts` only wires the store to
 * the engine's events. Keeping the IO + normalization here makes it testable without booting the
 * whole HTTP server (or touching the real data directory).
 */
export interface PersistedLlmConfig {
  mode?: ProviderPluginId;
  apiProtocol?: ApiProtocol;
  apiVersion?: string;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  modules?: Partial<Record<ProviderPluginId, ProviderModuleConfig>>;
  standaloneProviders?: StandaloneApiProviderConfig[];
  activeStandaloneProviderId?: string | null;
  fallbackModule?: ProviderPluginId | null;
  lastWorking?: { mode: ProviderPluginId; model: string; updatedAt: string } | null;
  updatedAt?: string;
}

/**
 * The raw persisted JSON object exactly as stored on disk. Existing user files may contain
 * unknown or hand-edited top-level fields; read/merge/write must round-trip them untouched
 * (baseline behavior), while the engine consumes the sanitized `PersistedLlmConfig` view.
 */
export type RawPersistedLlmConfig = Record<string, unknown>;

const PROVIDER_PLUGIN_IDS: readonly ProviderPluginId[] = [
  "gemini-cli",
  "deepseek-harness",
  "claude-cli",
  "codebuddy-cli",
  "codex-cli",
  "opencode-cli",
  "ninerouter",
  "zengate",
  "ollama",
  "openai-compatible",
  "demo",
];

function isProviderPluginId(value: unknown): value is ProviderPluginId {
  return typeof value === "string" && (PROVIDER_PLUGIN_IDS as readonly string[]).includes(value);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function toPositiveInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : undefined;
}

/** Mirrors the engine's `normalizeModelMetadata` so the sanitized view only holds safe metadata. */
function sanitizeModelMetadata(input: unknown): Record<string, ModelMetadataEntry> | undefined {
  if (!isPlainRecord(input)) return undefined;
  const entries: Array<[string, ModelMetadataEntry]> = [];
  for (const [rawId, rawMeta] of Object.entries(input)) {
    const id = rawId.trim();
    if (!id || id === "__proto__" || id === "constructor" || id === "prototype") continue;
    if (!isPlainRecord(rawMeta)) continue;
    const entry: ModelMetadataEntry = {};
    const contextWindow = toPositiveInt(rawMeta.contextWindow);
    const maxTokens = toPositiveInt(rawMeta.maxTokens);
    if (contextWindow !== undefined) entry.contextWindow = contextWindow;
    if (maxTokens !== undefined) entry.maxTokens = maxTokens;
    if (typeof rawMeta.reasoning === "boolean") entry.reasoning = rawMeta.reasoning;
    if (Array.isArray(rawMeta.input)) {
      const validInput = rawMeta.input.filter(
        (item): item is "text" | "image" => item === "text" || item === "image",
      );
      if (validInput.length > 0) entry.input = Array.from(new Set(validInput));
    }
    if (Object.keys(entry).length > 0) entries.push([id, entry]);
  }
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

/**
 * Sanitizes one persisted provider module slot into safe, typed scalar/list fields for the boot
 * path. A hand-edited/damaged value such as `defaultModel: 42` must never reach the engine's
 * `.trim()` calls; invalid values are ignored (dropped from the normalized view), while the raw
 * file keeps them untouched so persistence never loses data.
 */
function normalizeModuleConfig(slot: Record<string, unknown>): ProviderModuleConfig {
  const next: ProviderModuleConfig = { enabled: slot.enabled === true };
  if (typeof slot.defaultModel === "string") next.defaultModel = slot.defaultModel;
  if (typeof slot.baseUrl === "string") next.baseUrl = slot.baseUrl;
  if (typeof slot.apiKey === "string") next.apiKey = slot.apiKey;
  if (Array.isArray(slot.models)) {
    next.models = slot.models.filter((model): model is string => typeof model === "string");
  }
  if (isApiProtocol(slot.apiProtocol)) next.apiProtocol = slot.apiProtocol;
  if (typeof slot.apiVersion === "string") next.apiVersion = slot.apiVersion;
  if (isClientCompatibilityProfile(slot.clientCompatibility)) {
    next.clientCompatibility = slot.clientCompatibility;
  }
  if (isPlainRecord(slot.headers)) {
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(slot.headers)) {
      if (name === "__proto__" || typeof value !== "string") continue;
      headers[name] = value;
    }
    if (Object.keys(headers).length > 0) next.headers = headers;
  }
  if (isReasoningLevel(slot.reasoningLevel)) next.reasoningLevel = slot.reasoningLevel;
  const modelMetadata = sanitizeModelMetadata(slot.modelMetadata);
  if (modelMetadata) next.modelMetadata = modelMetadata;
  return next;
}

/**
 * Normalizes a parsed JSON value into the sanitized `PersistedLlmConfig` view consumed by
 * engine/boot. This view is intentionally narrower than what is stored: the raw persistence path
 * (`load`/`save`) keeps unknown and damaged fields on disk untouched.
 *
 * Rules:
 * - Anything that is not a plain object (null, arrays, primitives) is rejected as corrupt.
 * - Unknown top-level fields and wrong-typed fields are ignored in this view only.
 * - Module slots keep only safe typed scalar/list fields; invalid values are dropped so damaged
 *   nested data (e.g. `defaultModel: 42`) cannot throw during bootstrap.
 * - Missing fields stay missing (old files without `modules` / `fallbackModule` / `lastWorking`
 *   remain valid); `null` is preserved for the optional nullable fields.
 */
export function normalizePersistedLlmConfig(raw: unknown): PersistedLlmConfig | null {
  if (!isPlainRecord(raw)) return null;
  const next: PersistedLlmConfig = {};

  if (isProviderPluginId(raw.mode)) next.mode = raw.mode;
  if (isApiProtocol(raw.apiProtocol)) next.apiProtocol = raw.apiProtocol;
  if (typeof raw.apiVersion === "string") next.apiVersion = raw.apiVersion;
  if (typeof raw.baseUrl === "string") next.baseUrl = raw.baseUrl;
  if (typeof raw.apiKey === "string") next.apiKey = raw.apiKey;
  if (typeof raw.model === "string") next.model = raw.model;

  if (isPlainRecord(raw.modules)) {
    const modules: Partial<Record<ProviderPluginId, ProviderModuleConfig>> = {};
    for (const id of PROVIDER_PLUGIN_IDS) {
      const slot = raw.modules[id];
      if (isPlainRecord(slot)) modules[id] = normalizeModuleConfig(slot);
    }
    next.modules = modules;
  }

  if (Array.isArray(raw.standaloneProviders)) {
    const providers: StandaloneApiProviderConfig[] = [];
    const seenIds = new Set<string>();
    for (const item of raw.standaloneProviders) {
      if (!isPlainRecord(item)) continue;
      const id = typeof item.id === "string" ? item.id.trim() : "";
      if (!id || seenIds.has(id)) continue;
      seenIds.add(id);
      const base = normalizeModuleConfig(item);
      providers.push({
        id,
        name:
          typeof item.name === "string" && item.name.trim()
            ? item.name.trim().slice(0, 64)
            : id,
        enabled: item.enabled !== false,
        ...(item.isBackup === true ? { isBackup: true } : {}),
        apiProtocol: base.apiProtocol ?? "openai-completions",
        ...(base.apiVersion ? { apiVersion: base.apiVersion } : {}),
        baseUrl: base.baseUrl ?? "",
        ...(base.apiKey !== undefined ? { apiKey: base.apiKey } : {}),
        ...(base.defaultModel ? { defaultModel: base.defaultModel } : {}),
        ...(base.models ? { models: base.models } : {}),
        ...(Array.isArray(item.pinnedModels)
          ? {
              pinnedModels: item.pinnedModels.filter(
                (m): m is string => typeof m === "string" && m.trim().length > 0,
              ),
            }
          : {}),
        ...(base.clientCompatibility ? { clientCompatibility: base.clientCompatibility } : {}),
        ...(base.headers ? { headers: base.headers } : {}),
        ...(base.reasoningLevel ? { reasoningLevel: base.reasoningLevel } : {}),
        ...(base.modelMetadata ? { modelMetadata: base.modelMetadata } : {}),
      });
    }
    next.standaloneProviders = providers;
  } else if (next.modules?.["openai-compatible"]) {
    const legacy = next.modules["openai-compatible"];
    if (legacy.baseUrl || legacy.apiKey || legacy.defaultModel || (legacy.models && legacy.models.length > 0)) {
      next.standaloneProviders = [
        {
          id: "legacy-standalone",
          name: "默认独立 API",
          enabled: legacy.enabled,
          apiProtocol: legacy.apiProtocol ?? "openai-completions",
          ...(legacy.apiVersion ? { apiVersion: legacy.apiVersion } : {}),
          baseUrl: legacy.baseUrl ?? "",
          ...(legacy.apiKey !== undefined ? { apiKey: legacy.apiKey } : {}),
          ...(legacy.defaultModel ? { defaultModel: legacy.defaultModel } : {}),
          ...(legacy.models ? { models: legacy.models } : {}),
          ...(legacy.clientCompatibility ? { clientCompatibility: legacy.clientCompatibility } : {}),
          ...(legacy.headers ? { headers: legacy.headers } : {}),
          ...(legacy.reasoningLevel ? { reasoningLevel: legacy.reasoningLevel } : {}),
          ...(legacy.modelMetadata ? { modelMetadata: legacy.modelMetadata } : {}),
        },
      ];
      next.activeStandaloneProviderId = "legacy-standalone";
    }
  }

  if (raw.activeStandaloneProviderId === null) {
    next.activeStandaloneProviderId = null;
  } else if (typeof raw.activeStandaloneProviderId === "string" && raw.activeStandaloneProviderId.trim()) {
    next.activeStandaloneProviderId = raw.activeStandaloneProviderId.trim();
  }

  // Once the multi-provider list exists it is the single source of truth for the standalone
  // API slot. Rebuild the legacy `modules["openai-compatible"]` mirror from the resolved active
  // provider (or remove it when there are none) so boot never resurrects a deleted/stale key.
  if (Array.isArray(raw.standaloneProviders)) {
    const providers = next.standaloneProviders ?? [];
    const active =
      providers.find((p) => p.id === next.activeStandaloneProviderId) ??
      providers.find((p) => p.enabled) ??
      providers[0];
    if (active) {
      next.activeStandaloneProviderId = active.id;
      next.modules = next.modules ?? {};
      next.modules["openai-compatible"] = {
        enabled: active.enabled,
        ...(active.apiProtocol ? { apiProtocol: active.apiProtocol } : {}),
        ...(active.apiVersion ? { apiVersion: active.apiVersion } : {}),
        ...(active.baseUrl ? { baseUrl: active.baseUrl } : {}),
        ...(active.apiKey !== undefined ? { apiKey: active.apiKey } : {}),
        ...(active.defaultModel ? { defaultModel: active.defaultModel } : {}),
        ...(active.models ? { models: active.models } : {}),
        ...(active.clientCompatibility ? { clientCompatibility: active.clientCompatibility } : {}),
        ...(active.headers ? { headers: active.headers } : {}),
        ...(active.reasoningLevel ? { reasoningLevel: active.reasoningLevel } : {}),
        ...(active.modelMetadata ? { modelMetadata: active.modelMetadata } : {}),
      };
    } else if (next.modules) {
      delete next.modules["openai-compatible"];
    }
  }

  if (raw.fallbackModule === null) next.fallbackModule = null;
  else if (isProviderPluginId(raw.fallbackModule)) next.fallbackModule = raw.fallbackModule;

  if (raw.lastWorking === null) {
    next.lastWorking = null;
  } else if (isPlainRecord(raw.lastWorking) && isProviderPluginId(raw.lastWorking.mode)) {
    next.lastWorking = {
      mode: raw.lastWorking.mode,
      model: typeof raw.lastWorking.model === "string" ? raw.lastWorking.model : "",
      updatedAt: typeof raw.lastWorking.updatedAt === "string" ? raw.lastWorking.updatedAt : "",
    };
  }

  if (typeof raw.updatedAt === "string") next.updatedAt = raw.updatedAt;
  return next;
}

/**
 * Reads the persisted JSON object verbatim (unknown/hand-edited fields preserved, baseline
 * semantics). Returns `null` when the file does not exist, is unreadable, is not valid JSON, or
 * is not a JSON object. Never throws: a damaged config must not prevent the server from booting.
 */
export function loadPersistedLlmConfigFile(filePath: string): RawPersistedLlmConfig | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw: unknown = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (!isPlainRecord(raw)) return null;
    return raw;
  } catch {
    return null;
  }
}

/** Reads the file and returns only the sanitized known fields for boot/engine consumption. */
export function loadNormalizedPersistedLlmConfigFile(filePath: string): PersistedLlmConfig | null {
  const raw = loadPersistedLlmConfigFile(filePath);
  return raw ? normalizePersistedLlmConfig(raw) : null;
}

export interface LlmConfigStore {
  readonly filePath: string;
  /**
   * Reads the raw persisted object (unknown fields preserved, baseline semantics);
   * `null` when missing/corrupt. Never throws.
   */
  load(): RawPersistedLlmConfig | null;
  /**
   * Reads + sanitizes the file into the engine/boot view (known fields, safe module scalars);
   * `null` when missing/corrupt. Never throws.
   */
  loadNormalized(): PersistedLlmConfig | null;
  /**
   * Merges `patch` over the raw config actually on disk and writes it with a fresh `updatedAt`.
   * Unknown top-level fields from the existing file survive the round-trip; an explicit `""` /
   * `null` / `undefined` in `patch` still clears that known field as before.
   * Returns `false` (and reports through `warn`) when the write fails; never throws.
   */
  save(patch: PersistedLlmConfig): boolean;
}

export interface LlmConfigStoreOptions {
  /** Injectable clock for deterministic tests. */
  now?: () => Date;
  /** Failure reporter; defaults to the historical `console.warn` line. */
  warn?: (message: string, err: unknown) => void;
}

export function createLlmConfigStore(
  filePath: string,
  options: LlmConfigStoreOptions = {},
): LlmConfigStore {
  const now = options.now ?? (() => new Date());
  const warn =
    options.warn ??
    ((message: string, err: unknown) => {
      console.warn(message, err);
    });

  return {
    filePath,
    load(): RawPersistedLlmConfig | null {
      return loadPersistedLlmConfigFile(filePath);
    },
    loadNormalized(): PersistedLlmConfig | null {
      return loadNormalizedPersistedLlmConfigFile(filePath);
    },
    save(patch: PersistedLlmConfig): boolean {
      try {
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        // Merge over what is actually on disk (raw), never over the normalized view: unknown
        // fields / untouched malformed values must survive a save round-trip like baseline did.
        const prev = loadPersistedLlmConfigFile(filePath) ?? {};
        const next: RawPersistedLlmConfig = {
          ...prev,
          ...patch,
          updatedAt: now().toISOString(),
        };
        fs.writeFileSync(filePath, `${JSON.stringify(next, null, 2)}\n`, {
          encoding: "utf8",
          mode: 0o600,
        });
        return true;
      } catch (err) {
        warn("[Config] failed to persist tedcub-llm-config.json:", err);
        return false;
      }
    },
  };
}
