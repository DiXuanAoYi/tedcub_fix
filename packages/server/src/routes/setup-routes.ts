import type { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import {
  aggregateTokenOptimizationSummary,
  computeGeneralizedEoqPrediction,
  normalizeAppLocale,
  summarizeModelTraceTelemetry,
  type SopKernel,
} from "@chat-sop/sop-kernel";
import {
  detectInstalledExternalClis,
  type ChatSopEngine,
  type EngineMode,
} from "@chat-sop/harness-pi";
import type { createLlmConfigStore } from "../llm-config.js";

type EffectiveSoftResolution = ReturnType<
  typeof import("@chat-sop/sop-kernel").resolveEffectiveSoftTokenLimit
>;

export interface ActiveTokenOptimizationState {
  mode: "auto" | "manual";
  configuredLimit: number;
  effectiveLimit: number;
  effectiveSource: EffectiveSoftResolution["source"];
  modelKey: string;
  activeOverride: EffectiveSoftResolution["activeOverride"];
  presets: number[];
  provider: EngineMode;
  model: string;
  profile: EffectiveSoftResolution["profile"];
}

export interface SetupRouteDeps {
  port: number;
  kernel: SopKernel;
  engine: ChatSopEngine;
  llmConfigFilePath: string;
  llmConfigStore: ReturnType<typeof createLlmConfigStore>;
  getActiveTokenOptimizationState: (options?: {
    syncIfAuto?: boolean;
  }) => ActiveTokenOptimizationState;
}

/** Setup diagnostics, Ollama pull, auto-bootstrap & token-optimization calibration */
export function registerSetupRoutes(app: Hono, deps: SetupRouteDeps): void {
  const {
    port,
    kernel,
    engine,
    llmConfigFilePath,
    llmConfigStore,
    getActiveTokenOptimizationState,
  } = deps;

app.get("/api/setup/diagnostics", (c) => {
  return c.json({
    ok: true,
    apiEndpoint: `http://127.0.0.1:${port}/api/config/llm`,
    healthEndpoint: `http://127.0.0.1:${port}/api/health`,
    configFilePath: llmConfigFilePath,
    llm: engine.getLlmPublicConfig(),
    detectedClis: detectInstalledExternalClis(),
    recommendedMcps: [
      {
        id: "browser-automation",
        name: "Browser Automation MCP (Playwright / AgentLimb)",
        purpose: "Web inspection, live verification, and interactive form workflows",
        purposeZh: "网页巡检、实盘取证与表单交互",
        installHint: "npx -y @playwright/mcp@latest",
      },
      {
        id: "desktop-cua",
        name: "Desktop GUI Automation MCP (CUA Driver)",
        purpose: "Background control of native desktop apps and windows",
        purposeZh: "原生桌面应用后台操控与窗口调度",
        installHint: "Install native desktop CUA MCP server",
      },
      {
        id: "sop-md",
        name: "SOP.md Procedural Memory MCP",
        purpose: "Cross-session workflow activation, pitfall trails, and resumable runs",
        purposeZh: "跨会话工作流节点激活、痕量避坑与断点续跑",
        installHint: "pip install sop-md && sop-md mcp",
      },
    ],
  });
});

app.post("/api/ollama/pull", async (c) => {
  let body: {
    model?: string;
    autoSelect?: boolean;
    activateAsDefault?: boolean;
  } = {};
  try {
    body = (await c.req.json()) as typeof body;
  } catch {
    body = {};
  }
  const modelName = String(body.model || "").trim();
  if (!modelName) {
    return c.json({ ok: false, error: "缺少模型名称（model）" }, 400);
  }

  return streamSSE(c, async (stream) => {
    const abortController = new AbortController();
    stream.onAbort(() => abortController.abort());

    const writeQueue: Array<Promise<void>> = [];
    let lastEmitTs = 0;
    let lastEmitPct = -1;
    let lastEmitStatus = "";
    const enqueueEvent = (eventName: string, data: unknown) => {
      const p = stream
        .writeSSE({
          event: eventName,
          data: JSON.stringify(data),
        })
        .catch(() => {
          // client disconnected
        });
      writeQueue.push(p);
    };

    try {
      const result = await engine.pullOllamaModel(
        modelName,
        {
          autoSelect: body.autoSelect !== false,
          activateAsDefault: Boolean(body.activateAsDefault),
        },
        (ev) => {
          const now = Date.now();
          // Throttle noisy byte ticks slightly while always flushing status changes & 100%
          if (
            ev.percent < 100 &&
            ev.percent === lastEmitPct &&
            ev.status === lastEmitStatus &&
            now - lastEmitTs < 120
          ) {
            return;
          }
          lastEmitTs = now;
          lastEmitPct = ev.percent;
          lastEmitStatus = ev.status;
          enqueueEvent("progress", { type: "progress", ...ev });
        },
        abortController.signal,
      );

      const fbCfg = engine.getPersistedFallbackConfig();
      llmConfigStore.save({
        mode: result.llm.mode,
        baseUrl: result.llm.baseUrl || undefined,
        model: result.llm.model,
        modules: engine.getPersistedModulesSnapshot(),
        fallbackModule: fbCfg.fallbackModule,
      });

      const doneTokenOptimization = getActiveTokenOptimizationState({ syncIfAuto: true });
      enqueueEvent("done", {
        type: "done",
        model: result.model,
        llm: result.llm,
        modules: result.modules,
        providers: engine.listProviderPlugins(),
        kernelConfig: kernel.getContextConfig(),
        tokenOptimization: doneTokenOptimization,
      });
    } catch (err) {
      if (!abortController.signal.aborted) {
        enqueueEvent("error", {
          type: "error",
          message: (err as Error)?.message || "Ollama 模型下载失败",
        });
      }
    } finally {
      await Promise.allSettled(writeQueue);
    }
  });
});

app.post("/api/setup/auto-bootstrap", async (c) => {
  let body: {
    allowAutoInstall?: boolean;
    preserveActiveMode?: boolean;
    lang?: "zh" | "en";
  } = {};
  try {
    body = (await c.req.json()) as typeof body;
  } catch {
    body = {};
  }

  return streamSSE(c, async (stream) => {
    const abortController = new AbortController();
    stream.onAbort(() => abortController.abort());

    const writeQueue: Array<Promise<void>> = [];
    const enqueueEvent = (eventName: string, data: unknown) => {
      const p = stream
        .writeSSE({
          event: eventName,
          data: JSON.stringify(data),
        })
        .catch(() => {
          // client disconnected
        });
      writeQueue.push(p);
    };

    try {
      const summary = await engine.runAutoBootstrap(
        {
          allowAutoInstall: body.allowAutoInstall !== false,
          preserveActiveMode: Boolean(body.preserveActiveMode),
          lang: body.lang === "en" ? "en" : "zh",
          signal: abortController.signal,
        },
        (evt) => {
          enqueueEvent(evt.type, evt);
        },
      );

      if (summary.ready) {
        const effective = engine.getLlmPublicConfig();
        const fbCfg = engine.getPersistedFallbackConfig();
        llmConfigStore.save({
          mode: effective.mode,
          baseUrl: effective.baseUrl || undefined,
          model: effective.model,
          modules: engine.getPersistedModulesSnapshot(),
          fallbackModule: fbCfg.fallbackModule,
          lastWorking: fbCfg.lastWorking,
        });
      }

      enqueueEvent("snapshot", {
        type: "snapshot",
        summary,
        llm: engine.getLlmPublicConfig(),
        modules: engine.getModulesPublicState(),
        fallback: engine.getFallbackStatus(),
        detectedClis: detectInstalledExternalClis(),
      });
    } catch (err) {
      enqueueEvent("error", {
        type: "error",
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      await Promise.allSettled(writeQueue);
    }
  });
});

app.get("/api/token-optimization/summary", (c) => {
  const daysRaw = c.req.query("days");
  const parsedDays = daysRaw !== undefined && daysRaw.trim() !== "" ? Number(daysRaw) : 14;
  const days = Number.isFinite(parsedDays) && parsedDays >= 0 ? Math.floor(parsedDays) : 14;
  const baseline = c.req.query("baseline") || "standard";
  const tokenOptimization = getActiveTokenOptimizationState({ syncIfAuto: true });
  const traces = kernel.listAllTraces();
  const summary = aggregateTokenOptimizationSummary(traces, { days, baseline });
  return c.json({
    summary,
    context: kernel.getContextConfig(),
    tokenOptimization,
  });
});

const TOKEN_CALIBRATOR_MARKER = "<!-- tedcub:token-calibrator -->";

app.post("/api/token-optimization/open-calibrator", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { locale?: string };
  const locale = normalizeAppLocale(body?.locale ?? "zh-CN");
  const isZh = locale === "zh-CN";

  const tokenOptimization = getActiveTokenOptimizationState({ syncIfAuto: true });
  const llm = engine.getLlmPublicConfig();
  const traces = kernel.listAllTraces();
  const telemetry = summarizeModelTraceTelemetry(traces, llm.mode, llm.model);
  const profile = tokenOptimization.profile;
  const isClaude = /\bclaude\b/i.test(llm.model || "") || llm.mode === "claude-cli";
  const isCodex = /\b(?:gpt-5|codex)\b/i.test(llm.model || "") || llm.mode === "codex-cli";

  const observedPRewrite = telemetry.avgFirstStepTokens > 0 ? telemetry.avgFirstStepTokens : 22_000;
  const observedGrowth = telemetry.avgStepGrowthTokens > 0 ? telemetry.avgStepGrowthTokens : 2_139;
  const stdWriteMult = isClaude || isCodex ? 1.25 : 1.0;
  const stdPrediction = computeGeneralizedEoqPrediction({
    pShared: 0,
    pRewrite: observedPRewrite,
    avgStepGrowth: observedGrowth,
    cacheReadMult: profile.referenceCacheReadMultiplier || 0.1,
    cacheWriteMult: stdWriteMult,
    cliffLimit: profile.contextTier === "large-200k+" ? 200_000 : null,
    contextTier: profile.contextTier,
  });
  const longTtlPrediction = isClaude
    ? computeGeneralizedEoqPrediction({
        pShared: 0,
        pRewrite: observedPRewrite,
        avgStepGrowth: observedGrowth,
        cacheReadMult: 0.05,
        cacheWriteMult: 2.0,
        cliffLimit: 200_000,
        contextTier: profile.contextTier,
      })
    : null;

  const systemPrompt = isZh
    ? [
        TOKEN_CALIBRATOR_MARKER,
        "你是 Tedcub 内置的「Token 省流校准师」，专职帮用户校准当前模型的自动切段档位并绑定到 modelTokenOverrides。",
        "严格遵守 3 条纪律：",
        "1. 零额外烧 Token：直接基于首条消息中已提取的本机实盘遥测与广义 EOQ 预测作分析，禁止发起无意义的压测调用；如果样本数 < 6 轮，诚实提示先正常使用几轮再来复测，或询问套餐缓存 TTL（5m vs 1h）给出保守建议。",
        "2. 严格遵守安全护栏：存在 200K 长上下文 2× 悬崖的模型软切封顶 120K（硬切 180K < 200K）；64K-128K 窗口模型封顶 32K；Ollama 本地模型封顶 16K；60K 与相邻档成本差 < 5% 时优先稳健的 60K。",
        `3. 结论落地：用原生 ask_question 请用户一键确认是否将推荐档位绑定到当前模型（key: "${tokenOptimization.modelKey}"）。用户确认后，调用 curl 向 http://127.0.0.1:${port}/api/config/context 提交 modelTokenOverride（source: "calibrated"）立即生效；若当前为只读权限无法执行命令，直接提示用户在「省流与账单」页面底部点击对应档位即可完成绑定。`,
      ].join("\n")
    : [
        TOKEN_CALIBRATOR_MARKER,
        "You are Tedcub's built-in Token Calibration Assistant, dedicated to calibrating the active model's rollover soft limit and binding it to modelTokenOverrides.",
        "Strictly follow 3 rules:",
        "1. Zero wasted tokens: Base your analysis directly on the local telemetry and generalized EOQ prediction provided in the prompt—never run synthetic stress tests. If sampleTurns < 6, tell the user honestly to use the model for a few normal turns first (or ask their cache TTL tier 5m vs 1h for a conservative estimate).",
        "2. Safety guardrails: Models with a >200K 2x cliff cap soft limit at 120K (hard 180K < 200K); 64K-128K models cap at 32K; local Ollama models cap at 16K; prefer 60K when within 5% of adjacent presets.",
        `3. Confirm & persist: Use ask_question to let the user confirm binding the recommended preset to key "${tokenOptimization.modelKey}". Once confirmed, POST modelTokenOverride (source: "calibrated") to http://127.0.0.1:${port}/api/config/context via curl; if shell execution is unavailable in read-only mode, instruct the user to click that preset in the Token Optimization panel to bind it.`,
      ].join("\n");

  let persona = kernel
    .listPersonas()
    .find((p) => (p.systemPrompt || "").includes(TOKEN_CALIBRATOR_MARKER));
  if (!persona) {
    persona = kernel.createPersona({
      name: isZh ? "Token 省流校准师" : "Token Calibrator",
      role: isZh ? "模型切段复测与校准助手" : "Rollover Calibration Assistant",
      bio: isZh
        ? "基于本机实盘日志与广义 EOQ 算法，为当前模型校准最优切段档位"
        : "Calibrates the optimal segment rollover limit for your active model from real local traces",
      systemPrompt,
      inContacts: false,
      profileInitialized: true,
    });
  } else {
    persona = kernel.updatePersona(persona.id, { systemPrompt }).persona;
  }

  const opened = kernel.openDirectChatForPersona(persona.id);
  const sourceLabelZh: Record<string, string> = {
    calibrated: "本机已复测绑定",
    manual: "手动绑定",
    builtin: "内置最优基线",
    fallback: "全局默认兜底",
  };
  const sourceLabelEn: Record<string, string> = {
    calibrated: "Calibrated override",
    manual: "Manual override",
    builtin: "Built-in optimal",
    fallback: "Global fallback",
  };

  const presetTable = stdPrediction.presetCosts
    .map(
      (c) =>
        `${Math.round(c.preset / 1000)}K(硬${Math.round(c.hardLimit / 1000)}K): ~${c.equivTokensPerStep} tok/步 (${c.deltaVsBestPct === 0 ? "最低" : `+${c.deltaVsBestPct}%`})`,
    )
    .join(" | ");
  const presetTableEn = stdPrediction.presetCosts
    .map(
      (c) =>
        `${Math.round(c.preset / 1000)}K(hard ${Math.round(c.hardLimit / 1000)}K): ~${c.equivTokensPerStep} tok/step (${c.deltaVsBestPct === 0 ? "best" : `+${c.deltaVsBestPct}%`})`,
    )
    .join(" | ");

  const prompt = isZh
    ? [
        `请帮我复测并校准当前活跃模型的最优自动切段档位：`,
        `- 模型组合：\`${tokenOptimization.modelKey}\`（通道 \`${llm.mode}\`，模型 \`${llm.model || "默认"}\`，家族：${profile.familyLabel}）`,
        `- 当前生效：${Math.round(tokenOptimization.effectiveLimit / 1000)}K 软切 / ${Math.round((tokenOptimization.effectiveLimit * 1.5) / 1000)}K 硬切（来源：${sourceLabelZh[tokenOptimization.effectiveSource] || tokenOptimization.effectiveSource}${tokenOptimization.activeOverride?.updatedAt ? ` · ${tokenOptimization.activeOverride.updatedAt.slice(0, 10)}` : ""}）`,
        `- 本机真实遥测（零额外消耗）：共 ${telemetry.sampleTurns} 轮样本（${telemetry.enoughSamples ? "样本充足" : "样本偏少，建议 ≥6 轮"}），平均段首输入 ~${telemetry.avgFirstStepTokens || 0} tok，平均每步增长 g ≈ ${telemetry.avgStepGrowthTokens || 0} tok，中位深度 ~${telemetry.medianDepthTokens || 0} tok，缓存命中率 ${(telemetry.cacheHitRate * 100).toFixed(1)}%，200K 悬崖触发 ${telemetry.cliffHits} 次`,
        `- 广义 EOQ 预演（标准口径）：理论最优 L* ≈ ${Math.round(stdPrediction.continuousOptimalTokens / 1000)}K → 推荐 ${Math.round(stdPrediction.recommendedPreset / 1000)}K；五档对比：${presetTable}`,
        ...(longTtlPrediction
          ? [
              `- 若你的 Claude 套餐开启 1h TTL（写 2.0× / 读 0.05×）：理论最优 L* ≈ ${Math.round(longTtlPrediction.continuousOptimalTokens / 1000)}K → 推荐 ${Math.round(longTtlPrediction.recommendedPreset / 1000)}K`,
            ]
          : []),
        `请给出简明诊断结论，并用交互确认卡问我是否直接保存为 \`${tokenOptimization.modelKey}\` 的专属配置（落盘接口：\`POST http://127.0.0.1:${port}/api/config/context\`，body: \`{"modelTokenOverride":{"key":"${tokenOptimization.modelKey}","softTokenLimit":<值>,"source":"calibrated","note":"<原因>"}}\`）。`,
      ].join("\n")
    : [
        `Please calibrate the optimal auto-rollover soft limit for my currently active model:`,
        `- Model key: \`${tokenOptimization.modelKey}\` (provider \`${llm.mode}\`, model \`${llm.model || "default"}\`, family: ${profile.familyLabel})`,
        `- Active limit: ${Math.round(tokenOptimization.effectiveLimit / 1000)}K soft / ${Math.round((tokenOptimization.effectiveLimit * 1.5) / 1000)}K hard (source: ${sourceLabelEn[tokenOptimization.effectiveSource] || tokenOptimization.effectiveSource})`,
        `- Local telemetry (read-only): ${telemetry.sampleTurns} sample turns (${telemetry.enoughSamples ? "sufficient" : "low sample count, >=6 recommended"}), avg first-step ~${telemetry.avgFirstStepTokens || 0} tok, avg step growth g ≈ ${telemetry.avgStepGrowthTokens || 0} tok, median depth ~${telemetry.medianDepthTokens || 0} tok, cache hit ${(telemetry.cacheHitRate * 100).toFixed(1)}%, >200K cliff hits: ${telemetry.cliffHits}`,
        `- Generalized EOQ (standard): L* ≈ ${Math.round(stdPrediction.continuousOptimalTokens / 1000)}K -> recommended ${Math.round(stdPrediction.recommendedPreset / 1000)}K; presets: ${presetTableEn}`,
        ...(longTtlPrediction
          ? [
              `- If on Claude 1h TTL (2.0x write / 0.05x read): L* ≈ ${Math.round(longTtlPrediction.continuousOptimalTokens / 1000)}K -> recommended ${Math.round(longTtlPrediction.recommendedPreset / 1000)}K`,
            ]
          : []),
        `Give me a concise recommendation and use ask_question to confirm saving it for \`${tokenOptimization.modelKey}\` (persist via \`POST http://127.0.0.1:${port}/api/config/context\` with \`{"modelTokenOverride":{"key":"${tokenOptimization.modelKey}","softTokenLimit":<value>,"source":"calibrated","note":"<reason>"}}\`).`,
      ].join("\n");

  return c.json({
    ok: true,
    room: opened.room,
    rooms: opened.rooms,
    personas: kernel.listPersonas(),
    prompt,
    tokenOptimization,
    telemetry,
    prediction: stdPrediction,
  });
});

}
