import type { Context, Hono } from "hono";
import type { SopKernel } from "@chat-sop/sop-kernel";
import {
  baseUrlOriginChanged,
  type ChatSopEngine,
  type EngineMode,
} from "@chat-sop/harness-pi";
import {
  isApiProtocol,
  isClientCompatibilityProfile,
  isValidApiVersion,
  normalizeReasoningEffort,
  type ApiProtocol,
  type ClientCompatibilityProfile,
  type ModelMetadataEntry,
  type ReasoningEffort,
} from "@chat-sop/provider-plugins";
import type { LlmConfigStore } from "../llm-config.js";
import { toPublicStandaloneProvider, type StandaloneProviderManager } from "../standalone-providers.js";

export interface LlmConfigRouteDeps {
  engine: ChatSopEngine;
  kernel: SopKernel;
  llmConfigStore: LlmConfigStore;
  standaloneProviders: StandaloneProviderManager;
  normalizeEngineMode: (raw: unknown) => EngineMode;
  getActiveTokenOptimizationState: (options?: { syncIfAuto?: boolean }) => unknown;
  detectInstalledExternalClis: () => unknown;
  isLocalDesktopRequest?: (c: Context) => boolean;
}

interface ParsedModelConnectionFields {
  apiProtocol?: ApiProtocol;
  apiVersion?: string;
  clientCompatibility?: ClientCompatibilityProfile;
  headers?: Record<string, string>;
  modelMetadata?: Record<string, ModelMetadataEntry>;
}

/**
 * Parses the optional model-connection fields shared by POST /api/config/llm,
 * PATCH /api/config/llm/modules/:id and POST /api/config/llm/models/discover.
 * Header names/values and model metadata are validated/sanitized by the engine
 * (sanitizeCustomHeaders / normalizeModelMetadata) so errors never echo values.
 */
function parseModelConnectionFields(
  body: Record<string, unknown>,
): { fields: ParsedModelConnectionFields; error?: string } {
  const fields: ParsedModelConnectionFields = {};
  if (body.apiProtocol !== undefined) {
    if (!isApiProtocol(body.apiProtocol)) {
      return { fields, error: `不支持的 apiProtocol：${String(body.apiProtocol).slice(0, 60)}` };
    }
    fields.apiProtocol = body.apiProtocol;
  }
  if (body.apiVersion !== undefined) {
    if (typeof body.apiVersion !== "string") return { fields, error: "apiVersion 必须是字符串" };
    const candidateVersion = body.apiVersion.trim();
    if (candidateVersion && !isValidApiVersion(candidateVersion)) {
      // Do not echo the rejected value; it may be arbitrarily long.
      return {
        fields,
        error: "apiVersion 格式不合法（仅允许 1-32 位字母、数字、点、下划线、连字符）",
      };
    }
    fields.apiVersion = body.apiVersion;
  }
  if (body.clientCompatibility !== undefined) {
    if (!isClientCompatibilityProfile(body.clientCompatibility)) {
      return { fields, error: "不支持的 clientCompatibility" };
    }
    fields.clientCompatibility = body.clientCompatibility;
  }
  if (body.headers !== undefined) {
    fields.headers = body.headers as Record<string, string>;
  }
  if (body.modelMetadata !== undefined) {
    fields.modelMetadata = body.modelMetadata as Record<string, ModelMetadataEntry>;
  }
  return { fields };
}

