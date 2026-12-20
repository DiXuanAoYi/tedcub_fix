import crypto from "node:crypto";
import {
  isApiProtocol,
  isClientCompatibilityProfile,
  type ApiProtocol,
  type StandaloneApiProviderConfig,
  type StandaloneApiProviderPublicState,
} from "@chat-sop/provider-plugins";
import { normalizeBaseUrlForProtocol, sanitizeCustomHeaders } from "@chat-sop/harness-pi";
import type { LlmConfigStore } from "./llm-config.js";

export interface StandaloneProviderUpsertInput {
  id?: string;
  name?: string;
  enabled?: boolean;
  isBackup?: boolean;
  apiProtocol?: ApiProtocol;
  apiVersion?: string;
  baseUrl?: string;
  apiKey?: string;
  clearApiKey?: boolean;
  defaultModel?: string;
  models?: string[];
  pinnedModels?: string[];
  clientCompatibility?: StandaloneApiProviderConfig["clientCompatibility"];
  headers?: Record<string, string>;
  modelMetadata?: StandaloneApiProviderConfig["modelMetadata"];
}

export function toPublicStandaloneProvider(
  provider: StandaloneApiProviderConfig,
  activeId: string | null,
): StandaloneApiProviderPublicState {
  const { apiKey, headers, ...rest } = provider;
  return {
    ...rest,
    hasApiKey: Boolean(apiKey && apiKey.trim().length > 0),
    headerNames: headers ? Object.keys(headers) : [],
    isActive: provider.id === activeId,
  };
}

export class StandaloneProviderManager {
  constructor(private readonly store: LlmConfigStore) {}

  list(): {
    providers: StandaloneApiProviderConfig[];
    activeStandaloneProviderId: string | null;
  } {
    const normalized = this.store.loadNormalized();
    const providers = normalized?.standaloneProviders ?? [];
    let activeId = normalized?.activeStandaloneProviderId ?? null;
    if (activeId && !providers.some((p) => p.id === activeId)) {
      activeId = providers.find((p) => p.enabled)?.id ?? providers[0]?.id ?? null;
    }
    if (!activeId && providers.length > 0) {
      activeId = providers.find((p) => p.enabled)?.id ?? providers[0].id;
    }
    return { providers, activeStandaloneProviderId: activeId };
  }

  listPublic(): {
    providers: StandaloneApiProviderPublicState[];
    activeStandaloneProviderId: string | null;
  } {
    const { providers, activeStandaloneProviderId } = this.list();
    return {
      providers: providers.map((p) => toPublicStandaloneProvider(p, activeStandaloneProviderId)),
      activeStandaloneProviderId,
    };
  }

  getById(id: string): StandaloneApiProviderConfig | null {
    const { providers } = this.list();
    return providers.find((p) => p.id === id) ?? null;
  }

