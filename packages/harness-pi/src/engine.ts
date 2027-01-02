import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";
import { Agent } from "@earendil-works/pi-agent-core";
import { streamSimple } from "@earendil-works/pi-ai/compat";
import type { AssistantMessage, Message } from "@earendil-works/pi-ai";
import {
  buildPersonaInitInstruction,
  classifyBottleneck,
  detectSingleFileFastPath,
  extractAndStripPersonaInit,
  isDirectFileWriteToolName,
  isScratchScriptPath,
  parsePersonaInitPayload,
  computeEffectiveWindowWatermark,
  computeEmergencyWatermark,
  resolveEffectiveSoftTokenLimit,
  resolveTurnLocale,
  type AppLocale,
  type ChatAttachment,
  type ChatMessage,
  type ExecutionStep,
  type FileMutationRecord,
  type FileMutationSource,
  type InteractivePromptPayload,
  type Persona,
  type RolloverEvent,
  type ScheduledTaskSelfCheckMeta,
  type SopActivationSummary,
  type SopKernel,
  type TaskPlanStep,
  type ToolTraceEvent,
  type TurnTrace,
  type VirtualRoom,
} from "@chat-sop/sop-kernel";
import {
  HarnessAuthManager,
  type AuthorizationResult,
  type PendingApprovalRequest,
  type PermissionProfilePreset,
  type ToolCapability,
} from "@chat-sop/harness-auth";
import {
  persistRoomAuthGrant,
  resolveEffectiveRoomAuth,
  updateRoomAuthState,
  type EffectiveRoomAuthSnapshot,
  type RoomAuthPatchInput,
} from "./room-auth.js";
import {
  createDefaultProviderRegistry,
  isApiProtocol,
  isClientCompatibilityProfile,
  isValidApiVersion,
  mapEffortForAgyAcp,
  mapEffortForPiHarness,
  normalizeReasoningEffort,
  splitAgyModelEffortSuffix,
  supportsFastMode,
  type ApiProtocol,
  type ReasoningEffort,
  type ClientCompatibilityProfile,
  type ModelMetadataEntry,
  type ProviderModuleConfig,
  type ProviderModulePublicState,
  type ProviderPluginDescriptor,
  type ProviderPluginRegistry,
} from "@chat-sop/provider-plugins";
import {
  DEFAULT_CONTEXT_WINDOW,
  baseUrlOriginChanged,
  buildPiModel,
  inferKnownModelDefaults,
  isLiveModelApiConfig,
  normalizeBaseUrlForProtocol,
  normalizeModelMetadata,
  resolveKnownModelContextWindow,
  sanitizeCustomHeaders,
  type ModelGatewayConfig,
} from "./model-gateway.js";
import {
  ModelDiscoveryError,
  discoverModels as discoverRemoteModels,
  type DiscoveredModel,
  type DiscoverModelsResult,
} from "./model-discovery.js";
import {
  buildBuiltinSkillsCatalogPrompt,
  createDefaultTurnContextRegistry,
  createResourceTrafficLightContextPlugin,
  type TurnContextPluginRegistry,
} from "./context-plugins/index.js";
import {
  classifyResourceIntent,
  resourceGate as defaultResourceGate,
  type ResourceTrafficLightGate,
} from "./resource-gate.js";
import type { IosSimulatorPluginManager } from "./ios-simulator-plugin.js";
import type { CoreCapabilitiesManager } from "./core-capabilities.js";
import { resolveBuiltinSkillsDir } from "./capabilities.js";
import { createDemoStreamFn } from "./demo-stream.js";
import { sanitizeErrorMessage } from "./error-redaction.js";
import {
  isContextOverflowError,
  parseContextWindowFromError,
} from "./context-window.js";
import {
  buildSteerCueBlock,
  shouldTriggerSteerAutoContinue,
  type SteerCheckpoint,
  type SteerMode,
} from "./steer-handler.js";
import {
  classifyLengthTruncation,
  createLengthContinuationState,
  evaluateLengthContinuation,
  extractTruncatedToolNames,
  formatLengthContinuationStopHint,
  recordLengthContinuation,
  resolveLengthContinuationLimits,
  type LengthContinuationDecision,
} from "./length-continuation-guard.js";
import {
  buildNextStepPrompts,
  parseNextStepSuggestions,
  type NextStepSuggestionItem,
} from "./next-step-suggestions.js";
import {
  disposeAgyAcpDaemonForRoom,
  disposeAgyAcpDaemons,
  getAgyCliModels,
  isBenignToolProbeMiss,
  resolveTurnTimeouts,
  runAgyCliTurn,
  type AcpMcpServerConfig,
  type AgyCliRunOptions,
  type RawAgyToolCallEvent,
} from "./gemini-cli.js";
import {
  detectInstalledExternalClis,
  isExternalCliRunnable,
  probeExternalCliHealth,
  resolveExternalCliBinary,
  runExternalCliTurn,
  type GenericExternalCliProvider,
} from "./external-cli.js";
import {
  isExternalCliMode,
  type ProviderPluginId,
} from "@chat-sop/provider-plugins";
import {
  processGuard,
  type ReconcileWhitelistResult,
  type WhitelistRoomEntry,
} from "./process-guard.js";
import {
  detectDanglingInteractivePromptPromise,
  formatInteractivePromptFallbackText,
  interactivePromptSignature,
  isInteractivePromptToolName,
} from "./interactive-prompt-parser.js";
import {
  finalizePlanOnTurnComplete,
  isPlanToolName,
  planSignature,
} from "./plan-parser.js";
import {
  AUTONOMOUS_EXECUTION_POLICY_EN,
  AUTONOMOUS_EXECUTION_POLICY_ZH,
  buildGoalContinuationNotice,
  buildGoalContinuationPrompt,
  buildGoalPausedNotice,
  countRemainingPlanSteps,
  evaluateTurnContinuation,
  normalizeRoomGoalState,
} from "./turn-continuation.js";
import {
  ConversationSummaryService,
  type EnhancedSummaryBaton,
  type GenerateSummaryOptions,
} from "./summary.js";
import type { WorkspaceHost } from "./workspace-tool.js";
import type { RuntimeHost } from "./host-tools.js";
import {
  buildDeterministicFailureProgressReport,
  buildInTurnRolloverBaton,
  dehydrateStaleObservationToolResults,
  evictStaleImageFrames,
  foldStaleToolResults,
  patchCumulativeToolCountInError,
} from "./turn-watermark.js";
import { classifyToolFaultLayer, TurnProgressMonitor } from "./turn-progress-monitor.js";
import {
  buildAutoRecoveryScheduledNotice,
  buildAutoRecoveryTaskPayload,
  buildFinalRecoveryExhaustedWrapUp,
  classifyAutoRecoveryDecision,
  shouldPreserveCliSessionOnChannelFailure,
} from "./turn-recovery.js";
import {
  evaluateGoalStopHook,
  formatGoalEventsAudit,
  formatGoalSummary,
  parseGoalSlashCommand,
  runGoalVerifyCommand,
  stripGoalSlashTokenForModel,
} from "./goal-plugin.js";
import { sumTurnUsage, type StepUsage } from "./usage-accounting.js";
import { grantHolderRoomId, grantRoomRead, tierOfRoom } from "./room-access.js";
import {
  DEEPSEEK_HARNESS_DEFAULT_MODEL,
  runDeepSeekHarnessTurn,
} from "./deepseek-harness.js";
import { canUseProviderInRoom, launchGenericExternalCliInRoom } from "./provider-access.js";

/** External CLI engines that speak the shared Agent Client Protocol stdio bridge. */
import {
  CliAccountError,
  HOST_DEFAULT_ACCOUNT_ID,
  cliAccountManager,
} from "./cli-account-manager.js";
import { executeWithCliAccountFailover } from "./engine-failover.js";
import type { AgyCliRunResult } from "./gemini-cli.js";
import { isExternalCliMode as isExternalCliModeForAccounts } from "@chat-sop/provider-plugins";

function isAcpCliMode(mode: string | undefined | null): mode is "gemini-cli" | "deepseek-harness" {
  return mode === "gemini-cli" || mode === "deepseek-harness";
}
import { createNativeSopTools, resolveToolProfile } from "./tools.js";
import { loadProjectRules } from "./project-rules.js";
import { isLikelyNetworkDisconnectError, waitForNetworkRecovery } from "./network-recovery.js";
import { runStatelessSubagents } from "./subagent-runner.js";
import { ensureNineRouterRunning, stopNineRouterService } from "./ninerouter.js";
import { ensureZenGateRunning, stopZenGateService, type ZenGateModelInfo } from "./zengate.js";
import {
  deleteOllamaModel,
  ensureOllamaRunning,
  findOllamaBinary,
  isOllamaModelRetiredError,
  markOllamaModelRetired,
  pullOllamaModelStream,
  stopOllamaService,
  type OllamaPullProgressEvent,
} from "./ollama.js";
import { isManagedServiceRunning, type ManagedServiceStopResult } from "./service-lifecycle.js";
import {
  executeAutoBootstrapProbe,
  type AutoBootstrapEvent,
  type AutoBootstrapOptions,
  type AutoBootstrapSummary,
} from "./auto-bootstrap.js";
import {
  ChannelHealthMonitor,
  formatStructuredChannelError,
  type ChannelErrorCode,
  type ChannelHealthStatus,
} from "./channel-health.js";
import type { CoreHealthAlert } from "./runtime-health.js";
import {
  collectFallbackCandidates,
  rankFallbackCandidates,
  resolveEffectiveFallback,
  type FallbackRouteStatus,
} from "./provider-routing.js";

import {
  buildPromptTextWithAttachments,
  pickConnectionFields,
  resolvePiToolCapabilityAndPaths,
  stripContextCompactDisclaimers,
  toPiHistory,
} from "./engine-helpers.js";
import { DiscardedUsageLedger } from "./turn-usage-ledger.js";
import { buildSopActivationStepView } from "./turn-sop-step.js";
import { TurnStreamDeltaEmitter } from "./turn-stream-delta.js";
import { TurnFileMutationCollector } from "./turn-file-mutations.js";
import { TurnToolLedger } from "./turn-tool-ledger.js";
import {
  optimizePromptTextTask,
  runModelCompareSingleTask,
  suggestNextStepsTask,
  type EngineAuxTaskDeps,
} from "./engine-aux-tasks.js";
import { runGroupReviewTask } from "./group-review.js";
import type {
  EngineMode,
  EngineModelDiscoveryRequest,
  FallbackPolicyStatus,
  GroupReviewResult,
  GroupReviewStreamEvent,
  LlmConfigUpdatePatch,
  LlmRuntimeConfig,
  ProviderModuleUpdatePatch,
  SendMessageResult,
  StreamTurnEvent as RawStreamTurnEvent,
} from "./engine-types.js";
export { stripContextCompactDisclaimers };
export type {
  ApiProtocol,
  ClientCompatibilityProfile,
  EngineMode,
  EngineModelDiscoveryRequest,
  FallbackPolicyStatus,
  GroupReviewResult,
  GroupReviewStreamEvent,
  LlmConfigUpdatePatch,
  LlmRuntimeConfig,
  ModelMetadataEntry,
  ProviderModuleUpdatePatch,
  SendMessageResult,
} from "./engine-types.js";

export type StreamTurnEvent = RawStreamTurnEvent<ReturnType<ChatSopEngine["getLlmPublicConfig"]>>;


export interface LiveInFlightContextUsage {
  segmentId: string;
  windowTokens: number;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  stepCount: number;
  updatedAt: string;
}

export class ChatSopEngine {
  private llmConfig: LlmRuntimeConfig;
  private moduleConfigs: Partial<Record<ProviderPluginId, ProviderModuleConfig>> = {};
  private fallbackModuleId: ProviderPluginId | null = null;
  private lastWorkingRoute: { mode: EngineMode; model: string; updatedAt: string } | null = null;
  private onLastWorkingChanged?: (route: { mode: EngineMode; model: string; updatedAt: string } | null) => void;
  private onActiveLlmChanged?: () => void;
  private isProjectRulesDisabledForRoom?: (roomId: string) => boolean;

  setProjectRulesDisabledResolver(resolver: ((roomId: string) => boolean) | null): void {
    this.isProjectRulesDisabledForRoom = resolver ?? undefined;
  }
  private nineRouterState: {
    running: boolean;
    managedByTedcub: boolean;
    baseUrl: string;
    apiKey: string;
    models: ZenGateModelInfo[];
  } = { running: false, managedByTedcub: false, baseUrl: "", apiKey: "", models: [] };
  private zenGateState: {
    running: boolean;
    managedByTedcub: boolean;
    baseUrl: string;
    apiKey: string;
    models: ZenGateModelInfo[];
  } = { running: false, managedByTedcub: false, baseUrl: "", apiKey: "", models: [] };
  private ollamaState: {
    running: boolean;
    managedByTedcub: boolean;
    baseUrl: string;
    apiKey: string;
    models: ZenGateModelInfo[];
    localModelCount: number;
    cloudModelCount: number;
  } = {
    running: false,
    managedByTedcub: false,
    baseUrl: "http://127.0.0.1:11434/v1",
    apiKey: "ollama-local",
    models: [],
    localModelCount: 0,
    cloudModelCount: 0,
  };
  private lastOllamaTagsSyncAt = 0;
  private activeControllers = new Map<string, AbortController>();
  private abortOptionsByRoom = new Map<string, { reason?: string; keepUserMessage?: boolean }>();
  private delegatedDirectRoomByGroupRoom = new Map<string, string>();
  private steerCheckpointsByRoom = new Map<string, SteerCheckpoint>();
  /** Zero-I/O in-memory live context occupancy per running room (cleared on turn end). */
  private liveTurnContextUsage = new Map<string, LiveInFlightContextUsage>();
  /** Runtime-observed real model context windows keyed by `${provider}::${model}` (e.g. DSH `usage_update.size`, Claude `modelUsage.contextWindow`). */
  private runtimeModelContextWindows = new Map<string, number>();
  /** Monotonic per-segment tool profile latch (prevents work <-> full flapping from busting KV prefix cache). */
  private segmentToolProfiles = new Map<string, "chat" | "work" | "full">();

  getLiveTurnContextUsage(roomId: string): LiveInFlightContextUsage | null {
    return this.liveTurnContextUsage.get(roomId) ?? null;
  }

  recordRuntimeModelContextWindow(provider: string, model: string, windowTokens?: number | null): void {
    const p = String(provider || "").trim().toLowerCase();
    const m = String(model || "").trim().toLowerCase();
    const w = typeof windowTokens === "number" && Number.isFinite(windowTokens) ? Math.round(windowTokens) : 0;
    if (!p || !m || w <= 0) return;
    this.runtimeModelContextWindows.set(`${p}::${m}`, w);
  }

  /**
   * Three-tier model context window resolution (strictly no fabricated guess for unknown custom models):
   * 1. Runtime-observed window from live CLI/ACP telemetry (DSH `usage_update.size`, Claude `modelUsage.contextWindow`)
   * 2. Provider catalog / user-configured `modelMetadata` (9router / zengate / ollama discovery, or explicit metadata)
   * 3. Known model default table (`resolveKnownModelContextWindow`)
   * 4. Otherwise `{ window: null, source: null }`
   */
  resolveModelContextWindow(
    provider: string,
    model: string,
  ): { window: number | null; source: "runtime" | "catalog" | "metadata" | "known" | null } {
    const normProvider = String(provider || "").trim().toLowerCase();
    const normModel = String(model || "").trim();
    const normModelLower = normModel.toLowerCase();
    if (!normModel) return { window: null, source: null };

    // Tier 1: Runtime-observed real window
    if (normProvider) {
      const runtimeWin = this.runtimeModelContextWindows.get(`${normProvider}::${normModelLower}`);
      if (runtimeWin && runtimeWin > 0) {
        return { window: runtimeWin, source: "runtime" };
      }
    }

    // Tier 2a: Explicit user-configured modelMetadata
    const moduleCfg = normProvider
      ? this.moduleConfigs[normProvider as ProviderPluginId]
      : undefined;
    const modMetaWin = Number(moduleCfg?.modelMetadata?.[normModel]?.contextWindow || 0);
    if (Number.isFinite(modMetaWin) && modMetaWin > 0) {
      return { window: Math.round(modMetaWin), source: "metadata" };
    }
    if (normProvider === String(this.llmConfig.mode || "").trim().toLowerCase()) {
      const llmMetaWin = Number(this.llmConfig.modelMetadata?.[normModel]?.contextWindow || 0);
      if (Number.isFinite(llmMetaWin) && llmMetaWin > 0) {
        return { window: Math.round(llmMetaWin), source: "metadata" };
      }
    }

    // Tier 2b: Provider discovery catalogs (9router / zengate / ollama)
    const catalogModels =
      normProvider === "9router"
        ? this.nineRouterState.models
        : normProvider === "zengate"
          ? this.zenGateState.models
          : normProvider === "ollama"
            ? this.ollamaState.models
            : [];
    const matchedCatalog = catalogModels.find(
      (m) => m.id.trim().toLowerCase() === normModelLower,
    );
    const catalogWin = Number(matchedCatalog?.contextWindow || 0);
    if (Number.isFinite(catalogWin) && catalogWin > 0) {
      return { window: Math.round(catalogWin), source: "catalog" };
    }

    // Tier 3: Known model defaults table (returns null for unknown custom models)
    const baseUrl =
      normProvider === "openai-compatible"
        ? moduleCfg?.baseUrl || (this.llmConfig.mode === "openai-compatible" ? this.llmConfig.baseUrl : "") || ""
        : "";
    const knownWin = resolveKnownModelContextWindow(normModel, baseUrl);
    if (knownWin && knownWin > 0) {
      return { window: knownWin, source: "known" };
    }

    return { window: null, source: null };
  }
  private standaloneBackupResolver: (() => {
    id: string;
    name: string;
    apiProtocol: ApiProtocol;
    apiVersion?: string;
    baseUrl: string;
    apiKey?: string;
    defaultModel?: string;
    models?: string[];
    clientCompatibility?: ClientCompatibilityProfile;
    headers?: Record<string, string>;
    modelMetadata?: Record<string, ModelMetadataEntry>;
  } | null) | null = null;

  setStandaloneBackupResolver(
    resolver: typeof this.standaloneBackupResolver,
  ): void {
    this.standaloneBackupResolver = resolver;
  }
  private summaryService = new ConversationSummaryService();
  private localMcpEndpoint: { url: string; authToken?: string } | null = null;
  /** Process-local, unguessable MCP bearer tokens → frozen room/persona binding. Never persisted. */
  private readonly mcpTokenBindings = new Map<
    string,
    Readonly<{ roomId: string; personaId?: string }>
  >();
  private iosSimulatorPlugin: IosSimulatorPluginManager | null = null;
  private coreCapabilities: CoreCapabilitiesManager | null = null;
  public readonly channelHealth: ChannelHealthMonitor;
  private readonly retryBackoffMs: number;
  public readonly authManager: HarnessAuthManager;
  public readonly providerRegistry: ProviderPluginRegistry;
  public readonly contextPlugins: TurnContextPluginRegistry;
  public readonly resourceGate: ResourceTrafficLightGate;

  constructor(
    public readonly kernel: SopKernel,
    initialLlmConfig: Partial<LlmRuntimeConfig>,
    deps?: {
      authManager?: HarnessAuthManager;
      providerRegistry?: ProviderPluginRegistry;
      contextPlugins?: TurnContextPluginRegistry;
      channelHealth?: ChannelHealthMonitor;
      resourceGate?: ResourceTrafficLightGate;
      retryBackoffMs?: number;
    },
  ) {
    const isLoopbackUrl = (url?: string) =>
      Boolean(url && /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(\/|$)/i.test(url.trim()));
    const normalizedBaseUrl = (initialLlmConfig.baseUrl || "").trim();
    const resolvedApiKey =
      (initialLlmConfig.apiKey || "").trim() ||
      (isLoopbackUrl(normalizedBaseUrl) ? "local-no-key" : "");
    const hasCustom = Boolean(normalizedBaseUrl && resolvedApiKey);
    const resolvedMode = initialLlmConfig.mode || (hasCustom ? "openai-compatible" : "demo");
    const initialConnection = pickConnectionFields(initialLlmConfig);
    this.llmConfig = {
      ...initialConnection,
      mode: resolvedMode,
      apiProtocol: isApiProtocol(initialLlmConfig.apiProtocol)
        ? initialLlmConfig.apiProtocol
        : resolvedMode === "openai-compatible"
          ? "openai-completions"
          : "anthropic-messages",
      baseUrl: normalizedBaseUrl,
      apiKey: resolvedApiKey,
      model: initialLlmConfig.model || "oc/muse-ember-1.1-free",
      ...(normalizeReasoningEffort(initialLlmConfig.reasoningEffort)
        ? { reasoningEffort: normalizeReasoningEffort(initialLlmConfig.reasoningEffort) }
        : {}),
      ...(typeof initialLlmConfig.fastMode === "boolean" && supportsFastMode(resolvedMode)
        ? { fastMode: initialLlmConfig.fastMode }
        : {}),
      nineRouterRunning: false,
      zenGateRunning: false,
      availableModels: [],
    };
    const sopHubDir = kernel.getConfig().sopHubDir;
    const builtinSkillsDir = resolveBuiltinSkillsDir();
    const agyRuntimeRoot = path.join(os.homedir(), ".tedcub", "agy-gemini", "antigravity-cli");
    const runtimeReadOnlyDirs = [
      ...(builtinSkillsDir ? [builtinSkillsDir] : []),
      path.join(agyRuntimeRoot, "brain"),
      path.join(agyRuntimeRoot, "skills"),
      path.join(agyRuntimeRoot, "mcp"),
    ];
    this.authManager =
      deps?.authManager ||
      new HarnessAuthManager({
        dataDir: kernel.getConfig().dataDir,
        defaultAllowedDirectories: sopHubDir ? [sopHubDir] : [],
        readOnlyAllowedDirectories: runtimeReadOnlyDirs,
        resolveRoomAuth: (roomId) => {
          const resolved = resolveEffectiveRoomAuth(
            this.kernel,
            this.authManager.getPolicy(),
            roomId,
          );
          if (!resolved) return null;
          return {
            policy: resolved.effectivePolicy,
            sessionGrants: resolved.sessionGrants,
          };
        },
        onRoomAuthGrant: (params) => {
          persistRoomAuthGrant(
            this.kernel,
            this.authManager.getPolicy().preset,
            params,
          );
        },
      });
    this.providerRegistry = deps?.providerRegistry || createDefaultProviderRegistry();
    this.resourceGate = deps?.resourceGate || defaultResourceGate;
    if (deps?.contextPlugins) {
      this.contextPlugins = deps.contextPlugins;
    } else {
      const reg = createDefaultTurnContextRegistry();
      if (deps?.resourceGate) {
        reg.register(createResourceTrafficLightContextPlugin(deps.resourceGate));
      }
      this.contextPlugins = reg;
    }
    this.channelHealth = deps?.channelHealth || new ChannelHealthMonitor();
    this.retryBackoffMs =
      typeof deps?.retryBackoffMs === "number" && deps.retryBackoffMs >= 0
        ? deps.retryBackoffMs
        : 450;
    this.seedInitialModuleFromLlmConfig();
  }

  private seedInitialModuleFromLlmConfig(): void {
    const mode = this.llmConfig.mode;
    if (mode === "demo") return;
    const prev = this.moduleConfigs[mode];
    this.moduleConfigs[mode] = {
      ...prev,
      enabled: true,
      defaultModel: this.llmConfig.model || prev?.defaultModel || this.getDefaultModelForMode(mode),
      ...(this.llmConfig.reasoningEffort
        ? { reasoningEffort: this.llmConfig.reasoningEffort }
        : prev?.reasoningEffort
          ? { reasoningEffort: prev.reasoningEffort }
          : {}),
      ...(supportsFastMode(mode)
        ? typeof this.llmConfig.fastMode === "boolean"
          ? { fastMode: this.llmConfig.fastMode }
          : typeof prev?.fastMode === "boolean"
            ? { fastMode: prev.fastMode }
            : {}
        : {}),
      ...(mode === "openai-compatible"
        ? {
            baseUrl: this.llmConfig.baseUrl || prev?.baseUrl || "",
            apiKey: this.llmConfig.apiKey || prev?.apiKey || "",
            ...pickConnectionFields(this.llmConfig),
            models: Array.from(
              new Set(
                [...(prev?.models || []), this.llmConfig.model]
                  .map((m) => m?.trim())
                  .filter((m): m is string => Boolean(m)),
              ),
            ),
          }
        : {}),
    };
  }

  private getDefaultModelForMode(mode: EngineMode): string {
    // The standalone Model API has no vendor model: never fabricate a fake default such as
    // "gpt-4.1" for an unconfigured slot. A real model id must come from the user (models /
    // defaultModel) or from discovery.
    if (mode === "openai-compatible") return "";
    const plugin = this.providerRegistry.get(mode);
    if (plugin?.defaultModel) return plugin.defaultModel;
    switch (mode) {
      case "gemini-cli":
        return "gemini-4-hydrogen-high";
      case "deepseek-harness":
        return DEEPSEEK_HARNESS_DEFAULT_MODEL;
      case "claude-cli":
        return "claude-sonnet-4-5";
      case "codebuddy-cli":
        return "default";
      case "codex-cli":
        return "gpt-5.3-codex";
      case "opencode-cli":
        return "default";
      case "ninerouter":
        return "oc/muse-ember-1.1-free";
      case "zengate":
        return "nvidia/nemotron-3-ultra-550b-a55b:free";
      case "ollama":
        return this.ollamaState.models[0]?.id || "qwen3:8b";
      default:
        return "demo-local";
    }
  }

  private isLoopbackUrl(url?: string): boolean {
    return Boolean(
      url && /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(\/|$)/i.test(url.trim()),
    );
  }

  private syncModuleStateFromNineRouter(info: {
    running: boolean;
    managedByTedcub?: boolean;
    baseUrl: string;
    apiKey: string;
    models: ZenGateModelInfo[];
    defaultModel?: string;
  }): void {
    this.nineRouterState = {
      running: info.running,
      managedByTedcub: Boolean(info.running && (info.managedByTedcub ?? isManagedServiceRunning("ninerouter"))),
      baseUrl: info.baseUrl || "",
      apiKey: info.apiKey || "",
      models: info.models || [],
    };
    this.llmConfig.nineRouterRunning = info.running;
    if (this.llmConfig.mode === "ninerouter") {
      this.llmConfig.availableModels = info.models || [];
    }
  }

  private syncModuleStateFromZenGate(info: {
    running: boolean;
    managedByTedcub?: boolean;
    baseUrl: string;
    apiKey: string;
    models: ZenGateModelInfo[];
    defaultModel?: string;
  }): void {
    this.zenGateState = {
      running: info.running,
      managedByTedcub: Boolean(info.running && (info.managedByTedcub ?? isManagedServiceRunning("zengate"))),
      baseUrl: info.baseUrl || "",
      apiKey: info.apiKey || "",
      models: info.models || [],
    };
    this.llmConfig.zenGateRunning = info.running;
    if (this.llmConfig.mode === "zengate") {
      this.llmConfig.availableModels = info.models || [];
    }
  }

  private syncModuleStateFromOllama(info: {
    running: boolean;
    managedByTedcub?: boolean;
    baseUrl: string;
    apiKey: string;
    models: ZenGateModelInfo[];
    localModelCount?: number;
    cloudModelCount?: number;
    defaultModel?: string;
  }): void {
    const models = info.models || [];
    const inferredCloud = models.filter((m) => m.id.toLowerCase().endsWith(":cloud")).length;
    const localCount = info.localModelCount ?? Math.max(0, models.length - inferredCloud);
    const cloudCount = info.cloudModelCount ?? inferredCloud;
    this.ollamaState = {
      running: info.running,
      managedByTedcub: Boolean(info.running && (info.managedByTedcub ?? isManagedServiceRunning("ollama"))),
      baseUrl: info.baseUrl || "http://127.0.0.1:11434/v1",
      apiKey: info.apiKey || "ollama-local",
      models,
      localModelCount: localCount,
      cloudModelCount: cloudCount,
    };
    this.llmConfig.ollamaRunning = info.running;
    this.lastOllamaTagsSyncAt = Date.now();
    if (this.llmConfig.mode === "ollama") {
      this.llmConfig.availableModels = models;
    }
  }

  getRoomAuthSnapshot(roomId: string): EffectiveRoomAuthSnapshot | null {
    return resolveEffectiveRoomAuth(this.kernel, this.authManager.getPolicy(), roomId);
  }

  private resolveExternalCliAuthPolicy(roomId: string) {
    const snap = this.getRoomAuthSnapshot(roomId);
    const policy = snap?.effectivePolicy ?? this.authManager.getPolicy();
    return {
      preset: policy.preset,
      sandboxMode: policy.sandboxMode,
      approvalPolicy: policy.approvalPolicy,
      allowedDirectories: policy.allowedDirectories,
    };
  }

  updateRoomAuth(
    roomId: string,
    patch: RoomAuthPatchInput,
  ): { room: VirtualRoom; snapshot: EffectiveRoomAuthSnapshot } {
    return updateRoomAuthState(this.kernel, this.authManager, roomId, patch);
  }

  /**
   * Lightly refreshes Ollama's live `/api/tags` list at most once per `maxAgeMs`
   * so external `ollama pull` / `ollama rm` changes appear immediately without restarting Tedcub.
   */
  async refreshOllamaStateIfStale(maxAgeMs = 10_000): Promise<void> {
    if (!this.moduleConfigs.ollama?.enabled && !this.ollamaState.running) return;
    if (Date.now() - this.lastOllamaTagsSyncAt < maxAgeMs) return;
    this.lastOllamaTagsSyncAt = Date.now();
    try {
      const info = await ensureOllamaRunning({ autoStart: false });
      this.syncModuleStateFromOllama(info);
      const slot = this.moduleConfigs.ollama;
      if (
        slot?.defaultModel &&
        info.models.length > 0 &&
        !info.models.some((m) => m.id === slot.defaultModel)
      ) {
        slot.defaultModel = info.models[0].id;
        if (this.llmConfig.mode === "ollama") {
          this.llmConfig.model = slot.defaultModel;
        }
        this.notifyActiveLlmChanged();
      }
    } catch {
      // ignore transient probe errors
    }
  }

  private async ensureGatewayModuleReady(
    mode: "ninerouter" | "zengate" | "ollama",
    options?: { autoStart?: boolean },
  ): Promise<boolean> {
    if (mode === "ninerouter") {
      const info = await ensureNineRouterRunning({ autoStart: options?.autoStart });
      this.syncModuleStateFromNineRouter(info);
      return Boolean(info.running && info.apiKey);
    }
    if (mode === "ollama") {
      const info = await ensureOllamaRunning({ autoStart: options?.autoStart });
      this.syncModuleStateFromOllama(info);
      return Boolean(info.running && info.models.length > 0);
    }
    const info = await ensureZenGateRunning({ autoStart: options?.autoStart });
    this.syncModuleStateFromZenGate(info);
    return Boolean(info.running && info.apiKey);
  }

  private async stopResidentServiceModule(
    mode: "ninerouter" | "zengate" | "ollama",
  ): Promise<ManagedServiceStopResult> {
    if (mode === "ninerouter") {
      const res = await stopNineRouterService();
      if (res.stopped) {
        this.nineRouterState.running = false;
        this.nineRouterState.managedByTedcub = false;
        this.llmConfig.nineRouterRunning = false;
      }
      return res;
    }
    if (mode === "zengate") {
      const res = await stopZenGateService();
      if (res.stopped) {
        this.zenGateState.running = false;
        this.zenGateState.managedByTedcub = false;
        this.llmConfig.zenGateRunning = false;
      }
      return res;
    }
    const res = await stopOllamaService();
    if (res.stopped) {
      this.ollamaState.running = false;
      this.ollamaState.managedByTedcub = false;
      this.llmConfig.ollamaRunning = false;
    }
    return res;
  }

  /**
   * Stops a Tedcub-managed `ollama serve` daemon when Ollama is neither the global
   * primary route nor pinned to any room and no active turns are in flight.
   */
  async maybeStopIdleManagedOllama(): Promise<void> {
    if (this.llmConfig.mode === "ollama") return;
    if (!isManagedServiceRunning("ollama")) return;
    if (this.activeControllers.size > 0) return;
    const anyRoomPrefersOllama = this.kernel
      .listRooms()
      .some((r) => r.preferredLlm?.mode === "ollama");
    if (anyRoomPrefersOllama) return;
    await this.stopResidentServiceModule("ollama").catch(() => {});
  }

  setOnLastWorkingChanged(
    cb?: (route: { mode: EngineMode; model: string; updatedAt: string } | null) => void,
  ): void {
    this.onLastWorkingChanged = cb;
  }

  /** Clears the remembered last-working route and notifies the persistence callback (null). */
  private clearLastWorkingRoute(): void {
    if (!this.lastWorkingRoute) return;
    this.lastWorkingRoute = null;
    try {
      this.onLastWorkingChanged?.(null);
    } catch {
      // ignore persistence callback errors
    }
  }

  /**
   * Removes any fallback / last-working reference to a module that was disabled, cleared or
   * found unusable so neither the in-memory router nor a restarted process can call it again.
   */
  private clearFallbackStateForModule(id: ProviderPluginId): void {
    if (this.fallbackModuleId === id) this.fallbackModuleId = null;
    if (this.lastWorkingRoute?.mode === id) this.clearLastWorkingRoute();
  }

  /**
   * Switches the active runtime to the next enabled & available module (excluding one being
   * retired), or falls back to offline demo when none is usable.
   */
  private activateNextEnabledOrDefault(excludeId?: ProviderPluginId): void {
    for (const candidate of this.getModulesPublicState()) {
      if (excludeId && candidate.id === excludeId) continue;
      if (!candidate.enabled || !candidate.available) continue;
      const cfg = this.buildRuntimeConfigForMode(candidate.id, candidate.defaultModel);
      if (cfg) {
        this.llmConfig = cfg;
        return;
      }
    }
    this.activateModuleAsDefault("demo");
  }

  /** Drops custom-slot-only projection fields from the active runtime when switching to gateway/CLI/demo. */
  private clearCustomRuntimeProjection(): void {
    delete this.llmConfig.apiVersion;
    delete this.llmConfig.clientCompatibility;
    delete this.llmConfig.modelMetadata;
    delete this.llmConfig.headers;
  }

  /**
   * Applies an explicit `clearApiKey` command to the persisted standalone Model API slot
   * immediately, independent of the request's target mode / baseUrl / protocol. A remote slot
   * is disabled (and loses fallback/lastWorking references); an active custom runtime is
   * rebuilt keyless for loopback or switched to the next usable module/demo otherwise.
   */
  private applyExplicitCustomKeyClear(): void {
    const slot = this.moduleConfigs["openai-compatible"];
    if (!slot) {
      if (this.llmConfig.mode === "openai-compatible") {
        this.llmConfig = { ...this.llmConfig, apiKey: "" };
      }
      return;
    }
    const nextSlot: ProviderModuleConfig = { ...slot, apiKey: "" };
    if (nextSlot.enabled && !this.isLoopbackUrl(nextSlot.baseUrl)) {
      nextSlot.enabled = false;
    }
    this.moduleConfigs["openai-compatible"] = nextSlot;
    if (!nextSlot.enabled) this.clearFallbackStateForModule("openai-compatible");
    if (this.llmConfig.mode === "openai-compatible") {
      const rebuilt = this.buildRuntimeConfigForMode("openai-compatible", this.llmConfig.model);
      if (rebuilt) {
        this.llmConfig = rebuilt;
      } else {
        this.activateNextEnabledOrDefault("openai-compatible");
        this.notifyActiveLlmChanged();
      }
    }
  }

  setOnActiveLlmChanged(cb?: () => void): void {
    this.onActiveLlmChanged = cb;
  }

  private notifyActiveLlmChanged(): void {
    try {
      this.onActiveLlmChanged?.();
    } catch {
      // ignore persistence callback errors
    }
  }

  /**
   * Prunes a runtime-confirmed retired Ollama model (e.g. HTTP 410 `:cloud` stub)
   * from the live Ollama model list and heals Ollama's default model so it never stays poisoned.
   */
  private handleRetiredOllamaModel(modelId: string): boolean {
    const clean = (modelId || "").trim();
    if (!clean) return false;
    markOllamaModelRetired(clean);
    const norm = clean.toLowerCase();
    const prevLen = this.ollamaState.models.length;
    const filtered = this.ollamaState.models.filter((m) => m.id.trim().toLowerCase() !== norm);
    const changed = filtered.length !== prevLen;
    if (changed) {
      const cloudCount = filtered.filter((m) => m.id.toLowerCase().endsWith(":cloud")).length;
      this.ollamaState = {
        ...this.ollamaState,
        models: filtered,
        localModelCount: Math.max(0, filtered.length - cloudCount),
        cloudModelCount: cloudCount,
      };
      if (this.llmConfig.mode === "ollama") {
        this.llmConfig.availableModels = filtered;
      }
    }
    const slot = this.moduleConfigs.ollama;
    let healedDefault = false;
    if (slot?.defaultModel && slot.defaultModel.trim().toLowerCase() === norm) {
      slot.defaultModel = this.ollamaState.models[0]?.id || "";
      healedDefault = true;
    }
    if (norm.endsWith(":cloud")) {
      void deleteOllamaModel(clean, this.ollamaState.baseUrl);
    }
    return changed || healedDefault;
  }

  /**
   * Persists an automatic fallback switch onto the room's preferred LLM (and global default
   * when global active route was the failing channel) so the UI model selector follows
   * seamlessly and subsequent turns don't repeatedly hit the unavailable channel.
   */
  private commitAutoFallbackRoute(
    roomId: string,
    info: {
      fromMode: EngineMode;
      fromModel: string;
      toMode: EngineMode;
      toModel: string;
    },
    options?: { forcePersist?: boolean },
  ): {
    room: VirtualRoom | null;
    llm: ReturnType<ChatSopEngine["getLlmPublicConfig"]>;
    modules: ProviderModulePublicState[];
  } {
    const nextModel = (info.toModel || "").trim() || this.getDefaultModelForMode(info.toMode);
    let configChanged = Boolean(options?.forcePersist);
    if (info.toMode !== "demo") {
      const existingSlot = this.moduleConfigs[info.toMode];
      if (!existingSlot?.enabled) {
        this.moduleConfigs[info.toMode] = {
          ...existingSlot,
          enabled: true,
          defaultModel: existingSlot?.defaultModel || nextModel,
        };
        configChanged = true;
      }
    }
    let updatedRoom: VirtualRoom | null = null;
    const existingFailoverRoom = this.kernel.getRoom(roomId);
    if (existingFailoverRoom) {
      const preservedEffort = existingFailoverRoom.preferredLlm?.reasoningEffort;
      const preservedFastMode =
        supportsFastMode(info.toMode) && typeof existingFailoverRoom.preferredLlm?.fastMode === "boolean"
          ? existingFailoverRoom.preferredLlm.fastMode
          : undefined;
      updatedRoom = this.kernel.updateRoom(roomId, {
        preferredLlm: {
          mode: info.toMode,
          model: nextModel,
          ...(preservedEffort ? { reasoningEffort: preservedEffort } : {}),
          ...(typeof preservedFastMode === "boolean" ? { fastMode: preservedFastMode } : {}),
        },
      });
    }
    const globalMatchedFailed =
      this.llmConfig.mode === info.fromMode &&
      (!info.fromModel ||
        this.llmConfig.model === info.fromModel ||
        info.fromMode !== "ollama");
    if (globalMatchedFailed) {
      this.activateModuleAsDefault(info.toMode, nextModel);
      configChanged = true;
    }
    if (configChanged) {
      this.notifyActiveLlmChanged();
    }
    return {
      room: updatedRoom,
      llm: this.getLlmPublicConfig(),
      modules: this.getModulesPublicState(),
    };
  }

  private recordLastWorkingRoute(mode: EngineMode, model: string): void {
    if (!mode || mode === "demo") return;
    const cleanModel = (model || "").trim() || this.getDefaultModelForMode(mode);
    const prev = this.lastWorkingRoute;
    const changed = !prev || prev.mode !== mode || prev.model !== cleanModel;
    this.lastWorkingRoute = {
      mode,
      model: cleanModel,
      updatedAt: new Date().toISOString(),
    };
    if (changed) {
      try {
        this.onLastWorkingChanged?.(this.lastWorkingRoute);
      } catch {
        // ignore persistence callback errors
      }
    }
  }

  getPersistedFallbackConfig(): {
    fallbackModule: ProviderPluginId | null;
    lastWorking: { mode: EngineMode; model: string; updatedAt: string } | null;
  } {
    return {
      fallbackModule: this.fallbackModuleId,
      lastWorking: this.lastWorkingRoute ? { ...this.lastWorkingRoute } : null,
    };
  }

  private getProviderDisplayLabel(mode: EngineMode, isZh: boolean): string {
    const desc = this.providerRegistry.get(mode);
    if (desc) return isZh ? desc.shortNameZh || desc.shortName : desc.shortName;
    return mode;
  }

  /**
   * Bootstraps toggleable provider modules cleanly on startup:
   * - If `persistedModules` exists, respects the user's explicit on/off toggles and lazily warms enabled gateways.
   * - Cleans up stale external CLI toggles whose binaries are missing on this machine so users never hit broken modules.
   * - Restores optional `fallbackModule` and `lastWorking` route for automatic turn failover.
   */
  async bootstrapEnabledModules(
    persistedModules?: Partial<Record<ProviderPluginId, ProviderModuleConfig>> | null,
    persistedFallback?: {
      fallbackModule?: ProviderPluginId | null;
      lastWorking?: { mode?: EngineMode; model?: string; updatedAt?: string } | null;
    } | null,
  ): Promise<{ changed: boolean; modules: ProviderModulePublicState[] }> {
    const hasPersisted = Boolean(
      persistedModules && typeof persistedModules === "object" && Object.keys(persistedModules).length > 0,
    );
    let changed = false;

    if (
      persistedFallback?.fallbackModule &&
      persistedFallback.fallbackModule !== "demo" &&
      persistedFallback.fallbackModule !== "ollama" &&
      this.providerRegistry.get(persistedFallback.fallbackModule)
    ) {
      this.fallbackModuleId = persistedFallback.fallbackModule;
    }
    if (
      persistedFallback?.lastWorking?.mode &&
      persistedFallback.lastWorking.mode !== "demo" &&
      this.providerRegistry.get(persistedFallback.lastWorking.mode)
    ) {
      this.lastWorkingRoute = {
        mode: persistedFallback.lastWorking.mode,
        model:
          persistedFallback.lastWorking.model?.trim() ||
          this.getDefaultModelForMode(persistedFallback.lastWorking.mode),
        updatedAt: persistedFallback.lastWorking.updatedAt || new Date().toISOString(),
      };
    }

    if (hasPersisted && persistedModules) {
      for (const [rawId, rawCfg] of Object.entries(persistedModules)) {
        if (!rawCfg || typeof rawCfg !== "object") continue;
        const id = rawId as ProviderPluginId;
        if (!this.providerRegistry.get(id)) continue;
        let enabled = Boolean(rawCfg.enabled);
        // Self-heal stale enabled external CLI modules that are no longer installed on this machine
        if (enabled && isExternalCliMode(id) && !isExternalCliRunnable(id)) {
          enabled = false;
          changed = true;
          if (this.fallbackModuleId === id) {
            this.fallbackModuleId = null;
          }
        }
        const connectionFields = pickConnectionFields(rawCfg);
        // Self-heal a hand-edited/invalid enabled Model API slot: non-http(s) URLs, malformed
        // apiVersion, or missing URL/key must never stay enabled (nor reach bootstrap/runtime).
        if (id === "openai-compatible" && enabled) {
          const candidateBaseUrl = rawCfg.baseUrl?.trim() || "";
          let urlValid = false;
          if (candidateBaseUrl) {
            try {
              normalizeBaseUrlForProtocol(
                candidateBaseUrl,
                connectionFields.apiProtocol ?? "openai-completions",
                connectionFields.apiVersion,
              );
              urlValid = true;
            } catch {
              urlValid = false;
            }
          }
          const keyValid = Boolean(rawCfg.apiKey?.trim()) || this.isLoopbackUrl(candidateBaseUrl);
          const hasSavedModel =
            Boolean(rawCfg.defaultModel?.trim()) ||
            (Array.isArray(rawCfg.models) &&
              rawCfg.models.some((m) => Boolean(String(m ?? "").trim())));
          if (!urlValid || !keyValid || !hasSavedModel) {
            enabled = false;
            changed = true;
          }
        }
        this.moduleConfigs[id] = {
          enabled,
          defaultModel: rawCfg.defaultModel?.trim() || undefined,
          baseUrl: rawCfg.baseUrl?.trim() || undefined,
          apiKey: rawCfg.apiKey?.trim() || undefined,
          models: Array.isArray(rawCfg.models)
            ? Array.from(new Set(rawCfg.models.map((m) => String(m).trim()).filter(Boolean)))
            : undefined,
          ...connectionFields,
        };
      }
      // Fail closed: a persisted fallback / lastWorking route must refer to an enabled module.
      if (this.fallbackModuleId && !this.moduleConfigs[this.fallbackModuleId]?.enabled) {
        this.fallbackModuleId = null;
        changed = true;
      }
      if (this.lastWorkingRoute && !this.moduleConfigs[this.lastWorkingRoute.mode]?.enabled) {
        this.clearLastWorkingRoute();
        changed = true;
      }
      // Rehydrate the active standalone Model API runtime from its persisted slot (protocol,
      // API version, client compatibility, headers, reasoning, metadata) so every field survives restart.
      if (this.llmConfig.mode === "openai-compatible") {
        const rebuilt = this.buildRuntimeConfigForMode("openai-compatible", this.llmConfig.model);
        if (rebuilt) this.llmConfig = rebuilt;
      }
      // Guarantee current active non-demo mode is actually installed/enabled, else promote a healthy module
      if (this.llmConfig.mode !== "demo") {
        if (isExternalCliMode(this.llmConfig.mode) && !isExternalCliRunnable(this.llmConfig.mode)) {
          changed = true;
          this.activateModuleAsDefault("demo");
        } else if (!this.moduleConfigs[this.llmConfig.mode]?.enabled) {
          changed = true;
          if (this.moduleConfigs[this.llmConfig.mode]) {
            // A persisted slot that is explicitly disabled must never be resurrected by seeding.
            this.clearFallbackStateForModule(this.llmConfig.mode);
            this.activateNextEnabledOrDefault(this.llmConfig.mode);
          } else {
            this.seedInitialModuleFromLlmConfig();
          }
        } else if (
          this.llmConfig.mode === "openai-compatible" &&
          !this.buildRuntimeConfigForMode("openai-compatible", this.llmConfig.model)
        ) {
          // An enabled custom slot without usable URL/key must never keep calling an old endpoint
          // after restart: demote it to disabled and promote another enabled channel or demo.
          this.moduleConfigs["openai-compatible"] = {
            ...this.moduleConfigs["openai-compatible"],
            enabled: false,
          };
          this.clearFallbackStateForModule("openai-compatible");
          changed = true;
          this.activateNextEnabledOrDefault("openai-compatible");
        }
      }
      // Warm ONLY explicitly enabled gateway modules (never resurrect a disabled 9Router daemon)
      const warms: Promise<void>[] = [];
      if (this.moduleConfigs.ninerouter?.enabled === true) {
        warms.push(
          this.ensureGatewayModuleReady("ninerouter", { autoStart: true })
            .then((ok) => {
              if (ok && this.llmConfig.mode === "ninerouter") {
                this.llmConfig.apiProtocol = "openai-completions";
                this.llmConfig.baseUrl = this.nineRouterState.baseUrl;
                this.llmConfig.apiKey = this.nineRouterState.apiKey;
                this.llmConfig.availableModels = this.nineRouterState.models;
              }
            })
            .catch(() => {}),
        );
      }
      if (this.moduleConfigs.zengate?.enabled === true) {
        warms.push(
          this.ensureGatewayModuleReady("zengate", { autoStart: true })
            .then((ok) => {
              if (ok && this.llmConfig.mode === "zengate") {
                this.llmConfig.apiProtocol = "anthropic-messages";
                this.llmConfig.baseUrl = this.zenGateState.baseUrl;
                this.llmConfig.apiKey = this.zenGateState.apiKey;
                this.llmConfig.availableModels = this.zenGateState.models;
              }
            })
            .catch(() => {}),
        );
      }
      // Always probe local Ollama zero-power (only auto-start daemon when Ollama is the active primary mode)
      const ollamaShouldAutoStart = this.llmConfig.mode === "ollama";
      warms.push(
        this.ensureGatewayModuleReady("ollama", { autoStart: ollamaShouldAutoStart })
          .then((ok) => {
            const hasDiscoveredModels = this.ollamaState.models.length > 0;
            if (ok || hasDiscoveredModels) {
              // Auto-enable local Ollama module on first detection as a zero-power offline AI option
              if (!this.moduleConfigs.ollama) {
                this.moduleConfigs.ollama = {
                  enabled: true,
                  defaultModel: this.ollamaState.models[0]?.id || "qwen3:8b",
                };
                changed = true;
              }
              if (this.llmConfig.mode === "ollama") {
                this.llmConfig.apiProtocol = "openai-completions";
                this.llmConfig.baseUrl = this.ollamaState.baseUrl;
                this.llmConfig.apiKey = this.ollamaState.apiKey;
                this.llmConfig.availableModels = this.ollamaState.models;
              }
            }
          })
          .catch(() => {}),
      );
      await Promise.all(warms);
      // If active mode was demoted to demo (e.g. missing CLI), promote best available module automatically
      if (this.llmConfig.mode === "demo") {
        const healthy = this.getModulesPublicState().find((m) => m.enabled && m.available);
        if (healthy) {
          if (healthy.id === "ollama" && !this.ollamaState.running) {
            await this.ensureGatewayModuleReady("ollama", { autoStart: true }).catch(() => false);
          }
          this.activateModuleAsDefault(healthy.id, healthy.defaultModel);
          changed = true;
        }
      }
    } else {
      // Zero-config upgrade/first-launch auto-discovery: enable detected local CLIs + available free pool
      changed = true;
      this.seedInitialModuleFromLlmConfig();
      const detected = detectInstalledExternalClis();
      for (const item of detected) {
        if (!item.installed) continue;
        if (isExternalCliMode(item.id)) {
          if (!this.moduleConfigs[item.id]) {
            this.moduleConfigs[item.id] = {
              enabled: true,
              defaultModel: this.getDefaultModelForMode(item.id),
            };
          } else {
            this.moduleConfigs[item.id]!.enabled = true;
          }
        }
      }

      const nrDetected = detected.find((d) => d.id === "ninerouter")?.installed;
      const zgDetected = detected.find((d) => d.id === "zengate")?.installed;
      const ollamaDetected = detected.find((d) => d.id === "ollama")?.installed;
      let nrReady = false;
      if (nrDetected || this.llmConfig.mode === "ninerouter" || this.llmConfig.mode === "demo") {
        nrReady = await this.ensureGatewayModuleReady("ninerouter").catch(() => false);
        if (nrReady) {
          this.moduleConfigs.ninerouter = {
            ...this.moduleConfigs.ninerouter,
            enabled: true,
            defaultModel:
              this.moduleConfigs.ninerouter?.defaultModel ||
              this.nineRouterState.models[0]?.id ||
              "oc/muse-ember-1.1-free",
          };
        }
      }
      if (
        this.llmConfig.mode === "zengate" ||
        (!nrReady && (zgDetected || this.llmConfig.mode === "demo"))
      ) {
        const zgReady = await this.ensureGatewayModuleReady("zengate").catch(() => false);
        if (zgReady) {
          this.moduleConfigs.zengate = {
            ...this.moduleConfigs.zengate,
            enabled: true,
            defaultModel:
              this.moduleConfigs.zengate?.defaultModel ||
              this.zenGateState.models[0]?.id ||
              "nvidia/nemotron-3-ultra-550b-a55b:free",
          };
        }
      }
      if (ollamaDetected || this.llmConfig.mode === "ollama" || this.llmConfig.mode === "demo") {
        const ollamaReady = await this.ensureGatewayModuleReady("ollama", {
          autoStart: this.llmConfig.mode === "ollama",
        }).catch(() => false);
        if (ollamaReady || this.ollamaState.models.length > 0) {
          this.moduleConfigs.ollama = {
            ...this.moduleConfigs.ollama,
            enabled: true,
            defaultModel:
              this.moduleConfigs.ollama?.defaultModel ||
              this.ollamaState.models[0]?.id ||
              "qwen3:8b",
          };
        }
      }

      // If still in demo mode, promote best available enabled module (9Router -> ZenGate -> detected CLI -> local Ollama)
      if (this.llmConfig.mode === "demo") {
        if (this.moduleConfigs.ninerouter?.enabled && this.nineRouterState.running && this.nineRouterState.apiKey) {
          this.activateModuleAsDefault("ninerouter", this.moduleConfigs.ninerouter.defaultModel);
        } else if (this.moduleConfigs.zengate?.enabled && this.zenGateState.running && this.zenGateState.apiKey) {
          this.activateModuleAsDefault("zengate", this.moduleConfigs.zengate.defaultModel);
        } else {
          const cliFallback = (
            ["gemini-cli", "claude-cli", "codebuddy-cli", "codex-cli", "opencode-cli", "deepseek-harness"] as const
          ).find((id) => this.moduleConfigs[id]?.enabled);
          if (cliFallback) {
            this.activateModuleAsDefault(cliFallback, this.moduleConfigs[cliFallback]?.defaultModel);
          } else if (
            this.moduleConfigs.ollama?.enabled &&
            this.ollamaState.models.length > 0
          ) {
            if (!this.ollamaState.running) {
              await this.ensureGatewayModuleReady("ollama", { autoStart: true }).catch(() => false);
            }
            if (this.ollamaState.running && this.ollamaState.models.length > 0) {
              this.activateModuleAsDefault("ollama", this.moduleConfigs.ollama.defaultModel);
            }
          }
        }
      } else if (this.llmConfig.mode === "ninerouter" && this.nineRouterState.running && this.nineRouterState.apiKey) {
        this.activateModuleAsDefault("ninerouter", this.llmConfig.model);
      } else if (this.llmConfig.mode === "zengate" && this.zenGateState.running && this.zenGateState.apiKey) {
        this.activateModuleAsDefault("zengate", this.llmConfig.model);
      } else if (this.llmConfig.mode === "ollama" && this.ollamaState.running && this.ollamaState.models.length > 0) {
        this.activateModuleAsDefault("ollama", this.llmConfig.model);
      }
    }

    return { changed, modules: this.getModulesPublicState() };
  }

  private activateModuleAsDefault(mode: EngineMode, preferredModel?: string): void {
    const cfg = this.buildRuntimeConfigForMode(mode, preferredModel);
    if (!cfg) {
      this.llmConfig.mode = "demo";
      this.llmConfig.model = "demo-local";
      return;
    }
    this.llmConfig = cfg;
  }

  resetChannelCooldown(mode: EngineMode): void {
    this.channelHealth.resetCooldown(mode);
  }

  getChannelHealthSnapshot(): Record<string, ChannelHealthStatus> {
    const modules = this.getModulesPublicState();
    const out: Record<string, ChannelHealthStatus> = {};
    for (const mod of modules) {
      out[mod.id] = this.channelHealth.getStatus(mod.id, mod.available);
    }
    return out;
  }

  private buildChannelProbeTarget(
    mode: EngineMode,
    options?: {
      baseUrl?: string;
      apiKey?: string;
      apiProtocol?: ApiProtocol;
      apiVersion?: string;
      clientCompatibility?: ClientCompatibilityProfile;
      headers?: Record<string, string>;
      timeoutMs?: number;
      signal?: AbortSignal;
      allowDormantStandby?: boolean;
    },
  ) {
    const mod = this.getModulesPublicState().find((m) => m.id === mode);
    const cfg = this.buildRuntimeConfigForMode(mode, mod?.defaultModel);
    const isOllamaIdle = Boolean(
      options?.allowDormantStandby &&
        mode === "ollama" &&
        !this.ollamaState.running &&
        mod?.available,
    );
    return {
      mode,
      enabled: Boolean(mod?.enabled),
      available: Boolean(mod?.available),
      baseUrl: options?.baseUrl || cfg?.baseUrl || mod?.baseUrl,
      apiKey: options?.apiKey || cfg?.apiKey,
      apiProtocol: options?.apiProtocol ?? cfg?.apiProtocol ?? mod?.apiProtocol,
      apiVersion: options?.apiVersion ?? cfg?.apiVersion ?? mod?.apiVersion,
      clientCompatibility:
        options?.clientCompatibility ?? cfg?.clientCompatibility ?? mod?.clientCompatibility,
      headers: options?.headers ?? cfg?.headers,
      timeoutMs: options?.timeoutMs,
      signal: options?.signal,
      dormantStandby: isOllamaIdle && this.ollamaState.models.length > 0,
      dormantNoModels: isOllamaIdle && this.ollamaState.models.length === 0,
    };
  }

  async evaluateAllChannels(options?: {
    timeoutMs?: number;
  }): Promise<{ channels: ChannelHealthStatus[]; evaluatedAt: string }> {
    const modules = this.getModulesPublicState();
    await Promise.all(
      modules.map(async (mod) => {
        await this.channelHealth.probeChannel(
          this.buildChannelProbeTarget(mod.id, {
            timeoutMs: options?.timeoutMs,
            allowDormantStandby: true,
          }),
        );
      }),
    );
    const channels = this.getModulesPublicState().map((mod) =>
      this.channelHealth.getStatus(mod.id, mod.available),
    );
    return {
      channels,
      evaluatedAt: new Date().toISOString(),
    };
  }

  private buildRuntimeConfigForMode(
    mode: EngineMode,
    preferredModel?: string,
    preferredReasoningEffort?: ReasoningEffort,
    preferredFastMode?: boolean,
  ): LlmRuntimeConfig | null {
    const slot = this.moduleConfigs[mode];
    const desiredModel = preferredModel?.trim() || slot?.defaultModel || this.getDefaultModelForMode(mode);
    const resolvedEffort =
      normalizeReasoningEffort(preferredReasoningEffort) ??
      normalizeReasoningEffort(slot?.reasoningEffort) ??
      (mode === this.llmConfig.mode
        ? normalizeReasoningEffort(this.llmConfig.reasoningEffort)
        : undefined);
    const effortField = resolvedEffort ? { reasoningEffort: resolvedEffort } : {};
    const resolvedFastMode = supportsFastMode(mode)
      ? typeof preferredFastMode === "boolean"
        ? preferredFastMode
        : typeof slot?.fastMode === "boolean"
          ? slot.fastMode
          : mode === this.llmConfig.mode && typeof this.llmConfig.fastMode === "boolean"
            ? this.llmConfig.fastMode
            : undefined
      : undefined;
    const fastModeField = typeof resolvedFastMode === "boolean" ? { fastMode: resolvedFastMode } : {};

    if (mode === "demo") {
      return {
        mode: "demo",
        apiProtocol: "anthropic-messages",
        baseUrl: "",
        apiKey: "",
        model: "demo-local",
        nineRouterRunning: this.nineRouterState.running,
        zenGateRunning: this.zenGateState.running,
        availableModels: [],
      };
    }

    if (isExternalCliMode(mode)) {
      return {
        mode,
        apiProtocol: "anthropic-messages",
        baseUrl: "",
        apiKey: "",
        model: desiredModel || this.getDefaultModelForMode(mode),
        ...effortField,
        ...fastModeField,
        nineRouterRunning: this.nineRouterState.running,
        zenGateRunning: this.zenGateState.running,
        availableModels: [],
      };
    }

    if (mode === "ninerouter") {
      if (!this.nineRouterState.running || !this.nineRouterState.apiKey) return null;
      const models = this.nineRouterState.models;
      const resolvedModel =
        desiredModel && (models.length === 0 || models.some((m) => m.id === desiredModel))
          ? desiredModel
          : models[0]?.id || "oc/muse-ember-1.1-free";
      return {
        mode: "ninerouter",
        apiProtocol: "openai-completions",
        baseUrl: this.nineRouterState.baseUrl,
        apiKey: this.nineRouterState.apiKey,
        model: resolvedModel,
        ...effortField,
        nineRouterRunning: true,
        zenGateRunning: this.zenGateState.running,
        availableModels: models,
      };
    }

    if (mode === "zengate") {
      if (!this.zenGateState.running || !this.zenGateState.apiKey) return null;
      const models = this.zenGateState.models;
      const resolvedModel =
        desiredModel && (models.length === 0 || models.some((m) => m.id === desiredModel))
          ? desiredModel
          : models[0]?.id || "nvidia/nemotron-3-ultra-550b-a55b:free";
      return {
        mode: "zengate",
        apiProtocol: "anthropic-messages",
        baseUrl: this.zenGateState.baseUrl,
        apiKey: this.zenGateState.apiKey,
        model: resolvedModel,
        ...effortField,
        nineRouterRunning: this.nineRouterState.running,
        zenGateRunning: true,
        ollamaRunning: this.ollamaState.running,
        availableModels: models,
      };
    }

    if (mode === "ollama") {
      if (!this.ollamaState.running || this.ollamaState.models.length === 0) return null;
      const models = this.ollamaState.models;
      const resolvedModel =
        desiredModel && models.some((m) => m.id === desiredModel)
          ? desiredModel
          : models[0]?.id || "qwen3:8b";
      return {
        mode: "ollama",
        apiProtocol: "openai-completions",
        baseUrl: this.ollamaState.baseUrl || "http://127.0.0.1:11434/v1",
        apiKey: this.ollamaState.apiKey || "ollama-local",
        model: resolvedModel,
        ...effortField,
        nineRouterRunning: this.nineRouterState.running,
        zenGateRunning: this.zenGateState.running,
        ollamaRunning: true,
        availableModels: models,
      };
    }

    if (mode === "openai-compatible") {
      const baseUrl = (slot?.baseUrl ?? (this.llmConfig.mode === "openai-compatible" ? this.llmConfig.baseUrl : "")).trim();
      let apiKey = (slot?.apiKey ?? (this.llmConfig.mode === "openai-compatible" ? this.llmConfig.apiKey : "")).trim();
      if (!apiKey && this.isLoopbackUrl(baseUrl)) {
        apiKey = "local-no-key";
      }
      if (!baseUrl || !apiKey) return null;
      const connection = slot
        ? pickConnectionFields(slot)
        : pickConnectionFields(this.llmConfig.mode === "openai-compatible" ? this.llmConfig : {});
      const protocol = connection.apiProtocol ?? "openai-completions";
      // Fail closed on a hand-edited/non-http(s) Base URL: never hand a raw invalid URL to the
      // SDK/model factory (which could otherwise fall back to a vendor default endpoint).
      try {
        normalizeBaseUrlForProtocol(baseUrl, protocol, connection.apiVersion);
      } catch {
        return null;
      }
      // Never invent a vendor model for an unconfigured slot: without any saved model id the
      // slot fails closed (callers demote/disable it) instead of calling a fabricated default.
      const models = slot?.models?.length
        ? slot.models
        : desiredModel
          ? [desiredModel]
          : [];
      if (models.length === 0) return null;
      return {
        ...connection,
        mode: "openai-compatible",
        apiProtocol: connection.apiProtocol ?? "openai-completions",
        baseUrl,
        apiKey,
        model: desiredModel || models[0],
        ...effortField,
        nineRouterRunning: this.nineRouterState.running,
        zenGateRunning: this.zenGateState.running,
        availableModels: models.map((id) => {
          const meta = connection.modelMetadata?.[id];
          return {
            id,
            contextWindow: meta?.contextWindow ?? inferKnownModelDefaults(id, baseUrl).contextWindow,
            state: "ready" as const,
          };
        }),
      };
    }

    return null;
  }

  getPersistedModulesSnapshot(): Partial<Record<ProviderPluginId, ProviderModuleConfig>> {
    const out: Partial<Record<ProviderPluginId, ProviderModuleConfig>> = {};
    for (const [id, cfg] of Object.entries(this.moduleConfigs)) {
      if (!cfg) continue;
      const connection = pickConnectionFields(cfg);
      out[id as ProviderPluginId] = {
        enabled: Boolean(cfg.enabled),
        ...(cfg.defaultModel ? { defaultModel: cfg.defaultModel } : {}),
        ...(cfg.baseUrl ? { baseUrl: cfg.baseUrl } : {}),
        ...(cfg.apiKey ? { apiKey: cfg.apiKey } : {}),
        ...(cfg.models && cfg.models.length > 0 ? { models: [...cfg.models] } : {}),
        ...(cfg.reasoningEffort ? { reasoningEffort: cfg.reasoningEffort } : {}),
        ...(typeof cfg.fastMode === "boolean" ? { fastMode: cfg.fastMode } : {}),
        ...connection,
      };
    }
    return out;
  }

  getModulesPublicState(): ProviderModulePublicState[] {
    const detected = detectInstalledExternalClis();
    const detectedById = new Map(detected.map((d) => [d.id, d]));
    const orderedIds: ProviderPluginId[] = [
      "ninerouter",
      "zengate",
      "gemini-cli",
      "claude-cli",
      "codebuddy-cli",
      "codex-cli",
      "opencode-cli",
      "deepseek-harness",
      "openai-compatible",
      "ollama",
    ];
    const results: ProviderModulePublicState[] = [];

    for (const id of orderedIds) {
      const descriptor = this.providerRegistry.get(id);
      if (!descriptor) continue;
      const slot = this.moduleConfigs[id];
      const enabled = Boolean(slot?.enabled);

      if (id === "ninerouter") {
        const running = this.nineRouterState.running && Boolean(this.nineRouterState.apiKey);
        const managed = running && (this.nineRouterState.managedByTedcub || isManagedServiceRunning("ninerouter"));
        const liveIds = this.nineRouterState.models.map((m) => m.id);
        const models = liveIds.length > 0 ? liveIds : descriptor.presetModels || [];
        const installed = Boolean(detectedById.get("ninerouter")?.installed || running);
        results.push({
          id,
          enabled,
          available: running || installed,
          running,
          lifecycle: "resident-service",
          managedByTedcub: managed,
          isFallback: this.fallbackModuleId === id,
          defaultModel: slot?.defaultModel || models[0] || descriptor.defaultModel,
          baseUrl: this.nineRouterState.baseUrl || "http://127.0.0.1:20128/v1",
          hasApiKey: Boolean(this.nineRouterState.apiKey),
          models,
          apiProtocol: "openai-completions",
          statusHint: running
            ? managed
              ? `Running · ${models.length} free models · Stops daemon when off`
              : `Connected (external) · ${models.length} free models`
            : installed
              ? "Installed · Starts on enable, stops on disable"
              : "Not installed (`npm i -g 9router`)",
          statusHintZh: running
            ? managed
              ? `运行中 · ${models.length} 个免费模型 · 关开关自动停服`
              : `已连接（外部进程）· ${models.length} 个免费模型`
            : installed
              ? "已安装 · 开启自动拉起，关闭自动停服"
              : "未安装（npm i -g 9router）",
          installCommand: descriptor.installCommand,
          loginCommand: descriptor.loginCommand,
          setupHint: descriptor.setupHint,
          setupHintZh: descriptor.setupHintZh,
        });
        continue;
      }

      if (id === "zengate") {
        const running = this.zenGateState.running && Boolean(this.zenGateState.apiKey);
        const managed = running && (this.zenGateState.managedByTedcub || isManagedServiceRunning("zengate"));
        const liveIds = this.zenGateState.models.map((m) => m.id);
        const models = liveIds.length > 0 ? liveIds : descriptor.presetModels || [];
        const installed = Boolean(detectedById.get("zengate")?.installed || running);
        results.push({
          id,
          enabled,
          available: running || installed,
          running,
          lifecycle: "resident-service",
          managedByTedcub: managed,
          isFallback: this.fallbackModuleId === id,
          defaultModel: slot?.defaultModel || models[0] || descriptor.defaultModel,
          baseUrl: this.zenGateState.baseUrl || "http://127.0.0.1:8787",
          hasApiKey: Boolean(this.zenGateState.apiKey),
          models,
          apiProtocol: "anthropic-messages",
          statusHint: running
            ? managed
              ? `Running · ${models.length} fallback models · Stops daemon when off`
              : `Connected (external) · ${models.length} fallback models`
            : installed
              ? "Installed · Starts on enable, stops on disable"
              : "Not installed",
          statusHintZh: running
            ? managed
              ? `运行中 · ${models.length} 个兜底模型 · 关开关自动停服`
              : `已连接（外部进程）· ${models.length} 个兜底模型`
            : installed
              ? "已安装 · 开启自动拉起，关闭自动停服"
              : "未安装",
          installCommand: descriptor.installCommand,
          loginCommand: descriptor.loginCommand,
          setupHint: descriptor.setupHint,
          setupHintZh: descriptor.setupHintZh,
        });
        continue;
      }

      if (id === "ollama") {
        const running = this.ollamaState.running;
        const managed = running && (this.ollamaState.managedByTedcub || isManagedServiceRunning("ollama"));
        const liveIds = this.ollamaState.models.map((m) => m.id);
        const hasModels = liveIds.length > 0;
        const models = liveIds;
        const installed = Boolean(detectedById.get("ollama")?.installed || running);
        const ready = running && hasModels;
        const standbyReady = !running && installed && hasModels;
        const localCount = this.ollamaState.localModelCount;
        const cloudCount = this.ollamaState.cloudModelCount;
        const modelSummaryZh =
          localCount > 0 && cloudCount > 0
            ? `${localCount} 本地 + ${cloudCount} 免费云端`
            : localCount > 0
              ? `${localCount} 个本地离线模型`
              : `${cloudCount || liveIds.length} 个免费云端模型`;
        const modelSummaryEn =
          localCount > 0 && cloudCount > 0
            ? `${localCount} local + ${cloudCount} free cloud`
            : localCount > 0
              ? `${localCount} local offline models`
              : `${cloudCount || liveIds.length} free cloud models`;
        results.push({
          id,
          enabled,
          available: ready || installed,
          running: ready,
          lifecycle: "resident-service",
          managedByTedcub: managed,
          isFallback: this.fallbackModuleId === id,
          defaultModel:
            (slot?.defaultModel && (!hasModels || liveIds.includes(slot.defaultModel))
              ? slot.defaultModel
              : models[0]) || descriptor.defaultModel,
          baseUrl: this.ollamaState.baseUrl || "http://127.0.0.1:11434/v1",
          hasApiKey: true,
          models,
          apiProtocol: "openai-completions",
          statusHint: ready
            ? managed
              ? `Running · ${modelSummaryEn} · Auto-stops when idle`
              : `Connected (external) · ${modelSummaryEn}`
            : standbyReady
              ? `Standby (0W) · ${modelSummaryEn} · Lazy on-demand start/stop`
              : running
                ? "Running · No models yet (use `ollama pull <model>`)"
                : installed
                  ? "CLI installed · No models yet (pull below)"
                  : "CLI not installed (`brew install ollama`)",
          statusHintZh: ready
            ? managed
              ? `运行中 · ${modelSummaryZh} · 切走/关闭自动停服`
              : `已连接（外部进程）· ${modelSummaryZh}`
            : standbyReady
              ? `休眠待命 · ${modelSummaryZh} · 按需自动启停（零功耗）`
              : running
                ? "服务已启动 · 暂无已拉取模型（可直接在下方拉取）"
                : installed
                  ? "CLI 已安装 · 暂无模型（展开拉取或执行 ollama pull）"
                  : "未安装 CLI（brew install ollama）",
          installCommand: descriptor.installCommand,
          loginCommand: descriptor.loginCommand,
          setupHint: descriptor.setupHint,
          setupHintZh: descriptor.setupHintZh,
        });
        continue;
      }

      if (isExternalCliMode(id)) {
        const cliInfo = detectedById.get(id);
        const installed = Boolean(cliInfo?.installed);
        const baseModels =
          id === "gemini-cli"
            ? getAgyCliModels()
            : descriptor.presetModels || [descriptor.defaultModel];
        const models = Array.from(
          new Set([...baseModels, ...(slot?.defaultModel ? [slot.defaultModel] : [])].filter(Boolean)),
        );
        results.push({
          id,
          enabled,
          available: installed,
          running: installed,
          lifecycle: "on-demand-cli",
          isFallback: this.fallbackModuleId === id,
          defaultModel: slot?.defaultModel || descriptor.defaultModel,
          models,
          apiProtocol: "anthropic-messages",
          statusHint: installed
            ? "Local CLI ready · On-demand, zero background daemon"
            : `CLI \`${descriptor.requiresBinary}\` not found`,
          statusHintZh: installed
            ? "已就绪 · 按需拉起，零后台常驻"
            : `未检测到 ${descriptor.requiresBinary} 命令`,
          installCommand: descriptor.installCommand,
          loginCommand: descriptor.loginCommand,
          setupHint: descriptor.setupHint,
          setupHintZh: descriptor.setupHintZh,
        });
        continue;
      }

      if (id === "openai-compatible") {
        const baseUrl = (slot?.baseUrl || "").trim();
        const connection = slot
          ? pickConnectionFields(slot)
          : pickConnectionFields(this.llmConfig.mode === "openai-compatible" ? this.llmConfig : {});
        const apiProtocol: ApiProtocol = connection.apiProtocol ?? "openai-completions";
        let urlValid = false;
        if (baseUrl) {
          try {
            normalizeBaseUrlForProtocol(baseUrl, apiProtocol, connection.apiVersion);
            urlValid = true;
          } catch {
            urlValid = false;
          }
        }
        const hasKey = Boolean(slot?.apiKey?.trim() || this.isLoopbackUrl(baseUrl));
        const customModels = Array.from(
          new Set(
            [...(slot?.models || []), slot?.defaultModel]
              .map((m) => m?.trim())
              .filter((m): m is string => Boolean(m)),
          ),
        );
        // Never fabricate a model for an unconfigured/unsaved slot: an empty projection is the
        // truthful public state and lets the UI seed an empty form (no fake "gpt-4.1").
        const models = customModels;
        const configured = Boolean(baseUrl && hasKey && urlValid && models.length > 0);
        results.push({
          id,
          enabled,
          available: configured,
          running: configured,
          lifecycle: "remote-api",
          isFallback: this.fallbackModuleId === id,
          defaultModel: slot?.defaultModel || models[0] || "",
          baseUrl,
          hasApiKey: Boolean(
            slot?.apiKey?.trim() && slot.apiKey.trim() !== "local-no-key",
          ),
          models,
          apiProtocol,
          ...(connection.apiVersion ? { apiVersion: connection.apiVersion } : {}),
          ...(connection.clientCompatibility
            ? { clientCompatibility: connection.clientCompatibility }
            : {}),
          headerNames: Object.keys(connection.headers ?? {}),
          ...(connection.modelMetadata ? { modelMetadata: connection.modelMetadata } : {}),
          statusHint: configured
            ? `${models.length} model${models.length > 1 ? "s" : ""} configured · Stateless API`
            : "Configure Base URL & API Key",
          statusHintZh: configured
            ? `已配置 ${models.length} 个模型 · 无后台常驻`
            : "待填写 Base URL 与密钥",
          setupHint: descriptor.setupHint,
          setupHintZh: descriptor.setupHintZh,
        });
      }
    }

    // Compute global minimum-1-active-AI rigid guard projection (only 9Router & ZenGate are fallback services)
    const activeReady = results.filter((m) => m.enabled && m.available);
    if (activeReady.length === 1) {
      const sole = activeReady[0];
      const isFallbackSvc = sole.id === "ninerouter" || sole.id === "zengate";
      const hasAnyAvailableFallback = results.some(
        (m) => (m.id === "ninerouter" || m.id === "zengate") && m.available,
      );
      if (isFallbackSvc || !hasAnyAvailableFallback) {
        sole.lockedAsLastActive = true;
      }
    }

    for (const mod of results) {
      const configuredEffort = this.moduleConfigs[mod.id]?.reasoningEffort;
      if (configuredEffort) {
        mod.reasoningEffort = configuredEffort;
      }
      const configuredFastMode = this.moduleConfigs[mod.id]?.fastMode;
      if (typeof configuredFastMode === "boolean" && supportsFastMode(mod.id)) {
        mod.fastMode = configuredFastMode;
      }
    }

    return results;
  }

  /**
   * Toggles or configures a single provider module without clobbering other enabled modules.
   * Enforces:
   * 1) Pre-enable health/runtime check (CLI presence / resident daemon startup / API key)
   * 2) Global minimum-1-active-AI optimization guard:
   *    - If >=1 other AI module is active, any resident fallback service can be turned off
   *      (automatically stopping its Tedcub-managed background process).
   *    - If turning off the last external CLI/API leaves 0 active modules, automatically spins up
   *      the highest-priority available fallback service (9Router -> ZenGate -> Ollama) to take over.
   *    - If turning off the sole remaining fallback service (or sole module when no fallback exists),
   *      rigidly blocks disabling so Tedcub can never end up with zero usable AI channels.
   */
  async updateProviderModule(
    id: ProviderPluginId,
    patch: ProviderModuleUpdatePatch,
  ): Promise<{
    applied: boolean;
    warning?: string;
    notice?: string;
    serviceAction?: "started" | "stopped_managed" | "already_stopped" | "external_kept";
    autoActivatedFallback?: ProviderPluginId;
    module?: ProviderModulePublicState;
  }> {
    if (id === "demo" || !this.providerRegistry.get(id)) {
      return { applied: false, warning: `Unknown provider module: ${id}` };
    }
    const prev = this.moduleConfigs[id] || { enabled: false };
    const nextEnabled = patch.enabled !== undefined ? Boolean(patch.enabled) : prev.enabled;
    const nextBaseUrl = patch.baseUrl !== undefined ? patch.baseUrl.trim() : prev.baseUrl;
    const prevProtocol: ApiProtocol = isApiProtocol(prev.apiProtocol)
      ? prev.apiProtocol
      : "openai-completions";
    const nextProtocol: ApiProtocol = isApiProtocol(patch.apiProtocol)
      ? patch.apiProtocol
      : prevProtocol;

    // Validate the new model-connection fields up-front for the standalone Model API slot.
    if (id === "openai-compatible") {
      if (patch.apiProtocol !== undefined && !isApiProtocol(patch.apiProtocol)) {
        return {
          applied: false,
          warning: `不支持的 API 协议：${String(patch.apiProtocol)}`,
          module: this.getModulesPublicState().find((m) => m.id === id),
        };
      }
      if (
        patch.clientCompatibility !== undefined &&
        !isClientCompatibilityProfile(patch.clientCompatibility)
      ) {
        return {
          applied: false,
          warning: `不支持的客户端兼容标识：${String(patch.clientCompatibility)}`,
          module: this.getModulesPublicState().find((m) => m.id === id),
        };
      }
      if (patch.apiVersion !== undefined) {
        const candidateVersion =
          typeof patch.apiVersion === "string" ? patch.apiVersion.trim() : "";
        if (candidateVersion && !isValidApiVersion(candidateVersion)) {
          return {
            applied: false,
            warning: "API Version 格式不合法（仅允许 1-32 位字母、数字、点、下划线、连字符）",
            module: this.getModulesPublicState().find((m) => m.id === id),
          };
        }
      }
      if (patch.headers !== undefined) {
        const sanitizedHeaders = sanitizeCustomHeaders(patch.headers);
        if (sanitizedHeaders.errors.length > 0) {
          return {
            applied: false,
            warning: sanitizedHeaders.errors.join("; "),
            module: this.getModulesPublicState().find((m) => m.id === id),
          };
        }
      }
      if (nextBaseUrl) {
        try {
          normalizeBaseUrlForProtocol(
            nextBaseUrl,
            nextProtocol,
            patch.apiVersion !== undefined ? patch.apiVersion : prev.apiVersion,
          );
        } catch (err) {
          return {
            applied: false,
            warning: err instanceof Error ? err.message : "Base URL 无效",
            module: this.getModulesPublicState().find((m) => m.id === id),
          };
        }
      }
    }

    const providedNewApiKey = patch.apiKey !== undefined && patch.apiKey.trim() !== "";
    let nextApiKey = prev.apiKey;
    if (providedNewApiKey) nextApiKey = patch.apiKey!.trim();
    if (patch.clearApiKey === true && !providedNewApiKey) nextApiKey = "";
    // Key lifecycle: never reuse the stored key on a different protocol or URL origin.
    // (Same-origin path changes are allowed to keep the key.)
    const connectionChanged =
      id === "openai-compatible" &&
      (nextProtocol !== prevProtocol || baseUrlOriginChanged(prev.baseUrl, nextBaseUrl));
    if (connectionChanged && !providedNewApiKey) nextApiKey = "";
    if (
      id === "openai-compatible" &&
      !nextApiKey &&
      this.isLoopbackUrl(nextBaseUrl) &&
      patch.clearApiKey !== true
    ) {
      nextApiKey = "local-no-key";
    }
    const prevConnection = id === "openai-compatible" ? pickConnectionFields(prev) : {};
    const nextApiVersion =
      patch.apiVersion !== undefined
        ? patch.apiVersion.trim() || undefined
        : prevConnection.apiVersion;
    const nextClientCompatibility =
      patch.clientCompatibility !== undefined
        ? patch.clientCompatibility
        : prevConnection.clientCompatibility;
    const nextHeaders =
      patch.headers !== undefined
        ? (() => {
            const sanitized = sanitizeCustomHeaders(patch.headers).headers;
            return Object.keys(sanitized).length > 0 ? sanitized : undefined;
          })()
        : // Custom headers may carry secrets (e.g. X-Auth-Token): never carry them to a different
          // origin or wire protocol unless the caller explicitly supplies headers in this patch.
          connectionChanged
          ? undefined
          : prevConnection.headers;
    const nextModelMetadata =
      patch.modelMetadata !== undefined
        ? normalizeModelMetadata(patch.modelMetadata)
        : prevConnection.modelMetadata;
    const nextConnection: Partial<ProviderModuleConfig> =
      id === "openai-compatible"
        ? {
            apiProtocol: nextProtocol,
            ...(nextApiVersion ? { apiVersion: nextApiVersion } : {}),
            ...(nextClientCompatibility ? { clientCompatibility: nextClientCompatibility } : {}),
            ...(nextHeaders && Object.keys(nextHeaders).length > 0 ? { headers: nextHeaders } : {}),
            ...(nextModelMetadata ? { modelMetadata: nextModelMetadata } : {}),
          }
        : {};
    const nextModels =
      patch.models !== undefined
        ? Array.from(new Set(patch.models.map((m) => m.trim()).filter(Boolean)))
        : prev.models;
    // The standalone Model API has no vendor default model: an empty models/defaultModel must
    // stay empty (never become "gpt-4.1") so the projection and persisted snapshot stay truthful.
    const nextDefaultModel =
      id === "openai-compatible"
        ? (patch.defaultModel !== undefined ? patch.defaultModel.trim() : "") ||
          prev.defaultModel?.trim() ||
          nextModels?.[0] ||
          ""
        : patch.defaultModel !== undefined
          ? patch.defaultModel.trim() || this.getDefaultModelForMode(id)
          : prev.defaultModel || nextModels?.[0] || this.getDefaultModelForMode(id);
    const hasCustomModel =
      id !== "openai-compatible" ||
      Boolean(nextDefaultModel) ||
      Boolean(nextModels && nextModels.length > 0);

    const isResidentService = id === "ninerouter" || id === "zengate" || id === "ollama";
    const isFallbackService = id === "ninerouter" || id === "zengate";
    let notice: string | undefined;
    let serviceAction: "started" | "stopped_managed" | "already_stopped" | "external_kept" | undefined;
    let autoActivatedFallback: ProviderPluginId | undefined;

    // Disabling flow: enforce global >= 1 active AI optimization guard + resident daemon shutdown
    if (prev.enabled && !nextEnabled) {
      const currentModules = this.getModulesPublicState();
      const otherActive = currentModules.filter((m) => m.id !== id && m.enabled && m.available);

      if (otherActive.length === 0) {
        if (isFallbackService) {
          const label = this.getProviderDisplayLabel(id, true);
          return {
            applied: false,
            warning: `已刚性保留「${label}」作为全局最后保底通道：当前未开启其他外接 CLI 或独立 API，无法关闭全部 AI 模块。请先开启任意其他通道后再关闭。`,
            module: currentModules.find((m) => m.id === id),
          };
        }

        // Turning off the last CLI / Custom API / Offline module -> try to auto-activate online free fallback (9Router -> ZenGate)
        for (const fbId of ["ninerouter", "zengate"] as const) {
          const fbMod = currentModules.find((m) => m.id === fbId);
          if (!fbMod?.available) continue;
          const ok = await this.ensureGatewayModuleReady(fbId, { autoStart: true });
          if (ok) {
            const fbDefault =
              this.moduleConfigs[fbId]?.defaultModel || this.getDefaultModelForMode(fbId);
            this.moduleConfigs[fbId] = {
              ...this.moduleConfigs[fbId],
              enabled: true,
              defaultModel: fbDefault,
            };
            autoActivatedFallback = fbId;
            break;
          }
        }

        if (!autoActivatedFallback) {
          const label = this.getProviderDisplayLabel(id, true);
          return {
            applied: false,
            warning: `无法关闭「${label}」：本机暂无可用的免费保底服务（9Router / ZenGate），至少需保留 1 个可用 AI 模块。`,
            module: currentModules.find((m) => m.id === id),
          };
        }

        if (isResidentService) {
          await this.stopResidentServiceModule(id).catch(() => {});
        }
        const label = this.getProviderDisplayLabel(id, true);
        const fbLabel = this.getProviderDisplayLabel(autoActivatedFallback, true);
        notice = `已关闭 ${label}；因当前无其他外部 AI，系统已自动拉起保底通道「${fbLabel}」接管，确保软件随时可用。`;
      } else if (isResidentService) {
        const stopRes = await this.stopResidentServiceModule(id);
        serviceAction = stopRes.action;
        const label = this.getProviderDisplayLabel(id, true);
        if (stopRes.action === "stopped_managed") {
          notice = `已关闭 ${label} 并自动停止后台进程，释放内存与端口。`;
        } else if (stopRes.action === "external_kept") {
          notice = `已断开 ${label} 接入（检测到由外部手动启动，未强行结束外部进程）。`;
        } else {
          notice = `已关闭 ${label}。`;
        }
      }
    }

    if (nextEnabled && isExternalCliMode(id)) {
      const probe = await probeExternalCliHealth(id);
      if (!probe.ok) {
        this.moduleConfigs[id] = { ...prev, enabled: false, defaultModel: nextDefaultModel };
        return {
          applied: false,
          warning:
            probe.warningZh ||
            probe.warningEn ||
            `未在本机检测到 ${id} CLI，请先安装登录后再开启。`,
          module: this.getModulesPublicState().find((m) => m.id === id),
        };
      }
    }

    if (nextEnabled && id === "ninerouter") {
      const ok = await this.ensureGatewayModuleReady("ninerouter", { autoStart: true });
      if (!ok) {
        this.moduleConfigs[id] = { ...prev, enabled: false, defaultModel: nextDefaultModel };
        return {
          applied: false,
          warning:
            "9Router 本地网关未运行。请先安装并启动 9Router（npm i -g 9router），或改开 ZenGate / 本机 CLI 模块。",
          module: this.getModulesPublicState().find((m) => m.id === id),
        };
      }
      if (!prev.enabled) {
        serviceAction = "started";
        notice = "已开启 9Router 并连接本地网关服务。";
      }
    }

    if (nextEnabled && id === "zengate") {
      const ok = await this.ensureGatewayModuleReady("zengate", { autoStart: true });
      if (!ok) {
        this.moduleConfigs[id] = { ...prev, enabled: false, defaultModel: nextDefaultModel };
        return {
          applied: false,
          warning: "ZenGate 本地网关未运行，请先启动 ZenGate 或改开 9Router / 本机 CLI 模块。",
          module: this.getModulesPublicState().find((m) => m.id === id),
        };
      }
      if (!prev.enabled) {
        serviceAction = "started";
        notice = "已开启 ZenGate 并连接本地网关服务。";
      }
    }

    if (nextEnabled && id === "ollama") {
      // Zero-power standby check first when Ollama is not the active primary mode
      let readyNow = false;
      if (this.llmConfig.mode !== "demo" && this.llmConfig.mode !== "ollama") {
        const passiveOk = await this.ensureGatewayModuleReady("ollama", { autoStart: false });
        if (passiveOk || (this.ollamaState.models.length > 0 && Boolean(findOllamaBinary()))) {
          readyNow = true;
          if (!prev.enabled) {
            notice = this.ollamaState.running
              ? "已开启 Ollama 离线本地模型并连接本地服务。"
              : "已开启 Ollama 离线本地模型（休眠待命，断网可用 · 按需自动启停）。";
          }
        }
      }
      if (!readyNow) {
        const ok = await this.ensureGatewayModuleReady("ollama", { autoStart: true });
        if (!ok) {
          this.moduleConfigs[id] = { ...prev, enabled: false, defaultModel: nextDefaultModel };
          const warning = this.ollamaState.running
            ? "本机 Ollama 服务已启动，但尚未检测到可用对话模型。请先拉取本地模型（如 `ollama pull qwen3:8b`）或开启 Ollama 云端模型后再试。"
            : "未检测到运行中的本机 Ollama（127.0.0.1:11434）。请先安装纯净 CLI 版 Ollama（`brew install ollama`）。";
          return {
            applied: false,
            warning,
            module: this.getModulesPublicState().find((m) => m.id === id),
          };
        }
        if (!prev.enabled) {
          serviceAction = "started";
          notice = "已开启 Ollama 并连接本地服务。";
        }
      }
    }

    if (
      nextEnabled &&
      id === "openai-compatible" &&
      (!nextBaseUrl || (!nextApiKey && !this.isLoopbackUrl(nextBaseUrl)) || !hasCustomModel)
    ) {
      // Save partial draft fields as DISABLED until required fields are filled. If this slot was
      // the active route, it must stop being called immediately (and must not resurrect on restart):
      // promote the next enabled module or demo, and purge fallback / last-working references.
      this.moduleConfigs[id] = {
        ...nextConnection,
        enabled: false,
        defaultModel: nextDefaultModel,
        baseUrl: nextBaseUrl,
        apiKey: nextApiKey,
        models: nextModels && nextModels.length > 0 ? nextModels : undefined,
      };
      this.clearFallbackStateForModule(id);
      if (this.llmConfig.mode === id) {
        this.activateNextEnabledOrDefault(id);
        this.notifyActiveLlmChanged();
      }
      return {
        applied: false,
        warning: !hasCustomModel
          ? "启用独立模型 API 至少需要填写一个模型 ID（可先「获取模型」或手动填写 models / defaultModel）。"
          : connectionChanged && !providedNewApiKey
            ? "Base URL 或 API 协议已变更，请重新输入 API Key 后再启用独立模型 API。"
            : "启用独立模型 API 需要填写 Base URL 和 API Key（本机 Ollama 等 127.0.0.1/localhost 端点可免填 API Key）。",
        module: this.getModulesPublicState().find((m) => m.id === id),
      };
    }

    const nextReasoningEffort =
      patch.reasoningEffort !== undefined
        ? normalizeReasoningEffort(patch.reasoningEffort)
        : prev.reasoningEffort;
    const nextFastMode = supportsFastMode(id)
      ? typeof patch.fastMode === "boolean"
        ? patch.fastMode
        : prev.fastMode
      : undefined;

    this.moduleConfigs[id] = {
      ...nextConnection,
      enabled: nextEnabled,
      defaultModel: nextDefaultModel,
      ...(nextBaseUrl !== undefined ? { baseUrl: nextBaseUrl } : {}),
      ...(nextApiKey !== undefined ? { apiKey: nextApiKey } : {}),
      ...(nextModels !== undefined
        ? {
            models: Array.from(new Set([...nextModels, nextDefaultModel].filter(Boolean))),
          }
        : {}),
      ...(nextReasoningEffort ? { reasoningEffort: nextReasoningEffort } : {}),
      ...(typeof nextFastMode === "boolean" ? { fastMode: nextFastMode } : {}),
    };
    if (this.llmConfig.mode === id && nextReasoningEffort) {
      this.llmConfig.reasoningEffort = nextReasoningEffort;
    }
    if (this.llmConfig.mode === id && typeof nextFastMode === "boolean") {
      this.llmConfig.fastMode = nextFastMode;
    }

    if (!nextEnabled) {
      // Normal disable: also forget the last-working route for this module so it can never be
      // used as an automatic fallback nor survive a restart.
      this.clearFallbackStateForModule(id);
    }

    // Keep global default aligned smoothly
    if (nextEnabled && (this.llmConfig.mode === "demo" || this.llmConfig.mode === id)) {
      this.activateModuleAsDefault(id, nextDefaultModel);
    } else if (!nextEnabled && this.llmConfig.mode === id) {
      if (autoActivatedFallback) {
        this.activateModuleAsDefault(
          autoActivatedFallback,
          this.moduleConfigs[autoActivatedFallback]?.defaultModel,
        );
      } else {
        const remaining = this.getModulesPublicState().filter(
          (m) => m.id !== id && m.enabled && m.available,
        );
        // Prefer external CLI/API or highest-priority fallback
        const nextPrimary =
          remaining.find((m) => m.lifecycle === "on-demand-cli" || m.lifecycle === "remote-api") ||
          remaining[0];
        if (nextPrimary) {
          this.activateModuleAsDefault(nextPrimary.id, nextPrimary.defaultModel);
        } else {
          this.activateModuleAsDefault("demo");
        }
      }
    }

    return {
      applied: true,
      ...(notice ? { notice } : {}),
      ...(serviceAction ? { serviceAction } : {}),
      ...(autoActivatedFallback ? { autoActivatedFallback } : {}),
      module: this.getModulesPublicState().find((m) => m.id === id),
    };
  }

  /**
   * Pulls a local Ollama model with live streaming progress, refreshes Ollama runtime state,
   * ensures the Ollama module is enabled, and optionally selects the newly pulled model.
   */
  async pullOllamaModel(
    modelName: string,
    options?: { autoSelect?: boolean; activateAsDefault?: boolean },
    onProgress?: (ev: OllamaPullProgressEvent) => void,
    signal?: AbortSignal,
  ): Promise<{
    model: string;
    modules: ProviderModulePublicState[];
    llm: ReturnType<ChatSopEngine["getLlmPublicConfig"]>;
  }> {
    const { model, runtime } = await pullOllamaModelStream(modelName, onProgress, signal);
    this.syncModuleStateFromOllama(runtime);

    const prevSlot = this.moduleConfigs.ollama;
    const nextDefault =
      options?.autoSelect !== false ? model : prevSlot?.defaultModel || model;
    this.moduleConfigs.ollama = {
      ...prevSlot,
      enabled: true,
      defaultModel: nextDefault,
    };

    if (
      options?.activateAsDefault ||
      this.llmConfig.mode === "demo" ||
      (this.llmConfig.mode === "ollama" && options?.autoSelect !== false)
    ) {
      this.activateModuleAsDefault("ollama", model);
    }

    return {
      model,
      modules: this.getModulesPublicState(),
      llm: this.getLlmPublicConfig(),
    };
  }

  /**
   * Computes the current effective fallback channel synchronously from known module states.
   * Priority:
   * 1) Explicit user-pinned `fallbackModuleId` (if available)
   * 2) Last successfully verified working route (`lastWorkingRoute`)
   * 3) Free local gateway (`ninerouter` -> `zengate`)
   * 4) Any other enabled & available module
   */
  getFallbackStatus(): FallbackPolicyStatus {
    return resolveEffectiveFallback(this.getModulesPublicState(), {
      fallbackModuleId: this.fallbackModuleId,
      lastWorkingRoute: this.lastWorkingRoute,
    });
  }

  /**
   * Pins or clears the user's explicit fallback module. Validates availability before pinning
   * so a broken module can never be saved as the safety net.
   */
  async setFallbackModule(
    id: ProviderPluginId | null,
  ): Promise<{ applied: boolean; warning?: string; fallback: FallbackPolicyStatus }> {
    if (!id) {
      this.fallbackModuleId = null;
      return { applied: true, fallback: this.getFallbackStatus() };
    }
    if (id === "demo" || id === "ollama" || !this.providerRegistry.get(id)) {
      return {
        applied: false,
        warning:
          id === "ollama"
            ? "Ollama 属于离线本地模型选项，不作为在线故障自动保底通道（保底请在 9Router / ZenGate 或其他在线模块中选择）。"
            : "不能将离线演示或未知模块设为保底通道。",
        fallback: this.getFallbackStatus(),
      };
    }
    // Validate & ensure module is enabled and ready
    const ensured = await this.updateProviderModule(id, { enabled: true });
    if (!ensured.applied) {
      return {
        applied: false,
        warning:
          ensured.warning ||
          `该模块当前不可用，无法设为保底通道。请先完成安装或配置。`,
        fallback: this.getFallbackStatus(),
      };
    }
    this.fallbackModuleId = id;
    return { applied: true, fallback: this.getFallbackStatus() };
  }

  /**
   * Self-driving zero-friction environment bootstrap:
   * - Scans & enables installed local AI CLIs (Antigravity / Claude / Codex / OpenCode)
   * - Bootstraps & chains the 3 free fallback tiers (#1 9Router -> #2 ZenGate -> #3 Ollama)
   * - Selects the best active default route while keeping multi-hop failover active
   */
  async runAutoBootstrap(
    options: AutoBootstrapOptions = {},
    emit?: (event: AutoBootstrapEvent) => void,
  ): Promise<AutoBootstrapSummary> {
    const isZh = options.lang !== "en";
    const nineRouterExplicitlyDisabled = this.moduleConfigs.ninerouter?.enabled === false;
    const raw = await executeAutoBootstrapProbe(
      {
        ...options,
        skipNineRouterAutoStart: options.skipNineRouterAutoStart ?? nineRouterExplicitlyDisabled,
      },
      emit,
    );

    // 1. Sync live gateway states into engine memory (respect explicit disable toggle)
    if (raw.nineRouter) {
      this.syncModuleStateFromNineRouter(raw.nineRouter);
      if (!nineRouterExplicitlyDisabled && raw.nineRouter.running && raw.nineRouter.apiKey) {
        this.moduleConfigs.ninerouter = {
          ...this.moduleConfigs.ninerouter,
          enabled: true,
          defaultModel:
            this.moduleConfigs.ninerouter?.defaultModel ||
            raw.nineRouter.defaultModel ||
            this.getDefaultModelForMode("ninerouter"),
        };
      }
    }

    if (raw.zenGate) {
      this.syncModuleStateFromZenGate(raw.zenGate);
      if (raw.zenGate.running && raw.zenGate.apiKey) {
        this.moduleConfigs.zengate = {
          ...this.moduleConfigs.zengate,
          enabled: true,
          defaultModel:
            this.moduleConfigs.zengate?.defaultModel ||
            raw.zenGate.defaultModel ||
            this.getDefaultModelForMode("zengate"),
        };
      }
    }

    if (raw.ollama) {
      this.syncModuleStateFromOllama(raw.ollama);
      if (raw.ollama.detected && raw.ollama.models.length > 0) {
        this.moduleConfigs.ollama = {
          ...this.moduleConfigs.ollama,
          enabled: true,
          defaultModel:
            this.moduleConfigs.ollama?.defaultModel ||
            raw.ollama.defaultModel ||
            raw.ollama.models[0]?.id ||
            "qwen3:8b",
        };
      }
    }

    // 2. Auto-enable all healthy detected external CLIs
    for (const cli of raw.detectedClis) {
      this.moduleConfigs[cli.id] = {
        ...this.moduleConfigs[cli.id],
        enabled: true,
        defaultModel:
          this.moduleConfigs[cli.id]?.defaultModel || this.getDefaultModelForMode(cli.id),
      };
    }

    // 3. Pick active primary channel:
    // - If preserveActiveMode and current mode is already healthy & non-demo, keep it
    // - Otherwise: prefer installed host CLI if present (with #1 free gateway as automatic safety net),
    //   or #1 9Router -> #2 ZenGate -> #3 Ollama free chain out of the box!
    const currentReady =
      this.llmConfig.mode !== "demo" &&
      Boolean(this.buildRuntimeConfigForMode(this.llmConfig.mode, this.llmConfig.model));

    if (!(options.preserveActiveMode && currentReady)) {
      if (raw.detectedClis.length > 0) {
        const primaryCli = raw.detectedClis[0].id;
        this.activateModuleAsDefault(primaryCli, this.moduleConfigs[primaryCli]?.defaultModel);
      } else if (raw.freeFallbackChain.length > 0) {
        const primaryFree = raw.freeFallbackChain[0];
        this.activateModuleAsDefault(primaryFree, this.moduleConfigs[primaryFree]?.defaultModel);
      } else if (raw.ollama?.detected && raw.ollama.models.length > 0) {
        if (!this.ollamaState.running) {
          await this.ensureGatewayModuleReady("ollama", { autoStart: true }).catch(() => false);
        }
        this.activateModuleAsDefault("ollama", this.moduleConfigs.ollama?.defaultModel);
      }
    } else if (
      this.llmConfig.mode === "ninerouter" ||
      this.llmConfig.mode === "zengate" ||
      this.llmConfig.mode === "ollama"
    ) {
      if (this.llmConfig.mode === "ollama" && !this.ollamaState.running) {
        await this.ensureGatewayModuleReady("ollama", { autoStart: true }).catch(() => false);
      }
      // Refresh runtime config snapshot for the preserved gateway
      this.activateModuleAsDefault(this.llmConfig.mode, this.llmConfig.model);
    }

    // Keep idle power at zero if Ollama was not selected as the active primary route
    await this.maybeStopIdleManagedOllama();

    // 4. Ensure a sensible fallback pin when primary is an external CLI and a free gateway is ready
    if (
      !this.fallbackModuleId &&
      isExternalCliMode(this.llmConfig.mode) &&
      raw.freeFallbackChain.length > 0
    ) {
      this.fallbackModuleId = raw.freeFallbackChain[0];
    }

    const enabledModules = (Object.entries(this.moduleConfigs) as Array<[ProviderPluginId, ProviderModuleConfig | undefined]>)
      .filter(([id, cfg]) => id !== "demo" && Boolean(cfg?.enabled))
      .map(([id]) => id);

    const ready = this.llmConfig.mode !== "demo" && enabledModules.length > 0;
    const chainNames = raw.freeFallbackChain.map((id) =>
      this.getProviderDisplayLabel(id, isZh),
    );
    const activeLabel = this.getProviderDisplayLabel(this.llmConfig.mode, isZh);

    if (ready) {
      emit?.({
        type: "log",
        level: "ok",
        tag: "ROUTE",
        text: isZh
          ? `多跳循环保底路由已激活 · 主力：${activeLabel} (${this.llmConfig.model})${chainNames.length > 0 ? ` · 免费保底链：${chainNames.join(" → ")}` : ""}`
          : `Multi-hop fallback routing active · Primary: ${activeLabel} (${this.llmConfig.model})${chainNames.length > 0 ? ` · Free chain: ${chainNames.join(" → ")}` : ""}`,
        ts: Date.now(),
      });
      emit?.({
        type: "progress",
        percent: 100,
        stage: "done",
        message: isZh ? "自动配置完成，正在进入 Tedcub…" : "Setup complete, launching Tedcub…",
      });
    } else {
      emit?.({
        type: "log",
        level: "warn",
        tag: "ROUTE",
        text: isZh
          ? "暂未检测到可用模型通道（可能处于离线或无 npm 环境），可查看下方手动引导或稍后重试。"
          : "No ready model channel detected (offline or npm unavailable). See manual setup guide below.",
        ts: Date.now(),
      });
      emit?.({
        type: "progress",
        percent: 100,
        stage: "done_empty",
        message: isZh ? "环境扫描完成，需要手动完成一项安装" : "Scan finished · one manual step needed",
      });
    }

    const summary: AutoBootstrapSummary = {
      ready,
      activeMode: this.llmConfig.mode,
      activeModel: this.llmConfig.model,
      enabledModules,
      detectedClis: raw.detectedClis,
      freeFallbackChain: raw.freeFallbackChain,
      fallbackModule: this.fallbackModuleId,
      nineRouter: raw.nineRouter,
      zenGate: raw.zenGate,
      ollama: raw.ollama,
      installedNineRouterNow: raw.installedNineRouterNow,
      durationMs: raw.durationMs,
    };

    emit?.({ type: "done", summary });
    return summary;
  }

  /**
   * Resolves a live, runnable fallback LlmRuntimeConfig when the primary turn provider fails
   * cleanly before emitting output. Never selects a mode already in `excludeModes` or `demo`.
   */
  private async resolveFallbackCandidate(
    roomId: string,
    excludeModes: Set<EngineMode>,
  ): Promise<{ config: LlmRuntimeConfig; reason: FallbackPolicyStatus["effectiveReason"] } | null> {
    // Pure routing policy lives in provider-routing.ts: collect the enabled/authorized candidates
    // in priority order (configured pin -> last working -> free gateways -> other online modules),
    // then rank them by live cooling state + fluency within each reason tier.
    const rawCandidates = collectFallbackCandidates(
      { fallbackModuleId: this.fallbackModuleId, lastWorkingRoute: this.lastWorkingRoute },
      {
        excludedModes: excludeModes,
        // Fail closed: only enabled modules may be used as fallback — a configured pin,
        // a last-working route or a free gateway must all still be explicitly enabled.
        isEnabled: (mode) => Boolean(this.moduleConfigs[mode]?.enabled),
        // Generic external CLIs may not run in non-full-auto rooms, even as a fallback.
        canUseModeInRoom: (mode) =>
          !isExternalCliMode(mode) ||
          canUseProviderInRoom(this.kernel, this.authManager.getPolicy(), roomId, mode).allowed,
      },
    );
    const availableById = new Map(this.getModulesPublicState().map((m) => [m.id, m.available]));
    const candidates = rankFallbackCandidates(rawCandidates, {
      isCooling: (mode) => this.channelHealth.isCooling(mode),
      fluencyScore: (mode) =>
        this.channelHealth.getStatus(mode, Boolean(availableById.get(mode))).fluencyScore,
    });

    for (const cand of candidates) {
      if (isExternalCliMode(cand.mode)) {
        if (!isExternalCliRunnable(cand.mode)) continue;
        const cfg = this.buildRuntimeConfigForMode(cand.mode, cand.model);
        if (cfg) return { config: cfg, reason: cand.reason };
        continue;
      }
      if (cand.mode === "ninerouter") {
        if (this.moduleConfigs.ninerouter?.enabled !== true) continue;
        if (!this.nineRouterState.running || !this.nineRouterState.apiKey) {
          const ok = await this.ensureGatewayModuleReady("ninerouter", { autoStart: true }).catch(() => false);
          if (!ok) continue;
        }
        const cfg = this.buildRuntimeConfigForMode("ninerouter", cand.model);
        if (cfg) return { config: cfg, reason: cand.reason };
        continue;
      }
      if (cand.mode === "zengate") {
        if (!this.zenGateState.running || !this.zenGateState.apiKey) {
          const ok = await this.ensureGatewayModuleReady("zengate").catch(() => false);
          if (!ok) continue;
        }
        const cfg = this.buildRuntimeConfigForMode("zengate", cand.model);
        if (cfg) return { config: cfg, reason: cand.reason };
        continue;
      }
      if (cand.mode === "ollama") {
        if (!this.ollamaState.running || this.ollamaState.models.length === 0) {
          const ok = await this.ensureGatewayModuleReady("ollama", { autoStart: true }).catch(() => false);
          if (!ok) continue;
        }
        const cfg = this.buildRuntimeConfigForMode("ollama", cand.model);
        if (cfg) return { config: cfg, reason: cand.reason };
        continue;
      }
      if (cand.mode === "openai-compatible") {
        const cfg = this.buildRuntimeConfigForMode("openai-compatible", cand.model);
        if (cfg) return { config: cfg, reason: cand.reason };
      }
    }
    return null;
  }

  /**
   * Resolves an immutable per-turn LlmRuntimeConfig snapshot for a room so multiple rooms
   * can concurrently run on different provider modules without cross-talk.
   */
  async resolveTurnLlmConfig(
    roomId?: string,
    override?: { mode?: EngineMode; model?: string; reasoningEffort?: ReasoningEffort; fastMode?: boolean },
  ): Promise<LlmRuntimeConfig> {
    const room = roomId ? this.kernel.getRoom(roomId) : null;
    const roomPref = room?.preferredLlm;
    let targetMode: EngineMode = this.llmConfig.mode;
    let targetModel: string = this.llmConfig.model;
    let targetEffort: ReasoningEffort | undefined =
      normalizeReasoningEffort(override?.reasoningEffort);
    let targetFastMode: boolean | undefined =
      typeof override?.fastMode === "boolean" ? override.fastMode : undefined;

    if (override?.mode) {
      targetMode = override.mode;
      targetModel = override.model?.trim() || this.moduleConfigs[override.mode]?.defaultModel || this.getDefaultModelForMode(override.mode);
    } else if (roomPref?.mode) {
      const prefMode = roomPref.mode as EngineMode;
      const slot = this.moduleConfigs[prefMode];
      // Honor room preference when that module is enabled (or matches active global mode)
      if (slot?.enabled || prefMode === this.llmConfig.mode) {
        targetMode = prefMode;
        targetModel = roomPref.model || slot?.defaultModel || this.getDefaultModelForMode(prefMode);
        if (!targetEffort) {
          targetEffort = normalizeReasoningEffort(roomPref.reasoningEffort);
        }
        if (targetFastMode === undefined && typeof roomPref.fastMode === "boolean") {
          targetFastMode = roomPref.fastMode;
        }
      }
    } else if (override?.model) {
      targetModel = override.model.trim();
    }

    if (!targetEffort) {
      targetEffort =
        normalizeReasoningEffort(this.moduleConfigs[targetMode]?.reasoningEffort) ??
        (targetMode === this.llmConfig.mode
          ? normalizeReasoningEffort(this.llmConfig.reasoningEffort)
          : undefined);
    }
    if (targetFastMode === undefined && supportsFastMode(targetMode)) {
      const slotFast = this.moduleConfigs[targetMode]?.fastMode;
      targetFastMode =
        typeof slotFast === "boolean"
          ? slotFast
          : targetMode === this.llmConfig.mode && typeof this.llmConfig.fastMode === "boolean"
            ? this.llmConfig.fastMode
            : undefined;
    }

    if (
      targetMode === "ninerouter" &&
      this.moduleConfigs.ninerouter?.enabled === true &&
      (!this.nineRouterState.running || !this.nineRouterState.apiKey)
    ) {
      await this.ensureGatewayModuleReady("ninerouter", { autoStart: true }).catch(() => false);
    } else if (targetMode === "zengate" && (!this.zenGateState.running || !this.zenGateState.apiKey)) {
      await this.ensureGatewayModuleReady("zengate").catch(() => false);
    } else if (targetMode === "ollama" && (!this.ollamaState.running || this.ollamaState.models.length === 0)) {
      await this.ensureGatewayModuleReady("ollama", { autoStart: true }).catch(() => false);
    }

    const built = this.buildRuntimeConfigForMode(targetMode, targetModel, targetEffort, targetFastMode);
    if (built) return built;

    // Graceful fallback to global default if the room's preferred gateway went offline
    const globalBuilt = this.buildRuntimeConfigForMode(
      this.llmConfig.mode,
      this.llmConfig.model,
      targetEffort,
      targetFastMode,
    );
    if (globalBuilt) return globalBuilt;
    return {
      ...this.llmConfig,
      ...(targetEffort ? { reasoningEffort: targetEffort } : {}),
      ...(typeof targetFastMode === "boolean" && supportsFastMode(this.llmConfig.mode)
        ? { fastMode: targetFastMode }
        : {}),
    };
  }

  setLocalMcpEndpoint(endpoint: { url: string; authToken?: string } | null): void {
    this.localMcpEndpoint = endpoint;
  }

  getLocalMcpEndpoint(): { url: string; authToken?: string } | null {
    return this.localMcpEndpoint;
  }

  /** Issue a fresh process-local MCP bearer token fixed to one room (and optional persona). */
  issueMcpToken(roomId: string, personaId?: string): string {
    let token = "";
    do {
      token = crypto.randomBytes(32).toString("hex");
    } while (
      this.mcpTokenBindings.has(token) ||
      (this.localMcpEndpoint?.authToken
        ? this.sameMcpSecret(token, this.localMcpEndpoint.authToken)
        : false)
    );
    const binding: Readonly<{ roomId: string; personaId?: string }> = Object.freeze({
      roomId,
      ...(personaId ? { personaId } : {}),
    });
    this.mcpTokenBindings.set(token, binding);
    return token;
  }

  /**
   * Resolve an MCP bearer token to its fixed binding.
   * Returns `null` for unknown tokens; `{}` is the legacy/global service token (guest: reads nothing).
   */
  resolveMcpBinding(token: string): { roomId?: string; personaId?: string } | null {
    if (!token) return null;
    const binding = this.mcpTokenBindings.get(token);
    if (binding) return binding;
    const legacyToken = this.localMcpEndpoint?.authToken;
    if (legacyToken && this.sameMcpSecret(token, legacyToken)) return {};
    return null;
  }

  private sameMcpSecret(a: string, b: string): boolean {
    const aBuf = Buffer.from(a);
    const bBuf = Buffer.from(b);
    return aBuf.length === bBuf.length && crypto.timingSafeEqual(aBuf, bBuf);
  }

  private workspaceHost: WorkspaceHost | null = null;

  setWorkspaceHost(host: WorkspaceHost | null): void {
    this.workspaceHost = host;
  }

  getWorkspaceHost(): WorkspaceHost | null {
    return this.workspaceHost;
  }

  private runtimeHost: RuntimeHost | null = null;
  private channelHealthReporter: {
    onAuthOrTlsFailure?: (input: {
      provider: ProviderPluginId;
      model: string;
      code: ChannelErrorCode;
      detail: string;
    }) => Promise<CoreHealthAlert | null> | CoreHealthAlert | null;
    onRecovered?: (provider: ProviderPluginId) => void;
  } | null = null;

  /** Host runtime callbacks for registry host tools; shared by MCP (external agents) and pi (model APIs). */
  setRuntimeHost(host: RuntimeHost | null): void {
    this.runtimeHost = host;
  }

  setChannelHealthReporter(
    reporter: {
      onAuthOrTlsFailure?: (input: {
        provider: ProviderPluginId;
        model: string;
        code: ChannelErrorCode;
        detail: string;
      }) => Promise<CoreHealthAlert | null> | CoreHealthAlert | null;
      onRecovered?: (provider: ProviderPluginId) => void;
    } | null,
  ): void {
    this.channelHealthReporter = reporter;
  }

  getRuntimeHost(): RuntimeHost | null {
    return this.runtimeHost;
  }

  setIosSimulatorPlugin(plugin: IosSimulatorPluginManager | null): void {
    this.iosSimulatorPlugin = plugin;
  }

  setCoreCapabilities(manager: CoreCapabilitiesManager | null): void {
    this.coreCapabilities = manager;
  }

  private buildAcpMcpServers(roomId: string, personaId?: string): AcpMcpServerConfig[] {
    const servers: AcpMcpServerConfig[] = [];
    if (this.localMcpEndpoint?.url) {
      // Always mint a fresh room/persona-bound token for each ACP server config. The global
      // service token is never handed to an external agent, and room identity never travels
      // in forgeable X-Tedcub-* headers.
      const token = this.issueMcpToken(roomId, personaId);
      servers.push({
        type: "http",
        name: "tedcub-memory",
        url: this.localMcpEndpoint.url,
        headers: [{ name: "Authorization", value: `Bearer ${token}` }],
      });
    }
    if (this.coreCapabilities) {
      servers.push(...this.coreCapabilities.getAcpMcpServers());
    }
    return servers;
  }

  listProviderPlugins(): Array<ProviderPluginDescriptor & { active: boolean }> {
    return this.providerRegistry.list().map((p) => ({
      ...p,
      active: p.id === this.llmConfig.mode,
    }));
  }

  listContextPlugins(): Array<{ id: string; name: string }> {
    return this.contextPlugins.list().map((p) => ({
      id: p.id,
      name: p.name,
    }));
  }

  async connectNineRouter(preferredModel?: string): Promise<boolean> {
    const info = await ensureNineRouterRunning();
    this.syncModuleStateFromNineRouter(info);

    if (info.running && info.apiKey) {
      const resolvedModel =
        preferredModel &&
        (info.models.length === 0 || info.models.some((m) => m.id === preferredModel))
          ? preferredModel
          : info.defaultModel || "oc/muse-ember-1.1-free";
      this.moduleConfigs.ninerouter = {
        ...this.moduleConfigs.ninerouter,
        enabled: true,
        defaultModel: resolvedModel,
      };
      this.llmConfig.mode = "ninerouter";
      this.llmConfig.apiProtocol = "openai-completions";
      this.llmConfig.baseUrl = info.baseUrl;
      this.llmConfig.apiKey = info.apiKey;
      this.llmConfig.availableModels = info.models;
      this.llmConfig.model = resolvedModel;
      this.clearCustomRuntimeProjection();
      return true;
    }
    return false;
  }

  async connectZenGate(preferredModel?: string): Promise<boolean> {
    const info = await ensureZenGateRunning();
    this.syncModuleStateFromZenGate(info);

    if (info.running && info.apiKey) {
      const resolvedModel =
        preferredModel &&
        (info.models.length === 0 || info.models.some((m) => m.id === preferredModel))
          ? preferredModel
          : info.defaultModel || "nvidia/nemotron-3-ultra-550b-a55b:free";
      this.moduleConfigs.zengate = {
        ...this.moduleConfigs.zengate,
        enabled: true,
        defaultModel: resolvedModel,
      };
      this.llmConfig.mode = "zengate";
      this.llmConfig.apiProtocol = "anthropic-messages";
      this.llmConfig.baseUrl = info.baseUrl;
      this.llmConfig.apiKey = info.apiKey;
      this.llmConfig.availableModels = info.models;
      this.llmConfig.model = resolvedModel;
      this.clearCustomRuntimeProjection();
      return true;
    }
    return false;
  }

  async connectOllama(preferredModel?: string): Promise<boolean> {
    const info = await ensureOllamaRunning({ autoStart: true });
    this.syncModuleStateFromOllama(info);

    if (info.running && info.models.length > 0) {
      const resolvedModel =
        preferredModel && info.models.some((m) => m.id === preferredModel)
          ? preferredModel
          : info.defaultModel || info.models[0]?.id || "qwen3:8b";
      this.moduleConfigs.ollama = {
        ...this.moduleConfigs.ollama,
        enabled: true,
        defaultModel: resolvedModel,
      };
      this.llmConfig.mode = "ollama";
      this.llmConfig.apiProtocol = "openai-completions";
      this.llmConfig.baseUrl = info.baseUrl;
      this.llmConfig.apiKey = info.apiKey;
      this.llmConfig.availableModels = info.models;
      this.llmConfig.model = resolvedModel;
      this.clearCustomRuntimeProjection();
      return true;
    }
    return false;
  }

  /**
   * Free-gateway auto-connect chain: tries 9Router first (#1), ZenGate (#2), then local offline Ollama (#3).
   */
  async connectFreeFallback(preferredModel?: string): Promise<boolean> {
    if (await this.connectNineRouter(preferredModel)) {
      return true;
    }
    if (await this.connectZenGate(preferredModel)) {
      return true;
    }
    return await this.connectOllama(preferredModel);
  }

  getLlmPublicConfig() {
    return {
      mode: this.llmConfig.mode,
      apiProtocol: this.llmConfig.apiProtocol,
      baseUrl: this.llmConfig.baseUrl,
      model: this.llmConfig.model,
      reasoningEffort: this.llmConfig.reasoningEffort ?? ("default" as ReasoningEffort),
      ...(supportsFastMode(this.llmConfig.mode) && typeof this.llmConfig.fastMode === "boolean"
        ? { fastMode: this.llmConfig.fastMode }
        : {}),
      apiVersion: this.llmConfig.apiVersion,
      clientCompatibility: this.llmConfig.clientCompatibility,
      modelMetadata: this.llmConfig.modelMetadata,
      // Only header names are public — header values and the API key are never echoed.
      headerNames: Object.keys(this.llmConfig.headers ?? {}),
      // The loopback-only "local-no-key" placeholder is not a real configured credential.
      hasApiKey: Boolean(
        this.llmConfig.apiKey && this.llmConfig.apiKey !== "local-no-key",
      ),
      nineRouterRunning: Boolean(this.nineRouterState.running || this.llmConfig.nineRouterRunning),
      zenGateRunning: Boolean(this.zenGateState.running || this.llmConfig.zenGateRunning),
      ollamaRunning: Boolean(this.ollamaState.running || this.llmConfig.ollamaRunning),
      availableModels: this.llmConfig.availableModels || [],
      geminiCliModels: getAgyCliModels(),
      fallback: this.getFallbackStatus(),
      channelHealth: this.getChannelHealthSnapshot(),
    };
  }

  async updateLlmConfig(
    patch: LlmConfigUpdatePatch,
  ): Promise<{ applied: boolean; warning?: string }> {
    const isLoopbackUrl = (url?: string) => this.isLoopbackUrl(url);
    if (patch.apiVersion !== undefined) {
      const candidateVersion =
        typeof patch.apiVersion === "string" ? patch.apiVersion.trim() : "";
      if (candidateVersion && !isValidApiVersion(candidateVersion)) {
        return {
          applied: false,
          warning: "API Version 格式不合法（仅允许 1-32 位字母、数字、点、下划线、连字符）",
        };
      }
    }
    if (patch.mode && patch.mode !== "demo") {
      this.channelHealth.resetCooldown(patch.mode);
    }

    // Explicit key removal is a standalone command: process it against the persisted custom
    // slot BEFORE any mode early-return (demo / CLI / gateway) so the stored credential is
    // always cleared, the remote slot disabled and the active route moved off the keyless endpoint.
    if (
      patch.clearApiKey === true &&
      !(patch.apiKey !== undefined && patch.apiKey.trim() !== "")
    ) {
      this.applyExplicitCustomKeyClear();
    }

    const prevMode = this.llmConfig.mode;
    const prevGlobalEffort = this.llmConfig.reasoningEffort;
    const prevGlobalFastMode = this.llmConfig.fastMode;
    const patchReasoningEffort =
      patch.reasoningEffort !== undefined
        ? normalizeReasoningEffort(patch.reasoningEffort)
        : undefined;
    const patchFastMode = typeof patch.fastMode === "boolean" ? patch.fastMode : undefined;
    const applyModuleEffort = (targetMode: EngineMode) => {
      const nextEffort =
        patchReasoningEffort ??
        this.moduleConfigs[targetMode]?.reasoningEffort ??
        (targetMode === prevMode ? prevGlobalEffort : undefined);
      if (nextEffort) {
        this.llmConfig.reasoningEffort = nextEffort;
        if (targetMode !== "demo") {
          this.moduleConfigs[targetMode] = {
            ...(this.moduleConfigs[targetMode] || { enabled: true }),
            enabled: this.moduleConfigs[targetMode]?.enabled ?? true,
            reasoningEffort: nextEffort,
          };
        }
      } else {
        delete this.llmConfig.reasoningEffort;
      }

      if (supportsFastMode(targetMode)) {
        const nextFast =
          patchFastMode ??
          this.moduleConfigs[targetMode]?.fastMode ??
          (targetMode === prevMode ? prevGlobalFastMode : undefined);
        if (typeof nextFast === "boolean") {
          this.llmConfig.fastMode = nextFast;
          this.moduleConfigs[targetMode] = {
            ...(this.moduleConfigs[targetMode] || { enabled: true }),
            enabled: this.moduleConfigs[targetMode]?.enabled ?? true,
            fastMode: nextFast,
          };
        } else {
          delete this.llmConfig.fastMode;
        }
      } else {
        delete this.llmConfig.fastMode;
      }
    };

    if (patch.mode === "ninerouter") {
      const ok = await this.connectNineRouter(
        patch.model || this.moduleConfigs.ninerouter?.defaultModel || this.llmConfig.model,
      );
      if (ok) {
        applyModuleEffort("ninerouter");
        await this.maybeStopIdleManagedOllama();
        return { applied: true };
      }
      return {
        applied: false,
        warning:
          "9Router local gateway is not running. Install (`npm i -g 9router`) and start 9Router, or switch to ZenGate fallback / Ollama.",
      };
    }

    if (patch.mode === "zengate") {
      const ok = await this.connectZenGate(
        patch.model || this.moduleConfigs.zengate?.defaultModel || this.llmConfig.model,
      );
      if (ok) {
        applyModuleEffort("zengate");
        await this.maybeStopIdleManagedOllama();
        return { applied: true };
      }
      return {
        applied: false,
        warning:
          "ZenGate local gateway is not running. Start ZenGate first, or switch to local Ollama / an OpenAI-compatible API.",
      };
    }

    if (patch.mode === "ollama") {
      const ok = await this.connectOllama(
        patch.model || this.moduleConfigs.ollama?.defaultModel || this.llmConfig.model,
      );
      if (ok) {
        applyModuleEffort("ollama");
        return { applied: true };
      }
      return {
        applied: false,
        warning: this.ollamaState.running
          ? "Local Ollama is running but has no chat models pulled yet. Run `ollama pull qwen3:8b` first."
          : "Local Ollama (127.0.0.1:11434) is not running. Install CLI (`brew install ollama`) and pull a model (`ollama pull qwen3:8b`).",
      };
    }

    if (patch.mode === "gemini-cli") {
      const probe = await probeExternalCliHealth("gemini-cli");
      if (!probe.ok) {
        return {
          applied: false,
          warning: probe.warningZh || probe.warningEn || "Antigravity CLI (agy) is not installed.",
        };
      }
      const nextModel =
        patch.model?.trim() || this.moduleConfigs["gemini-cli"]?.defaultModel || "gemini-4-hydrogen-high";
      this.llmConfig.mode = "gemini-cli";
      this.llmConfig.model = nextModel;
      this.clearCustomRuntimeProjection();
      this.moduleConfigs["gemini-cli"] = {
        ...this.moduleConfigs["gemini-cli"],
        enabled: true,
        defaultModel: nextModel,
      };
      applyModuleEffort("gemini-cli");
      await this.maybeStopIdleManagedOllama();
      return { applied: true };
    }

    if (patch.mode === "deepseek-harness") {
      const probe = await probeExternalCliHealth("deepseek-harness");
      if (!probe.ok) {
        return {
          applied: false,
          warning:
            probe.warningZh ||
            probe.warningEn ||
            "DeepSeek Harness CLI (dsh) is not installed.",
        };
      }
      const nextModel =
        patch.model?.trim() ||
        this.moduleConfigs["deepseek-harness"]?.defaultModel ||
        DEEPSEEK_HARNESS_DEFAULT_MODEL;
      this.llmConfig.mode = "deepseek-harness";
      this.llmConfig.model = nextModel;
      this.clearCustomRuntimeProjection();
      this.moduleConfigs["deepseek-harness"] = {
        ...this.moduleConfigs["deepseek-harness"],
        enabled: true,
        defaultModel: nextModel,
      };
      applyModuleEffort("deepseek-harness");
      await this.maybeStopIdleManagedOllama();
      return { applied: true };
    }

    if (
      patch.mode === "claude-cli" ||
      patch.mode === "codebuddy-cli" ||
      patch.mode === "codex-cli" ||
      patch.mode === "opencode-cli"
    ) {
      const probe = await probeExternalCliHealth(patch.mode);
      if (!probe.ok) {
        return {
          applied: false,
          warning: probe.warningZh || probe.warningEn || `${patch.mode} is not installed.`,
        };
      }
      const defaults: Record<GenericExternalCliProvider, string> = {
        "claude-cli": "claude-sonnet-4-5",
        "codebuddy-cli": "default",
        "codex-cli": "gpt-5.3-codex",
        "opencode-cli": "default",
      };
      const nextModel =
        patch.model?.trim() || this.moduleConfigs[patch.mode]?.defaultModel || defaults[patch.mode];
      this.llmConfig.mode = patch.mode;
      this.llmConfig.model = nextModel;
      this.clearCustomRuntimeProjection();
      this.moduleConfigs[patch.mode] = {
        ...this.moduleConfigs[patch.mode],
        enabled: true,
        defaultModel: nextModel,
      };
      applyModuleEffort(patch.mode);
      await this.maybeStopIdleManagedOllama();
      return { applied: true };
    }

    const customSlot = this.moduleConfigs["openai-compatible"];
    const nextMode = patch.mode ?? this.llmConfig.mode;
    const currentlyCustom = this.llmConfig.mode === "openai-compatible";
    const savedCustomBaseUrl = (
      customSlot?.baseUrl || (currentlyCustom ? this.llmConfig.baseUrl : "")
    ).trim();
    const prevCustomProtocol: ApiProtocol = isApiProtocol(customSlot?.apiProtocol)
      ? customSlot!.apiProtocol!
      : currentlyCustom && isApiProtocol(this.llmConfig.apiProtocol)
        ? this.llmConfig.apiProtocol
        : "openai-completions";

    if (patch.apiProtocol !== undefined && !isApiProtocol(patch.apiProtocol)) {
      return { applied: false, warning: `不支持的 API 协议：${String(patch.apiProtocol)}` };
    }
    if (
      patch.clientCompatibility !== undefined &&
      !isClientCompatibilityProfile(patch.clientCompatibility)
    ) {
      return {
        applied: false,
        warning: `不支持的客户端兼容标识：${String(patch.clientCompatibility)}`,
      };
    }
    let sanitizedHeaders: Record<string, string> | undefined;
    if (patch.headers !== undefined) {
      const sanitized = sanitizeCustomHeaders(patch.headers);
      if (sanitized.errors.length > 0) {
        return { applied: false, warning: sanitized.errors.join("; ") };
      }
      sanitizedHeaders = sanitized.headers;
    }

    const nextProtocol: ApiProtocol = isApiProtocol(patch.apiProtocol)
      ? patch.apiProtocol
      : prevCustomProtocol;
    const nextBaseUrl =
      patch.baseUrl !== undefined
        ? patch.baseUrl.trim()
        : nextMode === "openai-compatible"
          ? savedCustomBaseUrl
          : this.llmConfig.baseUrl;
    if (nextMode === "openai-compatible" && nextBaseUrl) {
      try {
        normalizeBaseUrlForProtocol(
          nextBaseUrl,
          nextProtocol,
          patch.apiVersion !== undefined ? patch.apiVersion : customSlot?.apiVersion,
        );
      } catch (err) {
        return { applied: false, warning: err instanceof Error ? err.message : "Base URL 无效" };
      }
    }

    const savedCustomKey = (
      customSlot?.apiKey || (currentlyCustom ? this.llmConfig.apiKey : "")
    ).trim();
    let nextApiKey = patch.clearApiKey === true ? "" : savedCustomKey;
    const providedNewApiKey = patch.apiKey !== undefined && patch.apiKey.trim() !== "";
    if (providedNewApiKey) nextApiKey = patch.apiKey!.trim();
    // Key lifecycle: never reuse the stored key on a different protocol or URL origin.
    const connectionChanged =
      nextProtocol !== prevCustomProtocol ||
      baseUrlOriginChanged(savedCustomBaseUrl, nextBaseUrl);
    if (connectionChanged && !providedNewApiKey) nextApiKey = "";
    if (
      nextMode === "openai-compatible" &&
      !nextApiKey &&
      isLoopbackUrl(nextBaseUrl) &&
      patch.clearApiKey !== true
    ) {
      nextApiKey = "local-no-key";
    }

    // Never borrow the previous provider's model (e.g. a CLI/demo model) for the standalone
    // Model API: only a saved custom default/listed model (or an explicit patch.model) may be used.
    const legacyCustomModel =
      customSlot?.defaultModel ||
      customSlot?.models?.[0] ||
      (currentlyCustom ? this.llmConfig.model : "");
    const nextModel =
      patch.model?.trim() ||
      (nextMode === "openai-compatible" ? legacyCustomModel : this.llmConfig.model);
    const prevConnection =
      customSlot ? pickConnectionFields(customSlot) : pickConnectionFields(currentlyCustom ? this.llmConfig : {});
    const resolvedApiVersion =
      patch.apiVersion !== undefined
        ? patch.apiVersion.trim() || undefined
        : prevConnection.apiVersion;
    const resolvedClientCompatibility =
      patch.clientCompatibility !== undefined
        ? patch.clientCompatibility
        : prevConnection.clientCompatibility;
    const resolvedHeaders =
      patch.headers !== undefined
        ? sanitizedHeaders
        : // Secrets in custom headers are scoped to the endpoint/protocol they were entered for:
          // drop saved headers on origin/protocol change unless explicitly re-supplied in this patch.
          connectionChanged
          ? undefined
          : prevConnection.headers;
    const resolvedMetadata =
      patch.modelMetadata !== undefined
        ? normalizeModelMetadata(patch.modelMetadata)
        : prevConnection.modelMetadata;

    // Explicit key removal on a remote endpoint is a valid command that must clear the stored
    // credential. Since a remote endpoint cannot run without a key, the slot is saved DISABLED,
    // fallback/lastWorking references are purged and the active route moves to a usable channel
    // (or demo) so nothing keeps calling the old endpoint.
    const explicitClear = patch.clearApiKey === true && !providedNewApiKey;
    if (
      explicitClear &&
      nextMode === "openai-compatible" &&
      nextBaseUrl &&
      !nextApiKey &&
      !isLoopbackUrl(nextBaseUrl)
    ) {
      this.moduleConfigs["openai-compatible"] = {
        enabled: false,
        defaultModel: nextModel,
        baseUrl: nextBaseUrl,
        apiKey: "",
        ...(customSlot?.models && customSlot.models.length > 0
          ? { models: [...customSlot.models] }
          : {}),
        apiProtocol: nextProtocol,
        ...(resolvedApiVersion ? { apiVersion: resolvedApiVersion } : {}),
        ...(resolvedClientCompatibility
          ? { clientCompatibility: resolvedClientCompatibility }
          : {}),
        ...(resolvedHeaders && Object.keys(resolvedHeaders).length > 0
          ? { headers: resolvedHeaders }
          : {}),
        ...(resolvedMetadata ? { modelMetadata: resolvedMetadata } : {}),
      };
      this.clearFallbackStateForModule("openai-compatible");
      if (this.llmConfig.mode === "openai-compatible") {
        this.activateNextEnabledOrDefault("openai-compatible");
        this.notifyActiveLlmChanged();
      }
      return {
        applied: true,
        warning: "API Key 已清除；远程独立模型 API 已停用，重新填入新 Key 后可再次启用。",
      };
    }

    if (
      (nextMode === "openai-compatible" ||
        nextMode === "zengate" ||
        nextMode === "ninerouter" ||
        nextMode === "ollama") &&
      (!nextBaseUrl ||
        (!nextApiKey && !(nextMode === "openai-compatible" && isLoopbackUrl(nextBaseUrl))) ||
        (nextMode === "openai-compatible" && !nextModel.trim()))
    ) {
      return {
        applied: false,
        warning:
          nextMode === "openai-compatible" && !nextModel.trim()
            ? "独立模型 API 至少需要一个模型 ID（model / defaultModel），不会自动填入厂商默认模型。"
            : connectionChanged && !providedNewApiKey && nextMode === "openai-compatible"
              ? "Base URL 或 API 协议已变更，请重新输入 API Key 后再保存独立模型 API 配置。"
              : "Both baseUrl and apiKey are required for remote OpenAI-compatible endpoints (local loopback endpoints such as Ollama on 127.0.0.1/localhost do not require an apiKey).",
      };
    }

    const nextEffortForMode =
      patchReasoningEffort ??
      (nextMode === "openai-compatible"
        ? customSlot?.reasoningEffort
        : this.moduleConfigs[nextMode]?.reasoningEffort) ??
      (nextMode === prevMode ? prevGlobalEffort : undefined);
    const nextConfig: LlmRuntimeConfig = {
      ...this.llmConfig,
      mode: nextMode,
      model: nextModel,
      baseUrl: nextBaseUrl,
      apiKey: nextApiKey,
    };
    if (nextEffortForMode) {
      nextConfig.reasoningEffort = nextEffortForMode;
    } else {
      delete nextConfig.reasoningEffort;
    }
    if (supportsFastMode(nextMode)) {
      const nextFastForMode =
        patchFastMode ??
        this.moduleConfigs[nextMode]?.fastMode ??
        (nextMode === prevMode ? prevGlobalFastMode : undefined);
      if (typeof nextFastForMode === "boolean") {
        nextConfig.fastMode = nextFastForMode;
      } else {
        delete nextConfig.fastMode;
      }
    } else {
      delete nextConfig.fastMode;
    }
    if (nextMode === "openai-compatible") {
      nextConfig.apiProtocol = nextProtocol;
      nextConfig.apiVersion = resolvedApiVersion;
      nextConfig.clientCompatibility = resolvedClientCompatibility;
      nextConfig.headers = resolvedHeaders;
      nextConfig.modelMetadata = resolvedMetadata;
      const mergedModels = Array.from(
        new Set([...(customSlot?.models || []), nextModel].filter(Boolean)),
      );
      const customEffort = nextEffortForMode;
      this.moduleConfigs["openai-compatible"] = {
        enabled: true,
        defaultModel: nextModel,
        baseUrl: nextBaseUrl,
        apiKey: nextApiKey,
        models: mergedModels,
        apiProtocol: nextProtocol,
        ...(resolvedApiVersion ? { apiVersion: resolvedApiVersion } : {}),
        ...(resolvedClientCompatibility ? { clientCompatibility: resolvedClientCompatibility } : {}),
        ...(resolvedHeaders && Object.keys(resolvedHeaders).length > 0
          ? { headers: resolvedHeaders }
          : {}),
        ...(resolvedMetadata ? { modelMetadata: resolvedMetadata } : {}),
        ...(customEffort ? { reasoningEffort: customEffort } : {}),
      };
      nextConfig.availableModels = mergedModels.map((id) => ({
        id,
        contextWindow:
          resolvedMetadata?.[id]?.contextWindow ?? inferKnownModelDefaults(id, nextBaseUrl).contextWindow,
        state: "ready" as const,
      }));
      this.llmConfig = nextConfig;
    } else {
      this.llmConfig = {
        ...nextConfig,
        ...(isApiProtocol(patch.apiProtocol) ? { apiProtocol: patch.apiProtocol } : {}),
      };
      // These fields only belong to the standalone Model API slot; don't leak stale values
      // into the active runtime projection after switching to another module.
      this.clearCustomRuntimeProjection();
    }
    if (nextMode !== "ollama") {
      await this.maybeStopIdleManagedOllama();
    }
    return { applied: true };
  }

  /**
   * Discovers candidate models for the standalone Model API slot using the protocol-native
   * list endpoint. Credentials are resolved from the request or from saved state; reusing a
   * saved key after the base URL / protocol changed is refused (the user must re-enter it).
   * Errors are thrown as `ModelDiscoveryError` with a sanitized message (never the key/headers).
   */
  async discoverModels(
    input: EngineModelDiscoveryRequest = {},
  ): Promise<DiscoverModelsResult> {
    const slot = this.moduleConfigs["openai-compatible"];
    const currentlyCustom = this.llmConfig.mode === "openai-compatible";
    const savedProtocol: ApiProtocol = isApiProtocol(slot?.apiProtocol)
      ? slot!.apiProtocol!
      : currentlyCustom && isApiProtocol(this.llmConfig.apiProtocol)
        ? this.llmConfig.apiProtocol
        : "openai-completions";
    const savedBaseUrl = (
      slot?.baseUrl || (currentlyCustom ? this.llmConfig.baseUrl : "")
    ).trim();
    const savedApiKey = (
      slot?.apiKey || (currentlyCustom ? this.llmConfig.apiKey : "")
    ).trim();
    const savedConnection = slot ? pickConnectionFields(slot) : pickConnectionFields(currentlyCustom ? this.llmConfig : {});

    if (input.apiProtocol !== undefined && !isApiProtocol(input.apiProtocol)) {
      throw new ModelDiscoveryError("unsupported", `不支持的 API 协议：${String(input.apiProtocol)}`);
    }
    if (input.apiVersion !== undefined) {
      const candidateVersion =
        typeof input.apiVersion === "string" ? input.apiVersion.trim() : "";
      if (candidateVersion && !isValidApiVersion(candidateVersion)) {
        throw new ModelDiscoveryError(
          "invalid_response",
          "API Version 格式不合法（仅允许 1-32 位字母、数字、点、下划线、连字符）",
        );
      }
    }
    const protocol: ApiProtocol = isApiProtocol(input.apiProtocol)
      ? input.apiProtocol
      : savedProtocol;
    const baseUrl = input.baseUrl !== undefined ? input.baseUrl.trim() : savedBaseUrl;
    if (!baseUrl) {
      throw new ModelDiscoveryError("invalid_response", "Model discovery requires a Base URL.");
    }
    let normalizedNext: string;
    let normalizedSaved: string;
    try {
      normalizedNext = normalizeBaseUrlForProtocol(baseUrl, protocol, input.apiVersion ?? savedConnection.apiVersion);
      normalizedSaved = savedBaseUrl
        ? normalizeBaseUrlForProtocol(savedBaseUrl, savedProtocol, savedConnection.apiVersion)
        : "";
    } catch (err) {
      throw new ModelDiscoveryError(
        "invalid_response",
        err instanceof Error ? err.message : "Base URL 无效",
      );
    }
    const connectionChanged =
      protocol !== savedProtocol || normalizedNext.replace(/\/+$/, "") !== normalizedSaved.replace(/\/+$/, "");
    const providedKey = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
    let apiKey = providedKey;
    if (!apiKey) {
      if (connectionChanged && savedApiKey) {
        throw new ModelDiscoveryError(
          "unauthorized",
          "Base URL 或 API 协议已相对已保存的配置发生变化，请重新输入 API Key 后再发现模型。",
        );
      }
      apiKey = connectionChanged ? "" : savedApiKey;
    }
    if (!apiKey && !this.isLoopbackUrl(baseUrl)) {
      throw new ModelDiscoveryError("unauthorized", "API Key is required to discover models from this endpoint.");
    }
    if (input.headers !== undefined) {
      const sanitized = sanitizeCustomHeaders(input.headers);
      if (sanitized.errors.length > 0) {
        throw new ModelDiscoveryError("invalid_response", sanitized.errors.join("; "));
      }
    } else if (
      connectionChanged &&
      savedConnection.headers &&
      Object.keys(savedConnection.headers).length > 0
    ) {
      // Saved custom headers may be credentials scoped to the old endpoint/protocol. Never send
      // them to a different origin/protocol; require the caller to re-enter them (or pass {}).
      throw new ModelDiscoveryError(
        "invalid_response",
        "Base URL 或 API 协议已相对已保存的配置发生变化，请重新输入自定义请求头（或显式提交空对象以清除）后再发现模型。",
      );
    }
    if (
      input.clientCompatibility !== undefined &&
      !isClientCompatibilityProfile(input.clientCompatibility)
    ) {
      throw new ModelDiscoveryError("invalid_response", "不支持的客户端兼容标识");
    }
    try {
      return await discoverRemoteModels({
        apiProtocol: protocol,
        baseUrl,
        apiKey,
        apiVersion: input.apiVersion !== undefined ? input.apiVersion : savedConnection.apiVersion,
        headers:
          input.headers !== undefined
            ? input.headers
            : connectionChanged
              ? undefined
              : savedConnection.headers,
        clientCompatibility:
          input.clientCompatibility !== undefined
            ? input.clientCompatibility
            : savedConnection.clientCompatibility,
        timeoutMs: input.timeoutMs,
        fetchImpl: input.fetchImpl,
      });
    } catch (err) {
      if (err instanceof ModelDiscoveryError) throw err;
      // Never surface raw exception text (it could include URLs/headers) for unexpected failures.
      throw new ModelDiscoveryError("invalid_response", "Model discovery failed unexpectedly.");
    }
  }

  /**
   * Generates an enhanced overall summary + plain-text handoff baton for a direct chat or group.
   * For groups, supports `room_only` (main group screen) or `group_with_members` (main group + selected members' direct chats).
   */
  async generateSummaryBaton(
    roomId: string,
    options?: GenerateSummaryOptions,
  ): Promise<EnhancedSummaryBaton> {
    const turnLlmConfig = await this.resolveTurnLlmConfig(roomId);
    return await this.summaryService.generate(
      this.kernel,
      roomId,
      turnLlmConfig,
      options,
      this.authManager.getPolicy(),
    );
  }

  private getAuxTaskDeps(): EngineAuxTaskDeps {
    return {
      resolveTurnLlmConfig: (roomId, override) => this.resolveTurnLlmConfig(roomId, override),
      getDefaultLlmConfig: () => this.llmConfig,
      recordTrace: (trace) => this.kernel.recordTrace(trace),
    };
  }

  /**
   * 输入框「优化」按钮的一次性提示词改写：用当前激活的 API 通道做一次非流式单轮调用。
   * 与正常回合共用同一套模型工厂（四协议映射、modelMetadata 上限覆盖、客户端请求头）。
   */
  async optimizePromptText(options: {
    rawInput: string;
    instruction?: string;
    instructionName?: string;
    modifiers?: string[];
    roomId?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<{ text: string; model: string; mode: EngineMode; truncated: boolean }> {
    return optimizePromptTextTask(this.getAuxTaskDeps(), options);
  }

  /**
   * Single-model read-only evaluation used by A/B Multi-Model Compare mode.
   * Never mutates room history, active model selection, or global provider config.
   */
  async runModelCompareSingle(options: {
    prompt: string;
    contextTranscript?: string;
    override?: { mode?: EngineMode; model?: string };
    roomId?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<{
    ok: boolean;
    mode: EngineMode;
    model: string;
    text: string;
    durationMs: number;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    truncated?: boolean;
    error?: string;
  }> {
    return runModelCompareSingleTask(this.getAuxTaskDeps(), options);
  }

  /**
   * 回复后「推荐下一步」：调用当前激活的 API 通道模型，基于本轮提问 + 回复摘要 + 改动文件生成 3 条可一键发送的下一步指令。
   * 前端先渲染零延迟的模板推荐（已按本轮文件名具体化），本接口返回后再替换为智能推荐；失败时前端静默保留模板。
   */
  async suggestNextSteps(options: {
    summary: string;
    userPrompt?: string;
    files?: string[];
    isEn?: boolean;
    roomId?: string;
    modelOverride?: { mode?: EngineMode; model?: string };
    signal?: AbortSignal;
    timeoutMs?: number;
  }) {
    return suggestNextStepsTask(this.getAuxTaskDeps(), options);
  }

  /**
   * When a segment rollover has just triggered and `autoRolloverBaton` is enabled:
   * 1. Synchronously pins a deterministic zero-latency Structured Baton (< 5ms) so the turn returns
   *    immediately with zero blocking and next-turn context already has all hard path/constraint anchors.
   * 2. Optionally launches background non-blocking LLM refinement (for non-demo modes) that upgrades
   *    the pinned baton in place if it finishes before the next cold-start turn.
   */
  async attachRolloverBatonIfEnabled(
    roomId: string,
    rollover: RolloverEvent,
    signal?: AbortSignal,
    options?: { awaitLlm?: boolean },
  ): Promise<RolloverEvent> {
    if (
      !rollover.triggered ||
      !rollover.fromSegmentId ||
      !rollover.toSegmentId ||
      !this.kernel.getContextConfig().autoRolloverBaton
    ) {
      return rollover;
    }

    const fromSegId = rollover.fromSegmentId;
    const toSegId = rollover.toSegmentId;

    // 1. Instant zero-latency deterministic Structured Baton (never blocks postTurn!)
    const structuredBaton = this.summaryService.buildStructuredRolloverBaton(
      this.kernel,
      roomId,
      fromSegId,
    );
    if (structuredBaton) {
      this.kernel.setSegmentCarryoverBaton(roomId, toSegId, structuredBaton, "local");
    }

    // 2. Optional async LLM polish (detached by default so postTurnMs stays < 20ms)
    const llmConfigSnapshot = await this.resolveTurnLlmConfig(roomId);
    if (llmConfigSnapshot.mode !== "demo" && !signal?.aborted) {
      const refineTask = this.summaryService
        .generateRolloverBaton(
          this.kernel,
          roomId,
          fromSegId,
          llmConfigSnapshot,
          { signal },
          this.authManager.getPolicy(),
        )
        .then((res) => {
          if (res?.baton && res.generatedBy === "llm") {
            const latestRoom = this.kernel.getRoom(roomId);
            const targetSeg = latestRoom?.segments.find((s) => s.segmentId === toSegId);
            // Only upgrade if the target segment hasn't already started consuming its prefix
            if (targetSeg && targetSeg.messageCount === 0 && !targetSeg.cliSessionId) {
              this.kernel.setSegmentCarryoverBaton(roomId, toSegId, res.baton, "llm");
            }
          }
          return res;
        })
        .catch(() => null);

      if (options?.awaitLlm) {
        const res = await refineTask;
        if (res?.baton) {
          return {
            ...rollover,
            carryoverBaton: res.baton,
            carryoverBatonSource: res.generatedBy,
          };
        }
      } else {
        void refineTask;
      }
    }

    if (structuredBaton) {
      return {
        ...rollover,
        carryoverBaton: structuredBaton,
        carryoverBatonSource: "local",
      };
    }
    return rollover;
  }

  getActiveModelInfo(): { model: string; provider: EngineMode } {
    return this.resolveModelInfoFromConfig(this.llmConfig);
  }

  /**
   * Synchronously resolves the target room's effective model & provider (honoring room-level
   * `preferredLlm` overrides) so concurrent multi-room snapshots attribute runs accurately.
   */
  getRoomActiveModelInfo(roomId?: string | null): { model: string; provider: EngineMode } {
    if (!roomId) return this.getActiveModelInfo();
    const room = this.kernel.getRoom(roomId);
    const roomPref = room?.preferredLlm;
    if (roomPref?.mode) {
      const prefMode = roomPref.mode as EngineMode;
      const slot = this.moduleConfigs[prefMode];
      if (slot?.enabled || prefMode === this.llmConfig.mode) {
        const model =
          roomPref.model?.trim() ||
          slot?.defaultModel?.trim() ||
          this.getDefaultModelForMode(prefMode);
        if (model) {
          return { model, provider: prefMode };
        }
      }
    }
    return this.getActiveModelInfo();
  }

  private resolveModelInfoFromConfig(cfg: LlmRuntimeConfig): { model: string; provider: EngineMode } {
    if (isExternalCliMode(cfg.mode)) {
      return {
        model: cfg.model || cfg.mode,
        provider: cfg.mode,
      };
    }
    if (isLiveModelApiConfig(cfg)) {
      return {
        model: cfg.model || cfg.mode,
        provider: cfg.mode,
      };
    }
    return {
      model: "demo",
      provider: "demo",
    };
  }

  /**
   * Immediately aborts any in-flight generation (single chat turn or parallel group review)
   * running in the given room.
   * When `options.keepUserMessage` is true (or reason is `user_append_steer`), the aborted
   * turn keeps its persisted user message intact so the following mid-flight append turn
   * seamlessly merges both requirements without amnesia.
   */
  abortRoomTurn(
    roomId: string,
    reason?: string,
    options?: { keepUserMessage?: boolean },
  ): boolean {
    const delegatedDirectId = this.delegatedDirectRoomByGroupRoom.get(roomId);
    const controller = this.activeControllers.get(roomId);
    if (!controller) {
      // Never leave a stale abortOptions entry behind if the turn already finished naturally
      this.abortOptionsByRoom.delete(roomId);
      if (delegatedDirectId) this.abortOptionsByRoom.delete(delegatedDirectId);
      return false;
    }
    if (options?.keepUserMessage || reason === "user_append_steer") {
      const abortOpts = {
        reason: reason || "user_append_steer",
        keepUserMessage: true,
      };
      this.abortOptionsByRoom.set(roomId, abortOpts);
      if (delegatedDirectId) {
        this.abortOptionsByRoom.set(delegatedDirectId, abortOpts);
      }
    } else {
      this.abortOptionsByRoom.delete(roomId);
      if (delegatedDirectId) this.abortOptionsByRoom.delete(delegatedDirectId);
    }
    controller.abort(reason ? new Error(reason) : undefined);
    return true;
  }

  /**
   * Checks whether a room is still visible, non-deleted, and not cleared/rotated after `turnStartedAt`.
   * Used both for whitelist reconciliation and to block late post-turn ghost writes.
   */
  isRoomStillEligibleForTurn(
    roomId: string,
    turnStartedAt: number,
    expectedSegmentId?: string,
  ): boolean {
    const room = this.kernel.getRoom(roomId);
    if (!room || room.archived) return false;
    if (expectedSegmentId && room.activeSegmentId !== expectedSegmentId) {
      return false;
    }
    if (
      typeof room.clearedTs === "number" &&
      Number.isFinite(room.clearedTs) &&
      room.clearedTs > turnStartedAt
    ) {
      return false;
    }
    return true;
  }

  /**
   * Builds the authoritative visible active-room whitelist directly from SopKernel.
   * Only non-deleted, non-archived rooms are allowed to hold background turns or child processes.
   */
  getVisibleRoomWhitelist(): Map<string, WhitelistRoomEntry> {
    const whitelist = new Map<string, WhitelistRoomEntry>();
    for (const room of this.kernel.listRooms()) {
      if (room.archived) continue;
      whitelist.set(room.id, { clearedTs: room.clearedTs });
    }
    return whitelist;
  }

  /**
   * Hard-terminates every background resource owned by `roomId`:
   * 1. Aborts the active turn controller (sending cancel signal to ACP / PI / CLI)
   * 2. Cancels any pending interactive approvals for the room
   * 3. Terminates all registered process-guard executions & kills the room's isolated ACP/CLI process group(s)
   */
  terminateRoomExecution(
    roomId: string,
    reason = "room_terminated",
    options?: { force?: boolean; clearSessionGrants?: boolean },
  ): {
    roomId: string;
    reason: string;
    abortedController: boolean;
    cancelledApprovals: number;
    disposedDaemons: number;
    terminatedExecutions: number;
    killedPids: number[];
  } {
    const force = options?.force !== false;
    const delegatedDirectId = this.delegatedDirectRoomByGroupRoom.get(roomId);
    const abortedController = this.abortRoomTurn(roomId, reason);
    let cancelledApprovals = this.authManager.cancelPendingForRoom(roomId, {
      clearSessionGrants: options?.clearSessionGrants,
    });
    if (delegatedDirectId) {
      cancelledApprovals += this.authManager.cancelPendingForRoom(delegatedDirectId, {
        clearSessionGrants: options?.clearSessionGrants,
      });
    }
    const guardRes = processGuard.terminateRoom(roomId, reason, { force });
    const disposedDaemons = disposeAgyAcpDaemonForRoom(roomId, force);
    return {
      roomId,
      reason,
      abortedController,
      cancelledApprovals,
      disposedDaemons,
      terminatedExecutions: guardRes.terminatedCount,
      killedPids: guardRes.killedPids,
    };
  }

  /**
   * Reconciles all active controllers, pending approvals, and tracked child process groups
   * against the current visible-room whitelist. Anything not visible is immediately killed.
   */
  reconcileActiveRoomsWithWhitelist(reason = "whitelist_reconcile"): ReconcileWhitelistResult & {
    abortedControllers: string[];
    cancelledApprovals: number;
  } {
    const whitelist = this.getVisibleRoomWhitelist();
    const abortedControllers: string[] = [];

    for (const [roomId, controller] of Array.from(this.activeControllers.entries())) {
      if (!whitelist.has(roomId)) {
        if (!controller.signal.aborted) {
          controller.abort(new Error(`${reason}:room_not_in_whitelist`));
          abortedControllers.push(roomId);
        }
      }
    }

    let cancelledApprovals = 0;
    const pending = this.authManager.listPending();
    const pendingRooms = new Set(pending.map((p) => p.roomId).filter((id): id is string => Boolean(id)));
    for (const roomId of pendingRooms) {
      if (!whitelist.has(roomId)) {
        cancelledApprovals += this.authManager.cancelPendingForRoom(roomId, {
          clearSessionGrants: true,
        });
      }
    }

    const guardRes = processGuard.reconcileWhitelist(whitelist, reason);
    for (const reapedRoomId of guardRes.reapedRoomIds) {
      disposeAgyAcpDaemonForRoom(reapedRoomId, true);
    }

    return {
      ...guardRes,
      abortedControllers,
      cancelledApprovals,
    };
  }

  /**
   * Terminates every Tedcub-owned active turn and child process group (used on server shutdown).
   */
  terminateAllExecutions(reason = "server_shutdown", force = true): {
    abortedControllers: number;
    terminatedExecutions: number;
    killedPids: number[];
  } {
    let abortedControllers = 0;
    for (const [, controller] of Array.from(this.activeControllers.entries())) {
      if (!controller.signal.aborted) {
        controller.abort(new Error(reason));
        abortedControllers += 1;
      }
    }
    for (const p of this.authManager.listPending()) {
      if (p.roomId) {
        this.authManager.cancelPendingForRoom(p.roomId);
      }
    }
    const guardRes = processGuard.terminateAll(reason, force);
    disposeAgyAcpDaemons(force);
    return {
      abortedControllers,
      terminatedExecutions: guardRes.terminatedCount,
      killedPids: guardRes.killedPids,
    };
  }

  /** Number of in-flight engine turns across every entry point (SSE stream, plain POST, scheduler, squad). */
  getActiveTurnCount(): number {
    let n = 0;
    for (const c of this.activeControllers.values()) {
      if (!c.signal.aborted) n += 1;
    }
    return n;
  }

  private createLinkedTurnController(
    key: string,
    externalSignal?: AbortSignal,
  ): { controller: AbortController; release: () => void } {
    const prev = this.activeControllers.get(key);
    if (prev && !prev.signal.aborted) {
      prev.abort(new Error("superseded_by_new_turn"));
    }
    const controller = new AbortController();
    this.activeControllers.set(key, controller);

    const guardReg = processGuard.register({
      roomId: key,
      kind: "pi-turn",
      detail: `turn:${key}`,
      terminate: (reason) => {
        if (!controller.signal.aborted) {
          controller.abort(new Error(reason));
        }
      },
    });

    const onExternalAbort = () => {
      if (!controller.signal.aborted) {
        controller.abort((externalSignal as { reason?: unknown } | undefined)?.reason);
      }
    };
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort((externalSignal as { reason?: unknown } | undefined)?.reason);
      } else {
        externalSignal.addEventListener("abort", onExternalAbort, { once: true });
      }
    }

    const release = () => {
      guardReg.unregister();
      if (externalSignal) {
        externalSignal.removeEventListener("abort", onExternalAbort);
      }
      if (this.activeControllers.get(key) === controller) {
        this.activeControllers.delete(key);
      }
    };
    return { controller, release };
  }

  /**
   * Draft-mode first message entry: creates a fresh 1-on-1 Persona chat right when the user
   * sends their first message, immediately notifies the UI via `room_created`, and streams the reply.
   */
  async sendDraftMessage(
    userText: string,
    onEvent?: (event: StreamTurnEvent) => void,
    options?: {
      attachments?: ChatAttachment[];
      signal?: AbortSignal;
      locale?: AppLocale;
      disabledContextPlugins?: string[];
      skipPersistUserMessage?: boolean;
      steerContinuation?: boolean;
      llmOverride?: { mode?: EngineMode; model?: string };
      initialAuthPreset?: PermissionProfilePreset;
    },
  ): Promise<SendMessageResult> {
    const uiLocale = options?.locale ?? resolveTurnLocale(userText);
    const isZhUi = uiLocale === "zh-CN";
    const effectiveSeed =
      userText.trim() ||
      (options?.attachments?.[0]
        ? isZhUi
          ? `查看附件：${options.attachments[0].name}`
          : `Inspect attachment: ${options.attachments[0].name}`
        : isZhUi
          ? "新对话"
          : "New chat");
    if (options?.signal?.aborted) {
      const nowIso = new Date().toISOString();
      const activeInfo = this.getActiveModelInfo();
      const emptyUser: ChatMessage = {
        id: `aborted_draft_user_${Date.now()}`,
        segmentId: "seg_001",
        role: "user",
        content: effectiveSeed,
        attachments: options?.attachments,
        createdAt: nowIso,
        estimatedTokens: 0,
        meta: { kind: "normal", model: activeInfo.model, provider: activeInfo.provider },
      };
      const emptyAssistant: ChatMessage = {
        id: `aborted_draft_asst_${Date.now()}`,
        segmentId: "seg_001",
        role: "assistant",
        content: "",
        createdAt: nowIso,
        estimatedTokens: 0,
        meta: { kind: "normal", aborted: true },
      };
      onEvent?.({
        type: "aborted",
        roomId: "",
        partialSaved: false,
        restoredUserText: userText,
        restoredAttachments: options?.attachments,
      });
      return {
        userMessage: emptyUser,
        assistantMessage: emptyAssistant,
        rollover: { triggered: false },
        room: {
          id: "",
          name: "",
          kind: "direct",
          icon: "💬",
          description: "",
          personas: [],
          activePersonaId: "",
          activeSegmentId: "seg_001",
          segments: [],
          runState: {
            activeSopName: "",
            goal: "",
            status: "idle",
            currentStep: "Ready",
            steps: [],
            lastDecision: "",
            updatedAt: nowIso,
          },
          assets: [],
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        toolAudit: [],
        steps: [],
        engineMode: activeInfo.provider,
        aborted: true,
        trace: {
          traceId: `tr_${crypto.randomBytes(4).toString("hex")}`,
          timestamp: nowIso,
          roomId: "",
          roomName: "",
          segmentId: "seg_001",
          personaName: "",
          engineMode: activeInfo.provider,
          model: activeInfo.model,
          status: "ok",
          userPreview: effectiveSeed.slice(0, 80),
          timings: { preTurnMs: 0, ttftMs: null, llmTotalMs: 0, postTurnMs: 0, totalMs: 0 },
          contextStats: {
            systemPromptChars: 0,
            windowMessagesCount: 0,
            inputTokens: 0,
            outputTokens: 0,
          },
          toolEvents: [],
          rolloverTriggered: false,
          bottleneckHint: "草稿态建房前已取消发送",
        },
      };
    }
    const globalPreset = this.authManager.getPolicy().preset;
    const presetRank: Record<"readonly" | "workspace" | "full-auto", number> = {
      readonly: 0,
      workspace: 1,
      "full-auto": 2,
    };
    const requestedPreset = options?.initialAuthPreset;
    const initialPreset =
      requestedPreset && presetRank[requestedPreset] <= presetRank[globalPreset]
        ? requestedPreset
        : globalPreset;
    const { room: createdRoom } = this.kernel.createDirectRoomFromPrompt(
      effectiveSeed,
      options?.locale,
      {
        authState: {
          preset: initialPreset,
          autoBindFocusDir: true,
          updatedAt: new Date().toISOString(),
        },
      },
    );
    const activeInfo = this.getActiveModelInfo();
    const room =
      activeInfo.provider !== "demo"
        ? this.kernel.updateRoom(createdRoom.id, {
            preferredLlm: {
              mode: activeInfo.provider,
              model: activeInfo.model,
              ...(this.llmConfig.reasoningEffort
                ? { reasoningEffort: this.llmConfig.reasoningEffort }
                : {}),
              ...(supportsFastMode(activeInfo.provider) && typeof this.llmConfig.fastMode === "boolean"
                ? { fastMode: this.llmConfig.fastMode }
                : {}),
            },
          })
        : createdRoom;
    onEvent?.({ type: "room_created", room });
    return await this.sendMessage(room.id, effectiveSeed, onEvent, {
      attachments: options?.attachments,
      signal: options?.signal,
      locale: options?.locale,
      disabledContextPlugins: options?.disabledContextPlugins,
    });
  }

  /**
   * `@名字` typed by the human == "you may read that room" (stored as `room_read:<id>` on the room's authState).
   * Read-only: never grants wake/dispatch rights. Skipped for managers (already read-all) and for members of the current group.
   */
  private readonly pendingMentionGrants = new Map<string, () => void>();

  private flushMentionGrant(roomId: string): void {
    const fn = this.pendingMentionGrants.get(roomId);
    if (!fn) return;
    this.pendingMentionGrants.delete(roomId);
    fn();
  }

  private grantMentionReadAccess(
    roomId: string,
    room: VirtualRoom,
    parentGroup: VirtualRoom | null,
    contributions: Array<{ pluginId: string; meta?: Record<string, unknown> }>,
  ): void {
    try {
      if (tierOfRoom(room) === "sudo") return;
      const mentions = contributions.find((c) => c.pluginId === "persona-mention-summary")?.meta
        ?.mentionedPersonas as Array<{ personaId: string; roomId: string; kind: string }> | undefined;
      if (!mentions || mentions.length === 0) return;
      const group = room.kind === "group" ? room : parentGroup;
      const holderId = grantHolderRoomId(this.kernel, roomId);
      for (const m of mentions) {
        if (!m.roomId || m.roomId === roomId || m.roomId === holderId) continue;
        if (m.kind === "direct" && group?.personas.some((p) => p.id === m.personaId)) continue;
        grantRoomRead(this.kernel, holderId, m.roomId);
      }
    } catch (err) {
      console.warn("[Engine] grantMentionReadAccess failed:", (err as Error).message);
    }
  }

  async sendMessage(
    roomId: string,
    userText: string,
    onEvent?: (event: StreamTurnEvent) => void,
    options?: {
      personaId?: string;
      groupContextId?: string;
      attachments?: ChatAttachment[];
      autoHostIfUnspecified?: boolean;
      signal?: AbortSignal;
      locale?: AppLocale;
      disabledContextPlugins?: string[];
      skipPersistUserMessage?: boolean;
      steerContinuation?: boolean;
      steerMode?: "steer_and_continue" | "pause_and_answer";
      llmOverride?: { mode?: EngineMode; model?: string };
      initialAuthPreset?: PermissionProfilePreset;
      preserveRestoreOnAbort?: boolean;
      /** Set ONLY by the human chat routes. Gates `@`-mention read authorisation (never schedule / dispatch / pipeline turns). */
      origin?: "user";
      /** True when invoked by SchedulerRunner for a scheduled task or self-check wakeup. */
      isScheduledTurn?: boolean;
      /** Structured metadata carried across bounded auto-recovery timer hops. */
      recoveryMeta?: ScheduledTaskSelfCheckMeta;
      /** Structured metadata carried across autonomous goal-continuation timer hops. */
      goalContinuationMeta?: ScheduledTaskSelfCheckMeta;
      /** Extra meta persisted on the user message (e.g. dispatch badge: source/fromRoomId/fromPersonaName/reason). */
      userMessageMeta?: Record<string, unknown>;
    },
  ): Promise<SendMessageResult> {
    const t0 = Date.now();
    const uiLocale: AppLocale = options?.locale ?? resolveTurnLocale(userText);
    const isZhUi = uiLocale === "zh-CN";
    const traceId = `tr_${crypto.randomBytes(4).toString("hex")}`;
    // Clear any stale abort option before binding the new turn controller
    this.abortOptionsByRoom.delete(roomId);
    // If a human (or non-scheduled caller) takes over this room while an auto-recovery or
    // goal-continuation timer is pending, cancel those stale timers so they never fire late on top of new work.
    if (!options?.isScheduledTurn && !options?.recoveryMeta && !options?.goalContinuationMeta) {
      try {
        const pendingTimers = this.kernel
          .listScheduledTasks({ roomId, status: "active" })
          .filter(
            (t) =>
              t.purpose === "self_check" &&
              (Boolean(t.selfCheckMeta?.recoveryKind) || t.selfCheckMeta?.goalContinuation === true),
          );
        for (const stale of pendingTimers) {
          this.kernel.deleteScheduledTask(stale.id);
        }
      } catch {
        // non-fatal
      }
    }
    if (options?.origin === "user" && userText.trim()) {
      try {
        this.runtimeHost?.evolution?.onUserMessage?.({ roomId, text: userText });
      } catch {
        // non-fatal telemetry
      }
    }
    const { controller: turnController, release: releaseTurn } = this.createLinkedTurnController(
      roomId,
      options?.signal,
    );
    const turnSignal = turnController.signal;

    try {
      const preRoom = this.kernel.getRoom(roomId);
      // Modular `/goal` slash plugin hook: handles deterministic control commands with 0 LLM tokens,
      // and creates/resumes SQLite goal state before running the turn so the 4-line contract plugin injects cleanly.
      // Keep `userText` intact in SQLite/UI; strip `/goal` + Tedcub flags only from `modelUserText`
      // so external CLIs (e.g. `agy`) do not activate a competing built-in `/goal` Stop Hook.
      let modelUserText = userText;
      const goalCmd =
        !options?.isScheduledTurn &&
        !options?.groupContextId &&
        !options?.disabledContextPlugins?.includes("goal-contract")
          ? parseGoalSlashCommand(userText)
          : null;
      if (goalCmd && preRoom) {
        const isZhGoal = uiLocale === "zh-CN";
        const replyGoalImmediate = (replyText: string, freshRoom: VirtualRoom): SendMessageResult => {
          const userMsg = options?.skipPersistUserMessage
            ? {
                id: `u_${Date.now()}`,
                segmentId: freshRoom.activeSegmentId || "seg_001",
                role: "user" as const,
                content: userText,
                createdAt: new Date().toISOString(),
                estimatedTokens: 0,
                meta: { kind: "normal" as const },
              }
            : this.kernel.recordRoomMessage(roomId, {
                role: "user",
                content: userText,
                meta: { kind: "normal", ...(options?.userMessageMeta || {}) },
              }).message;
          const recorded = this.kernel.recordRoomMessage(roomId, {
            role: "assistant",
            content: replyText,
            personaId: options?.personaId || freshRoom.activePersonaId,
            meta: { kind: "normal" },
          });
          const trace: TurnTrace = {
            traceId,
            timestamp: new Date().toISOString(),
            roomId,
            roomName: recorded.room.name,
            segmentId: recorded.room.activeSegmentId,
            personaName: recorded.message.personaName || "",
            engineMode: "demo",
            model: "goal-plugin",
            userPreview: userText.slice(0, 80),
            status: "ok",
            timings: { preTurnMs: 0, ttftMs: 0, llmTotalMs: 0, postTurnMs: 0, totalMs: Date.now() - t0 },
            contextStats: { systemPromptChars: 0, windowMessagesCount: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 },
            toolEvents: [],
            rolloverTriggered: false,
            bottleneckHint: "goal-plugin 0-token",
          };
          const result: SendMessageResult = {
            userMessage: userMsg,
            assistantMessage: recorded.message,
            rollover: { triggered: false },
            room: recorded.room,
            toolAudit: [],
            steps: [],
            engineMode: "demo",
            trace,
          };
          onEvent?.({ type: "delta", text: replyText });
          onEvent?.({ type: "done", result });
          return result;
        };

        if (goalCmd.kind === "status") {
          const g = this.kernel.getActiveRoomGoal(roomId) || this.kernel.listRoomGoals(roomId, 1)[0] || null;
          return replyGoalImmediate(formatGoalSummary(g, isZhGoal), preRoom);
        }
        if (goalCmd.kind === "events") {
          const g = this.kernel.getActiveRoomGoal(roomId) || this.kernel.listRoomGoals(roomId, 1)[0] || null;
          const evs = g ? this.kernel.listGoalEvents(g.id, 40) : [];
          return replyGoalImmediate(formatGoalEventsAudit(evs, isZhGoal), preRoom);
        }
        if (goalCmd.kind === "pause") {
          const active = this.kernel.getActiveRoomGoal(roomId);
          if (!active) {
            return replyGoalImmediate(isZhGoal ? "当前会话没有进行中的 `/goal`。" : "No active `/goal` to pause.", preRoom);
          }
          const tr = this.kernel.transitionRoomGoal({
            goalId: active.id,
            toState: "paused",
            actor: "user",
            reason: goalCmd.reason || "user_paused_cmd",
            pauseReason: goalCmd.reason || (isZhGoal ? "用户执行 /goal pause" : "Paused via /goal pause"),
          });
          for (const st of this.kernel.listScheduledTasks({ roomId, status: "active" })) {
            if (st.purpose === "self_check") this.kernel.deleteScheduledTask(st.id);
          }
          if (tr.ok && preRoom.goalState) {
            this.kernel.updateRoom(roomId, {
              goalState: normalizeRoomGoalState({
                ...preRoom.goalState,
                autoContinue: false,
                status: "paused",
                pauseReason: tr.goal?.pauseReason,
              }),
            });
          }
          return replyGoalImmediate(
            tr.ok && tr.goal ? formatGoalSummary(tr.goal, isZhGoal) : tr.error || "Pause failed",
            preRoom,
          );
        }
        if (goalCmd.kind === "stop") {
          const active = this.kernel.getActiveRoomGoal(roomId);
          if (!active) {
            return replyGoalImmediate(isZhGoal ? "当前会话没有进行中的 `/goal`。" : "No active `/goal` to stop.", preRoom);
          }
          const tr = this.kernel.transitionRoomGoal({
            goalId: active.id,
            toState: "stopped",
            actor: "user",
            reason: goalCmd.reason || "user_stopped_cmd",
          });
          for (const st of this.kernel.listScheduledTasks({ roomId, status: "active" })) {
            if (st.purpose === "self_check") this.kernel.deleteScheduledTask(st.id);
          }
          if (tr.ok && preRoom.goalState) {
            this.kernel.updateRoom(roomId, {
              goalState: normalizeRoomGoalState({
                ...preRoom.goalState,
                autoContinue: false,
                status: "stopped",
              }),
            });
          }
          return replyGoalImmediate(
            tr.ok && tr.goal ? formatGoalSummary(tr.goal, isZhGoal) : tr.error || "Stop failed",
            preRoom,
          );
        }
        if (goalCmd.kind === "start") {
          modelUserText = stripGoalSlashTokenForModel(userText, goalCmd, isZhGoal);
          const created = this.kernel.createRoomGoal({
            roomId,
            objective: goalCmd.objective,
            verifyCmd: goalCmd.verifyCmd,
            maxHops: goalCmd.maxHops,
            maxHours: goalCmd.maxHours,
            actor: "user",
            reason: "user_slash_goal",
          });
          this.kernel.updateRoom(roomId, {
            goalState: normalizeRoomGoalState({
              ...preRoom.goalState,
              autoContinue: true,
              status: "active",
              objective: created.objective,
              maxHops: Math.min(20, created.maxHops),
              hopsUsed: 0,
              stagnantHops: 0,
            }),
          });
          onEvent?.({
            type: "step_upsert",
            step: {
              id: `goal_started_${created.id}`,
              kind: "sop",
              title: isZhGoal ? `已开启长任务目标 · ${created.id}` : `Goal started · ${created.id}`,
              detail: created.objective.slice(0, 80),
              state: "done",
            },
          });
        } else if (goalCmd.kind === "resume") {
          const active = this.kernel.getActiveRoomGoal(roomId);
          if (!active) {
            return replyGoalImmediate(isZhGoal ? "当前会话没有可恢复的 `/goal`。" : "No paused `/goal` to resume.", preRoom);
          }
          modelUserText = stripGoalSlashTokenForModel(userText, goalCmd, isZhGoal);
          if (active.state === "paused" || active.state === "paused_approval") {
            this.kernel.transitionRoomGoal({
              goalId: active.id,
              toState: "active",
              actor: "user",
              reason: "user_resumed_cmd",
              consecutiveErrors: 0,
            });
            this.kernel.updateRoom(roomId, {
              goalState: normalizeRoomGoalState({
                ...preRoom.goalState,
                autoContinue: true,
                status: "active",
                objective: active.objective,
              }),
            });
          }
        }
      } else if (preRoom && options?.origin === "user" && !options?.isScheduledTurn) {
        const existingGoal = this.kernel.getActiveRoomGoal(roomId);
        if (
          existingGoal &&
          (existingGoal.state === "paused_approval" || existingGoal.state === "paused") &&
          /^(?:继续|接着|继续执行|恢复|continue|resume|yes|confirm|是)\b/i.test(userText.trim())
        ) {
          this.kernel.transitionRoomGoal({
            goalId: existingGoal.id,
            toState: "active",
            actor: "user",
            reason: "user_resumed_reply",
            consecutiveErrors: 0,
          });
        } else if (
          existingGoal &&
          existingGoal.state === "paused_approval" &&
          /(?:停止目标|stop goal)/i.test(userText.trim())
        ) {
          this.kernel.transitionRoomGoal({
            goalId: existingGoal.id,
            toState: "stopped",
            actor: "user",
            reason: "user_stopped_from_approval_card",
          });
        }
      }
      if (preRoom && preRoom.kind === "group" && !options?.groupContextId) {
        const delegatedTarget = this.resolveGroupDelegatedMemberTarget(preRoom, userText, options);
        if (delegatedTarget) {
          return await this.sendGroupMemberTurnViaDirectRoom({
            groupRoom: preRoom,
            targetPersona: delegatedTarget,
            userText,
            turnSignal,
            onEvent,
            options,
          });
        }
      }

      const stepsMap = new Map<string, ExecutionStep>();
      const emitStep = (step: ExecutionStep) => {
        stepsMap.set(step.id, step);
        onEvent?.({ type: "step_upsert", step });
      };
      let latestPlan: TaskPlanStep[] = [];
      let latestPlanSig = "";
      const emitPlan = (steps: TaskPlanStep[]) => {
        if (!steps || steps.length === 0) return;
        const sig = planSignature(steps);
        if (sig === latestPlanSig) return;
        latestPlanSig = sig;
        latestPlan = steps.map((s) => ({ ...s }));
        onEvent?.({ type: "plan_update", steps: latestPlan });
      };
      let latestInteractivePrompt: InteractivePromptPayload | undefined;
      let latestInteractivePromptSig = "";
      const emitInteractivePrompt = (prompt: InteractivePromptPayload) => {
        if (!prompt || prompt.questions.length === 0) return;
        const sig = interactivePromptSignature(prompt);
        if (sig === latestInteractivePromptSig) return;
        latestInteractivePromptSig = sig;
        latestInteractivePrompt = prompt;
        onEvent?.({ type: "interactive_prompt", prompt });
      };

    // 1. Real per-turn upstream SOP.md kernel activation (`cmd_activate` + `cmd_smell`),
    //    with zero-subprocess Single-File Fast-Path for explicit single-file micro-Q&A.
    const hadHotContextBeforeTurn = Boolean(
      preRoom?.segments.find((s) => s.segmentId === preRoom.activeSegmentId)?.hotContextSnapshot !== undefined,
    );
    const fastPathCheck = options?.steerContinuation
      ? { hit: false as const, targetPath: undefined }
      : detectSingleFileFastPath(userText, {
          room: preRoom,
          hasAttachments: Boolean(options?.attachments && options.attachments.length > 0),
          groupContextId: options?.groupContextId,
        });
    if (options?.llmOverride?.mode) {
      this.channelHealth.resetCooldown(options.llmOverride.mode);
    }
    let turnLlmConfig = await this.resolveTurnLlmConfig(roomId, options?.llmOverride);
    let turnModelInfo = this.resolveModelInfoFromConfig(turnLlmConfig);

    let sopActivation: SopActivationSummary;
    let sopPromptBlock: string | undefined;

    if (preRoom?.sopMemoryMuted) {
      sopActivation = {
        engine: "upstream-core",
        mode: "fast_path",
        fastPathTarget: "sop-memory-muted",
        unitsCount: 0,
        fieldNotesCount: 0,
        inhibitedCount: 0,
        coolingCount: 0,
        inhibitedTargets: [],
        durationMs: 0,
      };
      sopPromptBlock = undefined;
    } else if (fastPathCheck.hit) {
      const cachedTrails = this.kernel.smellTrails();
      const inhibitedTargets = Array.from(
        new Set(
          cachedTrails
            .filter((t) => t.sign === "x")
            .map((t) => t.target),
        ),
      );
      sopActivation = {
        engine: "upstream-core",
        mode: "fast_path",
        fastPathTarget: fastPathCheck.targetPath,
        unitsCount: 0,
        fieldNotesCount: 0,
        inhibitedCount: inhibitedTargets.length,
        coolingCount: 0,
        inhibitedTargets,
        durationMs: 0,
      };
      sopPromptBlock = undefined;
    } else {
      emitStep({
        id: "sop_activate",
        kind: "sop",
        title: isZhUi ? "SOP 内核稀疏激活与避坑嗅探" : "SOP sparse activation & trail sniff",
        detail: isZhUi ? "调用上游 sop_md.core" : "Running upstream sop_md.core",
        state: "active",
      });
      const activated = await this.kernel.activateSopForQuery(userText, options?.locale, { roomId });
      sopActivation = activated.summary;
      sopPromptBlock = activated.promptBlock;
    }

    if (turnSignal.aborted || !this.isRoomStillEligibleForTurn(roomId, t0)) {
      const abortOpts = this.abortOptionsByRoom.get(roomId);
      this.abortOptionsByRoom.delete(roomId);
      const signalReason =
        turnSignal.reason instanceof Error
          ? turnSignal.reason.message
          : typeof turnSignal.reason === "string"
            ? turnSignal.reason
            : "";
      const keepUserOnEarlyAbort = Boolean(
        abortOpts?.keepUserMessage ||
          abortOpts?.reason === "user_append_steer" ||
          signalReason === "user_append_steer",
      );
      const stillEligible = this.isRoomStillEligibleForTurn(roomId, t0);
      let currentRoom = this.kernel.getRoom(roomId);
      let persistedEarlyUser: ChatMessage | null = null;
      if (stillEligible && keepUserOnEarlyAbort && !options?.skipPersistUserMessage) {
        // Ultra-fast mid-flight append arrived during SOP activation before preTurn:
        // still persist the user's message so Turn 2 never loses Turn 1's request!
        try {
          const preRes = this.kernel.preTurn(roomId, userText, {
            personaId: options?.personaId,
            groupContextId: options?.groupContextId,
            attachments: options?.attachments,
            autoHostIfUnspecified: options?.autoHostIfUnspecified,
            sopActivation,
            sopPromptBlock,
            locale: options?.locale,
            model: turnModelInfo.model,
            provider: turnModelInfo.provider,
            skipPersistUserMessage: false,
            fastPath: fastPathCheck.hit,
            fastPathTarget: fastPathCheck.targetPath,
            userMessageMeta: options?.userMessageMeta,
          });
          persistedEarlyUser = preRes.userMessage;
          currentRoom = preRes.context.room;
          this.steerCheckpointsByRoom.set(roomId, {
            timestamp: Date.now(),
            originalGoal: userText.slice(0, 600),
            summary: "",
          });
        } catch {
          // ignore if room became unavailable
        }
      } else if (!keepUserOnEarlyAbort) {
        this.steerCheckpointsByRoom.delete(roomId);
      }
      onEvent?.({
        type: "aborted",
        roomId,
        partialSaved: false,
        ...(stillEligible && !keepUserOnEarlyAbort && !options?.skipPersistUserMessage
          ? { restoredUserText: userText, restoredAttachments: options?.attachments }
          : {}),
        room: currentRoom || undefined,
      });
      const dummyNow = new Date().toISOString();
      const emptyMsg: ChatMessage = {
        id: `aborted_${Date.now()}`,
        segmentId: currentRoom?.activeSegmentId || "seg_001",
        role: "assistant",
        content: "",
        createdAt: dummyNow,
        estimatedTokens: 0,
        meta: { kind: "normal", aborted: true },
      };
      return {
        userMessage: persistedEarlyUser || { ...emptyMsg, role: "user", content: userText },
        assistantMessage: emptyMsg,
        rollover: { triggered: false },
        room: currentRoom!,
        toolAudit: [],
        steps: Array.from(stepsMap.values()),
        sopActivation,
        engineMode: turnModelInfo.provider,
        aborted: true,
        trace: {
          traceId,
          timestamp: dummyNow,
          roomId,
          roomName: currentRoom?.name || roomId,
          segmentId: currentRoom?.activeSegmentId || "seg_001",
          personaName: currentRoom?.personas[0]?.name || "助手",
          engineMode: turnModelInfo.provider,
          model: turnModelInfo.model,
          status: keepUserOnEarlyAbort ? "ok" : "error",
          userPreview: userText.slice(0, 80),
          timings: { preTurnMs: Date.now() - t0, ttftMs: null, llmTotalMs: 0, postTurnMs: 0, totalMs: Date.now() - t0 },
          contextStats: { systemPromptChars: 0, windowMessagesCount: 0, inputTokens: 0, outputTokens: 0 },
          toolEvents: [],
          sopActivation,
          rolloverTriggered: false,
          bottleneckHint: stillEligible
            ? keepUserOnEarlyAbort
              ? "运行中极速追加消息触发断点续传（已保留原用户消息）"
              : "用户在思考开始前已停止"
            : "聊天已删除/清空/隐藏，后台任务已中止并丢弃残留输出",
          error: keepUserOnEarlyAbort ? undefined : "用户已停止生成",
        },
      };
    }

    const sopStepView = buildSopActivationStepView(sopActivation, isZhUi);
    const sopDetail = sopStepView.detail;


    emitStep({
      id: "sop_activate",
      kind: "sop",
      title: sopStepView.title,
      detail: sopStepView.detail,
      outputPreview: sopStepView.outputPreview,
      state: "done",
      durationMs: sopActivation.durationMs,
    });

    // 2. L2 SOP Pre-Turn Hook (speaker resolution, persistence, working context assembly)
    const { userMessage, context, speakerChanged } = this.kernel.preTurn(roomId, userText, {
      personaId: options?.personaId,
      groupContextId: options?.groupContextId,
      attachments: options?.attachments,
      autoHostIfUnspecified: options?.autoHostIfUnspecified,
      sopActivation,
      sopPromptBlock,
      locale: options?.locale,
      model: turnModelInfo.model,
      provider: turnModelInfo.provider,
      skipPersistUserMessage: options?.skipPersistUserMessage,
      fastPath: fastPathCheck.hit,
      fastPathTarget: fastPathCheck.targetPath,
      userMessageMeta: options?.userMessageMeta,
    });
    const turnLocale: AppLocale = context.locale ?? uiLocale;
    const isZhTurn = turnLocale === "zh-CN";
    const builtinSkillsCatalogBlock = fastPathCheck.hit
      ? ""
      : buildBuiltinSkillsCatalogPrompt(turnLocale, options?.disabledContextPlugins);
    const resolveUpload = (storageName: string) => this.kernel.resolveUploadPath(storageName);
    const promptText = buildPromptTextWithAttachments(modelUserText, options?.attachments, resolveUpload);

    // 2.5 Pluggable Turn Context Plugins (skipped on single-file Fast-Path to eliminate extra cross-room tokens)
    const turnContextExtras = fastPathCheck.hit
      ? { contributions: [], combinedPromptBlock: "" }
      : this.contextPlugins.collect({
          kernel: this.kernel,
          summaryService: this.summaryService,
          roomId,
          room: context.room,
          parentGroup: context.parentGroup ?? null,
          activePersona: context.persona,
          userText,
          locale: turnLocale,
          disabledPluginIds: options?.disabledContextPlugins,
        });
    const handoffContrib = turnContextExtras.contributions.find(
      (c) => c.pluginId === "supervisor-handoff" && typeof c.meta?.handoffAt === "string",
    );
    const deliveredHandoffAt =
      typeof handoffContrib?.meta?.handoffAt === "string" ? handoffContrib.meta.handoffAt : null;

    if (options?.origin === "user") {
      // Grant immediately so tools called within THIS same turn can read the newly `@`-mentioned room,
      // and keep an idempotent re-flush in `finally` in case any in-turn room mutation touched authState.
      const mentionRoom = context.room;
      const mentionParent = context.parentGroup ?? null;
      const mentionContribs = turnContextExtras.contributions;
      this.grantMentionReadAccess(roomId, mentionRoom, mentionParent, mentionContribs);
      this.pendingMentionGrants.set(roomId, () =>
        this.grantMentionReadAccess(roomId, mentionRoom, mentionParent, mentionContribs),
      );
    }
    for (const contrib of turnContextExtras.contributions) {
      if (contrib.step) {
        emitStep({
          id: contrib.step.id,
          kind: "sop",
          title: contrib.step.title,
          detail: contrib.step.detail,
          outputPreview: contrib.step.outputPreview,
          state: "done",
        });
      }
    }
    let steerCueBlock = "";
    const recentSteerCheckpoint = this.steerCheckpointsByRoom.get(roomId);
    if (recentSteerCheckpoint) {
      this.steerCheckpointsByRoom.delete(roomId);
    }
    const activeSteerCheckpoint =
      recentSteerCheckpoint && Date.now() - recentSteerCheckpoint.timestamp < 180_000
        ? recentSteerCheckpoint
        : undefined;
    if (options?.steerContinuation) {
      steerCueBlock = buildSteerCueBlock({
        isZhTurn,
        steerMode: options?.steerMode as SteerMode | undefined,
        checkpoint: activeSteerCheckpoint,
      });
      emitStep({
        id: "steer_checkpoint_merge",
        kind: "sop",
        title: isZhTurn ? "断点续传 · 合并追加需求" : "Checkpoint continuation · merged append",
        detail: isZhTurn
          ? "已保留前序上下文，无缝合并中途追加的新要求"
          : "Preserved prior context and merged mid-flight follow-up",
        state: "done",
      });
    }
    const extraContextPromptBlock = [turnContextExtras.combinedPromptBlock, steerCueBlock]
      .filter(Boolean)
      .join("\n\n");

    // Context Usage ledger (chars per prompt block). Filled from the WorkingContext assembly
    // measurement; each runtime branch then adds the blocks it actually appends (project rules,
    // skills catalog, tool schemas, per-turn dynamic state, carryover/history).
    const pb = context.promptBlocks;
    const basePromptBlocks = {
      system: pb ? pb.systemCore : context.systemPrompt.length,
      rules: builtinSkillsCatalogBlock ? builtinSkillsCatalogBlock.length : 0,
      tools: 0,
      dynamic:
        (pb ? pb.hotContext : 0) +
        (context.dynamicTurnContext ? context.dynamicTurnContext.length : 0) +
        (extraContextPromptBlock ? extraContextPromptBlock.length : 0),
      carryover: pb ? pb.baton + pb.carryoverTail : 0,
      history: pb ? pb.activeHistory : 0,
    };
    let promptBlocksChars: {
      system: number;
      rules: number;
      tools: number;
      dynamic: number;
      carryover: number;
      history: number;
    } | null = null;

    const tPreEnd = Date.now();
    const preTurnMs = tPreEnd - t0;

    const latestSpeakerRoom = this.kernel.getRoom(roomId) || context.room;
    const latestSpeakerPersona =
      latestSpeakerRoom.personas.find((p) => p.id === context.persona.id) || context.persona;
    onEvent?.({ type: "speaker_resolved", persona: latestSpeakerPersona, room: latestSpeakerRoom });
    onEvent?.({ type: "status", text: `${sopDetail} (${preTurnMs}ms)` });

    // Real-time stream stripper for hidden `<persona_init>...</persona_init>` tag
    const streamEmitter = new TurnStreamDeltaEmitter({
      personaNeedsInit: Boolean(context.personaNeedsInit),
      emitDelta: (text) => onEvent?.({ type: "delta", text }),
    });
    let fallbackBannerMarkdown = "";
    const emitCleanDelta = (rawDelta: string) => streamEmitter.push(rawDelta);

    const toolLedger = new TurnToolLedger();
    const harvestedPaths = new Set<string>();
    const harvestedScratchScripts = new Set<string>();
    const fileMutations = new TurnFileMutationCollector();
    const recordPreImageMutation = (rec: FileMutationRecord | null | undefined) => fileMutations.record(rec);
    const collectTurnFileMutations = (cliSource?: FileMutationSource): FileMutationRecord[] =>
      fileMutations.collect({
        cliSource,
        rawToolCalls,
        createTouched: (abs, src, toolName) => this.kernel.createTouchedFileRecord(abs, src, toolName),
      });
    let rawToolCalls: RawAgyToolCallEvent[] | undefined;
    let llmStepCount: number | undefined;

    let ttftMs: number | null = null;
    const tLlmStart = Date.now();
    let inputTokens = 0;
    let outputTokens = 0;
    let cacheReadTokens = 0;
    let cacheWriteTokens = 0;
    let watermarkInputTokens = 0;
    let watermarkCacheReadTokens = 0;
    let watermarkCacheWriteTokens = 0;
    let watermarkOutputTokens = 0;
    let hasWatermarkStep = false;
    let usageSource: "provider" | "estimated" | undefined;
    let runError: string | undefined;
    let outputTruncated = false;
    let turnTimedOut = false;
    let turnTimeoutReason: "idle" | "tool_idle" | "max_wall_clock" | "loop_detected" | "context_rollover" | undefined;
    let turnPermissionDenied = false;
    let turnPermissionTimedOut = false;
    let turnPermissionTimeoutReason: string | undefined;
    let turnCliAccountBlocked = false;
    let turnResourceDeferred = false;
    let turnResourceDeferredKind: "heavy" | "scan" | undefined;
    let turnAbortedMidTask = false;
    let assistantText = "";
    let streamedRawText = "";
    let wasAborted = false;
    const triedFallbackModes = new Set<EngineMode>();
    const failedRouteLabels: string[] = [];
    // Usage burned by earlier attempts that were discarded when the turn retried/fell back to
    // another route. Kept in a separate ledger and echoed into the final trace so failed-attempt
    // spend is never silently lost, while final totals still describe only the final attempt.
    // P6-C：丢弃用量台账搬到 ./turn-usage-ledger.ts，这里保持原有闭包名，调用点零改动。
    const discardedUsageLedger = new DiscardedUsageLedger();
    // Fold a failed/sub-attempt's usage into the discarded ledger before its result is thrown
    // away (outer retry/fallback, stale-session CLI restart, failed resume -> fresh retry).
    const recordDiscardedUsage = (usage: {
      inputTokens?: number;
      outputTokens?: number;
      cacheReadTokens?: number;
      cacheWriteTokens?: number;
    }): void => {
      discardedUsageLedger.record(usage);
    };
    const buildUsageTraceFields = () => ({
      ...discardedUsageLedger.buildTraceFields(cacheWriteTokens),
      ...(usageSource ? { usageSource } : {}),
    });
    const MAX_FALLBACK_SWITCHES = 4;
    const MAX_TOTAL_TURN_LOOPS = 10;
    const initialRequestedMode = turnLlmConfig.mode;
    const initialRequestedModel = turnLlmConfig.model;
    let sameChannelRetryCount = 0;
    let fallbackSwitchesUsed = 0;
    let autoFallbackSwitch: {
      fromMode: EngineMode;
      fromModel: string;
      toMode: EngineMode;
      toModel: string;
      temporary: boolean;
    } | null = null;
    let ollamaModelPruned = false;

    // Probe-Driven Half-Open recovery:
    // If the user's primary channel is in protective cooling after a confirmed outage,
    // do NOT passively wait out the full timer. Once the half-open probe interval has
    // elapsed, run 1 lightweight zero-token connectivity probe first; if reachable again,
    // recover immediately on the user's selected model!
    if (
      !options?.llmOverride?.mode &&
      turnLlmConfig.mode !== "demo" &&
      this.channelHealth.isCooling(turnLlmConfig.mode)
    ) {
      const coolingMode = turnLlmConfig.mode;
      const coolingModel = turnLlmConfig.model;
      const coolingLabel = this.getProviderDisplayLabel(coolingMode, isZhTurn);
      let recoveredEarly = false;

      if (this.channelHealth.shouldProbeCoolingRecovery(coolingMode)) {
        emitStep({
          id: "channel_half_open_probe",
          kind: "thinking",
          title: isZhUi
            ? `自动探活原通道 · ${coolingLabel}`
            : `Half-open probe · ${coolingLabel}`,
          detail: isZhUi
            ? "正在检测原通道是否已恢复通畅（0 Token 连通性探活）"
            : "Testing whether primary channel recovered (zero-token probe)",
          state: "active",
        });
        const halfOpenProbe = await this.channelHealth.probeChannel(
          this.buildChannelProbeTarget(coolingMode, {
            baseUrl: turnLlmConfig.baseUrl,
            apiKey: turnLlmConfig.apiKey,
            apiProtocol: turnLlmConfig.apiProtocol,
            apiVersion: turnLlmConfig.apiVersion,
            clientCompatibility: turnLlmConfig.clientCompatibility,
            headers: turnLlmConfig.headers,
            signal: turnSignal,
          }),
        );
        if (halfOpenProbe.ok) {
          recoveredEarly = true;
          emitStep({
            id: "channel_half_open_probe",
            kind: "thinking",
            title: isZhUi
              ? `原通道已恢复通畅 · ${coolingLabel}`
              : `Primary channel recovered · ${coolingLabel}`,
            detail: halfOpenProbe.detail || `${halfOpenProbe.latencyMs}ms`,
            state: "done",
            durationMs: halfOpenProbe.latencyMs,
          });
          onEvent?.({
            type: "status",
            text: isZhUi
              ? `${coolingLabel} 探活已恢复通畅（${halfOpenProbe.latencyMs}ms），直接切回原模型…`
              : `${coolingLabel} probe recovered (${halfOpenProbe.latencyMs}ms), resuming primary model…`,
          });
        } else {
          emitStep({
            id: "channel_half_open_probe",
            kind: "thinking",
            title: isZhUi
              ? `原通道仍未恢复 · ${coolingLabel}`
              : `Primary still unreachable · ${coolingLabel}`,
            detail: halfOpenProbe.error || (isZhUi ? "连通性探活未通过" : "Connectivity probe failed"),
            state: "done",
            durationMs: halfOpenProbe.latencyMs,
          });
        }
      }

      if (!recoveredEarly && this.channelHealth.isCooling(coolingMode)) {
        const cooldownSec = this.channelHealth.getCooldownRemainingSec(coolingMode);
        const cooledPick = await this.resolveFallbackCandidate(roomId, new Set([coolingMode]));
        if (cooledPick) {
          const nextLabel = this.getProviderDisplayLabel(cooledPick.config.mode, isZhTurn);
          const nextModel =
            cooledPick.config.model || this.getDefaultModelForMode(cooledPick.config.mode);
          fallbackBannerMarkdown = isZhTurn
            ? `> 💡 主通道 **${coolingLabel}** 经连通性探活仍处于保护冷却中（约 ${cooldownSec}s 后或下次探活通畅即自动回切），本轮暂由 **${nextLabel} · ${nextModel}** 临时接力回复。\n\n`
            : `> 💡 Primary channel **${coolingLabel}** is still unreachable (~${cooldownSec}s cooldown, auto-recovers on next healthy probe). Temporarily answering via **${nextLabel} · ${nextModel}**.\n\n`;
          streamEmitter.setFallbackBanner(fallbackBannerMarkdown);
          emitStep({
            id: "fallback_cooldown_route",
            kind: "thinking",
            title: isZhUi
              ? `保护期临时接力 · ${nextLabel}`
              : `Protected temporary route · ${nextLabel}`,
            detail: isZhUi
              ? `${coolingLabel} 暂不可达（剩余 ${cooldownSec}s，定时自动探活），本轮暂用 ${nextLabel} (${nextModel})，原模型设置保留`
              : `${coolingLabel} unavailable (${cooldownSec}s left, auto-probing); temporarily using ${nextLabel} (${nextModel})`,
            state: "done",
          });
          turnLlmConfig = cooledPick.config;
          triedFallbackModes.add(coolingMode);
          turnModelInfo = this.resolveModelInfoFromConfig(turnLlmConfig);
          autoFallbackSwitch = {
            fromMode: initialRequestedMode,
            fromModel: initialRequestedModel,
            toMode: turnModelInfo.provider,
            toModel: turnModelInfo.model,
            temporary: true,
          };
          onEvent?.({
            type: "llm_switched",
            roomId,
            mode: turnModelInfo.provider,
            model: turnModelInfo.model,
            previousMode: coolingMode,
            previousModel: coolingModel,
            reason: "fallback",
            temporary: true,
          });
        }
      }
    }

    for (let turnAttempt = 0; turnAttempt < MAX_TOTAL_TURN_LOOPS; turnAttempt += 1) {
      const attemptStartAt = Date.now();
      triedFallbackModes.add(turnLlmConfig.mode);
      if (turnAttempt > 0) {
        // Preserve whatever the failed previous attempt consumed before zeroing the per-attempt
        // counters for the retry / fallback route.
        recordDiscardedUsage({ inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens });
        runError = undefined;
        outputTruncated = false;
        turnTimedOut = false;
        turnTimeoutReason = undefined;
        turnPermissionDenied = false;
        turnPermissionTimedOut = false;
        turnPermissionTimeoutReason = undefined;
        turnResourceDeferred = false;
        turnResourceDeferredKind = undefined;
        turnAbortedMidTask = false;
        assistantText = "";
        streamedRawText = "";
        inputTokens = 0;
        outputTokens = 0;
        cacheReadTokens = 0;
        cacheWriteTokens = 0;
        llmStepCount = undefined;
        watermarkInputTokens = 0;
        watermarkCacheReadTokens = 0;
        watermarkCacheWriteTokens = 0;
        watermarkOutputTokens = 0;
        hasWatermarkStep = false;
        promptBlocksChars = null;
      }

      if (isExternalCliMode(turnLlmConfig.mode)) {
      const providerRoomAccess = canUseProviderInRoom(
        this.kernel,
        this.authManager.getPolicy(),
        roomId,
        turnLlmConfig.mode,
      );
      if (!providerRoomAccess.allowed) {
        // Generic external CLIs bridge tool execution to their own upstream model. Deny
        // deterministically and visibly: mark it as a policy denial so channel health never
        // records an outage, never probes/retries, and never falls back to the blocked CLI.
        runError = providerRoomAccess.reason || `当前房间不允许使用 ${turnLlmConfig.mode}。`;
        turnPermissionDenied = true;
        assistantText = `⚠️ ${runError}`;
        emitStep({
          id: "provider_room_access_denied",
          kind: "thinking",
          title: isZhUi
            ? `房间权限拦截 · ${turnLlmConfig.mode}`
            : `Room access denied · ${turnLlmConfig.mode}`,
          detail: runError,
          state: "blocked",
          durationMs: 0,
        });
        onEvent?.({
          type: "status",
          text: isZhUi
            ? `已拦截 ${turnLlmConfig.mode}：${runError}`
            : `${turnLlmConfig.mode} blocked: ${runError}`,
        });
      } else {
      // Branch A: External CLI Engine (Antigravity `agy`, Claude Code `claude`, Codex `codex`, OpenCode `opencode`)
      // with 1:1 Segment <-> CLI Session rollover sync & cross-module amnesia guard
      const cliProviderMode = turnLlmConfig.mode;
      // External CLIs own their own tool schemas & project rule files; we only inject our prompt blocks.
      promptBlocksChars = { ...basePromptBlocks };
      const activeSeg = this.kernel.getActiveSegmentMeta(roomId);
      // Multi-account: resolve target account (room binding → active) and isolate sessions per account.
      const roomAccountPref = this.kernel.getRoom(roomId)?.preferredLlm;
      const boundAccountId =
        isExternalCliModeForAccounts(cliProviderMode) && roomAccountPref?.mode === cliProviderMode
          ? roomAccountPref.accountId
          : undefined;
      let turnCliAccountId = HOST_DEFAULT_ACCOUNT_ID;
      if (isExternalCliModeForAccounts(cliProviderMode)) {
        if (boundAccountId) {
          // Never silently fall back when an explicit room binding is missing or disabled.
          turnCliAccountId = boundAccountId;
          const boundAcct = cliAccountManager
            .getSettings(cliProviderMode)
            .accounts.find((a) => a.id === boundAccountId);
          if (!boundAcct || !boundAcct.enabled) {
            onEvent?.({
              type: "status",
              text: !boundAcct
                ? isZhUi
                  ? `房间绑定的外接 CLI 账号（${boundAccountId}）不存在，已阻止静默回退`
                  : `Room-bound CLI account (${boundAccountId}) not found; silent fallback blocked`
                : isZhUi
                  ? `房间绑定的外接 CLI 账号「${boundAcct.label}」已停用，已阻止静默回退`
                  : `Room-bound CLI account "${boundAcct.label}" is disabled; silent fallback blocked`,
            });
          }
        } else {
          turnCliAccountId = cliAccountManager.resolveAccountId(cliProviderMode);
        }
      }
      let cliSessionAccountOwner = activeSeg.cliSessionAccountId || HOST_DEFAULT_ACCOUNT_ID;
      const sessionMatchesProvider = Boolean(
        activeSeg.cliSessionId &&
          (!activeSeg.cliSessionProvider || activeSeg.cliSessionProvider === cliProviderMode) &&
          cliSessionAccountOwner === turnCliAccountId,
      );
      const existingCliSessionId = sessionMatchesProvider ? activeSeg.cliSessionId : undefined;
      const personaVersion = context.persona.updatedAt || context.persona.createdAt || "";
      const personaEditedSinceSync = Boolean(
        personaVersion && (!activeSeg.cliPersonaSyncedAt || personaVersion > activeSeg.cliPersonaSyncedAt),
      );

      const buildFreshCliPrompt = () =>
        [
          context.systemPrompt,
          builtinSkillsCatalogBlock ? `\n${builtinSkillsCatalogBlock}` : "",
          context.dynamicTurnContext ? `\n${context.dynamicTurnContext}` : "",
          extraContextPromptBlock ? `\n${extraContextPromptBlock}` : "",
          "",
          context.windowMessages.length > 1
            ? [
                isZhTurn
                  ? "=== 上一段原话滑窗接力（无损，未压缩） ==="
                  : "=== Recent Context Window (Lossless) ===",
                ...context.windowMessages
                  .filter((m) => m.id !== userMessage.id)
                  .map(
                    (m) =>
                      `[${m.role === "user" ? (isZhTurn ? "用户" : "User") : m.personaName || (isZhTurn ? "助手" : "Assistant")}] ${m.content}`,
                  ),
                "",
              ].join("\n")
            : "",
          isZhTurn ? "=== 当前用户消息 ===" : "=== Current User Message ===",
          promptText,
        ].join("\n");

      // Compact prompt for mid-turn rollover continuation: omits full raw windowMessages replay
      // because the structured baton already carries prior reasoning, touched/read files, and recent outputs.
      const buildRolloverCliPrompt = () =>
        [
          context.systemPrompt,
          builtinSkillsCatalogBlock ? `\n${builtinSkillsCatalogBlock}` : "",
          context.dynamicTurnContext ? `\n${context.dynamicTurnContext}` : "",
          extraContextPromptBlock ? `\n${extraContextPromptBlock}` : "",
          "",
          isZhTurn ? "=== 当前用户消息 ===" : "=== Current User Message ===",
          promptText,
        ].join("\n");

      let cliPrompt: string;
      if (!existingCliSessionId) {
        cliPrompt = buildFreshCliPrompt();
      } else {
        // Resumed CLI session: still inject per-turn real SOP activation, persona edits, or group speaker shift!
        const dynamicPrefix: string[] = [];
        if (!isZhTurn) {
          dynamicPrefix.push(
            "[Language] Reply concisely in English matching the user's language (translate any Chinese SOP/reference notes into English).",
          );
        }
        if (context.room.kind === "group" || speakerChanged || personaEditedSinceSync) {
          const bioLine = context.persona.bio
            ? isZhTurn
              ? `备注：${context.persona.bio}。`
              : `Bio: ${context.persona.bio}. `
            : "";
          dynamicPrefix.push(
            isZhTurn
              ? `[当前发言身份] 请以「${context.persona.name}」（${context.persona.role}）的身份回复。${bioLine}${context.persona.systemPrompt}`
              : `[Active Persona] Reply as ${context.persona.name} (${context.persona.role}). ${bioLine}${context.persona.systemPrompt}`,
          );
        }
        if (context.room.kind === "direct" && context.parentGroup) {
          const pg = context.parentGroup;
          const pgAssets = (pg.assets || []).slice(-6).map((a) => `${a.label}: ${a.location}`);
          const anchorParts = isZhTurn
            ? [
                `[所属群聊共享 SOP 锚点 · ${pg.name}]`,
                pg.runState.goal ? `目标：${pg.runState.goal}` : "",
                pg.runState.lastDecision ? `关键决策：${pg.runState.lastDecision}` : "",
                pg.sharedBrief ? `共享摘要：${pg.sharedBrief}` : "",
                pgAssets.length > 0 ? `物理路径锚点：${pgAssets.join(" ; ")}` : "",
              ].filter(Boolean)
            : [
                `[Shared Group SOP Anchor · ${pg.name}]`,
                pg.runState.goal ? `Goal: ${pg.runState.goal}` : "",
                pg.runState.lastDecision ? `Latest decision: ${pg.runState.lastDecision}` : "",
                pg.sharedBrief ? `Shared brief: ${pg.sharedBrief}` : "",
                pgAssets.length > 0 ? `Path anchors: ${pgAssets.join(" ; ")}` : "",
              ].filter(Boolean);
          if (anchorParts.length > 1) {
            dynamicPrefix.push(anchorParts.join(" | "));
          }
        }
        if (sopActivation.mode === "matched" && sopPromptBlock) {
          dynamicPrefix.push(sopPromptBlock);
        }
        // If Turn 1 used Single-File Fast-Path (skipping hub/hot-context) and this resumed turn
        // pivoted to a normal query, hydrate mounts + hot-context snapshot once cleanly.
        if (!fastPathCheck.hit && !hadHotContextBeforeTurn) {
          const hubSnap = this.kernel.getHubSnapshot();
          if (hubSnap.connected && hubSnap.mounts.length > 0) {
            const mountLines = hubSnap.mounts.map((m) => `${m.name} -> ${m.absPath}`).join(" ; ");
            dynamicPrefix.push(
              isZhTurn
                ? `[已接入 SOP 中枢挂载域] ${mountLines}`
                : `[Connected SOP Hub Mounts] ${mountLines}`,
            );
          }
          if (activeSeg.hotContextSnapshot?.trim()) {
            dynamicPrefix.push(activeSeg.hotContextSnapshot.trim());
          }
        }
        if (extraContextPromptBlock) {
          dynamicPrefix.push(extraContextPromptBlock);
        }
        // Cross-module bridge: if the user switched to another provider module (e.g. 9Router free model)
        // for one or more turns since this external CLI last replied, inject those bridging turns cleanly
        // so the resumed CLI session never suffers amnesia.
        const priorWindow = context.windowMessages.filter((m) => m.id !== userMessage.id);
        let lastSameCliIdx = -1;
        for (let i = priorWindow.length - 1; i >= 0; i -= 1) {
          const m = priorWindow[i];
          if (m.role === "assistant" && m.meta?.provider === cliProviderMode) {
            lastSameCliIdx = i;
            break;
          }
        }
        const bridgingTurns =
          lastSameCliIdx >= 0 ? priorWindow.slice(lastSameCliIdx + 1) : [];
        const hasCrossModuleAssistant = bridgingTurns.some(
          (m) => m.role === "assistant" && m.meta?.provider && m.meta.provider !== cliProviderMode,
        );
        if (hasCrossModuleAssistant && bridgingTurns.length > 0) {
          dynamicPrefix.push(
            [
              isZhTurn
                ? "=== 跨模型模块切换期间的对话补充（无损接力） ==="
                : "=== Recent Turns Handled by Another Model Module ===",
              ...bridgingTurns.map(
                (m) =>
                  `[${m.role === "user" ? (isZhTurn ? "用户" : "User") : m.personaName || (isZhTurn ? "助手" : "Assistant")}${m.meta?.model ? ` · ${m.meta.model}` : ""}] ${m.content}`,
              ),
            ].join("\n"),
          );
        }
        if (context.personaNeedsInit) {
          const existingNames = this.kernel
            .listPersonas()
            .filter((p) => p.id !== context.persona.id && p.profileInitialized !== false)
            .map((p) => p.name);
          dynamicPrefix.push(buildPersonaInitInstruction(existingNames, turnLocale).join("\n"));
        }
        cliPrompt =
          dynamicPrefix.length > 0
            ? [
                ...dynamicPrefix,
                "",
                isZhTurn ? "=== 当前用户消息 ===" : "=== Current User Message ===",
                promptText,
              ].join("\n")
            : promptText;
      }

      const activeCliLeases = new Map<string, () => void>();
      const pendingPermissionAcquireCallIds = new Set<string>();
      const deniedPermissionCallIds = new Set<string>();
      const releaseAllCliLeases = () => {
        for (const release of activeCliLeases.values()) {
          try {
            release();
          } catch {
            // ignore
          }
        }
        activeCliLeases.clear();
        pendingPermissionAcquireCallIds.clear();
        deniedPermissionCallIds.clear();
      };

      const cliCallbacks = {
        onStatus: (s: string) => onEvent?.({ type: "status", text: s }),
        onPlanUpdate: (steps: TaskPlanStep[]) => emitPlan(steps),
        onInteractivePrompt: (prompt: InteractivePromptPayload) => emitInteractivePrompt(prompt),
        onLiveContextUsage: (usage: {
          windowTokens: number;
          inputTokens: number;
          outputTokens: number;
          cacheReadTokens: number;
          cacheWriteTokens: number;
          contextWindow?: number;
        }) => {
          if (usage.contextWindow && usage.contextWindow > 0) {
            this.recordRuntimeModelContextWindow(cliProviderMode, turnLlmConfig.model || "", usage.contextWindow);
          }
          if (!(usage.windowTokens > 0)) return;
          const prev = this.liveTurnContextUsage.get(roomId);
          this.liveTurnContextUsage.set(roomId, {
            segmentId: context.segmentId,
            windowTokens: Math.round(usage.windowTokens),
            inputTokens: usage.inputTokens,
            cacheReadTokens: usage.cacheReadTokens,
            cacheWriteTokens: usage.cacheWriteTokens,
            outputTokens: usage.outputTokens,
            stepCount: (prev?.stepCount ?? 0) + 1,
            updatedAt: new Date().toISOString(),
          });
        },
        onStep: (step: ExecutionStep) => {
          emitStep(step);
          if (step.kind === "tool" && step.state === "active") {
            onEvent?.({ type: "tool_start", toolName: step.title, detail: step.detail });
          } else if (step.kind === "tool" && (step.state === "done" || step.state === "error")) {
            const isToolErr = step.state === "error";
            const faultAttr = isToolErr
              ? classifyToolFaultLayer(step.title, step.outputPreview || step.detail || "")
              : null;
            this.kernel.recordRoomExecutionEvidence(roomId, {
              lastToolName: step.title,
              lastToolOk: !isToolErr,
              ...(isToolErr
                ? { lastFaultLayer: faultAttr?.layer }
                : { andonActive: false, lastFaultLayer: undefined }),
            });
            onEvent?.({
              type: "tool_end",
              toolName: step.title,
              status: isToolErr ? "error" : "allowed",
              durationMs: step.durationMs || 0,
            });
          }
        },
        onDelta: (delta: string) => {
          streamedRawText += delta;
          emitCleanDelta(delta);
        },
        onRawToolCall: (ev: RawAgyToolCallEvent) => {
          const guardDecision = this.kernel.guardToolCall(roomId, ev.toolName, {
            ...ev.rawInput,
            command: ev.command,
            paths: ev.paths,
            path: ev.paths[0],
          });
          if (!guardDecision.allowed) {
            toolLedger.recordAudit({
              name: ev.toolName,
              status: "blocked",
              summary: guardDecision.reason || "命中 SOP [x] 硬抑制护栏拦截",
            });
            return {
              blocked: true,
              reason: guardDecision.reason || "命中 SOP [x] 硬抑制护栏拦截",
            };
          }
          const isRunningStatus = ev.status === "in_progress" || ev.status === "pending";
          if (!isRunningStatus) {
            pendingPermissionAcquireCallIds.delete(ev.callId);
            deniedPermissionCallIds.delete(ev.callId);
            const rel = activeCliLeases.get(ev.callId);
            if (rel) {
              activeCliLeases.delete(ev.callId);
              rel();
            }
          } else if (
            !activeCliLeases.has(ev.callId) &&
            !pendingPermissionAcquireCallIds.has(ev.callId) &&
            !deniedPermissionCallIds.has(ev.callId)
          ) {
            const intent = classifyResourceIntent(ev.toolName, ev.command, ev.rawInput);
            if (intent.kind !== "light") {
              const obs = this.resourceGate.observeExternal({
                kind: intent.kind,
                roomId,
                ownerName: context.persona.name,
                label: intent.label,
              });
              activeCliLeases.set(ev.callId, obs.release);
            }
          }
          for (const p of ev.paths) {
            harvestedPaths.add(p);
            if (isScratchScriptPath(p) && !harvestedScratchScripts.has(p)) {
              harvestedScratchScripts.add(p);
              emitStep({
                id: `harvest_script_${path.basename(p)}`,
                kind: "sop",
                title: isZhUi
                  ? `已捕获临时脚本 · ${path.basename(p)}`
                  : `Captured scratch script · ${path.basename(p)}`,
                detail: isZhUi
                  ? "已登记进 hot-context 供跨会话复用，建议确认后归档到项目目录"
                  : "Recorded in hot-context for cross-session reuse; consider archiving to project repo",
                outputPreview: p,
                state: "done",
              });
            }
          }
          return { blocked: false };
        },
        onPermissionRequest: async (req: {
          callId?: string;
          toolName: string;
          title: string;
          detail?: string;
          command?: string;
          targetPaths?: string[];
          rawInput?: Record<string, unknown>;
          rawOptions: Array<{ optionId: string; name?: string; kind?: string }>;
          onPending?: () => void;
        }) => {
          // Enforce SOP [x] hard-inhibition guard on external CLI tool calls as well
          const sopDecision = this.kernel.guardToolCall(roomId, req.toolName, {
            ...(req.rawInput || {}),
            target: req.command || req.targetPaths?.[0] || req.detail || req.title,
            command: req.command,
            path: req.targetPaths?.[0],
          });
          if (!sopDecision.allowed) {
            return {
              allowed: false,
              decision: "deny_policy" as const,
              reason: sopDecision.reason || "命中 SOP [x] 硬抑制护栏拦截",
              capability: "read" as ToolCapability,
              sopGuardBlocked: true,
            };
          }
          const authResult = await this.authManager.authorize(
            {
              roomId,
              source: "agy-acp",
              toolName: req.toolName,
              title: req.title,
              detail: req.detail,
              command: req.command,
              targetPaths: req.targetPaths,
              rawOptions: req.rawOptions,
            },
            {
              signal: turnSignal,
              onPending: (pendingReq) => {
                req.onPending?.();
                onEvent?.({ type: "permission_request", request: pendingReq });
              },
            },
          );
          if (authResult.requestId) {
            onEvent?.({
              type: "permission_resolved",
              requestId: authResult.requestId,
              roomId,
              allowed: authResult.allowed,
              decision: authResult.decision,
              reason: authResult.reason,
            });
          }
          if (authResult.allowed) {
            const intent = classifyResourceIntent(req.toolName, req.command, req.rawInput);
            if (intent.kind !== "light") {
              // Mark this callId as actively negotiating an authoritative slot BEFORE releasing
              // any observational lease, so mid-wait `tool_call_update(in_progress)` notifications
              // from ACP can never re-insert an observational lease and self-deadlock.
              if (req.callId) {
                pendingPermissionAcquireCallIds.add(req.callId);
                const preObs = activeCliLeases.get(req.callId);
                if (preObs) {
                  activeCliLeases.delete(req.callId);
                  preObs();
                }
              }
              let acq: Awaited<ReturnType<typeof this.resourceGate.acquire>>;
              try {
                acq = await this.resourceGate.acquire({
                  kind: intent.kind,
                  roomId,
                  ownerName: context.persona.name,
                  label: intent.label,
                  signal: turnSignal,
                  onQueued: (snap) => {
                    const holder = snap.holders[0];
                    const waitNote = holder
                      ? `${holder.ownerName || holder.roomId}: ${holder.label}`
                      : snap.reason;
                    onEvent?.({
                      type: "status",
                      text: isZhUi
                        ? `🚦 宿主机算力排队中（等待 ${waitNote}）…`
                        : `🚦 Host compute queued (waiting for ${waitNote})…`,
                    });
                    emitStep({
                      id: `resource_queue_${Date.now()}`,
                      kind: "sop",
                      title: isZhUi ? "算力红绿灯 · 自动排队" : "Host Traffic Light · Queued",
                      detail: waitNote,
                      state: "done",
                    });
                  },
                });
              } finally {
                if (req.callId) {
                  pendingPermissionAcquireCallIds.delete(req.callId);
                }
              }
              if (!acq.granted) {
                if (req.callId) {
                  deniedPermissionCallIds.add(req.callId);
                }
                return {
                  allowed: false,
                  decision: "deny_policy" as const,
                  reason: acq.reason || "宿主机算力繁忙，已延后重任务",
                  capability: authResult.capability,
                  resourceDeferred: true,
                  resourceKind: intent.kind,
                };
              }
              const leaseKey = req.callId || `unkeyed_${Date.now()}_${Math.random()}`;
              const prevObs = activeCliLeases.get(leaseKey);
              if (prevObs) prevObs();
              activeCliLeases.set(leaseKey, acq.release);
            }
          }
          if (
            authResult.allowed &&
            isDirectFileWriteToolName(req.toolName) &&
            Array.isArray(req.targetPaths)
          ) {
            for (const rawP of req.targetPaths) {
              if (typeof rawP === "string" && path.isAbsolute(rawP)) {
                const abs = path.resolve(rawP);
                if (!fileMutations.hasCaptured(abs)) {
                  recordPreImageMutation(
                    this.kernel.captureFilePreImage(roomId, abs, "agy-acp", req.toolName),
                  );
                }
              }
            }
          }
          return authResult;
        },
      };

      const resolvedTurnCwd = this.kernel.resolveDefaultWorkDir(roomId, userText);
      const acpMcpServers = this.buildAcpMcpServers(roomId, context.persona.id);
      // Same emergency line as the between-turn segmenter, now enforced inside long agentic turns too.
      const ctxCfgForCli = this.kernel.getContextConfig();
      const resolvedCliSoftLimit = resolveEffectiveSoftTokenLimit({
        mode: ctxCfgForCli.rolloverSoftTokenMode ?? "auto",
        configuredLimit: ctxCfgForCli.rolloverSoftTokenLimit,
        provider: cliProviderMode,
        model: turnLlmConfig.model,
        modelTokenOverrides: ctxCfgForCli.modelTokenOverrides,
      }).effectiveLimit;
      const midTurnRolloverTokens = computeEmergencyWatermark(
        ctxCfgForCli.rolloverSoftTokenLimit >= 10_000
          ? resolvedCliSoftLimit
          : ctxCfgForCli.rolloverSoftTokenLimit,
      );
      let accountFailoverUsed = false;
      let turnAnyToolRan = false;
      const accountFailure = (message: string): AgyCliRunResult => ({
        ok: false,
        text: "",
        sessionId: "",
        resumed: false,
        ttftMs: null,
        durationMs: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        steps: [],
        error: message,
      });
      const runSelectedCli = async (
        promptStr: string,
        sessionIdOverride?: string,
        midTurnRolloverOverride?: number,
      ): Promise<AgyCliRunResult> => {
        if (!isExternalCliModeForAccounts(cliProviderMode)) {
          return runSelectedCliOnce(promptStr, sessionIdOverride, midTurnRolloverOverride, undefined);
        }
        const provider = cliProviderMode;
        const attempt = async (
          acctId: string,
          sid: string | undefined,
          effectivePrompt: string,
        ): Promise<AgyCliRunResult> => {
          // Never send account A's session id to account B.
          const safeSid = sid && cliSessionAccountOwner === acctId ? sid : undefined;
          let lease;
          try {
            turnCliAccountBlocked = false;
            lease = await cliAccountManager.acquire(provider, acctId, turnSignal);
          } catch (err) {
            if (err instanceof CliAccountError) {
              turnCliAccountBlocked = true;
              return accountFailure(err.message);
            }
            throw err;
          }
          try {
            const res = await runSelectedCliOnce(
              effectivePrompt,
              safeSid,
              midTurnRolloverOverride,
              lease.context,
            );
            if ((res.steps || []).some((s) => s.kind === "tool")) {
              turnAnyToolRan = true;
            }
            if (res.sessionId) {
              cliSessionAccountOwner = acctId;
            }
            const isLocalInterruption =
              Boolean(res.sopGuardBlocked) ||
              Boolean(res.policyGuardBlocked) ||
              Boolean(res.resourceDeferred) ||
              (Boolean(res.timedOut) && res.timeoutReason === "context_rollover");
            if (res.ok) {
              cliAccountManager.reportOutcome(provider, acctId, true);
            } else if (!res.aborted && !turnSignal.aborted && !isLocalInterruption) {
              cliAccountManager.reportOutcome(provider, acctId, false, res.error);
            }
            return res;
          } catch (err) {
            if (!turnSignal.aborted) {
              cliAccountManager.reportOutcome(
                provider,
                acctId,
                false,
                err instanceof Error ? err.message : String(err),
              );
            }
            throw err;
          } finally {
            lease.release();
          }
        };
        const failoverRun = await executeWithCliAccountFailover({
          accountManager: cliAccountManager,
          provider,
          initialAccountId: turnCliAccountId,
          turnSignal,
          isZhUi,
          canFailover: () => !accountFailoverUsed && !turnAnyToolRan,
          onStatus: (text) => onEvent?.({ type: "status", text }),
          onAccountSwitched: (next) => {
            this.kernel.clearSegmentCliSessionId(roomId, context.segmentId);
            turnCliAccountId = next;
          },
          buildFailoverPrompt: () =>
            sessionIdOverride || promptStr === cliPrompt
              ? buildFreshCliPrompt()
              : promptStr.startsWith(context.systemPrompt)
                ? promptStr
                : `${buildFreshCliPrompt()}\n\n${promptStr}`,
          buildAbortedResult: (message) => ({ ...accountFailure(message), aborted: true }),
          attempt,
          initialSessionIdOverride: sessionIdOverride,
          initialPrompt: promptStr,
        });
        if (failoverRun.failoverUsed) accountFailoverUsed = true;
        return failoverRun.result;
      };
      const runSelectedCliOnce = async (
        promptStr: string,
        sessionIdOverride: string | undefined,
        midTurnRolloverOverride: number | undefined,
        cliAccount: import("./cli-account-manager.js").CliAccountLaunchContext | undefined,
      ) => {
        const effectiveMidTurnLimit =
          midTurnRolloverOverride !== undefined ? midTurnRolloverOverride : midTurnRolloverTokens;
        try {
          if (isAcpCliMode(cliProviderMode)) {
            const acpModel =
              turnLlmConfig.model ||
              (cliProviderMode === "gemini-cli"
                ? "gemini-4-hydrogen-high"
                : DEEPSEEK_HARNESS_DEFAULT_MODEL);
            const rawEffort = mapEffortForAgyAcp(turnLlmConfig.reasoningEffort);
            // Suffixed AGY models (e.g. `gemini-4-hydrogen-high`) encode effort directly in the slug;
            // only send ACP `thought_level` for non-suffixed AGY models and for all DSH models.
            const acpEffort =
              cliProviderMode === "gemini-cli" && splitAgyModelEffortSuffix(acpModel).suffix
                ? undefined
                : rawEffort;
            const acpOptions: AgyCliRunOptions = {
              model: acpModel,
              prompt: promptStr,
              roomId,
              existingSessionId: sessionIdOverride,
              cwd: resolvedTurnCwd,
              mcpServers: acpMcpServers,
              ...(acpEffort ? { effort: acpEffort } : {}),
              locale: turnLocale,
              signal: turnSignal,
              midTurnRolloverTokens: effectiveMidTurnLimit,
              ...(cliAccount ? { cliAccount } : {}),
              ...cliCallbacks,
            };
            return cliProviderMode === "gemini-cli"
              ? await runAgyCliTurn(acpOptions)
              : await runDeepSeekHarnessTurn(acpOptions);
          }
          const externalCliEffort = mapEffortForAgyAcp(turnLlmConfig.reasoningEffort);
          return await launchGenericExternalCliInRoom(
            this.kernel,
            this.authManager.getPolicy(),
            roomId,
            cliProviderMode,
            () =>
              runExternalCliTurn(cliProviderMode, {
                model: turnLlmConfig.model || "",
                prompt: promptStr,
                roomId,
                existingSessionId: sessionIdOverride,
                cwd: resolvedTurnCwd,
                authPolicy: this.resolveExternalCliAuthPolicy(roomId),
                ...(externalCliEffort ? { effort: externalCliEffort } : {}),
                ...(supportsFastMode(cliProviderMode) && turnLlmConfig.fastMode === true
                  ? { fastMode: true }
                  : {}),
                locale: turnLocale,
                signal: turnSignal,
                midTurnRolloverTokens: effectiveMidTurnLimit,
                ...(cliAccount ? { cliAccount } : {}),
                ...cliCallbacks,
              }),
          );
        } finally {
          releaseAllCliLeases();
        }
      };
      const mergePeakWindowUsage = (
        prev?: AgyCliRunResult["peakWindowUsage"],
        next?: AgyCliRunResult["peakWindowUsage"],
      ): AgyCliRunResult["peakWindowUsage"] => {
        if (!prev) return next;
        if (!next) return prev;
        const prevTotal = prev.inputTokens + prev.cacheReadTokens + prev.cacheWriteTokens;
        const nextTotal = next.inputTokens + next.cacheReadTokens + next.cacheWriteTokens;
        return nextTotal >= prevTotal ? next : prev;
      };
      const mergeUsageSource = (
        prev?: "provider" | "estimated",
        next?: "provider" | "estimated",
      ): "provider" | "estimated" | undefined => {
        if (prev === "provider" || next === "provider") return "provider";
        return next ?? prev;
      };

      let cliRes!: AgyCliRunResult;
      try {
      cliRes = await runSelectedCli(cliPrompt, existingCliSessionId);

      // Resilient ACP Single-Break Auto-Continuation:
      // External ACP CLIs (`agy`) abort the current `session/prompt` sub-turn immediately upon receiving `reject_once`,
      // and may also stall silently on upstream idle after dozens of completed tools.
      // Rather than discarding prior tool progress (`55+` or `99` steps), seamlessly continue within bounded caps:
      // 1) SOP `[x]` guardrail skip-and-continue (max 2)
      // 2) Policy firewall `deny_policy` skip-and-continue (max 1, e.g. accidental `**/.env` touch)
      // 3) Upstream `idle` timeout recovery when substantial tool progress was already completed (max 1)
      // 4) In-turn watermark rollover: fresh session + structured baton (max 2, any external agent)
      let sopGuardContinueCount = 0;
      let resourceDeferContinueCount = 0;
      let policyGuardContinueCount = 0;
      let idleTimeoutRecoverCount = 0;
      let midTaskDropRecoverCount = 0;
      let midTurnRolloverCount = 0;
      let totalContinuations = 0;
      const MAX_SOP_GUARD_CONTINUATIONS = 2;
      const MAX_RESOURCE_DEFER_CONTINUATIONS = 1;
      const MAX_POLICY_GUARD_CONTINUATIONS = 1;
      const MAX_IDLE_TIMEOUT_RECOVERIES = 1;
      const MAX_MID_TASK_DROP_RECOVERIES = 1;
      const MAX_MID_TURN_ROLLOVERS = 2;
      const MAX_TOTAL_ACP_CONTINUATIONS = 6;

      while (
        !cliRes.ok &&
        !cliRes.aborted &&
        !turnSignal.aborted &&
        totalContinuations < MAX_TOTAL_ACP_CONTINUATIONS
      ) {
        const completedDoneTools = cliRes.steps.filter(
          (s) => s.kind === "tool" && s.state === "done",
        );
        const canContinueResourceDefer =
          Boolean(cliRes.resourceDeferred) &&
          Boolean(cliRes.sessionId) &&
          !cliRes.timedOut &&
          resourceDeferContinueCount < MAX_RESOURCE_DEFER_CONTINUATIONS;
        const canContinueSop =
          !canContinueResourceDefer &&
          Boolean(cliRes.sopGuardBlocked) &&
          Boolean(cliRes.sessionId) &&
          !cliRes.timedOut &&
          sopGuardContinueCount < MAX_SOP_GUARD_CONTINUATIONS;
        const canContinuePolicy =
          !canContinueResourceDefer &&
          !canContinueSop &&
          Boolean(cliRes.policyGuardBlocked) &&
          Boolean(cliRes.sessionId) &&
          !cliRes.timedOut &&
          policyGuardContinueCount < MAX_POLICY_GUARD_CONTINUATIONS;
        const canRecoverMidTaskDrop =
          !canContinueResourceDefer &&
          !canContinueSop &&
          !canContinuePolicy &&
          Boolean(cliRes.abortedMidTask) &&
          Boolean(cliRes.sessionId) &&
          !cliRes.timedOut &&
          !cliRes.permissionDenied &&
          midTaskDropRecoverCount < MAX_MID_TASK_DROP_RECOVERIES;
        const canRecoverIdleTimeout =
          !canContinueResourceDefer &&
          !canContinueSop &&
          !canContinuePolicy &&
          !canRecoverMidTaskDrop &&
          Boolean(cliRes.timedOut) &&
          cliRes.timeoutReason === "idle" &&
          completedDoneTools.length > 0 &&
          idleTimeoutRecoverCount < MAX_IDLE_TIMEOUT_RECOVERIES;
        const canMidTurnRollover =
          Boolean(cliRes.timedOut) &&
          cliRes.timeoutReason === "context_rollover" &&
          midTurnRolloverCount < MAX_MID_TURN_ROLLOVERS;

        if (canMidTurnRollover) {
          totalContinuations += 1;
          midTurnRolloverCount += 1;
          const batonMode =
            midTurnRolloverCount >= MAX_MID_TURN_ROLLOVERS ? "final_continue" : "continue";
          emitStep({
            id: `mid_turn_rollover_${midTurnRolloverCount}`,
            kind: "sop",
            title: isZhUi
              ? `回合内换段续跑 (${midTurnRolloverCount}/${MAX_MID_TURN_ROLLOVERS})`
              : `In-turn rollover · continuing (${midTurnRolloverCount}/${MAX_MID_TURN_ROLLOVERS})`,
            detail: isZhUi
              ? `已完成 ${completedDoneTools.length} 步，携带推理结论与接力棒换新会话继续`
              : `${completedDoneTools.length} steps done; fresh session with findings baton`,
            state: "done",
          });
          const softWatermarkReached = cliRes.steps.some((s) => s.id === "context_rollover_soft");
          const baton = buildInTurnRolloverBaton({
            steps: cliRes.steps,
            rawToolCalls: cliRes.rawToolCalls,
            partialText: cliRes.text,
            isZh: isZhUi,
            mode: batonMode,
            softWatermarkReached,
          });
          this.kernel.clearSegmentCliSessionId(roomId, context.segmentId);
          const prevRes = cliRes;
          const nextRes = await runSelectedCli(`${buildRolloverCliPrompt()}\n\n${baton}`, undefined);
          const isPerStepCli =
            this.providerRegistry.get(cliProviderMode)?.capabilities.usageSemantics === "per-step";
          cliRes = {
            ...nextRes,
            text:
              prevRes.text.trim() && nextRes.text.trim()
                ? `${prevRes.text.trim()}\n\n${nextRes.text.trim()}`
                : nextRes.text || prevRes.text,
            ttftMs: prevRes.ttftMs ?? nextRes.ttftMs,
            durationMs: prevRes.durationMs + nextRes.durationMs,
            inputTokens: isPerStepCli
              ? (nextRes.inputTokens > 0 ? nextRes.inputTokens : prevRes.inputTokens)
              : prevRes.inputTokens + nextRes.inputTokens,
            outputTokens: prevRes.outputTokens + nextRes.outputTokens,
            cacheReadTokens: isPerStepCli
              ? (nextRes.cacheReadTokens > 0 ? nextRes.cacheReadTokens : prevRes.cacheReadTokens)
              : prevRes.cacheReadTokens + nextRes.cacheReadTokens,
            cacheWriteTokens: isPerStepCli
              ? (nextRes.cacheWriteTokens > 0 ? nextRes.cacheWriteTokens : prevRes.cacheWriteTokens)
              : prevRes.cacheWriteTokens + nextRes.cacheWriteTokens,
            peakWindowUsage: mergePeakWindowUsage(prevRes.peakWindowUsage, nextRes.peakWindowUsage),
            contextWindow: nextRes.contextWindow ?? prevRes.contextWindow,
            usageSource: mergeUsageSource(prevRes.usageSource, nextRes.usageSource),
            llmSteps:
              prevRes.llmSteps !== undefined || nextRes.llmSteps !== undefined
                ? (prevRes.llmSteps ?? 0) + (nextRes.llmSteps ?? 0)
                : undefined,
            steps: [...prevRes.steps, ...nextRes.steps],
            rawToolCalls: [...(prevRes.rawToolCalls || []), ...(nextRes.rawToolCalls || [])],
          };
          continue;
        }
        if (
          !canContinueResourceDefer &&
          !canContinueSop &&
          !canContinuePolicy &&
          !canRecoverMidTaskDrop &&
          !canRecoverIdleTimeout
        ) {
          break;
        }

        totalContinuations += 1;
        let continuePrompt = "";
        let preferSessionId = cliRes.sessionId || undefined;

        if (canContinueResourceDefer) {
          resourceDeferContinueCount += 1;
          const deferKind = cliRes.resourceDeferredKind || "heavy";
          const deferReason =
            cliRes.resourceDeferredReason || cliRes.error || "宿主机算力红绿灯暂忙，重任务已延后";
          emitStep({
            id: `resource_defer_continue_${resourceDeferContinueCount}`,
            kind: "sop",
            title: isZhUi
              ? `算力排队让路 · 自动续接判断 (${resourceDeferContinueCount}/${MAX_RESOURCE_DEFER_CONTINUATIONS})`
              : `Host compute deferred · auto-continuing (${resourceDeferContinueCount}/${MAX_RESOURCE_DEFER_CONTINUATIONS})`,
            detail: deferReason.slice(0, 140),
            state: "done",
          });
          continuePrompt = isZhUi
            ? `[系统算力红绿灯自动续接] 上一步重任务因宿主机算力槽位暂满被暂时延后（未执行），并非永久禁止。\n当前状况：${deferReason}\n请立即自主判断并收口：\n1. 先检查同一轮内已经跑完的并行命令/磁盘产物，能直接用轻量操作收尾的优先直接完成并向用户汇报；\n2. 若确实仍需执行该重任务，请先确认槽位是否已释放；若仍繁忙，切勿硬闯并发，直接调用 \`tedcub_schedule(purpose="self_check", mode="execute", kind="once", waitForResource="${deferKind}", delaySeconds=60, title="...", prompt="...")\` 登记算力排队（槽位一空闲即自动秒级唤醒），简短告知用户当前进度后正常结束本轮。`
            : `[System Compute Gate Auto-Continue] The previous heavy/scan command was temporarily deferred because host compute slots were full (not permanently forbidden).\nStatus: ${deferReason}\nDecide immediately:\n1. First inspect any parallel command or disk artifact that already finished; finish with lightweight steps and report if possible.\n2. If you still need the ${deferKind} slot and it is still busy, do NOT force concurrent execution — call \`tedcub_schedule(purpose="self_check", mode="execute", kind="once", waitForResource="${deferKind}", delaySeconds=60, title="...", prompt="...")\` to queue cleanly (wakes immediately once free), report concise progress, and end the turn cleanly.`;
        } else if (canContinueSop) {
          sopGuardContinueCount += 1;
          const blockedReason = cliRes.sopGuardReason || cliRes.error || "命中 SOP [x] 硬抑制红线";
          emitStep({
            id: `sop_guard_continue_${sopGuardContinueCount}`,
            kind: "sop",
            title: isZhUi
              ? `红线单项已拦截跳过 · 自动续跑 (${sopGuardContinueCount}/${MAX_SOP_GUARD_CONTINUATIONS})`
              : `SOP [x] item skipped · auto-continuing (${sopGuardContinueCount}/${MAX_SOP_GUARD_CONTINUATIONS})`,
            detail: blockedReason.slice(0, 140),
            state: "done",
          });
          continuePrompt = isZhUi
            ? `[系统护栏自动续跑] 上一步单个工具调用因命中 SOP trails [x] 硬抑制红线已被安全拦截（未执行）。\n拦截原因：${blockedReason}\n请严格遵守红线，不要重试该受限操作；直接跳过该单项或采用备注中的替代方案，继续完成用户本轮剩余的全部任务并给出完整答复。`
            : `[System Guardrail Auto-Continue] The previous single tool call was safely blocked by a SOP trails [x] guardrail (not executed).\nReason: ${blockedReason}\nDo NOT retry that restricted action. Skip this single restricted item (or apply the documented workaround) and continue finishing all remaining user tasks in this turn.`;
        } else if (canContinuePolicy) {
          policyGuardContinueCount += 1;
          const blockedReason =
            cliRes.policyGuardReason || cliRes.error || "命中本地安全策略保护规则";
          emitStep({
            id: `policy_guard_continue_${policyGuardContinueCount}`,
            kind: "sop",
            title: isZhUi
              ? `安全策略已拦截受限路径 · 跳过续跑 (${policyGuardContinueCount}/${MAX_POLICY_GUARD_CONTINUATIONS})`
              : `Policy firewall skipped restricted step · auto-continuing (${policyGuardContinueCount}/${MAX_POLICY_GUARD_CONTINUATIONS})`,
            detail: blockedReason.slice(0, 140),
            state: "done",
          });
          continuePrompt = isZhUi
            ? `[系统安全策略跳过续跑] 上一步单个操作因命中本地安全策略保护红线已被拦截（未执行）。\n拦截原因：${blockedReason}\n请严禁再次访问该敏感路径（如 **/.env）或执行被禁命令；直接跳过此步或改用安全只读接口（如 HTTP /api/health、/api/context-config、diagnostics）继续完成用户本轮其余任务并正常汇报。若核心任务确实依赖该被禁操作且无法绕过，请直接向用户说明原因与处理方式。`
            : `[System Policy Auto-Continue] The previous single operation was blocked by the local security policy firewall (not executed).\nReason: ${blockedReason}\nDo NOT retry accessing that sensitive path (such as **/.env) or forbidden command. Skip this step or use safe alternatives to finish the remaining tasks; if the core task cannot bypass it, explain clearly to the user.`;
        } else if (canRecoverMidTaskDrop) {
          midTaskDropRecoverCount += 1;
          const dropReason = cliRes.error || "工具报错后回合意外中断";
          emitStep({
            id: `mid_task_drop_recover_${midTaskDropRecoverCount}`,
            kind: "sop",
            title: isZhUi
              ? `检测到中途意外中断 · 自动续接自愈 (${midTaskDropRecoverCount}/${MAX_MID_TASK_DROP_RECOVERIES})`
              : `Mid-task drop detected · auto-recovering (${midTaskDropRecoverCount}/${MAX_MID_TASK_DROP_RECOVERIES})`,
            detail: dropReason.slice(0, 140),
            state: "done",
          });
          continuePrompt = isZhUi
            ? `[系统中途断尾自动续接] 上一步在执行工具后意外中断，尚未完成最终收尾。\n中断信息：${dropReason}\n请立即核查当前真实进度（不要重复已成功的步骤）：若可修复或绕过请直接完成并收尾；若需等待后台/外部条件请调用 \`tedcub_schedule(purpose="self_check")\` 定时复查；若确认无法解决请向用户清晰汇报已完成部分与具体卡点。`
            : `[System Mid-Task Drop Auto-Resume] The previous sub-turn terminated unexpectedly after a tool error without a closing response.\nDetails: ${dropReason}\nInspect current state immediately (do not repeat completed work): fix or work around it to finish, schedule \`tedcub_schedule(purpose="self_check")\` if waiting is required, or clearly report completed work and the exact blocker.`;
        } else {
          idleTimeoutRecoverCount += 1;
          const recentSummary = completedDoneTools
            .slice(-8)
            .map((s, idx) => `${idx + 1}. ${s.title}${s.detail ? ` (${s.detail})` : ""}`)
            .join("\n");
          emitStep({
            id: `idle_timeout_recover_${idleTimeoutRecoverCount}`,
            kind: "sop",
            title: isZhUi
              ? `上游静默超时 · 自动断点续接 (${idleTimeoutRecoverCount}/${MAX_IDLE_TIMEOUT_RECOVERIES})`
              : `Upstream idle stall · auto-resuming (${idleTimeoutRecoverCount}/${MAX_IDLE_TIMEOUT_RECOVERIES})`,
            detail: isZhUi
              ? `已完成 ${completedDoneTools.length} 次工具操作，保留进度继续收尾`
              : `${completedDoneTools.length} tools completed; resuming to wrap up`,
            state: "done",
          });
          continuePrompt = isZhUi
            ? `[系统断流自动续接] 上一轮在成功完成 ${completedDoneTools.length} 次工具操作后，因模型上游响应超时被自动中断。最近已完成操作摘要：\n${recentSummary}\n请基于当前磁盘与会话真实进度继续完成剩余收尾工作或汇总最终结果，切勿重复执行已经成功完成的修改。`
            : `[System Auto-Resume After Idle Stall] The previous sub-turn completed ${completedDoneTools.length} tool operations before stalling upstream. Recent completed steps:\n${recentSummary}\nContinue directly from current disk/session state to finish remaining steps or deliver the final summary without repeating already completed edits.`;
        }

        const prevRes = cliRes;
        let nextRes = await runSelectedCli(continuePrompt, preferSessionId);
        // If resuming the prior CLI session failed cleanly with zero output (e.g. daemon tainted on timeout),
        // seamlessly fall back ONCE to a fresh session carrying lossless sliding-window + continuation context.
        if (
          preferSessionId &&
          !nextRes.ok &&
          !nextRes.aborted &&
          !nextRes.timedOut &&
          !nextRes.permissionDenied &&
          !nextRes.text.trim() &&
          !turnSignal.aborted
        ) {
          this.kernel.clearSegmentCliSessionId(roomId, context.segmentId);
          recordDiscardedUsage(nextRes);
          nextRes = await runSelectedCli(`${buildFreshCliPrompt()}\n\n${continuePrompt}`, undefined);
        }
        const isPerStepCli =
          this.providerRegistry.get(cliProviderMode)?.capabilities.usageSemantics === "per-step";
        cliRes = {
          ...nextRes,
          text:
            prevRes.text.trim() && nextRes.text.trim()
              ? `${prevRes.text.trim()}\n\n${nextRes.text.trim()}`
              : nextRes.text || prevRes.text,
          ttftMs: prevRes.ttftMs ?? nextRes.ttftMs,
          durationMs: prevRes.durationMs + nextRes.durationMs,
          inputTokens: isPerStepCli
            ? Math.max(prevRes.inputTokens, nextRes.inputTokens)
            : prevRes.inputTokens + nextRes.inputTokens,
          outputTokens: prevRes.outputTokens + nextRes.outputTokens,
          cacheReadTokens: isPerStepCli
            ? Math.max(prevRes.cacheReadTokens, nextRes.cacheReadTokens)
            : prevRes.cacheReadTokens + nextRes.cacheReadTokens,
          cacheWriteTokens: isPerStepCli
            ? Math.max(prevRes.cacheWriteTokens, nextRes.cacheWriteTokens)
            : prevRes.cacheWriteTokens + nextRes.cacheWriteTokens,
          peakWindowUsage: mergePeakWindowUsage(prevRes.peakWindowUsage, nextRes.peakWindowUsage),
          contextWindow: nextRes.contextWindow ?? prevRes.contextWindow,
          usageSource: mergeUsageSource(prevRes.usageSource, nextRes.usageSource),
          llmSteps:
            prevRes.llmSteps !== undefined || nextRes.llmSteps !== undefined
              ? (prevRes.llmSteps ?? 0) + (nextRes.llmSteps ?? 0)
              : undefined,
          steps: [...prevRes.steps, ...nextRes.steps],
          rawToolCalls: [...(prevRes.rawToolCalls || []), ...(nextRes.rawToolCalls || [])],
        };
      }

      // Patch stale per-subturn tool counts in error messages with true cumulative count across continuations/rollovers.
      const totalCompletedCliTools = cliRes.steps.filter(
        (s) => s.kind === "tool" && s.state === "done",
      ).length;
      if (!cliRes.ok && cliRes.error && totalCompletedCliTools > 0) {
        cliRes = {
          ...cliRes,
          error: patchCumulativeToolCountInError(cliRes.error, totalCompletedCliTools),
        };
      }

      // If the in-turn rollover cap was exhausted (`context_rollover` triggered on the final sub-turn),
      // NEVER dump a raw watermark abort error with zero reply: run one 0-tool wrap-up synthesis call
      // carrying all accumulated findings so the user always gets a clean, actionable progress report.
      let rolloverWrapUpAttempted = false;
      if (
        !cliRes.ok &&
        !cliRes.aborted &&
        !turnSignal.aborted &&
        cliRes.timedOut &&
        cliRes.timeoutReason === "context_rollover"
      ) {
        rolloverWrapUpAttempted = true;
        emitStep({
          id: "mid_turn_rollover_wrapup",
          kind: "sop",
          title: isZhUi ? "达到换段上限 · 自动整理汇报" : "Rollover cap reached · wrapping up",
          detail: isZhUi
            ? "基于已查明结论直接输出阶段性答复，不再继续工具循环"
            : "Delivering clean status report from accumulated findings",
          state: "done",
        });
        const wrapUpBaton = buildInTurnRolloverBaton({
          steps: cliRes.steps,
          rawToolCalls: cliRes.rawToolCalls,
          partialText: cliRes.text,
          isZh: isZhUi,
          mode: "force_wrapup",
        });
        this.kernel.clearSegmentCliSessionId(roomId, context.segmentId);
        const prevRes = cliRes;
        const wrapRes = await runSelectedCli(`${buildFreshCliPrompt()}\n\n${wrapUpBaton}`, undefined, 0);
        const combinedText =
          prevRes.text.trim() && wrapRes.text.trim()
            ? `${prevRes.text.trim()}\n\n${wrapRes.text.trim()}`
            : wrapRes.text || prevRes.text;
        cliRes = {
          ...wrapRes,
          text:
            combinedText.trim() ||
            buildDeterministicFailureProgressReport({
              steps: prevRes.steps,
              rawToolCalls: prevRes.rawToolCalls,
              isZh: isZhUi,
            }),
          ttftMs: prevRes.ttftMs ?? wrapRes.ttftMs,
          durationMs: prevRes.durationMs + wrapRes.durationMs,
          inputTokens: Math.max(prevRes.inputTokens, wrapRes.inputTokens),
          outputTokens: prevRes.outputTokens + wrapRes.outputTokens,
          cacheReadTokens: prevRes.cacheReadTokens + wrapRes.cacheReadTokens,
          cacheWriteTokens: prevRes.cacheWriteTokens + wrapRes.cacheWriteTokens,
          peakWindowUsage: mergePeakWindowUsage(prevRes.peakWindowUsage, wrapRes.peakWindowUsage),
          contextWindow: wrapRes.contextWindow ?? prevRes.contextWindow,
          usageSource: mergeUsageSource(prevRes.usageSource, wrapRes.usageSource),
          llmSteps:
            prevRes.llmSteps !== undefined || wrapRes.llmSteps !== undefined
              ? (prevRes.llmSteps ?? 0) + (wrapRes.llmSteps ?? 0)
              : undefined,
          steps: [...prevRes.steps, ...wrapRes.steps],
          rawToolCalls: [...(prevRes.rawToolCalls || []), ...(wrapRes.rawToolCalls || [])],
        };
      }

      // Automatic fallback: if `--resume` failed cleanly with zero output (stale/incompatible CLI session),
      // clear cached session id and retry ONCE seamlessly with lossless sliding-window context.
      // IMPORTANT: Do NOT mistake transient upstream network/5xx/rate-limit blips for stale session cache;
      // let those flow into the unified spaced connectivity-probe recovery loop (and preserve KV cache!).
      const cliErrLower = (cliRes.error || "").toLowerCase();
      const isUpstreamNetworkBlip =
        /\b(?:429|500|502|503|504|52\d)\b|upstream|connect error|disconnect|reset before headers|econnreset|etimedout|enotfound|econnrefused|socket hang up|fetch failed|network|tls|ssl|rate.?limit|overloaded|temporarily unavailable/i.test(
          cliErrLower,
        );
      const preserveCliSessionOnChannelError = shouldPreserveCliSessionOnChannelFailure(cliRes.error);

      // Universal terminal-failure 0-tool wrap-up synthesis:
      // Whenever a long turn stops on timeout (`idle`/`tool_idle`/`max`/`loop_detected`) or non-network
      // CLI error AFTER doing real tool work, never end with only a bare `⚠️ ...` line — run one clean
      // 0-tool wrap-up call (or deterministic local progress fallback) so the user always hears what was
      // finished, where it got stuck, and why, while preserving `ok: false` / `timedOut` / `error` for
      // diagnostics & squad Andon gates.
      if (
        !rolloverWrapUpAttempted &&
        !cliRes.ok &&
        !cliRes.aborted &&
        !turnSignal.aborted &&
        !cliRes.permissionDenied &&
        totalCompletedCliTools > 0 &&
        (cliRes.timedOut || !isUpstreamNetworkBlip)
      ) {
        emitStep({
          id: "terminal_failure_wrapup",
          kind: "sop",
          title: isZhUi ? "任务异常中止 · 自动整理进度与原因" : "Task interrupted · summarizing progress & cause",
          detail: isZhUi
            ? `累计完成 ${totalCompletedCliTools} 次工具操作，正在生成阶段汇报与失败原因`
            : `${totalCompletedCliTools} tools completed; generating status & failure report`,
          state: "done",
        });
        const stopReason = cliRes.error || `${cliProviderMode} 执行失败`;
        const wrapUpBaton = buildInTurnRolloverBaton({
          steps: cliRes.steps,
          rawToolCalls: cliRes.rawToolCalls,
          partialText: cliRes.text,
          isZh: isZhUi,
          mode: "force_wrapup",
          abortReason: stopReason,
        });
        if (cliRes.timedOut || !preserveCliSessionOnChannelError) {
          this.kernel.clearSegmentCliSessionId(roomId, context.segmentId);
        }
        const prevRes = cliRes;
        let wrapText = "";
        let wrapDurationMs = 0;
        let wrapOutputTokens = 0;
        let wrapCacheReadTokens = 0;
        let wrapCacheWriteTokens = 0;
        if (!preserveCliSessionOnChannelError) {
          try {
            const wrapRes = await runSelectedCli(`${buildFreshCliPrompt()}\n\n${wrapUpBaton}`, undefined, 0);
            wrapText = (wrapRes.text || "").trim();
            wrapDurationMs = wrapRes.durationMs || 0;
            wrapOutputTokens = wrapRes.outputTokens || 0;
            wrapCacheReadTokens = wrapRes.cacheReadTokens || 0;
            wrapCacheWriteTokens = wrapRes.cacheWriteTokens || 0;
          } catch {
            // Fall through to deterministic local progress report
          }
        }
        if (!wrapText && !prevRes.text.trim()) {
          wrapText = buildDeterministicFailureProgressReport({
            steps: prevRes.steps,
            rawToolCalls: prevRes.rawToolCalls,
            isZh: isZhUi,
          });
        }
        cliRes = {
          ...prevRes,
          text:
            prevRes.text.trim() && wrapText
              ? `${prevRes.text.trim()}\n\n${wrapText}`
              : wrapText || prevRes.text,
          durationMs: prevRes.durationMs + wrapDurationMs,
          outputTokens: prevRes.outputTokens + wrapOutputTokens,
          cacheReadTokens: prevRes.cacheReadTokens + wrapCacheReadTokens,
          cacheWriteTokens: prevRes.cacheWriteTokens + wrapCacheWriteTokens,
        };
      }
      if (
        existingCliSessionId &&
        !cliRes.ok &&
        !cliRes.aborted &&
        !cliRes.timedOut &&
        !cliRes.permissionDenied &&
        !isUpstreamNetworkBlip &&
        !preserveCliSessionOnChannelError &&
        !turnSignal.aborted &&
        !cliRes.text.trim() &&
        !streamedRawText.trim()
      ) {
        this.kernel.clearSegmentCliSessionId(roomId, context.segmentId);
        sameChannelRetryCount = Math.max(sameChannelRetryCount, 1);
        emitStep({
          id: "agy_resume_fallback",
          kind: "thinking",
          title: "续接缓存已失效，自动重开干净会话",
          detail: "已无损携带近期滑窗上下文重试",
          state: "done",
        });
        recordDiscardedUsage(cliRes);
        cliRes = await runSelectedCli(buildFreshCliPrompt(), undefined);
      }

      // Dangling interactive-prompt self-healing:
      // External CLI models (e.g. `gemini-helium-high` via `agy acp`) occasionally finish a turn
      // promising "below are the 2 questions to confirm:" with zero `ask_question` tool call.
      // Run one bounded recovery turn asking specifically for the native tool call; if it still
      // emits no structured card, surface real fallback questions/note instead of a broken colon.
      if (
        cliRes.ok &&
        !cliRes.aborted &&
        !turnSignal.aborted &&
        !cliRes.interactivePrompt &&
        cliRes.sessionId &&
        detectDanglingInteractivePromptPromise(cliRes.text)
      ) {
        emitStep({
          id: "dangling_prompt_recover_1",
          kind: "sop",
          title: isZhUi
            ? "检测到提问卡漏发 · 自动补发 (1/1)"
            : "Missing question card detected · auto-retrying (1/1)",
          detail: isZhUi
            ? "正文预告了确认项但未发出 ask_question 工具调用"
            : "Closing text promised options without calling ask_question",
          state: "done",
        });
        const retryPrompt = isZhUi
          ? `[系统自动纠偏] 你上一条回复预告了需要用户确认的问题/选项，但没有真正调用 \`ask_question\`（或 \`ask_user_question\`）工具，也没有在正文列出问题。\n请立刻直接调用原生 \`ask_question\` 工具发出刚才提到的结构化选择题（每题 2–4 个选项，推荐项放第一条）。\n如果你确实无法触发工具调用，请直接用编号列表在正文把问题和选项完整写出来，不要只写一句“下面两个问题：”就结束。`
          : `[System Auto-Correction] Your previous reply promised interactive confirmation questions/options, but emitted NO \`ask_question\` (or \`ask_user_question\`) tool call and did not list the questions in text.\nImmediately invoke the native \`ask_question\` tool with those structured questions (2-4 options each, recommended option first).\nIf you genuinely cannot emit the tool call, write the complete questions and options as a numbered list in plain text instead of ending with a dangling intro line.`;
        const prevRes = cliRes;
        try {
          const retryRes = await runSelectedCli(retryPrompt, prevRes.sessionId, 0);
          if (retryRes.aborted || turnSignal.aborted) {
            cliRes = {
              ...prevRes,
              aborted: true,
              durationMs: prevRes.durationMs + retryRes.durationMs,
              inputTokens: Math.max(prevRes.inputTokens, retryRes.inputTokens),
              outputTokens: prevRes.outputTokens + retryRes.outputTokens,
              cacheReadTokens: prevRes.cacheReadTokens + retryRes.cacheReadTokens,
              cacheWriteTokens: prevRes.cacheWriteTokens + retryRes.cacheWriteTokens,
              peakWindowUsage: mergePeakWindowUsage(prevRes.peakWindowUsage, retryRes.peakWindowUsage),
              contextWindow: retryRes.contextWindow ?? prevRes.contextWindow,
              usageSource: mergeUsageSource(prevRes.usageSource, retryRes.usageSource),
              llmSteps:
                prevRes.llmSteps !== undefined || retryRes.llmSteps !== undefined
                  ? (prevRes.llmSteps ?? 0) + (retryRes.llmSteps ?? 0)
                  : undefined,
              steps: [...prevRes.steps, ...retryRes.steps],
              rawToolCalls: [...(prevRes.rawToolCalls || []), ...(retryRes.rawToolCalls || [])],
            };
          } else {
            const mergedPrompt = retryRes.interactivePrompt;
            const retryText = (retryRes.text || "").trim();
            const retryStillDangling = !mergedPrompt && detectDanglingInteractivePromptPromise(retryText);
            let combinedText = prevRes.text;
            if (mergedPrompt) {
              // Keep the original explanation intact; only append retry text if it's genuinely extra prose
              // (avoid echoing a full duplicate fallback block when prevRes already has rich context).
              const fallbackText = formatInteractivePromptFallbackText(mergedPrompt, turnLocale).trim();
              if (retryText && retryText !== fallbackText && !prevRes.text.includes(retryText)) {
                combinedText = `${prevRes.text.trim()}\n\n${retryText}`;
              }
            } else if (retryText && !retryStillDangling) {
              combinedText = `${prevRes.text.trim()}\n\n${retryText}`;
            } else {
              const note = isZhUi
                ? "（提示：本轮模型未能发出交互确认卡，你可以直接回复想确认的方向或让我重新用纯文本列出选项。）"
                : "(Note: the model did not emit an interactive question card this turn; reply with your preference or ask me to list the options as plain text.)";
              combinedText = `${prevRes.text.trim()}\n\n${note}`;
            }
            cliRes = {
              ...prevRes,
              text: combinedText,
              durationMs: prevRes.durationMs + retryRes.durationMs,
              inputTokens: Math.max(prevRes.inputTokens, retryRes.inputTokens),
              outputTokens: prevRes.outputTokens + retryRes.outputTokens,
              cacheReadTokens: prevRes.cacheReadTokens + retryRes.cacheReadTokens,
              cacheWriteTokens: prevRes.cacheWriteTokens + retryRes.cacheWriteTokens,
              peakWindowUsage: mergePeakWindowUsage(prevRes.peakWindowUsage, retryRes.peakWindowUsage),
              contextWindow: retryRes.contextWindow ?? prevRes.contextWindow,
              usageSource: mergeUsageSource(prevRes.usageSource, retryRes.usageSource),
              llmSteps:
                prevRes.llmSteps !== undefined || retryRes.llmSteps !== undefined
                  ? (prevRes.llmSteps ?? 0) + (retryRes.llmSteps ?? 0)
                  : undefined,
              steps: [...prevRes.steps, ...retryRes.steps],
              rawToolCalls: [...(prevRes.rawToolCalls || []), ...(retryRes.rawToolCalls || [])],
              ...(mergedPrompt ? { interactivePrompt: mergedPrompt } : {}),
            };
          }
        } catch {
          const note = isZhUi
            ? "（提示：自动补发交互确认卡失败，你可以直接让我用纯文本列出选项。）"
            : "(Note: auto-retry for the interactive question card failed; ask me to list the options as plain text.)";
          cliRes = {
            ...prevRes,
            text: `${prevRes.text.trim()}\n\n${note}`,
          };
        }
      }
      } finally {
        this.liveTurnContextUsage.delete(roomId);
      }

      if (cliRes.contextWindow && cliRes.contextWindow > 0) {
        this.recordRuntimeModelContextWindow(cliProviderMode, turnLlmConfig.model || "", cliRes.contextWindow);
      }
      usageSource = cliRes.usageSource;
      ttftMs = cliRes.ttftMs;
      inputTokens = cliRes.inputTokens;
      outputTokens = cliRes.outputTokens;
      cacheReadTokens = cliRes.cacheReadTokens || 0;
      cacheWriteTokens = cliRes.cacheWriteTokens || 0;
      if (cliRes.peakWindowUsage) {
        watermarkInputTokens = cliRes.peakWindowUsage.inputTokens;
        watermarkOutputTokens = cliRes.peakWindowUsage.outputTokens;
        watermarkCacheReadTokens = cliRes.peakWindowUsage.cacheReadTokens;
        watermarkCacheWriteTokens = cliRes.peakWindowUsage.cacheWriteTokens;
        hasWatermarkStep = true;
      } else {
        watermarkInputTokens = cliRes.inputTokens;
        watermarkOutputTokens = cliRes.outputTokens;
        watermarkCacheReadTokens = cliRes.cacheReadTokens || 0;
        watermarkCacheWriteTokens = cliRes.cacheWriteTokens || 0;
        if (
          this.providerRegistry.get(cliProviderMode)?.capabilities.usageSemantics === "per-step" &&
          (watermarkInputTokens > 0 || watermarkCacheReadTokens > 0 || watermarkCacheWriteTokens > 0)
        ) {
          hasWatermarkStep = true;
        }
      }
      rawToolCalls = cliRes.rawToolCalls;
      llmStepCount = cliRes.llmSteps;

      for (const s of cliRes.steps) {
        if (s.kind === "tool") {
          const isBlocked = s.state === "blocked";
          const isErr = s.state === "error";
          toolLedger.trace({
            name: s.title,
            status: isBlocked ? "blocked" : isErr ? "error" : "allowed",
            durationMs: s.durationMs || 0,
            summary:
              isBlocked || isErr
                ? [s.detail, s.outputPreview].filter(Boolean).join(" — ").slice(0, 260) || s.title
                : s.detail,
          });
          if (!isBlocked) {
            toolLedger.recordAudit({
              name: s.title,
              status: "allowed",
              summary: isErr ? `[失败] ${s.detail || s.title}` : s.detail || s.title,
            });
          }
        }
      }

      if (cliRes.aborted || turnSignal.aborted) {
        wasAborted = true;
        assistantText = (cliRes.text || streamedRawText).trim();
      } else if (cliRes.ok) {
        if (cliRes.sessionId) {
          this.kernel.setSegmentCliSessionId(
            roomId,
            context.segmentId,
            cliRes.sessionId,
            personaVersion || new Date().toISOString(),
            cliProviderMode,
            cliSessionAccountOwner,
          );
        }
        assistantText = cliRes.text;
        if (cliRes.interactivePrompt) {
          emitInteractivePrompt(cliRes.interactivePrompt);
        }
        if (!assistantText.trim() && !streamedRawText.trim() && !cliRes.interactivePrompt) {
          runError = "模型返回了空正文";
        } else {
          toolLedger.recordAudit({
            name: cliProviderMode === "gemini-cli" ? "agy-cli" : cliProviderMode,
            status: "allowed",
            summary: cliRes.resumed
              ? `复用本段 ${cliProviderMode} 会话 ${cliRes.sessionId.slice(0, 12)}`
              : `同步新开 ${cliProviderMode} 会话 ${cliRes.sessionId.slice(0, 12)}`,
          });
        }
      } else {
        // CLI/provider stderr can contain echoed credentials; scrub before it enters
        // assistantText/history below (and before any later persistence).
        runError =
          sanitizeErrorMessage(cliRes.error || `${cliProviderMode} 执行失败`, [
            turnLlmConfig.apiKey,
          ]) || `${cliProviderMode} 执行失败`;
        turnPermissionDenied = Boolean(cliRes.permissionDenied);
        turnPermissionTimedOut = Boolean(cliRes.permissionTimedOut);
        turnPermissionTimeoutReason = cliRes.permissionTimeoutReason;
        turnResourceDeferred = Boolean(cliRes.resourceDeferred);
        turnResourceDeferredKind = cliRes.resourceDeferredKind;
        turnAbortedMidTask = Boolean(cliRes.abortedMidTask);
        if (cliRes.outputTruncated) {
          outputTruncated = true;
        }
        if (cliRes.timedOut) {
          turnTimedOut = true;
          turnTimeoutReason = cliRes.timeoutReason || "idle";
          // Reset cached CLI session after a forced timeout so the next turn never resumes half-baked state
          this.kernel.clearSegmentCliSessionId(roomId, context.segmentId);
        }
        const partial = (cliRes.text || streamedRawText).trim();
        assistantText = partial
          ? `${partial}\n\n---\n⚠️ ${runError}`
          : `⚠️ ${runError}`;
      }
      }
    } else {
      // Branch B: pi-agent-core in-process runtime (9Router / ZenGate / OpenAI-compatible / Demo)
      const model = buildPiModel(turnLlmConfig);
      const useLive = isLiveModelApiConfig(turnLlmConfig);

      const schedulerEnabled = !options?.disabledContextPlugins?.includes("scheduler");
      const piInteractiveHint = isZhTurn
        ? [
            "【输出与排版规范】保留自然、直接的协作语气；长篇创作、深度方案与写入本地文件的完整交付物自动豁免篇幅压缩。其余对话严格遵循：1) 结论先行与防粘连：首句直出核心结论，省去开场铺垫、过程旁白与结尾复述；单段不超过 3 行；短要点（单条≤2行）用紧凑列表，长要点改用空行短段或小标题；超过 3 列或单元格较长的表格改用「**加粗标签**：一句话说明」的空行短段。2) 绘画与可视化创作先规划：当用户要求画图、设计海报、绘制 SVG 或制作 HTML 可视化时，必须先简述构图层次、色彩光影与提示词设计规划，再生成成品（优先落盘 .svg / .html 或输出带文件名的标准代码块），严禁无规划直接甩大段裸代码。3) 链接与文件归集（同一份清单只出现一次）：严禁输出 vertexaisearch、t.co、google.com/url 等重定向长链；**正文禁止把文件名排成一行文件名串**（不要把改动过的文件名罗列出来）——需要提某个文件时，只在句子里写 1~3 个行内短路径引用（如 `src/foo.ts:42`、`styles.css`），系统会自动渲染成可点击的文件引用 chip 并在右栏「文件树 › 本轮」定位到该行；只引用本轮确实改动或已存在的文件，不要编造路径；**不要输出 `### 相关文件` 清单**——改动/涉及的文件由系统自动汇总到右栏「文件树 › 本轮」，再列一遍就是重复；**不要在正文里手写 `### 交付成果` 清单**——本轮产出的图片/SVG/HTML/PDF 等成品由系统按文件自动汇总成消息底部的交付成果条（带缩略图、可点击预览），再写一遍就是重复；文末按需只保留一块：`### 参考来源`（仅当引用了外部网页，最多 3 条 `- [1] https://...` 裸规范直链）。",
            "【交互确认工具】当需求存在关键分叉需要用户从 2–4 个选项中选择、需要「是/否」执行前确认、或在计划模式下需要分步收集多个确认项时，优先调用 `ask_user_question` 工具，调用后简洁说明即可结束本轮等待用户选择。",
            "【算力与检索纪律】搜索代码优先用 `rg` 或窄子目录，禁止对宽父目录跑裸 `grep -rn`/`find`；严禁在同一对话或跨房并发拉起多个重视频渲染/编译任务（后端算力红绿灯会自动排队，忙时会在尾部播报占用实况）。",
            AUTONOMOUS_EXECUTION_POLICY_ZH,
            ...(schedulerEnabled
              ? [
                  '【定时提醒与后台复查工具】1) 用户明确提出提醒/备忘或定时任务时调用 `tedcub_schedule`（`purpose="user_task"`，纯提醒用 `mode="notify"`，要干活用 `mode="execute"`）；2) 若有预计超过 2 分钟的后台渲染/构建/脚本，必须用 `node "$TEDCUB_DETACH_SCRIPT" --log <日志绝对路径> -- <命令>` 脱离启动（勿用裸 `nohup … &`，会随本轮命令结束被整组回收），拿到 pid/logPath 后调用 `tedcub_schedule(purpose="self_check", mode="execute", kind="once", pid=..., logPath=..., delaySeconds=...)` 给自己设复查闹钟（首检 60–180s 抓早崩并测速，后续按进度外推 ETA×0.65 上限 600s）并立即结束本轮；日常对话无需调用。',
                ]
              : []),
          ].join("\n")
        : [
            "[Interactive Prompt Tool] When a task has key ambiguities requiring 2-4 choices, a Yes/No confirmation before execution, or multi-step plan clarifications, prefer calling `ask_user_question`, then conclude concisely and wait for the user's answer.",
            "[Host Resource & Search Hygiene] Prefer `rg` or targeted subdirectories over broad recursive `grep -rn`/`find`; never launch concurrent heavy video renders or native builds beyond host capacity (Tedcub's backend traffic-light gate serializes heavy slots and injects live tail alerts when busy).",
            AUTONOMOUS_EXECUTION_POLICY_EN,
            ...(schedulerEnabled
              ? [
                  '[Scheduled Tasks & Self-Check Timers] (1) Call `tedcub_schedule(purpose="user_task")` when the user asks for a reminder, memo, or scheduled job (`mode="notify"` for 0-token alerts, `mode="execute"` to act); (2) For >2 min background renders/builds/scripts, run detached with PID+log and call `tedcub_schedule(purpose="self_check", mode="execute", kind="once")` (60–180s first check, then clamp(ETA*0.65, 60, 600)) and end the turn cleanly; never call in casual chat.',
                ]
              : []),
          ].join("\n");

      const roomStableWorkDirForPi = this.kernel.resolveDefaultWorkDir(roomId);
      const activeWorkDirForPi = this.kernel.resolveDefaultWorkDir(roomId, userText);
      const projectRulesDisabled = this.isProjectRulesDisabledForRoom?.(roomId) === true;
      const loadedProjectRules = loadProjectRules(roomStableWorkDirForPi, {
        disabled: projectRulesDisabled,
      });
      // If the user explicitly referenced an external directory different from the room's stable
      // workspace, inject its extra project rules at the turn tail (piDynamicBlocks) so the static
      // system prompt prefix stays byte-frozen and preserves DeepSeek / OpenAI KV Prefix Cache.
      const extraWorkDirRules =
        activeWorkDirForPi && activeWorkDirForPi !== roomStableWorkDirForPi
          ? loadProjectRules(activeWorkDirForPi, { disabled: projectRulesDisabled })
          : null;
      // Keep builtinSkillsCatalogBlock consistent across turns within a segment so fast-path hits
      // on turn 2+ never drop the block and bust KV prefix cache for the whole conversation.
      const piSkillsCatalogBlock =
        context.windowMessages.length <= 1 && fastPathCheck.hit
          ? ""
          : builtinSkillsCatalogBlock ||
            buildBuiltinSkillsCatalogPrompt(turnLocale, options?.disabledContextPlugins);

      // Keep piSystemPrompt 100% static across turns within a segment to preserve Prefix KV Cache;
      // inject per-turn dynamic runtime state & context plugin blocks at turn tail.
      const piSystemPrompt = [
        context.systemPrompt,
        loadedProjectRules?.promptBlock || "",
        piSkillsCatalogBlock,
        piInteractiveHint,
      ]
        .filter(Boolean)
        .join("\n\n");
      const piDynamicBlocks = [
        context.dynamicTurnContext,
        extraContextPromptBlock,
        extraWorkDirRules?.promptBlock &&
        extraWorkDirRules.promptBlock !== loadedProjectRules?.promptBlock
          ? extraWorkDirRules.promptBlock
          : "",
      ]
        .filter((b): b is string => Boolean(b && b.trim()))
        .join("\n\n");
      const piTurnPrompt =
        useLive && piDynamicBlocks
          ? [
              piDynamicBlocks,
              "",
              isZhTurn ? "=== 当前用户消息 ===" : "=== Current User Message ===",
              promptText,
            ].join("\n")
          : promptText;

      let piPendingApprovalCount = 0;
      let piActiveToolCount = 0;
      let piTimedOut = false;
      let piTimeoutReason: "idle" | "tool_idle" | "max_wall_clock" | undefined;
      let piIdleTimer: NodeJS.Timeout | null = null;
      let piMaxWallTimer: NodeJS.Timeout | null = null;
      const {
        idleTimeoutMs: piIdleTimeoutMs,
        toolIdleTimeoutMs: piToolIdleTimeoutMs,
        maxTimeoutMs: piMaxTimeoutMs,
      } = resolveTurnTimeouts({});

      let triggerPiTimeout: ((reason: "idle" | "tool_idle" | "max_wall_clock") => void) | null = null;
      const pausePiIdleWatchdog = () => {
        if (piIdleTimer) {
          clearTimeout(piIdleTimer);
          piIdleTimer = null;
        }
      };
      const touchPiActivity = () => {
        if (piTimedOut || turnSignal.aborted || piPendingApprovalCount > 0 || !triggerPiTimeout) return;
        if (piIdleTimer) clearTimeout(piIdleTimer);
        const usingToolWindow = piActiveToolCount > 0;
        const waitMs = usingToolWindow ? piToolIdleTimeoutMs : piIdleTimeoutMs;
        piIdleTimer = setTimeout(() => {
          triggerPiTimeout?.(usingToolWindow ? "tool_idle" : "idle");
        }, waitMs);
      };

      const segProfileKey = `${roomId}:${context.segmentId}`;
      const turnRequestedToolProfile = resolveToolProfile(userText, context.room, {
        fastPath: fastPathCheck.hit,
        hasAttachments: Boolean(options?.attachments && options.attachments.length > 0),
      });
      const priorSegProfile = this.segmentToolProfiles.get(segProfileKey);
      // Monotonic latch within a segment: once promoted to "full", never flap back to "work"
      // mid-segment (changing the tools array invalidates DeepSeek / OpenAI KV prefix caches).
      const resolvedToolProfile =
        priorSegProfile === "full" || turnRequestedToolProfile === "full"
          ? "full"
          : turnRequestedToolProfile;
      if (this.segmentToolProfiles.size >= 200 && !this.segmentToolProfiles.has(segProfileKey)) {
        const oldestKey = this.segmentToolProfiles.keys().next().value;
        if (oldestKey) this.segmentToolProfiles.delete(oldestKey);
      }
      this.segmentToolProfiles.set(segProfileKey, resolvedToolProfile);
      const activePiLeases = new Map<string, () => void>();
      let piResourceDeferred = false;
      let piResourceDeferredKind: "heavy" | "scan" | undefined;

      const releasePiLease = (toolCallId: string) => {
        const rel = activePiLeases.get(toolCallId);
        if (rel) {
          activePiLeases.delete(toolCallId);
          rel();
        }
      };

      const guardAndAuthorizePiToolCall = async ({
        toolCall,
        args,
      }: {
        toolCall: { id: string; name: string };
        args: unknown;
      }): Promise<{ block: true; reason?: string } | undefined> => {
        // Pure UI/plan-progress & interactive question tools: zero side effects, always auto-allowed without audit spam.
        if (isPlanToolName(toolCall.name) || isInteractivePromptToolName(toolCall.name)) {
          return undefined;
        }
        const safeArgs = (args ?? {}) as Record<string, unknown>;
        const decision = this.kernel.guardToolCall(roomId, toolCall.name, safeArgs);
        if (!decision.allowed) {
          toolLedger.markBlocked(toolCall.id);
          toolLedger.recordAudit({
            name: toolCall.name,
            status: "blocked",
            summary: decision.reason || "命中 SOP 门禁拦截",
          });
          toolLedger.trace({
            name: toolCall.name,
            status: "blocked",
            durationMs: 0,
            summary: decision.reason,
          });
          emitStep({
            id: `tool_${toolCall.id}`,
            kind: "tool",
            title: `SOP 门禁拦截 · ${toolCall.name}`,
            detail: decision.reason,
            state: "blocked",
            durationMs: 0,
          });
          onEvent?.({
            type: "tool_end",
            toolName: toolCall.name,
            status: "blocked",
            durationMs: 0,
          });
          return { block: true, reason: decision.reason };
        }
        const { capability: piCapability, targetPaths: piTargetPaths, command: piCommand } =
          resolvePiToolCapabilityAndPaths(toolCall.name, safeArgs, activeWorkDirForPi);
        const authDecision = await this.authManager.authorize(
          {
            roomId,
            source: "harness-pi",
            toolName: toolCall.name,
            capability: piCapability,
            title: toolCall.name,
            command: piCommand,
            targetPaths: piTargetPaths,
            detail:
              args && typeof args === "object"
                ? JSON.stringify(args).slice(0, 140)
                : undefined,
          },
          {
            signal: turnSignal,
            onPending: (pendingReq) => {
              piPendingApprovalCount += 1;
              pausePiIdleWatchdog();
              onEvent?.({ type: "permission_request", request: pendingReq });
            },
          },
        );
        if (authDecision.requestId) {
          piPendingApprovalCount = Math.max(0, piPendingApprovalCount - 1);
          touchPiActivity();
          onEvent?.({
            type: "permission_resolved",
            requestId: authDecision.requestId,
            roomId,
            allowed: authDecision.allowed,
            decision: authDecision.decision,
            reason: authDecision.reason,
          });
        }
        if (!authDecision.allowed) {
          toolLedger.markBlocked(toolCall.id);
          toolLedger.recordAudit({
            name: toolCall.name,
            status: "blocked",
            summary: authDecision.reason,
          });
          toolLedger.trace({
            name: toolCall.name,
            status: "blocked",
            durationMs: 0,
            summary: authDecision.reason,
          });
          emitStep({
            id: `tool_${toolCall.id}`,
            kind: "tool",
            title: `授权策略拦截 · ${toolCall.name}`,
            detail: authDecision.reason,
            state: "blocked",
            durationMs: 0,
          });
          onEvent?.({
            type: "tool_end",
            toolName: toolCall.name,
            status: "blocked",
            durationMs: 0,
          });
          return { block: true, reason: authDecision.reason };
        }
        const resourceIntent = classifyResourceIntent(toolCall.name, piCommand, safeArgs);
        if (resourceIntent.kind !== "light") {
          const acq = await this.resourceGate.acquire({
            kind: resourceIntent.kind,
            roomId,
            ownerName: context.persona.name,
            label: resourceIntent.label,
            signal: turnSignal,
            onQueued: (snap) => {
              const holder = snap.holders[0];
              const waitNote = holder
                ? `${holder.ownerName || holder.roomId}: ${holder.label}`
                : snap.reason;
              onEvent?.({
                type: "status",
                text: isZhUi
                  ? `🚦 宿主机算力排队中（等待 ${waitNote}）…`
                  : `🚦 Host compute queued (waiting for ${waitNote})…`,
              });
              emitStep({
                id: `resource_queue_${toolCall.id}`,
                kind: "sop",
                title: isZhUi ? "算力红绿灯 · 自动排队" : "Host Traffic Light · Queued",
                detail: waitNote,
                state: "done",
              });
            },
          });
          if (!acq.granted) {
            const denyReason = acq.reason || "宿主机算力繁忙，已延后重任务";
            piResourceDeferred = true;
            piResourceDeferredKind = resourceIntent.kind;
            toolLedger.markBlocked(toolCall.id);
            toolLedger.recordAudit({ name: toolCall.name, status: "blocked", summary: denyReason });
            toolLedger.trace({ name: toolCall.name, status: "blocked", durationMs: 0, summary: denyReason });
            emitStep({
              id: `tool_${toolCall.id}`,
              kind: "tool",
              title: isZhUi ? `算力红绿灯延后 · ${toolCall.name}` : `Resource Gate Deferred · ${toolCall.name}`,
              detail: denyReason,
              state: "blocked",
              durationMs: 0,
            });
            onEvent?.({
              type: "tool_end",
              toolName: toolCall.name,
              status: "blocked",
              durationMs: 0,
            });
            return { block: true, reason: denyReason };
          }
          activePiLeases.set(toolCall.id, acq.release);
        }
        toolLedger.recordAudit({
          name: toolCall.name,
          status: "allowed",
          summary: "参数已通过 SOP 与授权策略核验",
        });
        return undefined;
      };

      const piTools = createNativeSopTools(this.kernel, roomId, {
            onPlanUpdate: emitPlan,
            onInteractivePrompt: emitInteractivePrompt,
            onFileMutation: recordPreImageMutation,
            personaId: context.persona.id,
            profile: resolvedToolProfile,
            enableScheduler: schedulerEnabled,
            iosSimulatorPlugin: this.iosSimulatorPlugin || undefined,
            coreCapabilities: this.coreCapabilities || undefined,
            workspaceHost: this.workspaceHost || undefined,
            runtimeHost: this.runtimeHost || undefined,
            onDispatchSubagents: async (tasks) => {
              const roomAuth = resolveEffectiveRoomAuth(
                this.kernel,
                this.authManager.getPolicy(),
                roomId,
              );
              const isReadonlyRoom = roomAuth?.authState.preset === "readonly";
              if (isReadonlyRoom && tasks.some((t) => t.role !== "explore")) {
                throw new Error(
                  "当前房间处于只读观察（readonly）策略，仅允许派生只读 explore 子代理，禁止派生 verify/worker 子代理。",
                );
              }
              const allCurrentTools = agent.state.tools;
              return runStatelessSubagents({
                tasks,
                model: agent.state.model,
                getApiKey: useLive ? () => turnLlmConfig.apiKey : undefined,
                streamFn: useLive ? streamSimple : createDemoStreamFn(context),
                beforeToolCall: guardAndAuthorizePiToolCall,
                onToolExecutionEnd: releasePiLease,
                allTools: allCurrentTools,
                workDir: activeWorkDirForPi,
                signal: turnSignal,
                onProgress: (ev) => {
                  const roleTag = ev.role === "explore" ? "Explore" : ev.role === "verify" ? "Verify" : "Worker";
                  onEvent?.({
                    type: "status",
                    text:
                      ev.state === "started"
                        ? `[子代理 ${roleTag}] 启动：${ev.goal.slice(0, 60)}`
                        : ev.state === "done"
                          ? `[子代理 ${roleTag}] 完成（${ev.detail || "OK"}）`
                          : ev.state === "error"
                            ? `[子代理 ${roleTag}] 异常：${ev.detail || "failed"}`
                            : `[子代理 ${roleTag}] ${ev.detail || "运行中…"}`,
                  });
                },
              });
            },
      });

      // Context Usage ledger for the in-process model runtime: add the blocks appended to the static
      // system prompt (project rules + skills catalog + output hints) and the tool JSON schemas.
      const piToolsChars = piTools.reduce((sum, t) => {
        try {
          return sum + JSON.stringify(t).length;
        } catch {
          return sum;
        }
      }, 0);
      const piRulesChars =
        (loadedProjectRules?.promptBlock ? loadedProjectRules.promptBlock.length : 0) + piInteractiveHint.length;
      promptBlocksChars = {
        ...basePromptBlocks,
        rules: basePromptBlocks.rules + piRulesChars,
        tools: piToolsChars,
      };

      const piThinkingLevel =
        turnLlmConfig.reasoningEffort && turnLlmConfig.reasoningEffort !== "default"
          ? mapEffortForPiHarness(turnLlmConfig.reasoningEffort)
          : "off";

      const agent: Agent = new Agent({
        sessionId: `${roomId}:${context.segmentId}`,
        initialState: {
          systemPrompt: piSystemPrompt,
          model,
          thinkingLevel: piThinkingLevel,
          tools: piTools,
          messages: toPiHistory(
            context.windowMessages,
            userMessage.id,
            turnLlmConfig.apiProtocol,
            resolveUpload,
          ),
        },
        getApiKey: useLive ? () => turnLlmConfig.apiKey : undefined,
        // pi-agent-core 1.x no longer defaults to pi-ai's `streamSimple`; pass it explicitly.
        streamFn: useLive ? streamSimple : createDemoStreamFn(context),
        // In-turn watermark & multimodal cost gate (model-API actuator):
        // 1) Evict stale multimodal image frames (retain latest 2 frames verbatim; cache-friendly stubs)
        // 2) Dehydrate older noisy DOM/AX observation snapshots into compact Membrane capsules
        // 3) Fold oldest tool outputs once payload crosses emergency watermark (transcript stays lossless)
        transformContext: async (messages) => {
          const ctxCfg = this.kernel.getContextConfig();
          const resolvedSoft = resolveEffectiveSoftTokenLimit({
            mode: ctxCfg.rolloverSoftTokenMode ?? "auto",
            configuredLimit: ctxCfg.rolloverSoftTokenLimit,
            provider: turnLlmConfig.mode,
            model: turnLlmConfig.model,
            modelTokenOverrides: ctxCfg.modelTokenOverrides,
          }).effectiveLimit;
          const rawMsgs = messages as unknown as Array<{ role?: string; toolName?: string; content?: unknown }>;
          const evicted = evictStaleImageFrames(rawMsgs, 2);
          const dehydrated = dehydrateStaleObservationToolResults(evicted, 2);
          return foldStaleToolResults(
            dehydrated,
            computeEmergencyWatermark(
              ctxCfg.rolloverSoftTokenLimit >= 10_000 ? resolvedSoft : ctxCfg.rolloverSoftTokenLimit,
            ),
          ) as unknown as typeof messages;
        },
        beforeToolCall: guardAndAuthorizePiToolCall,
      });

      let piThinkingBuf = "";
      let piThinkingStartedAt = 0;
      const piInitStartedAt = Date.now();
      const piToolDetails = new Map<string, string | undefined>();

      const formatPiToolDetail = (args: unknown): string | undefined => {
        if (!args || typeof args !== "object") return undefined;
        const rec = args as Record<string, unknown>;
        const cmd = rec.CommandLine || rec.command || rec.cmd;
        if (typeof cmd === "string" && cmd.trim()) {
          return cmd.trim().slice(0, 140);
        }
        const filePath =
          rec.AbsolutePath || rec.Path || rec.path || rec.filePath || rec.file_path || rec.TargetFile;
        if (typeof filePath === "string" && filePath.trim()) {
          const trimmed = filePath.trim();
          const parts = trimmed.split(/[\\/]/).filter(Boolean);
          const shortPath = parts.length > 2 ? `…/${parts.slice(-2).join("/")}` : trimmed;
          const num = (v: unknown): number | undefined => {
            if (typeof v === "number" && Number.isFinite(v)) return Math.trunc(v);
            if (typeof v === "string" && /^\d+$/.test(v.trim())) return Number.parseInt(v.trim(), 10);
            return undefined;
          };
          const startLine = num(rec.StartLine ?? rec.startLine ?? rec.start_line ?? rec.line_start);
          const endLine = num(rec.EndLine ?? rec.endLine ?? rec.end_line ?? rec.line_end);
          let rangeSuffix = "";
          if (startLine !== undefined || endLine !== undefined) {
            rangeSuffix =
              startLine !== undefined && endLine !== undefined
                ? ` (L${startLine}-${endLine})`
                : startLine !== undefined
                  ? ` (L${startLine}+)`
                  : ` (L1-${endLine})`;
          } else {
            const offset = num(rec.offset ?? rec.Offset);
            const limit = num(rec.limit ?? rec.Limit);
            if (offset !== undefined || limit !== undefined) {
              const rp: string[] = [];
              if (offset !== undefined) rp.push(`offset=${offset}`);
              if (limit !== undefined) rp.push(`limit=${limit}`);
              rangeSuffix = ` (${rp.join(",")})`;
            }
          }
          return `${shortPath}${rangeSuffix}`;
        }
        const preferred =
          rec.target ||
          rec.query ||
          rec.url ||
          rec.topic;
        if (typeof preferred === "string" && preferred.trim()) {
          return preferred.trim().slice(0, 140);
        }
        const keys = Object.keys(rec).slice(0, 3);
        if (keys.length === 0) return undefined;
        return keys
          .map((k) => {
            const v = rec[k];
            const s = typeof v === "string" ? v : JSON.stringify(v);
            return `${k}=${(s || "").slice(0, 36)}`;
          })
          .join(", ");
      };

      const extractPiToolOutput = (result: unknown): string | undefined => {
        if (!result || typeof result !== "object") return undefined;
        const content = (result as { content?: Array<{ type?: string; text?: string }> }).content;
        if (!Array.isArray(content)) return undefined;
        const joined = content
          .filter((c) => c?.type === "text" && typeof c.text === "string")
          .map((c) => c.text!.trim())
          .filter(Boolean)
          .join("\n")
          .trim();
        if (!joined) return undefined;
        return joined.length > 420 ? `${joined.slice(0, 420)}\n…` : joined;
      };

      const closePiTransientSteps = () => {
        for (const tid of ["pi_model_init", "pi_next_plan"]) {
          const s = stepsMap.get(tid);
          if (s && s.state === "active") {
            emitStep({
              ...s,
              state: "done",
              durationMs: Date.now() - piInitStartedAt,
            });
          }
        }
      };

      emitStep({
        id: "pi_model_init",
        kind: "thinking",
        title: isZhUi ? "模型思考与规划" : "Thinking & planning",
        detail: model.id,
        state: "active",
      });

      const piProgressMonitor = new TurnProgressMonitor({
        maxConsecutiveSameError: 5,
        pollingSpinWindow: 18,
      });
      let piAndonTrippedReason: string | null = null;

      const unsubscribe = agent.subscribe((ev) => {
        touchPiActivity();
        if (ev.type === "message_end") {
          try {
            const msg = (ev as unknown as {
              message?: {
                role?: string;
                usage?: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number };
              };
            }).message;
            if (msg?.role === "assistant" && msg.usage) {
              const inTok = Math.max(0, Number(msg.usage.input) || 0);
              const outTok = Math.max(0, Number(msg.usage.output) || 0);
              const crTok = Math.max(0, Number(msg.usage.cacheRead) || 0);
              const cwTok = Math.max(0, Number(msg.usage.cacheWrite) || 0);
              const stepWindow = inTok + crTok + cwTok;
              if (stepWindow > 0) {
                const prev = this.liveTurnContextUsage.get(roomId);
                this.liveTurnContextUsage.set(roomId, {
                  segmentId: context.segmentId,
                  windowTokens: Math.round(stepWindow),
                  inputTokens: inTok,
                  cacheReadTokens: crTok,
                  cacheWriteTokens: cwTok,
                  outputTokens: outTok,
                  stepCount: (prev?.stepCount ?? 0) + 1,
                  updatedAt: new Date().toISOString(),
                });
              }
            }
          } catch {
            // Never let live telemetry interfere with a running turn.
          }
          return;
        }
        if (ev.type === "message_update") {
          const ame = ev.assistantMessageEvent as Record<string, any>;
          if (ame.type === "thinking_delta" && typeof ame.delta === "string" && ame.delta) {
            closePiTransientSteps();
            if (!piThinkingStartedAt) piThinkingStartedAt = Date.now();
            piThinkingBuf = (piThinkingBuf + ame.delta).slice(-2400);
            const lines = piThinkingBuf
              .split("\n")
              .map((l) => l.trim())
              .filter(Boolean);
            emitStep({
              id: "pi_thinking",
              kind: "thinking",
              title: isZhUi ? "深度推理中" : "Deep reasoning",
              detail: lines[lines.length - 1]?.slice(0, 120),
              outputPreview: piThinkingBuf.trim(),
              state: "active",
            });
          } else if (ame.type === "text_delta" && ame.delta) {
            closePiTransientSteps();
            if (piThinkingStartedAt && stepsMap.get("pi_thinking")?.state === "active") {
              const prevThink = stepsMap.get("pi_thinking")!;
              emitStep({
                ...prevThink,
                title: isZhUi ? "推理过程" : "Reasoning",
                state: "done",
                durationMs: Date.now() - piThinkingStartedAt,
              });
            }
            if (ttftMs === null) {
              ttftMs = Date.now() - tLlmStart;
            }
            streamedRawText += ame.delta;
            emitCleanDelta(ame.delta);
          }
        } else if (ev.type === "tool_execution_start") {
          if (isPlanToolName(ev.toolName) || isInteractivePromptToolName(ev.toolName)) return;
          piActiveToolCount += 1;
          touchPiActivity();
          closePiTransientSteps();
          toolLedger.markToolStart(ev.toolCallId);
          const detail = formatPiToolDetail((ev as Record<string, unknown>).args);
          piToolDetails.set(ev.toolCallId, detail);
          emitStep({
            id: `tool_${ev.toolCallId}`,
            kind: "tool",
            title: `${isZhUi ? "执行工具" : "Tool"} · ${ev.toolName}`,
            detail,
            state: "active",
          });
          onEvent?.({ type: "tool_start", toolName: ev.toolName, detail });
        } else if (ev.type === "tool_execution_end") {
          const activeLeaseRelease = activePiLeases.get(ev.toolCallId);
          if (activeLeaseRelease) {
            activePiLeases.delete(ev.toolCallId);
            activeLeaseRelease();
          }
          if (isPlanToolName(ev.toolName)) return;
          if (!isInteractivePromptToolName(ev.toolName)) {
            piActiveToolCount = Math.max(0, piActiveToolCount - 1);
            touchPiActivity();
          }
          if (isInteractivePromptToolName(ev.toolName)) {
            closePiTransientSteps();
            if (latestInteractivePrompt) {
              const qCount = latestInteractivePrompt.questions.length;
              emitStep({
                id: `pi_ask_${ev.toolCallId}`,
                kind: "status",
                title:
                  qCount > 1
                    ? isZhUi
                      ? `向你确认 ${qCount} 个问题`
                      : `Confirming ${qCount} questions`
                    : isZhUi
                      ? "等待你的确认"
                      : "Waiting for your confirmation",
                detail: latestInteractivePrompt.questions[0]?.question.slice(0, 80),
                state: "done",
              });
              onEvent?.({
                type: "status",
                text: isZhUi ? "等待你的选择与确认…" : "Waiting for your choice…",
              });
            }
            return;
          }
          const dur = toolLedger.elapsedMs(ev.toolCallId);
          if (!toolLedger.isBlocked(ev.toolCallId)) {
            const detail = piToolDetails.get(ev.toolCallId);
            const rawToolResult = (ev as Record<string, unknown>).result as
              | { details?: { ok?: boolean; timedOut?: boolean; spawnError?: boolean; aborted?: boolean } }
              | undefined;
            const outputPreview = extractPiToolOutput(rawToolResult);
            const rawToolFailed = Boolean(ev.isError) || rawToolResult?.details?.ok === false;
            const isShellTool = ev.toolName === "run_command" || ev.toolName === "bash";
            const isOutputTokenLimitTruncation =
              !isShellTool &&
              Boolean(outputPreview) &&
              /hit the output token limit|arguments may be truncated/i.test(outputPreview || "");
            // Keep UI timeline aligned with upstream 0.1.36: routine non-zero shell exit codes
            // during debugging/probing stay "done" (exit code & stderr remain in output), while
            // hard failures (thrown error, spawn error, timeout, abort) still surface as "error".
            // Truncated tool calls intercepted by Pi on stopReason=length are handled by the
            // bounded auto-continuation loop and should not pollute tool-error diagnostics.
            // `rawToolFailed` continues feeding `piProgressMonitor` (`rawError`) for Andon loop halting.
            const uiToolFailed = isShellTool
              ? Boolean(ev.isError) ||
                rawToolResult?.details?.timedOut === true ||
                rawToolResult?.details?.spawnError === true ||
                rawToolResult?.details?.aborted === true
              : !isOutputTokenLimitTruncation &&
                (Boolean(ev.isError) ||
                  (rawToolResult?.details?.ok === false && !isBenignToolProbeMiss(ev.toolName, outputPreview)));
            const tripped = piProgressMonitor.recordToolResult({
              toolName: ev.toolName,
              detail,
              outputPreview,
              isError: uiToolFailed,
              rawError: rawToolFailed,
            });
            try {
              this.runtimeHost?.evolution?.onToolOutcome?.({
                roomId: room.id,
                toolName: ev.toolName,
                ok: !rawToolFailed,
                errorSignature: rawToolFailed ? (outputPreview || detail || "tool_error") : undefined,
              });
            } catch {
              // non-fatal telemetry
            }
            const faultAttr = rawToolFailed
              ? classifyToolFaultLayer(ev.toolName, outputPreview || detail || "")
              : null;
            this.kernel.recordRoomExecutionEvidence(roomId, {
              lastToolName: ev.toolName,
              lastToolOk: !rawToolFailed,
              andonActive: Boolean(tripped),
              lastFaultLayer: tripped?.faultLayer ?? faultAttr?.layer,
            });
            toolLedger.trace({
              name: ev.toolName,
              status: uiToolFailed ? "error" : "allowed",
              durationMs: dur,
              summary: uiToolFailed
                ? [detail, outputPreview].filter(Boolean).join(" — ").slice(0, 260) || ev.toolName
                : detail,
            });
            emitStep({
              id: `tool_${ev.toolCallId}`,
              kind: "tool",
              title: `${isZhUi ? "执行工具" : "Tool"} · ${ev.toolName}`,
              detail,
              outputPreview,
              state: uiToolFailed ? "error" : "done",
              durationMs: dur,
            });
            onEvent?.({
              type: "tool_end",
              toolName: ev.toolName,
              status: uiToolFailed ? "error" : "allowed",
              durationMs: dur,
            });
            if (tripped && !piAndonTrippedReason) {
              piAndonTrippedReason = tripped.reason;
              pausePiIdleWatchdog();
              emitStep({
                id: "pi_andon_breaker",
                kind: "status",
                title: isZhUi
                  ? `安灯熔断止损 · ${tripped.faultLayer || "runtime"}`
                  : `Andon Circuit Breaker · ${tripped.faultLayer || "runtime"}`,
                detail: tripped.reason.slice(0, 160),
                state: "error",
              });
              onEvent?.({
                type: "status",
                text: tripped.reason,
              });
              try {
                agent.abort();
              } catch {
                // ignore
              }
              return;
            }
            emitStep({
              id: "pi_next_plan",
              kind: "thinking",
              title: uiToolFailed
                ? isZhUi
                  ? "处理工具报错并调整路径"
                  : "Handling tool error & adjusting plan"
                : isZhUi
                  ? "消化工具结果并规划下一步"
                  : "Reviewing tool output & planning next step",
              detail: detail
                ? isZhUi
                  ? `基于「${detail.slice(0, 60)}」继续处理`
                  : `Continuing from "${detail.slice(0, 60)}"`
                : isZhUi
                  ? `基于 ${ev.toolName} 返回结果继续处理`
                  : `Continuing from ${ev.toolName} result`,
              state: "active",
            });
          }
        }
      });

      const onAgentAbort = () => {
        pausePiIdleWatchdog();
        try {
          agent.abort();
        } catch {
          // ignore
        }
      };
      triggerPiTimeout = (reason) => {
        if (piTimedOut || turnSignal.aborted) return;
        piTimedOut = true;
        piTimeoutReason = reason;
        pausePiIdleWatchdog();
        const limitMs =
          reason === "idle"
            ? piIdleTimeoutMs
            : reason === "tool_idle"
              ? piToolIdleTimeoutMs
              : piMaxTimeoutMs;
        const secs = Math.round(limitMs / 1000);
        onEvent?.({
          type: "status",
          text:
            reason === "idle"
              ? `执行无响应超时 (连续 ${secs}s 无进展)，正在中止…`
              : reason === "tool_idle"
                ? `工具执行无响应超时 (连续 ${secs}s 无进展)，正在中止…`
                : `长任务达到单轮最长执行上限 (${Math.round(secs / 60)} 分钟)，正在中止…`,
        });
        try {
          agent.abort();
        } catch {
          // ignore
        }
      };

      const priorAssistantCount = agent.state.messages.filter(
        (m): m is AssistantMessage => m.role === "assistant",
      ).length;
      const lengthLimits = resolveLengthContinuationLimits();
      const lengthContinuationState = createLengthContinuationState();
      const lengthContinuationChunks: string[] = [];
      let lengthContinuationsUsed = 0;
      let lengthStopDecision: Extract<LengthContinuationDecision, { allow: false }> | null = null;

      if (turnSignal.aborted) {
        wasAborted = true;
      } else {
        turnSignal.addEventListener("abort", onAgentAbort, { once: true });
        touchPiActivity();
        piMaxWallTimer = setTimeout(() => {
          triggerPiTimeout?.("max_wall_clock");
        }, piMaxTimeoutMs);
        const isTransientNetworkError = (err: unknown): boolean => {
          const msg = err instanceof Error ? err.message : String(err ?? "");
          return /ECONNRESET|ETIMEDOUT|EPIPE|EAI_AGAIN|ENOTFOUND|fetch failed|socket hang up|premature close|terminated|network|429|502|503|504|rate.?limit|overloaded/i.test(
            msg,
          );
        };
        try {
          const prePromptMessages = [...agent.state.messages];
          let didOverflowRecovery = false;
          try {
            await agent.prompt(piTurnPrompt);
          } catch (firstErr) {
            if (
              !didOverflowRecovery &&
              !piTimedOut &&
              !turnSignal.aborted &&
              !piAndonTrippedReason &&
              isContextOverflowError(firstErr instanceof Error ? firstErr.message : String(firstErr ?? ""))
            ) {
              didOverflowRecovery = true;
              const rawErrText = firstErr instanceof Error ? firstErr.message : String(firstErr ?? "");
              const parsedLimit = parseContextWindowFromError(rawErrText);
              const fallbackTarget = Math.max(4096, Math.floor((parsedLimit ?? 32_768) * 0.55));
              const compacted = foldStaleToolResults(
                evictStaleImageFrames(
                  prePromptMessages as unknown as Array<{ role?: string; toolName?: string; content?: unknown }>,
                  1,
                ),
                fallbackTarget,
                2,
              );
              agent.state.messages = compacted as unknown as typeof agent.state.messages;
              onEvent?.({
                type: "status",
                text: isZhUi
                  ? `检测到上下文窗口超限${parsedLimit ? `（上限 ${parsedLimit.toLocaleString()} tokens）` : ""}，已自动折叠早期工具输出并单次重试…`
                  : `Context window overflow detected${parsedLimit ? ` (limit ${parsedLimit.toLocaleString()} tokens)` : ""}; compacting older tool outputs and retrying once…`,
              });
              touchPiActivity();
              await agent.prompt(piTurnPrompt);
            } else if (
              !piTimedOut &&
              !turnSignal.aborted &&
              !piAndonTrippedReason &&
              toolLedger.audit.length === 0 &&
              !streamedRawText.trim() &&
              isTransientNetworkError(firstErr)
            ) {
              const backup =
                turnLlmConfig.mode === "openai-compatible"
                  ? this.standaloneBackupResolver?.() ?? null
                  : null;
              if (backup && backup.baseUrl) {
                const backupModelId = backup.defaultModel || backup.models?.[0] || turnLlmConfig.model;
                const backupPiModel = buildPiModel({
                  apiProtocol: backup.apiProtocol,
                  apiVersion: backup.apiVersion,
                  baseUrl: backup.baseUrl,
                  model: backupModelId,
                  clientCompatibility: backup.clientCompatibility,
                  headers: backup.headers,
                  modelMetadata: backup.modelMetadata,
                  reasoningEffort: turnLlmConfig.reasoningEffort,
                });
                agent.state.model = backupPiModel;
                agent.state.messages = [...prePromptMessages];
                turnLlmConfig = {
                  ...turnLlmConfig,
                  apiProtocol: backup.apiProtocol,
                  apiVersion: backup.apiVersion,
                  baseUrl: backup.baseUrl,
                  apiKey: backup.apiKey ?? "",
                  model: backupModelId,
                };
                onEvent?.({
                  type: "status",
                  text: isZhUi
                    ? `主通道异常，已自动切换至备用独立 API「${backup.name}」(${backupModelId}) 继续执行…`
                    : `Primary channel failed; switched to backup API "${backup.name}" (${backupModelId})…`,
                });
                touchPiActivity();
                await agent.prompt(piTurnPrompt);
              } else {
                pausePiIdleWatchdog();
                const recovery = await waitForNetworkRecovery({
                  probeUrl: turnLlmConfig.baseUrl,
                  signal: turnSignal,
                  maxWaitMs: 90_000,
                  onProgress: ({ attempt, waitSec }) => {
                    onEvent?.({
                      type: "status",
                      text: isZhUi
                        ? `检测到断网/连接波动，${waitSec}s 后自动检测网络恢复（第 ${attempt} 次）…`
                        : `Network interrupted; probing recovery in ${waitSec}s (attempt ${attempt})…`,
                    });
                  },
                });
                if (!recovery.recovered) {
                  throw firstErr;
                }
                agent.state.messages = [...prePromptMessages];
                onEvent?.({
                  type: "status",
                  text: isZhUi
                    ? `网络已恢复（等待 ${(recovery.waitedMs / 1000).toFixed(1)}s），正在自动续跑当前任务…`
                    : `Network restored (${(recovery.waitedMs / 1000).toFixed(1)}s); resuming task…`,
                });
                touchPiActivity();
                await agent.prompt(piTurnPrompt);
              }
            } else if (
              !piTimedOut &&
              !turnSignal.aborted &&
              !piAndonTrippedReason &&
              isLikelyNetworkDisconnectError(firstErr)
            ) {
              pausePiIdleWatchdog();
              const recovery = await waitForNetworkRecovery({
                probeUrl: turnLlmConfig.baseUrl,
                signal: turnSignal,
                maxWaitMs: 120_000,
                onProgress: ({ attempt, waitSec }) => {
                  onEvent?.({
                    type: "status",
                    text: isZhUi
                      ? `任务执行中断网，${waitSec}s 后自动检测网络恢复并断点续跑（第 ${attempt} 次）…`
                      : `Disconnected mid-turn; probing recovery in ${waitSec}s (attempt ${attempt})…`,
                  });
                },
              });
              if (!recovery.recovered) {
                throw firstErr;
              }
              onEvent?.({
                type: "status",
                text: isZhUi
                  ? `网络已恢复（耗时 ${(recovery.waitedMs / 1000).toFixed(1)}s），保留已完成工具结果继续推进…`
                  : `Network restored; continuing from last completed step…`,
              });
              touchPiActivity();
              await agent.prompt(
                isZhTurn
                  ? "刚才网络短暂中断现已恢复。请承接你之前已完成的工具调用与上下文，继续推进未完成步骤并给出最终结果（不要重复已经成功执行的写操作）。"
                  : "Network briefly disconnected and has now recovered. Continue seamlessly from your completed tool results without repeating already-applied edits.",
              );
            } else {
              throw firstErr;
            }
          }
          // Bounded, bucketed in-turn auto-continuation when the model hits max_tokens (stopReason=length).
          // Separate caps for text vs. toolCall vs. thinking truncations plus a cold-cache uncached
          // input circuit breaker prevent runaway context re-sends on relays without KV caching.
          const extractAsstText = (msg: AssistantMessage): string =>
            msg.content
              .filter((c): c is { type: "text"; text: string } => c.type === "text")
              .map((c) => c.text)
              .join("");
          while (
            !piTimedOut &&
            !turnSignal.aborted &&
            !piAndonTrippedReason
          ) {
            const turnAssts = agent.state.messages
              .filter((m): m is AssistantMessage => m.role === "assistant")
              .slice(priorAssistantCount);
            const curLast = turnAssts[turnAssts.length - 1];
            if (!curLast || curLast.errorMessage || curLast.stopReason !== "length") {
              break;
            }
            const chunkText = extractAsstText(curLast);
            const chunkTrimmed = chunkText.trim();
            const truncatedToolNames = extractTruncatedToolNames(curLast.content);
            const hasTruncatedToolCall = curLast.content.some((c) => c.type === "toolCall");
            const hasThinking = curLast.content.some((c) => c.type === "thinking");
            const kind = classifyLengthTruncation({
              hasTruncatedToolCall,
              chunkTrimmed,
              hasThinking,
            });
            const hasOnlyThinking = kind === "thinking";
            const decision = evaluateLengthContinuation(
              lengthContinuationState,
              {
                kind,
                chunkTrimmed,
                usage: curLast.usage,
                toolNames: truncatedToolNames,
              },
              lengthLimits,
            );
            if (chunkTrimmed && chunkTrimmed !== lengthContinuationState.prevChunkTrimmed) {
              lengthContinuationChunks.push(chunkText);
            }
            if (!decision.allow) {
              lengthStopDecision = decision;
              break;
            }
            recordLengthContinuation(lengthContinuationState, decision, chunkTrimmed);
            const toolNamesLabel = truncatedToolNames.join(", ");
            // If a tool call JSON was cut off mid-stream AND no toolResult messages follow it yet,
            // strip the orphaned toolCall block before prompting again so strict OpenAI/DeepSeek APIs
            // do not reject the follow-up with HTTP 400 (missing tool_call_id response).
            // Preserve the truncated tool name(s) so the model knows which call overflowed.
            if (hasTruncatedToolCall) {
              const lastIdx = agent.state.messages.lastIndexOf(curLast);
              if (lastIdx === agent.state.messages.length - 1 && lastIdx >= 0) {
                const textOnlyBlocks = curLast.content.filter((c) => c.type === "text");
                const markerText = isZhTurn
                  ? toolNamesLabel
                    ? `[上一次工具调用(${toolNamesLabel})因达到输出上限被截断，未执行]`
                    : "[上一次工具调用因达到输出上限被截断，未执行]"
                  : toolNamesLabel
                    ? `[Previous tool call (${toolNamesLabel}) truncated at max_tokens before execution]`
                    : "[Previous tool call truncated at max_tokens before execution]";
                const sanitizedLast: AssistantMessage = {
                  ...curLast,
                  content:
                    textOnlyBlocks.length > 0
                      ? [...textOnlyBlocks, { type: "text", text: `\n${markerText}` }]
                      : [{ type: "text", text: markerText }],
                };
                const nextMsgs = [...agent.state.messages];
                nextMsgs[lastIdx] = sanitizedLast;
                agent.state.messages = nextMsgs;
              }
            }
            lengthContinuationsUsed = lengthContinuationState.totalUsed;
            const effectiveTotalLabel = decision.effectiveMaxTotal;
            emitStep({
              id: `pi_length_continue_${lengthContinuationsUsed}`,
              kind: "thinking",
              title: isZhUi
                ? `输出达单次上限，自动无缝续写 (${lengthContinuationsUsed}/${effectiveTotalLabel})`
                : `Output limit reached, auto-continuing (${lengthContinuationsUsed}/${effectiveTotalLabel})`,
              detail: hasTruncatedToolCall
                ? isZhUi
                  ? `工具参数${toolNamesLabel ? `（${toolNamesLabel}）` : ""}被截断，自动提示拆分写入并续跑`
                  : `Tool arguments${toolNamesLabel ? ` (${toolNamesLabel})` : ""} truncated; guiding model to split output`
                : hasOnlyThinking
                  ? isZhUi
                    ? "推理过程耗尽单次上限，自动提示精简思考并直接输出正文"
                    : "Reasoning exhausted output cap; guiding direct answer"
                  : isZhUi
                    ? "复用当前 KV 缓存紧接中断处续写剩余内容"
                    : "Continuing seamlessly from warm KV prefix cache",
              state: "done",
            });
            onEvent?.({
              type: "status",
              text: isZhUi
                ? `单次输出已达上限，正在自动无缝续写（${lengthContinuationsUsed}/${effectiveTotalLabel}）…`
                : `Single output cap reached; continuing seamlessly (${lengthContinuationsUsed}/${effectiveTotalLabel})…`,
            });
            touchPiActivity();
            await agent.prompt(
              hasTruncatedToolCall
                ? isZhTurn
                  ? `你上一次输出（含工具调用${toolNamesLabel ? ` ${toolNamesLabel} ` : ""}参数）达到单次 max_tokens 上限被截断，该工具调用未执行。请减小单次输出体积（例如写大文件时先用 write_file 写主干框架，再用 edit_file 分段补全），直接继续完成任务。`
                  : `Your previous output (including tool call${toolNamesLabel ? ` ${toolNamesLabel}` : ""} arguments) hit max_tokens and was truncated before execution. Split the operation into smaller chunks (e.g., write a concise skeleton with write_file then incrementally expand with edit_file) and continue.`
                : hasOnlyThinking
                  ? isZhTurn
                    ? "你上一轮推理思考耗尽了单次 max_tokens 输出上限，尚未输出最终正文。请大幅精简思考过程，不要重复分析，直接输出简洁明确的最终正文或拆分为更小的工具调用。"
                    : "Your previous reasoning consumed the entire max_tokens output limit before emitting the answer. Keep reasoning minimal and directly output the final answer or split into smaller tool calls."
                  : isZhTurn
                    ? "你的上一条回复达到单次 max_tokens 上限被截断。请紧接中断处直接继续输出剩余内容，不要重复已输出的部分，也不要道歉或解释。"
                    : "Your previous response hit max_tokens and was truncated. Continue directly from where you stopped without repeating prior text or apologizing.",
            );
          }
          if (
            shouldTriggerSteerAutoContinue({
              steerContinuation: options?.steerContinuation,
              steerMode: options?.steerMode as SteerMode | undefined,
              aborted: turnSignal.aborted,
              timedOut: piTimedOut,
              toolCallCount: toolLedger.audit.length,
              checkpoint: activeSteerCheckpoint,
              latestPlan,
              userText,
            })
          ) {
            emitStep({
              id: "steer_auto_continue",
              kind: "sop",
              title: isZhTurn ? "插话已回应 · 自动调整方案并继续推进" : "Interjection answered · continuing adjusted plan",
              detail: isZhTurn
                ? "检测到原任务尚未收尾，已触发自动续跑守卫"
                : "Detected remaining unfinished task; nudging agent to continue execution",
              state: "done",
            });
            touchPiActivity();
            await agent.prompt(
              isZhTurn
                ? "你已简短回应了用户的插话。现在请不要停下，请立即根据最新情况调整原方案，并直接调用所需工具继续推进剩余未完成任务，直到全部目标达成。"
                : "You have answered the user's interjection. Do not stop here — immediately adjust the plan based on the new information and invoke tools to execute all remaining unfinished steps until the goal is complete.",
            );
          }
        } catch (err) {
          if (piAndonTrippedReason) {
            runError = piAndonTrippedReason;
          } else if (piTimedOut) {
            const timeoutWindowMs =
              piTimeoutReason === "idle"
                ? piIdleTimeoutMs
                : piTimeoutReason === "tool_idle"
                  ? piToolIdleTimeoutMs
                  : piMaxTimeoutMs;
            const secs = Math.round(timeoutWindowMs / 1000);
            runError =
              piTimeoutReason === "idle"
                ? `执行无响应超时 (连续 ${secs}s 无进展)，已自动中止`
                : piTimeoutReason === "tool_idle"
                  ? `工具执行长时间无输出超时 (连续 ${secs}s 无进展)，已自动中止`
                  : `长任务达到单轮最长上限 (${Math.round(secs / 60)} 分钟)，已自动中止`;
          } else if (turnSignal.aborted) {
            wasAborted = true;
          } else {
            // Scrub the active API key (and generic token shapes) at the point the raw
            // provider/network error is read, BEFORE runError can feed any text/history.
            runError = sanitizeErrorMessage((err as Error).message, [turnLlmConfig.apiKey]);
          }
        } finally {
          for (const rel of activePiLeases.values()) {
            try {
              rel();
            } catch {
              // ignore
            }
          }
          activePiLeases.clear();
          triggerPiTimeout = null;
          pausePiIdleWatchdog();
          if (piMaxWallTimer) {
            clearTimeout(piMaxWallTimer);
            piMaxWallTimer = null;
          }
          turnSignal.removeEventListener("abort", onAgentAbort);
          unsubscribe();
          this.liveTurnContextUsage.delete(roomId);
          closePiTransientSteps();
          const lingeringThink = stepsMap.get("pi_thinking");
          if (lingeringThink && lingeringThink.state === "active") {
            emitStep({
              ...lingeringThink,
              title: isZhUi ? "推理过程" : "Reasoning",
              state: "done",
              durationMs: piThinkingStartedAt ? Date.now() - piThinkingStartedAt : undefined,
            });
          }
        }
      }

      if (piAndonTrippedReason && !runError) {
        runError = piAndonTrippedReason;
      }
      if (piTimedOut) {
        turnTimedOut = true;
        turnTimeoutReason = piTimeoutReason || "idle";
      }
      if (piTimedOut && !runError) {
        const limitMs =
          piTimeoutReason === "idle"
            ? piIdleTimeoutMs
            : piTimeoutReason === "tool_idle"
              ? piToolIdleTimeoutMs
              : piMaxTimeoutMs;
        const secs = Math.round(limitMs / 1000);
        runError =
          piTimeoutReason === "idle"
            ? `执行无响应超时 (连续 ${secs}s 无进展)，已自动中止`
            : piTimeoutReason === "tool_idle"
              ? `工具执行长时间无响应 (连续 ${secs}s 无进展)，已自动中止`
              : `长任务达到单轮最长上限 (${Math.round(secs / 60)} 分钟)，已自动中止`;
      }

      if ((wasAborted || turnSignal.aborted) && !piTimedOut && !piAndonTrippedReason) {
        unsubscribe();
        wasAborted = true;
      }

      const assistantMessages = agent.state.messages
        .filter((m): m is AssistantMessage => m.role === "assistant")
        .slice(priorAssistantCount);
      const lastAssistant = assistantMessages[assistantMessages.length - 1];

      const stepUsages: StepUsage[] = assistantMessages.map((am) => ({
        input: am.usage?.input || 0,
        output: am.usage?.output || 0,
        cacheRead: am.usage?.cacheRead || 0,
        cacheWrite: am.usage?.cacheWrite || 0,
      }));
      // Sum all steps for the turn totals; the watermark tracks only the single-step peak window.
      const turnUsage = sumTurnUsage(stepUsages);
      inputTokens += turnUsage.total.input;
      outputTokens += turnUsage.total.output;
      cacheReadTokens += turnUsage.total.cacheRead;
      cacheWriteTokens += turnUsage.total.cacheWrite;
      // Branch B uses "per-step" watermark semantics: track the single-step peak window,
      // NOT the cumulative sum across all tool rounds (prevents 700k+ false rollover spikes).
      // The window is input + cacheRead + cacheWrite; cache writes occupy the input window too.
      const peakWindowTokens =
        turnUsage.peakWindow.input +
        turnUsage.peakWindow.cacheRead +
        turnUsage.peakWindow.cacheWrite;
      const watermarkWindowTokens =
        watermarkInputTokens + watermarkCacheReadTokens + watermarkCacheWriteTokens;
      if (stepUsages.length > 0 && (!hasWatermarkStep || peakWindowTokens >= watermarkWindowTokens)) {
        hasWatermarkStep = true;
        watermarkInputTokens = turnUsage.peakWindow.input;
        watermarkCacheReadTokens = turnUsage.peakWindow.cacheRead;
        watermarkCacheWriteTokens = turnUsage.peakWindow.cacheWrite;
        watermarkOutputTokens = turnUsage.peakWindow.output;
      }
      if (peakWindowTokens > 0 || turnUsage.total.output > 0) {
        usageSource = "provider";
      }

      if (piTimedOut) {
        const fromMsg = lastAssistant
          ? lastAssistant.content
              .filter((c): c is { type: "text"; text: string } => c.type === "text")
              .map((c) => c.text)
              .join("\n")
              .trim()
          : "";
        let partial = (fromMsg || streamedRawText).trim();
        if (!partial) {
          partial = buildDeterministicFailureProgressReport({
            steps: Array.from(stepsMap.values()),
            rawToolCalls,
            isZh: isZhUi,
          });
        }
        const piDoneCount = Array.from(stepsMap.values()).filter(
          (s) => s.kind === "tool" && s.state === "done",
        ).length;
        if (runError && piDoneCount > 0 && !/已完成 \d+ 次工具操作/.test(runError)) {
          runError = `${runError}（累计已完成 ${piDoneCount} 次工具操作）`;
        }
        assistantText = partial
          ? `${partial}\n\n---\n⚠️ ${runError}`
          : `⚠️ ${runError}`;
      } else if (wasAborted || lastAssistant?.stopReason === "aborted") {
        wasAborted = true;
        const fromMsg = lastAssistant
          ? lastAssistant.content
              .filter((c): c is { type: "text"; text: string } => c.type === "text")
              .map((c) => c.text)
              .join("\n")
              .trim()
          : "";
        assistantText = (fromMsg || streamedRawText).trim();
      } else if (lastAssistant) {
        if (lastAssistant.errorMessage) {
          // pi-ai surfaces Provider/network errors (including fetch TypeErrors that echo an
          // invalid API-key header) via AssistantMessage.errorMessage. Sanitize immediately
          // because THIS string becomes returned/persisted assistantText, not only runError.
          const safeAssistantError =
            sanitizeErrorMessage(lastAssistant.errorMessage, [turnLlmConfig.apiKey]) ||
            "模型接口返回错误";
          runError = safeAssistantError;
          assistantText = `⚠️ 模型接口返回错误：${safeAssistantError}\n\n（可在左下角「设置 → 运行诊断与权限体检」查看详情，或切换模型引擎。）`;
        } else if (lastAssistant.stopReason === "length") {
          // Truncated output is NOT a normal success: keep the partial body (including any
          // earlier continuation chunks), mark the run as failed with an explicit max_tokens
          // truncation error and append a visible warning.
          outputTruncated = true;
          const lastChunkBody =
            lastAssistant.content
              .filter((c): c is { type: "text"; text: string } => c.type === "text")
              .map((c) => c.text)
              .join("") || streamedRawText;
          const combinedChunks = [...lengthContinuationChunks];
          if (
            lastChunkBody.trim() &&
            combinedChunks[combinedChunks.length - 1]?.trim() !== lastChunkBody.trim()
          ) {
            combinedChunks.push(lastChunkBody);
          }
          const truncatedBody = combinedChunks.join("").trim();
          const activeMaxTokens = agent.state.model?.maxTokens;
          const stopReasonHint = formatLengthContinuationStopHint(
            lengthStopDecision,
            lengthContinuationsUsed,
            isZhTurn,
          );
          const capHint = activeMaxTokens
            ? `（当前模型 maxTokens=${activeMaxTokens}，${stopReasonHint}）`
            : `（${stopReasonHint}）`;
          runError =
            `模型回复达到 max_tokens 输出上限被截断（stopReason=length），内容不完整${capHint}；请提高模型最大输出（maxTokens）或继续对话。`;
          assistantText = truncatedBody ? `${truncatedBody}\n\n---\n⚠️ ${runError}` : `⚠️ ${runError}`;
        } else {
          const finalChunkBody = lastAssistant.content
            .filter((c): c is { type: "text"; text: string } => c.type === "text")
            .map((c) => c.text)
            .join("");
          if (lengthContinuationChunks.length > 0) {
            const combined = [...lengthContinuationChunks];
            if (
              finalChunkBody.trim() &&
              combined[combined.length - 1]?.trim() !== finalChunkBody.trim()
            ) {
              combined.push(finalChunkBody);
            }
            assistantText = combined.join("").trim();
          } else {
            assistantText = finalChunkBody.trim();
          }
        }
      }
      if (
        !runError &&
        !wasAborted &&
        !piTimedOut &&
        !turnSignal.aborted &&
        !assistantText &&
        !streamedRawText.trim() &&
        !latestInteractivePrompt
      ) {
        if (toolLedger.hasBlocked) {
          if (piResourceDeferred) {
            turnResourceDeferred = true;
            turnResourceDeferredKind = piResourceDeferredKind;
            runError = "宿主机算力红绿灯暂忙，重任务已自动延后";
          } else {
            turnPermissionDenied = true;
            runError = "操作被 SOP 红线或安全授权策略拦截，未生成文本回复";
          }
          assistantText = `⚠️ ${runError}`;
        } else {
          runError = "模型返回了空正文（仅输出推理或工具调用）";
        }
      }
    }

      const attemptLatencyMs = Date.now() - attemptStartAt;

      if (turnLlmConfig.mode === "ollama" && runError && isOllamaModelRetiredError(runError)) {
        if (this.handleRetiredOllamaModel(turnLlmConfig.model)) {
          ollamaModelPruned = true;
        }
      }

      if (!runError && !wasAborted && !turnTimedOut && assistantText.trim().length > 0) {
        this.channelHealth.recordSuccess(turnLlmConfig.mode, {
          latencyMs: attemptLatencyMs,
          ttftMs,
        });
        break;
      }

      if (turnCliAccountBlocked) {
        break;
      }

      const fallbackDecision = this.channelHealth.decideFallbackAction({
        mode: turnLlmConfig.mode,
        error: runError,
        aborted: wasAborted || turnSignal.aborted,
        timedOut: turnTimedOut,
        permissionDenied: turnPermissionDenied,
        streamedChars: streamedRawText.trim().length,
        executedToolsCount: toolLedger.traces.length,
        sameChannelRetried: sameChannelRetryCount > 0,
        sameChannelRetryCount,
        truncated: outputTruncated,
      });

      let confirmedOutageByProbes = false;
      let probeExhaustedSummary = "";
      let allowFallbackAfterProbe = fallbackDecision.allowFallback;
      let effectiveTemporaryOnly = fallbackDecision.temporaryOnly;
      let effectiveFailureKind = fallbackDecision.kind;

      // 1) Industry-standard active connectivity verification (6 spaced probes) + same-channel retry
      //    before ever switching away from the user's selected model.
      if (fallbackDecision.retrySameChannelFirst && turnAttempt < MAX_TOTAL_TURN_LOOPS - 1) {
        const retryLabel = this.getProviderDisplayLabel(turnLlmConfig.mode, isZhTurn);
        const probePolicy = this.channelHealth.getProbePolicy();
        const probeStepId = `channel_connectivity_probe_${sameChannelRetryCount + 1}`;
        // Allow test overrides via engine retryBackoffMs when explicitly tiny (< 100ms)
        const probeIntervalsOverride =
          this.retryBackoffMs > 0 && this.retryBackoffMs < 100
            ? Array.from({ length: probePolicy.probeMaxAttempts }, () => this.retryBackoffMs)
            : undefined;

        const verifyRes = await this.channelHealth.verifyReachabilityWithRetries(
          this.buildChannelProbeTarget(turnLlmConfig.mode, {
            baseUrl: turnLlmConfig.baseUrl,
            apiKey: turnLlmConfig.apiKey,
            apiProtocol: turnLlmConfig.apiProtocol,
            apiVersion: turnLlmConfig.apiVersion,
            clientCompatibility: turnLlmConfig.clientCompatibility,
            headers: turnLlmConfig.headers,
            signal: turnSignal,
          }),
          {
            intervalsMs: probeIntervalsOverride,
            signal: turnSignal,
            onProbeStart: ({ attempt, maxAttempts, waitBeforeMs }) => {
              const waitSec = waitBeforeMs >= 1000 ? `${(waitBeforeMs / 1000).toFixed(1)}s` : `${waitBeforeMs}ms`;
              emitStep({
                id: probeStepId,
                kind: "thinking",
                title: isZhUi
                  ? `连通性探活 (${attempt}/${maxAttempts}) · ${retryLabel}`
                  : `Connectivity probe (${attempt}/${maxAttempts}) · ${retryLabel}`,
                detail: isZhUi
                  ? `间隔 ${waitSec} 后做专业连通性检测，确认非瞬时波动前绝不切走原模型`
                  : `Probing reachability after ${waitSec} before considering fallback`,
                state: "active",
              });
              onEvent?.({
                type: "status",
                text: isZhUi
                  ? `${retryLabel} 出现波动，正在进行第 ${attempt}/${maxAttempts} 次专业连通性探活…`
                  : `${retryLabel} fluctuated, running connectivity probe ${attempt}/${maxAttempts}…`,
              });
            },
            onProbeResult: ({ attempt, maxAttempts, result }) => {
              emitStep({
                id: probeStepId,
                kind: "thinking",
                title: result.ok
                  ? isZhUi
                    ? `连通性探活通畅 (${attempt}/${maxAttempts}) · ${retryLabel}`
                    : `Connectivity healthy (${attempt}/${maxAttempts}) · ${retryLabel}`
                  : isZhUi
                    ? `连通性探活未通 (${attempt}/${maxAttempts}) · ${retryLabel}`
                    : `Connectivity probe failed (${attempt}/${maxAttempts}) · ${retryLabel}`,
                detail: result.ok
                  ? isZhUi
                    ? `${result.detail || `${result.latencyMs}ms`} · 保持原模型重发`
                    : `${result.detail || `${result.latencyMs}ms`} · retrying same model`
                  : result.error || (isZhUi ? "通道暂不可达，准备下一次间隔探测" : "Unreachable, scheduling next probe"),
                state: result.ok || attempt >= maxAttempts || result.retryable === false ? "done" : "active",
                durationMs: result.latencyMs,
              });
            },
          },
        );

        if (verifyRes.aborted || turnSignal.aborted) {
          wasAborted = true;
          break;
        }

        if (verifyRes.recovered) {
          sameChannelRetryCount += 1;
          // Preserve CLI session on the 1st probe-recovered retry to protect KV prefix cache;
          // only clear cached CLI session on a subsequent retry in case the remote session itself went stale.
          if (isExternalCliMode(turnLlmConfig.mode) && sameChannelRetryCount >= 2) {
            this.kernel.clearSegmentCliSessionId(roomId, context.segmentId);
          }
          onEvent?.({
            type: "status",
            text: isZhUi
              ? `${retryLabel} 第 ${verifyRes.attempts}/${verifyRes.maxAttempts} 次探活通畅（${verifyRes.lastProbe?.latencyMs ?? 0}ms），保持原模型重试…`
              : `${retryLabel} recovered on probe ${verifyRes.attempts}/${verifyRes.maxAttempts} (${verifyRes.lastProbe?.latencyMs ?? 0}ms), retrying…`,
          });
          continue;
        }

        if (verifyRes.hardFailure) {
          effectiveFailureKind = "hard_unavailable";
          effectiveTemporaryOnly = false;
          allowFallbackAfterProbe = true;
          runError = verifyRes.lastProbe?.error || runError;
        } else {
          confirmedOutageByProbes = true;
          allowFallbackAfterProbe = true;
          effectiveTemporaryOnly = true;
          probeExhaustedSummary = isZhTurn
            ? `连续 ${verifyRes.attempts} 次间隔连通性探活均未通畅`
            : `${verifyRes.attempts} spaced connectivity probes all failed`;
        }
      }

      // 2) Record channel health failure ONLY when it's an actual channel/model issue (not policy block / abort / active-tool timeout)
      // Scrub secrets from provider/network error text before it is recorded publicly, shown
      // in a fallback banner or used to build the final assistant failure message.
      if (runError) {
        runError = sanitizeErrorMessage(runError, [turnLlmConfig.apiKey]) || "模型调用失败";
      }
      if (
        runError &&
        !outputTruncated &&
        effectiveFailureKind !== "policy_denied" &&
        effectiveFailureKind !== "user_abort" &&
        !(effectiveFailureKind === "turn_timeout" && toolLedger.traces.length > 0)
      ) {
        this.channelHealth.recordFailure(
          turnLlmConfig.mode,
          effectiveFailureKind,
          runError,
          attemptLatencyMs,
          { confirmedOutage: confirmedOutageByProbes, secrets: [turnLlmConfig.apiKey] },
        );
        if (this.channelHealthReporter?.onAuthOrTlsFailure) {
          const structured = formatStructuredChannelError({
            provider: turnLlmConfig.mode,
            model: turnLlmConfig.model,
            error: runError,
          });
          if (
            structured.code === "AUTH_REQUIRED" ||
            structured.code === "UNAUTHORIZED_401" ||
            structured.code === "TLS_ERROR"
          ) {
            try {
              const alert = await this.channelHealthReporter.onAuthOrTlsFailure({
                provider: structured.provider,
                model: structured.model,
                code: structured.code,
                detail: runError,
              });
              if (alert?.kind === "security_session_stale" && !runError.includes("安全会话变更")) {
                const recoveryHint = alert.autoRestartScheduled
                  ? "（检测到系统安全会话变更导致钥匙串失联，已排期全房空闲后自动重启核心恢复；也可点顶部「立即重启核心恢复」）"
                  : "（检测到系统安全会话变更导致钥匙串失联，请点顶部「立即重启核心恢复」或重启 Tedcub）";
                runError = `${runError} ${recoveryHint}`;
                if (assistantText.startsWith("⚠️ ")) {
                  assistantText = `⚠️ ${runError}`;
                }
              }
            } catch {
              // Never let health diagnostics mask the primary channel error
            }
          }
        }
      }

      // 3) Automatic safety-net failover (temporary for transient/confirmed network blips; persistent only on hard outages)
      if (
        allowFallbackAfterProbe &&
        fallbackSwitchesUsed < MAX_FALLBACK_SWITCHES &&
        turnAttempt < MAX_TOTAL_TURN_LOOPS - 1
      ) {
        const fallbackPick = await this.resolveFallbackCandidate(roomId, triedFallbackModes);
        if (fallbackPick) {
          fallbackSwitchesUsed += 1;
          sameChannelRetryCount = 0;
          const failedMode = turnLlmConfig.mode;
          const failedModel = turnLlmConfig.model;
          const failedLabel = this.getProviderDisplayLabel(failedMode, isZhTurn);
          if (!failedRouteLabels.includes(failedLabel)) {
            failedRouteLabels.push(failedLabel);
          }
          const failedChainLabel = failedRouteLabels.join(" → ");
          const nextLabel = this.getProviderDisplayLabel(fallbackPick.config.mode, isZhTurn);
          const nextModel = fallbackPick.config.model || this.getDefaultModelForMode(fallbackPick.config.mode);
          const compactErr = String(runError || "")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 120);
          const reasonDetail = probeExhaustedSummary
            ? compactErr
              ? `${probeExhaustedSummary}：${compactErr}`
              : probeExhaustedSummary
            : compactErr;
          fallbackBannerMarkdown = effectiveTemporaryOnly
            ? isZhTurn
              ? `> 💡 当前通道 **${failedChainLabel}** 经多轮连通性检测暂不可达${reasonDetail ? `（${reasonDetail}）` : ""}，本轮已由保底通道 **${nextLabel} · ${nextModel}** 临时接力回复（原模型选择已保留，通道恢复后自动回切）。\n\n`
              : `> 💡 **${failedChainLabel}** failed connectivity verification${reasonDetail ? ` (${reasonDetail})` : ""}. Answered this turn via fallback **${nextLabel} · ${nextModel}** (your selected model stays active and will auto-recover).\n\n`
            : isZhTurn
              ? `> 💡 当前通道 **${failedChainLabel}** 暂不可用${reasonDetail ? `（${reasonDetail}）` : ""}，已自动切换至保底通道 **${nextLabel} · ${nextModel}** 为你回复。\n\n`
              : `> 💡 **${failedChainLabel}** is currently unavailable${reasonDetail ? ` (${reasonDetail})` : ""}. Automatically switched to fallback **${nextLabel} · ${nextModel}**.\n\n`;
          // Defer emitting banner until the chosen fallback candidate actually streams its first token
          streamEmitter.setFallbackBanner(fallbackBannerMarkdown);
          emitStep({
            id: `fallback_auto_route_${fallbackSwitchesUsed}`,
            kind: "thinking",
            title: effectiveTemporaryOnly
              ? isZhUi
                ? `本轮临时借用保底 · ${nextLabel}`
                : `Temporary fallback · ${nextLabel}`
              : isZhUi
                ? `自动切换保底通道 · ${nextLabel}`
                : `Auto-switched to fallback · ${nextLabel}`,
            detail: effectiveTemporaryOnly
              ? isZhUi
                ? `${failedChainLabel} ${probeExhaustedSummary || "暂不可达"}，本轮由 ${nextLabel} (${nextModel}) 临时接力，原模型选择保留`
                : `${failedChainLabel} ${probeExhaustedSummary || "unreachable"}; temporarily answering via ${nextLabel} (${nextModel})`
              : isZhUi
                ? `${failedChainLabel} 不可用，已由 ${nextLabel} (${nextModel}) 接力作答`
                : `${failedChainLabel} unavailable; continuing with ${nextLabel} (${nextModel})`,
            state: "done",
          });
          onEvent?.({
            type: "status",
            text: effectiveTemporaryOnly
              ? isZhUi
                ? `${failedLabel} ${probeExhaustedSummary || "多轮探活未通"}，本轮暂借保底 ${nextLabel} (${nextModel}) 接力…`
                : `${failedLabel} ${probeExhaustedSummary || "unreachable"}, temporarily routing via ${nextLabel} (${nextModel})…`
              : isZhUi
                ? `${failedLabel} 暂不可用，已自动切换保底通道 ${nextLabel} (${nextModel})…`
                : `${failedLabel} unavailable, switching to fallback ${nextLabel} (${nextModel})…`,
          });
          turnLlmConfig = fallbackPick.config;
          turnModelInfo = this.resolveModelInfoFromConfig(turnLlmConfig);
          autoFallbackSwitch = {
            fromMode: initialRequestedMode,
            fromModel: initialRequestedModel,
            toMode: turnModelInfo.provider,
            toModel: turnModelInfo.model,
            temporary: effectiveTemporaryOnly,
          };
          onEvent?.({
            type: "llm_switched",
            roomId,
            mode: turnModelInfo.provider,
            model: turnModelInfo.model,
            previousMode: failedMode,
            previousModel: failedModel,
            reason: "fallback",
            temporary: effectiveTemporaryOnly,
            ...(ollamaModelPruned ? { modules: this.getModulesPublicState() } : {}),
          });
          continue;
        }
      }
      break;
    }

    const tLlmEnd = Date.now();
    const llmTotalMs = tLlmEnd - tLlmStart;

    // Flush streaming filter and strip any `<persona_init>` tag from final persisted text
    let extractedInitRaw: string | null = null;
    if (streamEmitter.hasPersonaFilter) {
      extractedInitRaw = streamEmitter.flush({ emitRemaining: !wasAborted }).extractedRaw;
    }

    const stripped = extractAndStripPersonaInit(assistantText);
    assistantText = stripContextCompactDisclaimers(stripped.cleanText).trim();
    if (!extractedInitRaw && stripped.extractedRaw) {
      extractedInitRaw = stripped.extractedRaw;
    }
    if (fallbackBannerMarkdown && assistantText && !assistantText.startsWith(fallbackBannerMarkdown.trim())) {
      assistantText = `${fallbackBannerMarkdown}${assistantText}`;
    }
    if (!runError && !wasAborted && assistantText.length > 0 && turnModelInfo.provider !== "demo") {
      this.recordLastWorkingRoute(turnModelInfo.provider, turnModelInfo.model);
      this.channelHealthReporter?.onRecovered?.(turnModelInfo.provider);
    }

    // Ghost-Message Firewall: if the room was deleted, cleared, or hidden mid-turn,
    // NEVER mutate the room or persist stale assistant replies back into chat.db!
    if (!this.isRoomStillEligibleForTurn(roomId, t0, context.segmentId)) {
      const nowIso = new Date().toISOString();
      const discardedAssistant: ChatMessage = {
        id: `discarded_${Date.now()}`,
        segmentId: context.segmentId,
        role: "assistant",
        content: "",
        createdAt: nowIso,
        estimatedTokens: 0,
        meta: { kind: "normal", aborted: true, steps: Array.from(stepsMap.values()) },
      };
      const discardedRoom = this.kernel.getRoom(roomId) || context.room;
      onEvent?.({
        type: "aborted",
        roomId,
        partialSaved: false,
      });
      return {
        userMessage,
        assistantMessage: discardedAssistant,
        rollover: { triggered: false },
        room: discardedRoom,
        toolAudit: toolLedger.audit,
        steps: Array.from(stepsMap.values()),
        sopActivation,
        engineMode: turnModelInfo.provider,
        aborted: true,
        trace: {
          traceId,
          timestamp: nowIso,
          roomId,
          roomName: discardedRoom.name,
          segmentId: context.segmentId,
          personaName: context.persona.name,
          engineMode: turnModelInfo.provider,
          model: turnModelInfo.model,
          status: "ok",
          userPreview: userText.slice(0, 80),
          timings: { preTurnMs, ttftMs, llmTotalMs, postTurnMs: 0, totalMs: Date.now() - t0 },
          contextStats: {
            systemPromptChars: context.systemPrompt.length,
            windowMessagesCount: context.windowMessages.length,
            inputTokens,
            outputTokens,
            ...buildUsageTraceFields(),
          },
          toolEvents: toolLedger.traces,
          sopActivation,
          rolloverTriggered: false,
          bottleneckHint: "聊天已删除/清空/隐藏，后台任务已中止并丢弃残留输出",
        },
      };
    }

    // Only permanently persist route switches on hard outages / retired models;
    // transient blips and cooldowns keep the user's preferred model untouched!
    if (
      autoFallbackSwitch &&
      !runError &&
      assistantText.length > 0 &&
      turnModelInfo.provider !== "demo"
    ) {
      if (!autoFallbackSwitch.temporary) {
        const committed = this.commitAutoFallbackRoute(
          roomId,
          {
            ...autoFallbackSwitch,
            toMode: turnModelInfo.provider,
            toModel: turnModelInfo.model,
          },
          { forcePersist: ollamaModelPruned },
        );
        onEvent?.({
          type: "llm_switched",
          roomId,
          mode: turnModelInfo.provider,
          model: turnModelInfo.model,
          previousMode: autoFallbackSwitch.fromMode,
          previousModel: autoFallbackSwitch.fromModel,
          reason: "fallback",
          temporary: false,
          room: committed.room || undefined,
          llm: committed.llm,
          modules: committed.modules,
        });
      } else {
        onEvent?.({
          type: "llm_switched",
          roomId,
          mode: turnModelInfo.provider,
          model: turnModelInfo.model,
          previousMode: autoFallbackSwitch.fromMode,
          previousModel: autoFallbackSwitch.fromModel,
          reason: "fallback",
          temporary: true,
          llm: this.getLlmPublicConfig(),
          modules: this.getModulesPublicState(),
        });
      }
    } else if (ollamaModelPruned) {
      this.notifyActiveLlmChanged();
    }

    // Handle user-triggered Stop / Abort cleanly before normal postTurn persistence
    if (wasAborted) {
      const abortOpts = this.abortOptionsByRoom.get(roomId);
      this.abortOptionsByRoom.delete(roomId);
      const signalReason =
        turnSignal.reason instanceof Error
          ? turnSignal.reason.message
          : typeof turnSignal.reason === "string"
            ? turnSignal.reason
            : "";
      const keepUserOnAbort = Boolean(
        abortOpts?.keepUserMessage ||
          abortOpts?.reason === "user_append_steer" ||
          signalReason === "user_append_steer",
      );

      if (latestPlan.length > 0) {
        emitPlan(finalizePlanOnTurnComplete(latestPlan, "aborted"));
      }
      // Manual stop (not mid-flight steer) pauses/stops any active autonomous goal run
      if (!keepUserOnAbort) {
        try {
          const roomNow = this.kernel.getRoom(roomId);
          if (roomNow?.goalState?.autoContinue && roomNow.goalState.status === "active") {
            this.kernel.updateRoom(roomId, {
              goalState: {
                ...roomNow.goalState,
                status: "stopped",
                pauseReason: isZhUi ? "已手动停止" : "Stopped by user",
                updatedAt: new Date().toISOString(),
              },
            });
          }
          const pendingGoalTasks = this.kernel
            .listScheduledTasks({ roomId, status: "active" })
            .filter((t) => t.purpose === "self_check" && t.selfCheckMeta?.goalContinuation === true);
          for (const t of pendingGoalTasks) {
            this.kernel.deleteScheduledTask(t.id);
          }
        } catch {
          // non-fatal
        }
      }
      for (const step of stepsMap.values()) {
        if (step.state === "active") {
          emitStep({
            ...step,
            state: "done",
            detail: `${step.detail ? `${step.detail} · ` : ""}${isZhUi ? "已停止" : "Stopped"}`,
            durationMs: step.durationMs ?? Date.now() - t0,
          });
        }
      }
      const finalSteps = Array.from(stepsMap.values());

      if (keepUserOnAbort) {
        const currentCompletedSummary = toolLedger.audit
          .filter((t) => t.status === "allowed")
          .slice(-6)
          .map((t) => `${t.name}(${t.summary.slice(0, 48)})`)
          .join("; ");
        const priorCheckpoint =
          recentSteerCheckpoint &&
          Date.now() - recentSteerCheckpoint.timestamp < 180_000
            ? recentSteerCheckpoint
            : undefined;
        const mergedCheckpointSummary = [
          priorCheckpoint?.summary || "",
          currentCompletedSummary,
        ]
          .filter(Boolean)
          .join("; ");
        this.steerCheckpointsByRoom.set(roomId, {
          timestamp: Date.now(),
          originalGoal: priorCheckpoint?.originalGoal || userText.slice(0, 600),
          summary: mergedCheckpointSummary.slice(-420),
          planSnapshot:
            latestPlan.length > 0
              ? latestPlan.map((s) => ({ ...s }))
              : priorCheckpoint?.planSnapshot,
          partialOutputTail: assistantText
            ? assistantText.slice(-300)
            : priorCheckpoint?.partialOutputTail,
        });
      } else {
        this.steerCheckpointsByRoom.delete(roomId);
      }

      // Reset CLI session on interrupted turns so subsequent resume never hits half-baked CLI state
      this.kernel.clearSegmentCliSessionId(roomId, context.segmentId);

      if (assistantText.length > 0) {
        // Case 1: Model already streamed partial content -> persist cleanly with `aborted: true`
        const abortedMutations = collectTurnFileMutations(
          isExternalCliMode(turnModelInfo.provider)
            ? isAcpCliMode(turnModelInfo.provider)
              ? "agy-acp"
              : "external-cli"
            : undefined,
        );
        const { assistantMessage, rollover, room } = this.kernel.postTurn(roomId, assistantText, {
          persona: context.persona,
          isTaskBoundary: false,
          toolCalls: toolLedger.audit.length > 0 ? toolLedger.audit : undefined,
          ...(abortedMutations.length > 0 ? { fileMutations: abortedMutations } : {}),
          steps: finalSteps,
          sopActivation,
          durationMs: Date.now() - t0,
          aborted: true,
          skipAutoRollover: true,
          model: turnModelInfo.model,
          provider: turnModelInfo.provider,
        });
        const hasRealUsageOnAbort =
          inputTokens > 0 ||
          cacheReadTokens > 0 ||
          cacheWriteTokens > 0 ||
          outputTokens > 0;
        if (!hasRealUsageOnAbort && assistantText.trim().length > 0) {
          const promptChars =
            context.systemPrompt.length +
            userText.length +
            context.windowMessages.reduce((sum, m) => sum + (m.content?.length || 0), 0);
          inputTokens = Math.max(1, Math.ceil(promptChars / 3.2));
          outputTokens = Math.max(1, Math.ceil(assistantText.length / 3.2));
        }
        const totalMs = Date.now() - t0;
        const trace: TurnTrace = {
          traceId,
          timestamp: new Date().toISOString(),
          roomId: room.id,
          roomName: room.name,
          segmentId: context.segmentId,
          personaName: context.persona.name,
          engineMode: turnModelInfo.provider,
          model: turnModelInfo.model,
          status: "ok",
          userPreview: userText.slice(0, 80),
          timings: { preTurnMs, ttftMs, llmTotalMs, postTurnMs: 0, totalMs },
          contextStats: {
            systemPromptChars: context.systemPrompt.length,
            windowMessagesCount: context.windowMessages.length,
            inputTokens,
            outputTokens,
            cacheReadTokens,
            ...buildUsageTraceFields(),
          },
          toolEvents: toolLedger.traces,
          sopActivation,
          rolloverTriggered: false,
          bottleneckHint: keepUserOnAbort
            ? "运行中追加消息触发断点切换（已保留已输出内容）"
            : "用户手动停止生成（已保留已输出内容）",
        };
        try {
          this.kernel.recordTrace(trace);
        } catch {
          // ignore diagnostics disk error so chat turn never fails
        }

        onEvent?.({
          type: "aborted",
          roomId,
          partialSaved: true,
          userMessage,
          assistantMessage,
          room,
        });

        return {
          userMessage,
          assistantMessage,
          rollover,
          room,
          toolAudit: toolLedger.audit,
          steps: finalSteps,
          sopActivation,
          engineMode: turnModelInfo.provider,
          trace,
          aborted: true,
        };
      }

      // Case 2a: Interrupted for mid-flight append/steer before any text streamed -> preserve user message cleanly!
      if (keepUserOnAbort) {
        const preservedRoom = this.kernel.getRoom(roomId) || context.room;
        const nowIso = new Date().toISOString();
        const emptyAssistant: ChatMessage = {
          id: `aborted_${Date.now()}`,
          segmentId: context.segmentId,
          role: "assistant",
          content: "",
          createdAt: nowIso,
          estimatedTokens: 0,
          meta: { kind: "normal", aborted: true, steps: finalSteps },
        };
        onEvent?.({
          type: "aborted",
          roomId,
          partialSaved: false,
          room: preservedRoom,
        });
        return {
          userMessage,
          assistantMessage: emptyAssistant,
          rollover: { triggered: false },
          room: preservedRoom,
          toolAudit: toolLedger.audit,
          steps: finalSteps,
          sopActivation,
          engineMode: turnModelInfo.provider,
          aborted: true,
          trace: {
            traceId,
            timestamp: nowIso,
            roomId: preservedRoom.id,
            roomName: preservedRoom.name,
            segmentId: context.segmentId,
            personaName: context.persona.name,
            engineMode: turnModelInfo.provider,
            model: turnModelInfo.model,
            status: "ok",
            userPreview: userText.slice(0, 80),
            timings: { preTurnMs, ttftMs, llmTotalMs, postTurnMs: 0, totalMs: Date.now() - t0 },
            contextStats: {
              systemPromptChars: context.systemPrompt.length,
              windowMessagesCount: context.windowMessages.length,
              inputTokens,
              outputTokens,
              ...buildUsageTraceFields(),
            },
            toolEvents: toolLedger.traces,
            sopActivation,
            rolloverTriggered: false,
            bottleneckHint: "运行中追加消息触发断点续传（已保留原用户消息并合并上下文）",
          },
        };
      }

      // Case 2b: Manual Stop during thinking (no text emitted yet) -> rollback user turn cleanly & return text to composer
      const updatedRoom =
        this.kernel.rollbackAbortedUserTurn(roomId, userMessage.id) ||
        this.kernel.getRoom(roomId) ||
        context.room;
      const nowIso = new Date().toISOString();
      const emptyAssistant: ChatMessage = {
        id: `aborted_${Date.now()}`,
        segmentId: context.segmentId,
        role: "assistant",
        content: "",
        createdAt: nowIso,
        estimatedTokens: 0,
        meta: { kind: "normal", aborted: true, steps: finalSteps },
      };
      const isSystemDispatchTurn =
        !options?.preserveRestoreOnAbort &&
        (Boolean(options?.skipPersistUserMessage) ||
          Boolean(options?.groupContextId) ||
          /^\[(主线派单|Task Dispatch)(?=[\s·:\]]|$)/i.test(userText.trim()));
      onEvent?.({
        type: "aborted",
        roomId,
        partialSaved: false,
        ...(!isSystemDispatchTurn
          ? { restoredUserText: userText, restoredAttachments: options?.attachments }
          : {}),
        room: updatedRoom,
      });
      return {
        userMessage,
        assistantMessage: emptyAssistant,
        rollover: { triggered: false },
        room: updatedRoom,
        toolAudit: toolLedger.audit,
        steps: finalSteps,
        sopActivation,
        engineMode: turnModelInfo.provider,
        aborted: true,
        trace: {
          traceId,
          timestamp: nowIso,
          roomId: updatedRoom.id,
          roomName: updatedRoom.name,
          segmentId: context.segmentId,
          personaName: context.persona.name,
          engineMode: turnModelInfo.provider,
          model: turnModelInfo.model,
          status: "ok",
          userPreview: userText.slice(0, 80),
          timings: { preTurnMs, ttftMs, llmTotalMs, postTurnMs: 0, totalMs: Date.now() - t0 },
          contextStats: {
            systemPromptChars: context.systemPrompt.length,
            windowMessagesCount: context.windowMessages.length,
            inputTokens,
            outputTokens,
            ...buildUsageTraceFields(),
          },
          toolEvents: toolLedger.traces,
          sopActivation,
          rolloverTriggered: false,
          bottleneckHint: "用户在思考阶段停止（已撤回本轮并退回输入框）",
        },
      };
    }

    // One-shot permanent Persona Emergence on first substantive topic (zero extra LLM roundtrip!)
    let effectivePersona = context.persona;
    if (context.personaNeedsInit && !runError) {
      const directCount = this.kernel.listRooms().filter((r) => r.kind === "direct").length;
      const existingNames = this.kernel
        .listPersonas()
        .filter((p) => p.id !== context.persona.id && p.profileInitialized !== false)
        .map((p) => p.name);
      const parsedPayload = extractedInitRaw
        ? parsePersonaInitPayload(
            extractedInitRaw,
            userText,
            Math.max(1, directCount),
            existingNames,
            turnLocale,
          )
        : null;
      const initPayload = parsedPayload || this.kernel.inferFallbackPersonaInit(userText, turnLocale);
      const applied = this.kernel.applyPersonaInitialization(context.persona.id, initPayload);
      if (applied.applied) {
        effectivePersona = applied.persona;
        const freshRoom = this.kernel.getRoom(roomId);
        if (freshRoom) {
          onEvent?.({
            type: "persona_initialized",
            persona: effectivePersona,
            room: freshRoom,
          });
        }
      }
    }

    // Structural Turn Resilience Fallback (Tier 2 & Tier 3):
    // When an abnormal interruption still leaves `runError` unresolved after in-turn self-healing
    // and failover probes, automatically schedule a bounded `self_check` wakeup (up to 3 attempts)
    // or emit a clean deterministic final wrap-up once the recovery budget is exhausted.
    let autoRecoveryScheduled = false;
    // Truncated output is terminal: it already carries its single visible warning below and must
    // never schedule auto-recovery retries/notices (no extra "unexpected error" follow-ups).
    if (runError && !wasAborted && !turnSignal.aborted && !outputTruncated) {
      const newlyScheduledSelfCheck = (() => {
        try {
          return this.kernel
            .listScheduledTasks({ roomId, status: "active" })
            .some(
              (t) =>
                t.purpose === "self_check" &&
                Date.parse(t.createdAt) >= t0 - 1000,
            );
        } catch {
          return false;
        }
      })();
      const completedToolsCount = Array.from(stepsMap.values()).filter(
        (s) => s.kind === "tool" && s.state === "done",
      ).length;
      const recoveryDecision = classifyAutoRecoveryDecision({
        error: runError,
        wasAborted,
        signalAborted: turnSignal.aborted,
        hasInteractivePrompt: Boolean(latestInteractivePrompt),
        isDemoMode: turnModelInfo.provider === "demo",
        permissionDenied: turnPermissionDenied,
        permissionTimedOut: turnPermissionTimedOut,
        resourceDeferred: turnResourceDeferred,
        resourceDeferredKind: turnResourceDeferredKind,
        timedOut: turnTimedOut,
        timeoutReason: turnTimeoutReason,
        abortedMidTask: turnAbortedMidTask,
        executedToolsCount: Math.max(toolLedger.traces.length, completedToolsCount),
        alreadyHasActiveSelfCheck: newlyScheduledSelfCheck,
        incomingRecoveryMeta: options?.recoveryMeta,
        outputTruncated,
      });

      if (recoveryDecision.action === "schedule_retry") {
        try {
          const payload = buildAutoRecoveryTaskPayload({
            decision: recoveryDecision,
            userText,
            failureReason: runError,
            completedToolsCount,
            incomingRecoveryMeta: options?.recoveryMeta,
            locale: turnLocale,
          });
          this.kernel.createScheduledTask({
            roomId,
            personaId: effectivePersona.id,
            personaName: effectivePersona.name,
            personaAvatar: effectivePersona.avatar,
            purpose: "self_check",
            mode: "execute",
            kind: "once",
            delaySeconds: recoveryDecision.delaySeconds,
            title: payload.title,
            prompt: payload.prompt,
            selfCheckMeta: payload.selfCheckMeta,
            createdBy: "ai",
          });
          emitStep({
            id: `auto_recovery_scheduled_${recoveryDecision.nextAttempt}`,
            kind: "sop",
            title: isZhUi
              ? `异常兜底 · 已挂起第 ${recoveryDecision.nextAttempt}/${recoveryDecision.maxAttempts} 次自动复查`
              : `Auto-recovery scheduled (${recoveryDecision.nextAttempt}/${recoveryDecision.maxAttempts})`,
            detail: isZhUi
              ? `约 ${recoveryDecision.delaySeconds}s 后自动唤醒续跑${recoveryDecision.waitForResource ? "（算力槽空闲即秒级提前唤醒）" : ""}`
              : `Will wake in ~${recoveryDecision.delaySeconds}s${recoveryDecision.waitForResource ? " (or immediately when slot frees)" : ""}`,
            state: "done",
          });
          const notice = buildAutoRecoveryScheduledNotice({
            decision: recoveryDecision,
            locale: turnLocale,
          });
          autoRecoveryScheduled = true;
          assistantText = assistantText
            ? `${assistantText}\n\n${notice}`
            : `⚠️ ${runError}\n\n${notice}`;
        } catch (schedErr) {
          console.warn("[Engine] auto-recovery schedule failed:", (schedErr as Error).message);
        }
      } else if (recoveryDecision.action === "final_wrapup") {
        emitStep({
          id: "auto_recovery_final_wrapup",
          kind: "sop",
          title: isZhUi
            ? `异常自动复查已达上限 (${recoveryDecision.attempt}/${recoveryDecision.maxAttempts}) · 正式收尾`
            : `Auto-recovery cap reached (${recoveryDecision.attempt}/${recoveryDecision.maxAttempts}) · final wrap-up`,
          detail: runError.slice(0, 140),
          state: "done",
        });
        const finalWrapUp = buildFinalRecoveryExhaustedWrapUp({
          decision: recoveryDecision,
          userText,
          failureReason: runError,
          steps: Array.from(stepsMap.values()),
          incomingRecoveryMeta: options?.recoveryMeta,
          locale: turnLocale,
        });
        assistantText = assistantText
          ? `${assistantText}\n\n---\n${finalWrapUp}`
          : finalWrapUp;
      }
    }

    if (!assistantText) {
      if (latestInteractivePrompt && !runError) {
        assistantText = formatInteractivePromptFallbackText(latestInteractivePrompt, turnLocale);
        onEvent?.({ type: "delta", text: assistantText });
      } else {
        assistantText = runError
          ? `⚠️ 本轮执行失败：${runError}`
          : "（模型返回了空内容，建议在左下角切换模型或检查诊断日志）";
      }
    }

    // Guarantee no lingering "active" steps are ever persisted on error/abort
    for (const step of stepsMap.values()) {
      if (step.state === "active") {
        emitStep({
          ...step,
          state: runError ? "error" : "done",
          durationMs: step.durationMs ?? Date.now() - t0,
        });
      }
    }

    // Collect turn file mutations once (reused by continuation stall guard & postTurn audit)
    const turnMutationsFinal = collectTurnFileMutations(
      isExternalCliMode(turnModelInfo.provider)
        ? isAcpCliMode(turnModelInfo.provider)
          ? "agy-acp"
          : "external-cli"
        : undefined,
    );

    // Modular `/goal` Stop Hook (0 overhead when room has no open SQLite goal):
    // Prevents polite premature exit at phase boundaries, converts approval timeouts into
    // `paused_approval` resume cards, runs `--verify` checks, and enforces bounded hop/deadline caps.
    let goalFsmHandled = false;
    let goalContinuationScheduled = false;
    let goalPausedWithUnfinishedPlan = false;
    if (!options?.groupContextId && !options?.disabledContextPlugins?.includes("goal-contract")) {
      try {
        const hasActiveSelfCheckNow = this.kernel
          .listScheduledTasks({ roomId, status: "active" })
          .some((t) => t.purpose === "self_check");
        const goalAuthDirs = this.getRoomAuthSnapshot(roomId)?.effectivePolicy.allowedDirectories || [];
        const goalOut = await evaluateGoalStopHook({
          kernel: this.kernel,
          roomId,
          personaId: effectivePersona.id,
          personaName: effectivePersona.name,
          personaAvatar: effectivePersona.avatar,
          runError,
          wasAborted,
          permissionDenied: turnPermissionDenied,
          permissionTimedOut: turnPermissionTimedOut,
          permissionTimeoutReason: turnPermissionTimeoutReason,
          loopDetected: turnTimeoutReason === "loop_detected",
          autoRecoveryScheduled,
          hasActiveSelfCheck: hasActiveSelfCheckNow,
          isZh: isZhUi,
          verifyCwd: goalAuthDirs[0] || process.cwd(),
          runVerify: runGoalVerifyCommand,
        });
        if (goalOut.handled) {
          goalFsmHandled = true;
          if (goalOut.scheduledFollowUp) {
            goalContinuationScheduled = true;
          }
          if (goalOut.stepTitle) {
            emitStep({
              id: `goal_stop_hook_${Date.now()}`,
              kind: "sop",
              title: goalOut.stepTitle,
              detail: goalOut.stepDetail,
              state: "done",
            });
          }
          if (goalOut.interactivePrompt) {
            emitInteractivePrompt(goalOut.interactivePrompt);
          }
          if (goalOut.notice) {
            assistantText = assistantText
              ? `${assistantText}\n\n${goalOut.notice}`
              : goalOut.notice;
          }
        }
      } catch (goalErr) {
        console.warn("[Engine] goal stop hook error:", (goalErr as Error).message);
      }
    }

    // Unified Engine-Agnostic Autonomous Goal Continuation (lightweight room.goalState fallback):
    // Skipped when SQLite `room_goals` FSM already handled the Stop Hook to prevent duplicate schedules.
    const activeGoalRoom = this.kernel.getRoom(roomId);
    if (!goalFsmHandled && activeGoalRoom?.goalState?.autoContinue) {
      const completedToolsForGoal = Array.from(stepsMap.values()).filter(
        (s) => s.kind === "tool" && s.state === "done",
      ).length;
      const alreadyHasActiveGoalSchedule = (() => {
        try {
          return this.kernel
            .listScheduledTasks({ roomId, status: "active" })
            .some(
              (t) =>
                t.purpose === "self_check" &&
                t.selfCheckMeta?.goalContinuation === true,
            );
        } catch {
          return false;
        }
      })();
      const goalDecision = evaluateTurnContinuation({
        goalState: activeGoalRoom.goalState,
        plan: latestPlan,
        assistantText,
        userText,
        completedToolsCount: Math.max(toolLedger.traces.length, completedToolsForGoal),
        fileMutationsCount: turnMutationsFinal.length,
        hasInteractivePrompt: Boolean(latestInteractivePrompt),
        wasAborted,
        signalAborted: turnSignal.aborted,
        hasError: Boolean(runError),
        outputTruncated,
        isDemoMode: turnModelInfo.provider === "demo",
        alreadyHasActiveGoalSchedule,
        isContinuationHop: Boolean(options?.goalContinuationMeta),
        objectiveHint: options?.goalContinuationMeta?.originObjective,
      });

      if (goalDecision.action === "continue") {
        try {
          const contPrompt = buildGoalContinuationPrompt({
            objective: goalDecision.objective,
            plan: latestPlan,
            nextHop: goalDecision.nextHop,
            maxHops: goalDecision.maxHops,
            locale: turnLocale,
          });
          this.kernel.createScheduledTask({
            roomId,
            personaId: effectivePersona.id,
            personaName: effectivePersona.name,
            personaAvatar: effectivePersona.avatar,
            purpose: "self_check",
            mode: "execute",
            kind: "once",
            delaySeconds: goalDecision.delaySeconds,
            title: isZhUi
              ? `长程目标续跑 (${goalDecision.nextHop}/${goalDecision.maxHops})`
              : `Goal Auto-Continue (${goalDecision.nextHop}/${goalDecision.maxHops})`,
            prompt: contPrompt,
            selfCheckMeta: {
              attempt: goalDecision.nextHop,
              maxAttempts: goalDecision.maxHops,
              jobStartedAt:
                options?.goalContinuationMeta?.jobStartedAt || new Date().toISOString(),
              estimatedSeconds: goalDecision.delaySeconds,
              goalContinuation: true,
              originObjective: goalDecision.objective,
            },
            createdBy: "ai",
          });
          this.kernel.updateRoom(roomId, { goalState: goalDecision.nextGoalState });
          goalContinuationScheduled = true;
          emitStep({
            id: `goal_continue_${goalDecision.nextHop}`,
            kind: "sop",
            title: isZhUi
              ? `长程目标自动续跑 (${goalDecision.nextHop}/${goalDecision.maxHops})`
              : `Goal auto-continuing (${goalDecision.nextHop}/${goalDecision.maxHops})`,
            detail: isZhUi
              ? `约 ${goalDecision.delaySeconds}s 后推进下一轮${goalDecision.remainingSteps > 0 ? `（剩余 ${goalDecision.remainingSteps} 步）` : ""}`
              : `Next hop in ~${goalDecision.delaySeconds}s${goalDecision.remainingSteps > 0 ? ` (${goalDecision.remainingSteps} step(s) left)` : ""}`,
            state: "done",
          });
          const notice = buildGoalContinuationNotice({
            nextHop: goalDecision.nextHop,
            maxHops: goalDecision.maxHops,
            remainingSteps: goalDecision.remainingSteps,
            delaySeconds: goalDecision.delaySeconds,
            locale: turnLocale,
          });
          assistantText = assistantText ? `${assistantText}\n\n${notice}` : notice;
        } catch (goalErr) {
          console.warn("[Engine] goal continuation schedule failed:", (goalErr as Error).message);
        }
      } else if (goalDecision.action === "pause") {
        goalPausedWithUnfinishedPlan = countRemainingPlanSteps(latestPlan) > 0;
        try {
          this.kernel.updateRoom(roomId, { goalState: goalDecision.nextGoalState });
          emitStep({
            id: "goal_paused",
            kind: "sop",
            title: isZhUi
              ? `长程自主续跑已暂停`
              : `Goal auto-continue paused`,
            detail: goalDecision.pauseReasonLabel,
            state: "done",
          });
          const notice = buildGoalPausedNotice({
            reasonLabel: goalDecision.pauseReasonLabel,
            hopsUsed: goalDecision.nextGoalState.hopsUsed,
            maxHops: goalDecision.nextGoalState.maxHops,
            locale: turnLocale,
          });
          assistantText = assistantText ? `${assistantText}\n\n${notice}` : notice;
        } catch {
          // non-fatal
        }
      } else if (goalDecision.action === "complete") {
        try {
          this.kernel.updateRoom(roomId, { goalState: goalDecision.nextGoalState });
        } catch {
          // non-fatal
        }
      }
    }

    const finalSteps = Array.from(stepsMap.values());
    if (latestPlan.length > 0) {
      emitPlan(
        finalizePlanOnTurnComplete(latestPlan, runError ? "error" : "done", {
          preserveInProgress: goalContinuationScheduled || goalPausedWithUnfinishedPlan,
        }),
      );
    }
    const finalPlan = latestPlan.length > 0 ? latestPlan : undefined;

    // 3. L2 SOP Post-Turn Hook (with universal black-box window watermark + Post-Turn Action Harvester)
    const tPostStart = Date.now();
    const providerUsageSemantics =
      this.providerRegistry.get(turnModelInfo.provider)?.capabilities.usageSemantics ||
      (isExternalCliMode(turnModelInfo.provider) ? "turn-cumulative" : "per-step");
    const uniqueRawToolCount = rawToolCalls
      ? new Set(rawToolCalls.map((tc, idx) => tc.callId || `${tc.toolName}:${idx}`)).size
      : 0;
    const effectiveTurnToolCount = Math.max(
      toolLedger.traces.length,
      uniqueRawToolCount,
    );
    const usePerStepWatermark = providerUsageSemantics === "per-step" || hasWatermarkStep;
    const effectiveUsageSemantics = usePerStepWatermark ? "per-step" : providerUsageSemantics;
    // Fallback token estimation when a provider/gateway omits usage metadata on a completed turn
    // (e.g. Ollama, custom OpenAI-compatible relays, or external CLIs without final usage frames).
    if (
      inputTokens === 0 &&
      cacheReadTokens === 0 &&
      cacheWriteTokens === 0 &&
      outputTokens === 0 &&
      !runError &&
      assistantText.trim().length > 0
    ) {
      const windowChars = context.windowMessages.reduce((sum, m) => sum + (m.content?.length || 0), 0);
      const promptChars = context.systemPrompt.length + windowChars + userText.length;
      const estimatedIn = Math.max(1, Math.ceil(promptChars / 3.2));
      const estimatedOut = Math.max(1, Math.ceil(assistantText.length / 3.2));
      inputTokens = estimatedIn;
      outputTokens = estimatedOut;
      usageSource = "estimated";
      if (!hasWatermarkStep) {
        hasWatermarkStep = true;
        watermarkInputTokens = estimatedIn;
        watermarkOutputTokens = estimatedOut;
      }
    }

    const effectiveWatermarkInput = usePerStepWatermark && hasWatermarkStep ? watermarkInputTokens : inputTokens;
    const effectiveWatermarkOutput = usePerStepWatermark && hasWatermarkStep ? watermarkOutputTokens : outputTokens;
    const effectiveWatermarkCacheRead = usePerStepWatermark && hasWatermarkStep ? watermarkCacheReadTokens : cacheReadTokens;
    const effectiveWatermarkCacheWrite = usePerStepWatermark && hasWatermarkStep ? watermarkCacheWriteTokens : cacheWriteTokens;

    const postRes = this.kernel.postTurn(roomId, assistantText, {
      persona: effectivePersona,
      isTaskBoundary: true,
      toolCalls: toolLedger.audit.length > 0 ? toolLedger.audit : undefined,
      ...(turnMutationsFinal.length > 0 ? { fileMutations: turnMutationsFinal } : {}),
      steps: finalSteps,
      plan: finalPlan,
      interactivePrompt: latestInteractivePrompt,
      sopActivation,
      durationMs: Date.now() - t0,
      ...(turnTimedOut ? { timedOut: true } : {}),
      ...(runError ? { error: runError } : {}),
      ...(runError && (!streamedRawText.trim() || autoRecoveryScheduled) ? { skipAutoRollover: true } : {}),
      model: turnModelInfo.model,
      provider: turnModelInfo.provider,
      inputTokens: effectiveWatermarkInput,
      outputTokens: effectiveWatermarkOutput,
      cacheReadTokens: effectiveWatermarkCacheRead,
      cacheWriteTokens: effectiveWatermarkCacheWrite,
      usageSemantics: effectiveUsageSemantics,
      toolCount: effectiveTurnToolCount,
      llmStepCount,
      harvestedPaths: harvestedPaths.size > 0 ? Array.from(harvestedPaths) : undefined,
      rawToolCalls,
    });
    const assistantMessage = postRes.assistantMessage;
    const rollover = await this.attachRolloverBatonIfEnabled(roomId, postRes.rollover, turnSignal);
    const room = this.kernel.getRoom(roomId) || postRes.room;
    const tEnd = Date.now();
    const postTurnMs = tEnd - tPostStart;
    const totalMs = tEnd - t0;

    const timings = {
      preTurnMs,
      ttftMs,
      llmTotalMs,
      postTurnMs,
      totalMs,
    };
    const diag = classifyBottleneck({ timings, toolEvents: toolLedger.traces, error: runError });

    const trace: TurnTrace = {
      traceId,
      timestamp: new Date().toISOString(),
      roomId: room.id,
      roomName: room.name,
      segmentId: context.segmentId,
      personaName: effectivePersona.name,
      engineMode: turnModelInfo.provider,
      model: turnModelInfo.model,
      status: diag.status,
      userPreview: userText.slice(0, 80),
      timings,
      contextStats: {
        systemPromptChars: context.systemPrompt.length,
        windowMessagesCount: context.windowMessages.length,
        inputTokens,
        outputTokens,
        cacheReadTokens,
        // Same normalized watermark postTurn uses (per-step peak in, cumulative CLIs divided by steps),
        // so the Context Usage series shows true live window occupancy, not summed multi-step traffic.
        windowTokens: computeEffectiveWindowWatermark({
          inputTokens: effectiveWatermarkInput,
          outputTokens: effectiveWatermarkOutput,
          cacheReadTokens: effectiveWatermarkCacheRead,
          cacheWriteTokens: effectiveWatermarkCacheWrite,
          toolCount: effectiveTurnToolCount,
          llmStepCount,
          usageSemantics: effectiveUsageSemantics,
        }),
        ...(promptBlocksChars ? { promptBlocks: promptBlocksChars } : {}),
        ...buildUsageTraceFields(),
      },
      toolEvents: toolLedger.traces,
      sopActivation,
      rolloverTriggered: rollover.triggered,
      bottleneckHint: diag.hint,
      error: runError,
    };

    try {
      this.kernel.recordTrace(trace);
    } catch {
      // ignore diagnostics disk error so chat turn never fails
    }
    const toolErrEvents = toolLedger.traces.filter((t) => t.status === "error");
    for (const te of toolErrEvents) {
      try {
        this.kernel.recordToolError({
          timestamp: trace.timestamp,
          source: "tool",
          toolName: te.name,
          roomId: room.id,
          error: te.summary || "Tool execution error",
        });
      } catch {
        // ignore diagnostics disk error
      }
    }
    console.log(
      `[trace ${trace.traceId}] mode=${trace.engineMode} sop=${sopActivation.mode} status=${trace.status} model=${trace.model} pre=${preTurnMs}ms ttft=${ttftMs ?? "-"}ms llm=${llmTotalMs}ms total=${totalMs}ms steps=${finalSteps.length}${toolErrEvents.length > 0 ? ` toolErrs=${toolErrEvents.length}` : ""}`,
    );

    if (deliveredHandoffAt && !runError) {
      try {
        const current = this.kernel.getRoom(roomId);
        if (current?.pendingHandoffNotice?.at === deliveredHandoffAt) {
          this.kernel.updateRoom(roomId, { pendingHandoffNotice: null });
        }
      } catch {
        // ignore non-fatal handoff notice cleanup failure
      }
    }

    const latestRoomSnapshot = this.kernel.getRoom(roomId) || room;
    const result: SendMessageResult = {
      userMessage,
      assistantMessage,
      rollover,
      room: latestRoomSnapshot,
      toolAudit: toolLedger.audit,
      steps: finalSteps,
      plan: finalPlan,
      ...(latestInteractivePrompt ? { interactivePrompt: latestInteractivePrompt } : {}),
      sopActivation,
      engineMode: turnModelInfo.provider,
      trace,
      ...(turnTimedOut ? { timedOut: true, timeoutReason: turnTimeoutReason } : {}),
      ...(runError ? { error: runError } : {}),
    };

    onEvent?.({ type: "done", result });
    return result;
    } finally {
      if (this.activeControllers.get(roomId) === turnController) {
        this.abortOptionsByRoom.delete(roomId);
      }
      this.delegatedDirectRoomByGroupRoom.delete(roomId);
      this.flushMentionGrant(roomId);
      releaseTurn();
    }
  }

  /**
   * Determines whether a group turn is equivalent to a 1-on-1 direct conversation with a specific
   * member (e.g. `@Member` in any group, or continuing in a casual user-organized folder group)
   * rather than an orchestration turn handled by a Squad Lead / Group Host in the group timeline.
   */
  private resolveGroupDelegatedMemberTarget(
    groupRoom: VirtualRoom,
    userText: string,
    options?: { personaId?: string; autoHostIfUnspecified?: boolean },
  ): Persona | null {
    if (groupRoom.kind !== "group" || groupRoom.personas.length === 0) return null;

    const mentionedPersona = !options?.personaId
      ? this.kernel.resolvePersonaMentionInGroup(groupRoom, userText)
      : null;

    let candidate: Persona | undefined;
    if (options?.personaId) {
      candidate = groupRoom.personas.find((p) => p.id === options.personaId);
    } else if (mentionedPersona) {
      candidate = mentionedPersona;
    } else if (!options?.autoHostIfUnspecified) {
      candidate =
        groupRoom.personas.find((p) => p.id === groupRoom.activePersonaId) ||
        groupRoom.personas[0];
    } else {
      // Unspecified turn with autoHostIfUnspecified: either Lead exists or Host will be conjured in group
      const existingLead = this.kernel.resolveGroupLeadPersona(groupRoom);
      if (existingLead) candidate = existingLead;
    }

    if (!candidate) return null;
    if (candidate.id.startsWith("persona_host_")) return null;

    const isSquadGroup = Boolean(
      (groupRoom.squadState && groupRoom.squadState.nodes.length > 0) ||
        groupRoom.personas.some((p) =>
          (p.systemPrompt || "").includes("<!-- tedcub:squad-delegate -->"),
        ),
    );
    const squadLead = isSquadGroup ? this.kernel.resolveGroupLeadPersona(groupRoom) : null;
    if (isSquadGroup && squadLead && squadLead.id === candidate.id) {
      return null;
    }
    return candidate;
  }

  /**
   * Executes a group member turn against that member's canonical 1-on-1 direct room
   * (preserving full personal history, CLI session, assets & context) and mirrors the
   * resulting messages cleanly back into the group room timeline.
   */
  private async sendGroupMemberTurnViaDirectRoom(params: {
    groupRoom: VirtualRoom;
    targetPersona: Persona;
    userText: string;
    turnSignal: AbortSignal;
    onEvent?: (event: StreamTurnEvent) => void;
    options?: {
      attachments?: ChatAttachment[];
      locale?: AppLocale;
      disabledContextPlugins?: string[];
      skipPersistUserMessage?: boolean;
      steerContinuation?: boolean;
      steerMode?: "steer_and_continue" | "pause_and_answer";
      llmOverride?: { mode?: EngineMode; model?: string };
      initialAuthPreset?: PermissionProfilePreset;
      origin?: "user";
      userMessageMeta?: Record<string, unknown>;
    };
  }): Promise<SendMessageResult> {
    const { groupRoom, targetPersona, userText, turnSignal, onEvent, options } = params;
    const directRoom = this.kernel.ensureDirectRoomForPersona(targetPersona.id, groupRoom.id, {
      repackIfUnsetOnly: true,
    });
    this.delegatedDirectRoomByGroupRoom.set(groupRoom.id, directRoom.id);

    let mirroredUserMsg: ChatMessage | undefined;
    let mirroredAsstMsg: ChatMessage | undefined;

    const mirrorTurnIntoGroup = (
      srcUser: ChatMessage | undefined,
      srcAsst: ChatMessage | undefined,
      personaIdForReply: string,
    ) => {
      const liveGroup = this.kernel.getRoom(groupRoom.id);
      if (!liveGroup || liveGroup.archived || liveGroup.deletedAt) {
        return;
      }
      if (!options?.skipPersistUserMessage && srcUser) {
        const uRes = this.kernel.recordRoomMessage(groupRoom.id, {
          role: "user",
          content: srcUser.content,
          attachments: srcUser.attachments,
          activePersonaId: personaIdForReply,
          meta: {
            ...(srcUser.meta || {}),
            mirroredFromDirectRoomId: directRoom.id,
            mirroredSourceMessageId: srcUser.id,
          },
        });
        mirroredUserMsg = uRes.message;
      }
      if (srcAsst) {
        const topic = this.kernel.getRoom(directRoom.id)?.latestTopicSummary;
        const aRes = this.kernel.recordRoomMessage(groupRoom.id, {
          role: "assistant",
          personaId: personaIdForReply,
          content: srcAsst.content,
          activePersonaId: personaIdForReply,
          latestTopicSummary: topic ? `${targetPersona.name}：${topic}` : undefined,
          meta: {
            ...(srcAsst.meta || {}),
            mirroredFromDirectRoomId: directRoom.id,
            mirroredSourceMessageId: srcAsst.id,
          },
        });
        mirroredAsstMsg = aRes.message;
      }
    };

    try {
      const effectiveLlmOverride =
        options?.llmOverride ?? (!directRoom.preferredLlm ? groupRoom.preferredLlm as { mode?: EngineMode; model?: string } | undefined : undefined);

      const directResult = await this.sendMessage(
        directRoom.id,
        userText,
        (ev) => {
          if (ev.type === "speaker_resolved") {
            const latestGroup =
              this.kernel.updateRoom(groupRoom.id, { activePersonaId: ev.persona.id }) ||
              groupRoom;
            onEvent?.({ type: "speaker_resolved", persona: ev.persona, room: latestGroup });
            return;
          }
          if (ev.type === "persona_initialized") {
            const latestGroup = this.kernel.getRoom(groupRoom.id) || groupRoom;
            const syncedPersonas = latestGroup.personas.map((p) =>
              p.id === ev.persona.id ? ev.persona : p,
            );
            const savedGroup = this.kernel.updateRoom(groupRoom.id, {
              personas: syncedPersonas,
              activePersonaId: ev.persona.id,
            });
            onEvent?.({ type: "persona_initialized", persona: ev.persona, room: savedGroup });
            return;
          }
          if (ev.type === "done") {
            const replyPersonaId = ev.result.assistantMessage.personaId || targetPersona.id;
            mirrorTurnIntoGroup(ev.result.userMessage, ev.result.assistantMessage, replyPersonaId);
            const latestGroup = this.kernel.getRoom(groupRoom.id) || groupRoom;
            onEvent?.({
              type: "done",
              result: {
                ...ev.result,
                userMessage: mirroredUserMsg || ev.result.userMessage,
                assistantMessage: mirroredAsstMsg || ev.result.assistantMessage,
                rollover: { triggered: false },
                room: latestGroup,
              },
            });
            return;
          }
          if (ev.type === "aborted") {
            if (ev.partialSaved && ev.userMessage && ev.assistantMessage) {
              mirrorTurnIntoGroup(
                ev.userMessage,
                ev.assistantMessage,
                ev.assistantMessage.personaId || targetPersona.id,
              );
              const latestGroup = this.kernel.getRoom(groupRoom.id) || groupRoom;
              onEvent?.({
                type: "aborted",
                roomId: groupRoom.id,
                partialSaved: true,
                userMessage: mirroredUserMsg || ev.userMessage,
                assistantMessage: mirroredAsstMsg || ev.assistantMessage,
                room: latestGroup,
              });
              return;
            }
            if (!ev.partialSaved && !ev.restoredUserText && !options?.skipPersistUserMessage) {
              const liveGroup = this.kernel.getRoom(groupRoom.id);
              if (liveGroup && !liveGroup.archived && !liveGroup.deletedAt) {
                // keepUserOnAbort (mid-flight steer): mirror user message into group timeline
                const uRes = this.kernel.recordRoomMessage(groupRoom.id, {
                  role: "user",
                  content: userText,
                  attachments: options?.attachments,
                  activePersonaId: targetPersona.id,
                  meta: { kind: "normal", mirroredFromDirectRoomId: directRoom.id },
                });
                mirroredUserMsg = uRes.message;
                onEvent?.({
                  type: "aborted",
                  roomId: groupRoom.id,
                  partialSaved: false,
                  room: uRes.room,
                });
                return;
              }
            }
            const latestGroup = this.kernel.getRoom(groupRoom.id) || groupRoom;
            onEvent?.({
              type: "aborted",
              roomId: groupRoom.id,
              partialSaved: false,
              ...(ev.restoredUserText ? { restoredUserText: ev.restoredUserText } : {}),
              ...(ev.restoredAttachments ? { restoredAttachments: ev.restoredAttachments } : {}),
              room: latestGroup,
            });
            return;
          }
          onEvent?.(ev);
        },
        {
          groupContextId: groupRoom.id,
          attachments: options?.attachments,
          signal: turnSignal,
          locale: options?.locale,
          disabledContextPlugins: options?.disabledContextPlugins,
          skipPersistUserMessage: options?.skipPersistUserMessage,
          steerContinuation: options?.steerContinuation,
          steerMode: options?.steerMode,
          llmOverride: effectiveLlmOverride,
          initialAuthPreset: options?.initialAuthPreset,
          preserveRestoreOnAbort: true,
          origin: options?.origin,
          userMessageMeta: options?.userMessageMeta,
        },
      );

      const finalGroup = this.kernel.getRoom(groupRoom.id) || groupRoom;
      return {
        ...directResult,
        userMessage: mirroredUserMsg || directResult.userMessage,
        assistantMessage: mirroredAsstMsg || directResult.assistantMessage,
        rollover: { triggered: false },
        room: finalGroup,
      };
    } finally {
      this.delegatedDirectRoomByGroupRoom.delete(groupRoom.id);
    }
  }

  /**
   * Parallel Group Cross-Review (📢 群会审):
   * Broadcasts ONE review topic to all group members in parallel.
   * Each member independently produces 1 opinion grounded in their own persona,
   * personal context, and the group's lightweight SOP anchor — then stops (no looping chatter).
   */
  async runGroupReview(
    groupId: string,
    topic: string,
    onEvent?: (event: GroupReviewStreamEvent) => void,
    options?: {
      memberPersonaIds?: string[];
      memberFocusById?: Record<string, string>;
      leadPersonaId?: string;
      skipTopicMessage?: boolean;
      signal?: AbortSignal;
      locale?: AppLocale;
    },
  ): Promise<GroupReviewResult> {
    return runGroupReviewTask(
      {
        kernel: this.kernel,
        authManager: this.authManager,
        createLinkedTurnController: (roomId, externalSignal) =>
          this.createLinkedTurnController(roomId, externalSignal),
        resolveTurnLlmConfig: (roomId) => this.resolveTurnLlmConfig(roomId),
        resolveModelInfoFromConfig: (cfg) => this.resolveModelInfoFromConfig(cfg),
        isRoomStillEligibleForTurn: (roomId, startedAt) =>
          this.isRoomStillEligibleForTurn(roomId, startedAt),
        sendGroupMemberTurnViaDirectRoom: (params) =>
          this.sendGroupMemberTurnViaDirectRoom(params),
      },
      groupId,
      topic,
      onEvent,
      options,
    );
  }
}
