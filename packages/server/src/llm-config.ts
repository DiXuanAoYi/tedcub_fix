import fs from "node:fs";
import path from "node:path";
import {
  isApiProtocol,
  type ApiProtocol,
  type ProviderModuleConfig,
  type ProviderPluginId,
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
  fallbackModule?: ProviderPluginId | null;
  lastWorking?: { mode: ProviderPluginId; model: string; updatedAt: string } | null;
  updatedAt?: string;
}

const PROVIDER_PLUGIN_IDS: readonly ProviderPluginId[] = [
  "gemini-cli",
  "claude-cli",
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

/**
 * Normalizes a parsed JSON value into a `PersistedLlmConfig`.
 *
 * Rules:
 * - Anything that is not a plain object (null, arrays, primitives) is rejected as corrupt.
 * - Unknown top-level fields are dropped (only the documented shape is kept).
 * - Fields with the wrong runtime type / unknown enum value are dropped instead of being trusted.
 * - Module slots keep their opaque per-provider settings; the engine sanitizes those on bootstrap
 *   (`bootstrapEnabledModules` self-heals invalid slots). Here we only require a plain object
 *   keyed by a known provider id so a hand-edited/damaged file can never inject arbitrary keys.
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
      if (isPlainRecord(slot)) {
        modules[id] = slot as unknown as ProviderModuleConfig;
      }
    }
    next.modules = modules;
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
 * Loads and normalizes the persisted LLM config.
 * Returns `null` when the file does not exist, is unreadable, is not valid JSON, or does not
 * contain a JSON object. Never throws: a damaged config must not prevent the server from booting.
 */
export function loadPersistedLlmConfigFile(filePath: string): PersistedLlmConfig | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw: unknown = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return normalizePersistedLlmConfig(raw);
  } catch {
    return null;
  }
}

export interface LlmConfigStore {
  readonly filePath: string;
  /** Reads + normalizes the file; `null` when missing/corrupt. Never throws. */
  load(): PersistedLlmConfig | null;
  /**
   * Merges `patch` over the last persisted config and writes it with a fresh `updatedAt`.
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
    load(): PersistedLlmConfig | null {
      return loadPersistedLlmConfigFile(filePath);
    },
    save(patch: PersistedLlmConfig): boolean {
      try {
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        const prev = loadPersistedLlmConfigFile(filePath) ?? {};
        const next: PersistedLlmConfig = {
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