/** LLM / provider 配置：/api/config/llm*、/api/providers */
export function registerLlmConfigRoutes(app: Hono, deps: LlmConfigRouteDeps): void {
  const {
    engine,
    kernel,
    llmConfigStore,
    standaloneProviders,
    normalizeEngineMode,
    getActiveTokenOptimizationState,
    detectInstalledExternalClis,
    isLocalDesktopRequest,
  } = deps;

  const denyIfNotLocal = (c: Context): Response | null => {
    if (isLocalDesktopRequest && !isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "仅允许本机桌面端修改或探测模型配置" }, 403);
    }
    return null;
  };

  app.get("/api/config/llm", async (c) => {
    await engine.refreshOllamaStateIfStale(5_000);
    return c.json({
      llm: engine.getLlmPublicConfig(),
      modules: engine.getModulesPublicState(),
      providers: engine.listProviderPlugins(),
    });
  });

  app.get("/api/providers", (c) => {
    return c.json({
      providers: engine.listProviderPlugins(),
      modules: engine.getModulesPublicState(),
      activeMode: engine.getLlmPublicConfig().mode,
    });
  });

  app.patch("/api/config/llm/modules/:id", async (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    const id = normalizeEngineMode(c.req.param("id"));
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const parsedFields = parseModelConnectionFields(body);
    if (parsedFields.error) {
      return c.json(
        { ok: false, applied: false, error: parsedFields.error, warning: parsedFields.error, code: "invalid_request" },
        400,
      );
    }
    const clearApiKey = body.clearApiKey === true;
    let parsedReasoningEffort: ReasoningEffort | undefined;
    if (body.reasoningEffort !== undefined) {
      parsedReasoningEffort = normalizeReasoningEffort(body.reasoningEffort);
      if (!parsedReasoningEffort) {
        return c.json(
          {
            ok: false,
            applied: false,
            error: "不支持的 reasoningEffort",
            warning: "不支持的 reasoningEffort",
            code: "invalid_request",
          },
          400,
        );
      }
    }
    const result = await engine.updateProviderModule(id, {
      enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
      defaultModel: typeof body.defaultModel === "string" ? body.defaultModel : undefined,
      baseUrl: typeof body.baseUrl === "string" ? body.baseUrl : undefined,
      apiKey: typeof body.apiKey === "string" ? body.apiKey : undefined,
      models: Array.isArray(body.models) ? body.models.map(String) : undefined,
      ...(parsedReasoningEffort ? { reasoningEffort: parsedReasoningEffort } : {}),
      ...(typeof body.fastMode === "boolean" ? { fastMode: body.fastMode } : {}),
      ...parsedFields.fields,
      clearApiKey,
    });
    const effective = engine.getLlmPublicConfig();
    const fbCfg = engine.getPersistedFallbackConfig();
    const snapshot = engine.getPersistedModulesSnapshot();
    llmConfigStore.save({
      mode: effective.mode,
      apiProtocol: effective.apiProtocol,
      apiVersion: effective.apiVersion || undefined,
      baseUrl: effective.baseUrl || undefined,
      model: effective.model,
      reasoningEffort: effective.reasoningEffort,
      ...(typeof effective.fastMode === "boolean" ? { fastMode: effective.fastMode } : {}),
      apiKey:
        effective.mode === "openai-compatible" ? (snapshot["openai-compatible"]?.apiKey ?? "") : "",
      modules: snapshot,
      fallbackModule: fbCfg.fallbackModule,
      lastWorking: fbCfg.lastWorking,
    });
    // Model/module mutations can change the active model (e.g. enabling the custom slot while in
    // demo mode) — return the freshly resolved token rule so the client never keeps a stale
    // auto-matched soft limit until the next /api/health poll.
    const tokenOptimization = getActiveTokenOptimizationState({ syncIfAuto: result.applied });
    return c.json({
      ok: result.applied,
      applied: result.applied,
      warning: result.warning || null,
      notice: result.notice || null,
      serviceAction: result.serviceAction || null,
      autoActivatedFallback: result.autoActivatedFallback || null,
      module: result.module || null,
      llm: effective,
      modules: engine.getModulesPublicState(),
      providers: engine.listProviderPlugins(),
      detectedClis: detectInstalledExternalClis(),
      kernelConfig: kernel.getContextConfig(),
      tokenOptimization,
    });
  });

  async function syncActiveStandaloneToEngine(
    provider: ReturnType<StandaloneProviderManager["getById"]>,
    options?: { activateMode?: boolean },
  ) {
    if (!provider) return;
    await engine.updateProviderModule("openai-compatible", {
      enabled: provider.enabled,
      apiProtocol: provider.apiProtocol,
      apiVersion: provider.apiVersion,
      baseUrl: provider.baseUrl,
      ...(provider.apiKey !== undefined ? { apiKey: provider.apiKey } : {}),
      defaultModel: provider.defaultModel,
      models: provider.models,
      clientCompatibility: provider.clientCompatibility,
      headers: provider.headers,
      modelMetadata: provider.modelMetadata,
    });
    if (options?.activateMode && provider.enabled) {
      await engine.updateLlmConfig({
        mode: "openai-compatible",
        apiProtocol: provider.apiProtocol,
        apiVersion: provider.apiVersion,
        baseUrl: provider.baseUrl,
        ...(provider.apiKey !== undefined ? { apiKey: provider.apiKey } : {}),
        model: provider.defaultModel || provider.models?.[0] || "",
        clientCompatibility: provider.clientCompatibility,
        headers: provider.headers,
        modelMetadata: provider.modelMetadata,
      });
    }
    const effective = engine.getLlmPublicConfig();
    const fbCfg = engine.getPersistedFallbackConfig();
    const snapshot = engine.getPersistedModulesSnapshot();
    llmConfigStore.save({
      mode: effective.mode,
      apiProtocol: effective.apiProtocol,
      apiVersion: effective.apiVersion || undefined,
      baseUrl: effective.baseUrl || undefined,
      model: effective.model,
      reasoningEffort: effective.reasoningEffort,
      ...(typeof effective.fastMode === "boolean" ? { fastMode: effective.fastMode } : {}),
      apiKey:
        effective.mode === "openai-compatible" ? (snapshot["openai-compatible"]?.apiKey ?? "") : "",
      modules: snapshot,
      fallbackModule: fbCfg.fallbackModule,
      lastWorking: fbCfg.lastWorking,
    });
  }

  app.get("/api/config/llm/standalone", (c) => {
    return c.json(standaloneProviders.listPublic());
  });

  app.post("/api/config/llm/standalone", async (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const res = standaloneProviders.upsert(body);
    if (res.error) return c.json({ ok: false, error: res.error }, 400);
    if (res.provider.id === res.activeStandaloneProviderId) {
      await syncActiveStandaloneToEngine(res.provider);
    }
    return c.json(
      {
        ok: true,
        provider: toPublicStandaloneProvider(res.provider, res.activeStandaloneProviderId),
        ...standaloneProviders.listPublic(),
      },
      201,
    );
  });

  app.put("/api/config/llm/standalone/:id", async (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    const id = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const res = standaloneProviders.upsert({ ...body, id });
    if (res.error) return c.json({ ok: false, error: res.error }, 400);
    let activeId = res.activeStandaloneProviderId;
    if (body.activate === true) {
      standaloneProviders.setActive(id);
      activeId = id;
    }
    if (activeId === id) {
      await syncActiveStandaloneToEngine(res.provider, { activateMode: body.activate === true });
    }
    return c.json({
      ok: true,
      provider: toPublicStandaloneProvider(res.provider, activeId),
      ...standaloneProviders.listPublic(),
    });
  });

  app.delete("/api/config/llm/standalone/:id", async (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    const id = c.req.param("id");
    const res = standaloneProviders.remove(id);
    if (!res.removed) return c.json({ ok: false, error: "Not found" }, 404);
    if (res.activeStandaloneProviderId) {
      const nextActive = standaloneProviders.getById(res.activeStandaloneProviderId);
      if (nextActive) await syncActiveStandaloneToEngine(nextActive);
    } else {
      // Last standalone provider removed: wipe credentials & disable the openai-compatible slot in memory
      await engine.updateProviderModule("openai-compatible", {
        enabled: false,
        baseUrl: "",
        defaultModel: "",
        models: [],
        headers: {},
        modelMetadata: {},
        clearApiKey: true,
      });
      const effective = engine.getLlmPublicConfig();
      const fbCfg = engine.getPersistedFallbackConfig();
      const snapshot = engine.getPersistedModulesSnapshot();
      llmConfigStore.save({
        mode: effective.mode,
        apiProtocol: effective.apiProtocol,
        apiVersion: effective.apiVersion || undefined,
        baseUrl: effective.baseUrl || undefined,
        model: effective.model,
        apiKey:
          effective.mode === "openai-compatible" ? (snapshot["openai-compatible"]?.apiKey ?? "") : "",
        modules: snapshot,
        fallbackModule: fbCfg.fallbackModule,
        lastWorking: fbCfg.lastWorking,
      });
    }
    return c.json({ ok: true, ...standaloneProviders.listPublic() });
  });

  app.post("/api/config/llm/standalone/reorder", async (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as { orderedIds?: string[] };
    if (!Array.isArray(body.orderedIds)) return c.json({ ok: false, error: "orderedIds 必须为数组" }, 400);
    standaloneProviders.reorder(body.orderedIds.map(String));
    return c.json({ ok: true, ...standaloneProviders.listPublic() });
  });

  app.post("/api/config/llm/standalone/:id/duplicate", (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    const copy = standaloneProviders.duplicate(c.req.param("id"));
    if (!copy) return c.json({ ok: false, error: "Not found" }, 404);
    const pub = standaloneProviders.listPublic();
    return c.json({
      ok: true,
      provider: toPublicStandaloneProvider(copy, pub.activeStandaloneProviderId),
      ...pub,
    }, 201);
  });

  app.post("/api/config/llm/standalone/:id/activate", async (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    const id = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as { model?: string };
    const target = standaloneProviders.setActive(id);
    if (!target) return c.json({ ok: false, error: "Standalone provider not found" }, 404);
    const chosenModel = typeof body.model === "string" && body.model.trim() ? body.model.trim() : target.defaultModel;
    if (chosenModel && chosenModel !== target.defaultModel) {
      standaloneProviders.upsert({ id, defaultModel: chosenModel });
    }
    const latest = standaloneProviders.getById(id) ?? target;
    await syncActiveStandaloneToEngine(latest, { activateMode: true });
    return c.json({
      ok: true,
      llm: engine.getLlmPublicConfig(),
      ...standaloneProviders.listPublic(),
    });
  });

  app.put("/api/config/llm/fallback", async (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as { moduleId?: string | null };
    const rawId = body.moduleId;
    const targetId = rawId === null || rawId === "" || rawId === undefined ? null : normalizeEngineMode(rawId);
    const result = await engine.setFallbackModule(targetId);
    const effective = engine.getLlmPublicConfig();
    const fbCfg = engine.getPersistedFallbackConfig();
    if (result.applied) {
      llmConfigStore.save({
        mode: effective.mode,
        baseUrl: effective.baseUrl || undefined,
        model: effective.model,
        modules: engine.getPersistedModulesSnapshot(),
        fallbackModule: fbCfg.fallbackModule,
      });
    }
    // setFallbackModule enables the chosen module and may activate it as the active route (e.g.
    // when the engine was in demo mode) — return the freshly resolved token rule just like PATCH.
    const tokenOptimization = getActiveTokenOptimizationState({ syncIfAuto: result.applied });
    return c.json({
      ok: result.applied,
      applied: result.applied,
      warning: result.warning || null,
      fallback: result.fallback,
      llm: effective,
      modules: engine.getModulesPublicState(),
      providers: engine.listProviderPlugins(),
      detectedClis: detectInstalledExternalClis(),
      kernelConfig: kernel.getContextConfig(),
      tokenOptimization,
    });
  });

  app.post("/api/config/llm/evaluate", async (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as { timeoutMs?: number };
    const timeoutMs =
      typeof body.timeoutMs === "number" && Number.isFinite(body.timeoutMs)
        ? body.timeoutMs
        : undefined;
    const result = await engine.evaluateAllChannels({ timeoutMs });
    return c.json({
      ok: true,
      channels: result.channels,
      evaluatedAt: result.evaluatedAt,
      llm: engine.getLlmPublicConfig(),
      modules: engine.getModulesPublicState(),
      providers: engine.listProviderPlugins(),
      detectedClis: detectInstalledExternalClis(),
    });
  });

  app.post("/api/config/llm/models/discover", async (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    const rawBody = await c.req.json().catch(() => ({}));
    const body = (
      rawBody && typeof rawBody === "object" && !Array.isArray(rawBody) ? rawBody : {}
    ) as Record<string, unknown>;
    const parsedFields = parseModelConnectionFields(body);
    if (parsedFields.error) {
      return c.json({ ok: false, error: parsedFields.error, code: "invalid_request", status: null });
    }
    const timeoutMs =
      typeof body.timeoutMs === "number" && Number.isFinite(body.timeoutMs) && body.timeoutMs > 0
        ? body.timeoutMs
        : undefined;
    try {
      const standaloneId =
        typeof body.standaloneProviderId === "string" ? body.standaloneProviderId.trim() : "";
      const savedStandalone = standaloneId ? standaloneProviders.getById(standaloneId) : null;
      const requestedBaseUrl =
        typeof body.baseUrl === "string" && body.baseUrl.trim() ? body.baseUrl.trim() : "";
      const targetBaseUrl = requestedBaseUrl || savedStandalone?.baseUrl;
      const canReuseSavedKey =
        Boolean(savedStandalone?.apiKey) &&
        (!requestedBaseUrl || !baseUrlOriginChanged(savedStandalone?.baseUrl, requestedBaseUrl));
      const effectiveDiscoverApiKey =
        typeof body.apiKey === "string" && body.apiKey.trim()
          ? body.apiKey
          : canReuseSavedKey
            ? savedStandalone?.apiKey
            : undefined;
      const result = await engine.discoverModels({
        apiProtocol: parsedFields.fields.apiProtocol ?? savedStandalone?.apiProtocol,
        baseUrl: targetBaseUrl,
        apiKey: effectiveDiscoverApiKey,
        apiVersion: parsedFields.fields.apiVersion,
        headers: parsedFields.fields.headers,
        clientCompatibility: parsedFields.fields.clientCompatibility,
        timeoutMs,
      });
      return c.json({
        ok: true,
        endpoint: result.endpoint,
        models: result.models,
        ...(result.warnings && result.warnings.length > 0 ? { warnings: result.warnings } : {}),
      });
    } catch (err) {
      const code =
        typeof (err as { code?: unknown })?.code === "string"
          ? (err as { code: string }).code
          : "invalid_response";
      const status =
        typeof (err as { status?: unknown })?.status === "number"
          ? (err as { status: number }).status
          : null;
      // Deliberately only the sanitized error message: never echo apiKey/header values.
      return c.json({
        ok: false,
        error: err instanceof Error ? err.message : "Model discovery failed",
        code,
        status,
      });
    }
  });

  app.post("/api/config/llm", async (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    const rawBody = await c.req.json().catch(() => ({}));
    const body = (
      rawBody && typeof rawBody === "object" && !Array.isArray(rawBody) ? rawBody : {}
    ) as Record<string, unknown>;
    const mode = normalizeEngineMode(body.mode);
    const baseUrl = typeof body.baseUrl === "string" ? body.baseUrl.trim() : undefined;
    const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : undefined;
    const model = typeof body.model === "string" ? body.model.trim() : undefined;
    const roomId = typeof body.roomId === "string" ? body.roomId.trim() : "";
    const clearApiKey = body.clearApiKey === true;
    const parsedFields = parseModelConnectionFields(body);
    if (parsedFields.error) {
      return c.json(
        { ok: false, applied: false, error: parsedFields.error, warning: parsedFields.error, code: "invalid_request" },
        400,
      );
    }
    const rawAccountId = typeof body.accountId === "string" ? body.accountId.trim() : "";
    if (rawAccountId && !/^[a-zA-Z0-9._-]{1,64}$/.test(rawAccountId)) {
      return c.json(
        { ok: false, applied: false, error: "accountId 格式不合法", warning: "accountId 格式不合法", code: "invalid_request" },
        400,
      );
    }
    let requestedReasoningEffort: ReasoningEffort | undefined;
    if (body.reasoningEffort !== undefined && body.reasoningEffort !== null) {
      requestedReasoningEffort = normalizeReasoningEffort(body.reasoningEffort);
      if (!requestedReasoningEffort) {
        return c.json(
          {
            ok: false,
            applied: false,
            error: "不支持的 reasoningEffort",
            warning: "不支持的 reasoningEffort",
            code: "invalid_request",
          },
          400,
        );
      }
    }
    const requestedFastMode = typeof body.fastMode === "boolean" ? body.fastMode : undefined;
    const result = await engine.updateLlmConfig({
      mode,
      baseUrl,
      apiKey,
      model,
      ...(requestedReasoningEffort ? { reasoningEffort: requestedReasoningEffort } : {}),
      ...(typeof requestedFastMode === "boolean" ? { fastMode: requestedFastMode } : {}),
      ...parsedFields.fields,
      clearApiKey,
    });
    const effective = engine.getLlmPublicConfig();
    let updatedRoom = null;
    // An explicit clearApiKey is a successful command even when the requested mode switch itself
    // was rejected (e.g. CLI not installed): persist the cleared slot/key so it cannot resurrect.
    if (result.applied || clearApiKey) {
      const snapshot = engine.getPersistedModulesSnapshot();
      llmConfigStore.save({
        mode: effective.mode,
        apiProtocol: effective.apiProtocol,
        apiVersion: effective.apiVersion || undefined,
        baseUrl: effective.baseUrl || baseUrl,
        // Derive the top-level key from the active slot (and clear it when not on the Model API)
        // so cleared/rotated keys never linger in tedcub-llm-config.json.
        apiKey:
          effective.mode === "openai-compatible" ? (snapshot["openai-compatible"]?.apiKey ?? "") : "",
        model: effective.model,
        reasoningEffort: effective.reasoningEffort,
        ...(typeof effective.fastMode === "boolean" ? { fastMode: effective.fastMode } : {}),
        modules: snapshot,
      });
      const existingRoom = roomId ? kernel.getRoom(roomId) : null;
      if (existingRoom) {
        const nextAccountId =
          body.accountId === null
            ? undefined
            : rawAccountId
              ? rawAccountId
              : typeof body.accountId === "string"
                ? undefined
                : existingRoom.preferredLlm?.mode === effective.mode
                  ? existingRoom.preferredLlm?.accountId
                  : undefined;
        const nextReasoningEffort =
          body.reasoningEffort === null
            ? undefined
            : requestedReasoningEffort
              ? requestedReasoningEffort
              : existingRoom.preferredLlm?.mode === effective.mode
                ? existingRoom.preferredLlm?.reasoningEffort
                : effective.reasoningEffort;
        const nextFastMode =
          body.fastMode === null
            ? undefined
            : typeof requestedFastMode === "boolean"
              ? requestedFastMode
              : existingRoom.preferredLlm?.mode === effective.mode
                ? existingRoom.preferredLlm?.fastMode
                : effective.fastMode;
        updatedRoom = kernel.updateRoom(roomId, {
          preferredLlm: {
            mode: effective.mode,
            model: effective.model,
            ...(nextAccountId ? { accountId: nextAccountId } : {}),
            ...(nextReasoningEffort ? { reasoningEffort: nextReasoningEffort } : {}),
            ...(typeof nextFastMode === "boolean" ? { fastMode: nextFastMode } : {}),
          },
        });
      }
    }
    const tokenOptimization = getActiveTokenOptimizationState({ syncIfAuto: result.applied });
    return c.json({
      ok: result.applied,
      applied: result.applied,
      warning: result.warning || null,
      llm: effective,
      kernelConfig: kernel.getContextConfig(),
      tokenOptimization,
      modules: engine.getModulesPublicState(),
      providers: engine.listProviderPlugins(),
      detectedClis: detectInstalledExternalClis(),
      ...(updatedRoom ? { room: updatedRoom } : {}),
    });
  });
}