  upsert(input: StandaloneProviderUpsertInput): {
    provider: StandaloneApiProviderConfig;
    activeStandaloneProviderId: string | null;
    error?: string;
  } {
    const { providers, activeStandaloneProviderId } = this.list();
    const id =
      typeof input.id === "string" && input.id.trim()
        ? input.id.trim()
        : `standalone_${crypto.randomBytes(4).toString("hex")}`;
    const existing = providers.find((p) => p.id === id);

    const apiProtocol: ApiProtocol = isApiProtocol(input.apiProtocol)
      ? input.apiProtocol
      : existing?.apiProtocol ?? "openai-completions";

    let baseUrl = typeof input.baseUrl === "string" ? input.baseUrl.trim() : existing?.baseUrl ?? "";
    const apiVersion =
      typeof input.apiVersion === "string" ? input.apiVersion.trim() : existing?.apiVersion;
    if (baseUrl) {
      try {
        baseUrl = normalizeBaseUrlForProtocol(baseUrl, apiProtocol, apiVersion);
      } catch (err) {
        return {
          provider: existing ?? {
            id,
            name: input.name?.trim() || "独立 API",
            enabled: true,
            apiProtocol,
            baseUrl,
          },
          activeStandaloneProviderId,
          error: (err as Error).message || "Base URL 格式无效",
        };
      }
    }

    const originChanged = (() => {
      if (!existing?.baseUrl || !baseUrl) return false;
      try {
        return new URL(existing.baseUrl).origin !== new URL(baseUrl).origin;
      } catch {
        return existing.baseUrl.trim() !== baseUrl.trim();
      }
    })();

    let headers = existing?.headers;
    if (input.headers !== undefined) {
      const sanitized = sanitizeCustomHeaders(input.headers);
      if (sanitized.errors.length > 0) {
        return {
          provider: existing ?? {
            id,
            name: input.name?.trim() || "独立 API",
            enabled: true,
            apiProtocol,
            baseUrl,
          },
          activeStandaloneProviderId,
          error: sanitized.errors[0],
        };
      }
      headers = Object.keys(sanitized.headers).length > 0 ? sanitized.headers : undefined;
    } else if (originChanged && headers) {
      // Changing baseUrl origin must not leak stored auth headers to the new host
      const filtered: Record<string, string> = {};
      for (const [k, v] of Object.entries(headers)) {
        if (/^(?:authorization|x-api-key|api-key|x-auth-token)$/i.test(k.trim())) continue;
        filtered[k] = v;
      }
      headers = Object.keys(filtered).length > 0 ? filtered : undefined;
    }

    let nextApiKey = originChanged ? "" : existing?.apiKey;
    if (input.clearApiKey) {
      nextApiKey = "";
    } else if (typeof input.apiKey === "string") {
      const trimmedKey = input.apiKey.trim();
      if (trimmedKey && !/^[*•]+$/.test(trimmedKey)) {
        nextApiKey = trimmedKey;
      }
    }

    const nextProvider: StandaloneApiProviderConfig = {
      id,
      name:
        typeof input.name === "string" && input.name.trim()
          ? input.name.trim().slice(0, 64)
          : existing?.name || "独立模型 API",
      enabled: input.enabled !== undefined ? Boolean(input.enabled) : existing?.enabled ?? true,
      ...(input.isBackup !== undefined
        ? input.isBackup ? { isBackup: true } : {}
        : existing?.isBackup ? { isBackup: true } : {}),
      apiProtocol,
      ...(apiVersion ? { apiVersion } : {}),
      baseUrl,
      ...(nextApiKey !== undefined ? { apiKey: nextApiKey } : {}),
      ...(typeof input.defaultModel === "string"
        ? { defaultModel: input.defaultModel.trim() }
        : existing?.defaultModel
          ? { defaultModel: existing.defaultModel }
          : {}),
      ...(Array.isArray(input.models)
        ? {
            models: Array.from(
              new Set(
                input.models
                  .map((m: unknown) =>
                    typeof m === "string"
                      ? m.trim()
                      : m && typeof m === "object" && typeof (m as { id?: unknown }).id === "string"
                        ? (m as { id: string }).id.trim()
                        : "",
                  )
                  .filter(Boolean),
              ),
            ),
          }
        : existing?.models
          ? { models: existing.models }
          : {}),
      ...(Array.isArray(input.pinnedModels)
        ? {
            pinnedModels: Array.from(
              new Set(input.pinnedModels.map((m) => String(m).trim()).filter(Boolean)),
            ),
          }
        : existing?.pinnedModels
          ? { pinnedModels: existing.pinnedModels }
          : {}),
      ...(isClientCompatibilityProfile(input.clientCompatibility)
        ? { clientCompatibility: input.clientCompatibility }
        : existing?.clientCompatibility
          ? { clientCompatibility: existing.clientCompatibility }
          : {}),
      ...(headers ? { headers } : {}),
      ...(input.modelMetadata !== undefined
        ? { modelMetadata: input.modelMetadata }
        : existing?.modelMetadata
          ? { modelMetadata: existing.modelMetadata }
          : {}),
    };

    const nextList = (existing
      ? providers.map((p) => (p.id === id ? nextProvider : p))
      : [...providers, nextProvider]
    ).map((p) =>
      nextProvider.isBackup && p.id !== id ? { ...p, isBackup: undefined } : p,
    );
    const nextActiveId = activeStandaloneProviderId ?? nextProvider.id;

    this.store.save({
      standaloneProviders: nextList,
      activeStandaloneProviderId: nextActiveId,
    });

    return {
      provider: nextProvider,
      activeStandaloneProviderId: nextActiveId,
    };
  }

  remove(id: string): {
    removed: boolean;
    activeStandaloneProviderId: string | null;
  } {
    const { providers, activeStandaloneProviderId } = this.list();
    const nextList = providers.filter((p) => p.id !== id);
    if (nextList.length === providers.length) {
      return { removed: false, activeStandaloneProviderId };
    }
    const nextActiveId =
      activeStandaloneProviderId === id
        ? nextList.find((p) => p.enabled)?.id ?? nextList[0]?.id ?? null
        : activeStandaloneProviderId;
    this.store.save({
      standaloneProviders: nextList,
      activeStandaloneProviderId: nextActiveId,
    });
    return { removed: true, activeStandaloneProviderId: nextActiveId };
  }

  setActive(id: string): StandaloneApiProviderConfig | null {
    const { providers } = this.list();
    const target = providers.find((p) => p.id === id);
    if (!target) return null;
    this.store.save({
      standaloneProviders: providers,
      activeStandaloneProviderId: target.id,
    });
    return target;
  }

  reorder(orderedIds: string[]): StandaloneApiProviderConfig[] {
    const { providers, activeStandaloneProviderId } = this.list();
    const byId = new Map(providers.map((p) => [p.id, p]));
    const next: StandaloneApiProviderConfig[] = [];
    for (const id of orderedIds) {
      const item = byId.get(id);
      if (item) {
        next.push(item);
        byId.delete(id);
      }
    }
    for (const rest of byId.values()) next.push(rest);
    this.store.save({
      standaloneProviders: next,
      activeStandaloneProviderId,
    });
    return next;
  }

  duplicate(id: string): StandaloneApiProviderConfig | null {
    const { providers, activeStandaloneProviderId } = this.list();
    const src = providers.find((p) => p.id === id);
    if (!src) return null;
    const copy: StandaloneApiProviderConfig = {
      ...src,
      id: `standalone_${crypto.randomBytes(4).toString("hex")}`,
      name: `${src.name} (副本)`.slice(0, 64),
      isBackup: undefined,
    };
    const nextList = [...providers, copy];
    this.store.save({
      standaloneProviders: nextList,
      activeStandaloneProviderId,
    });
    return copy;
  }

  getBackup(): StandaloneApiProviderConfig | null {
    const { providers, activeStandaloneProviderId } = this.list();
    const explicit = providers.find(
      (p) => p.enabled && p.isBackup && p.id !== activeStandaloneProviderId && p.baseUrl,
    );
    if (explicit) return explicit;
    return null;
  }
}
