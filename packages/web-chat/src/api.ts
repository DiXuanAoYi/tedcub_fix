import { createSseReadWatchdog } from "./utils/sse-watchdog";
import {
  ALL_PERSONA_AVATARS,
  buildPixelAvatarUri,
  createRandomPixelAvatar,
  EMOJI_AVATAR_CATEGORIES,
  GROUP_ICON_PRESETS,
  isPixelAvatar,
  parsePixelAvatar,
  PIXEL_BG_PALETTES,
  UNKNOWN_PERSONA_AVATAR,
  type PixelAvatarTraits,
} from "@chat-sop/sop-kernel/avatars";
import type {
  ChatArchiveStats,
  ChatAttachment,
  ChatDatasetRecord,
  ChatMessage,
  ContextStrategyConfig,
  ConversationSummaryBaton,
  ExecutionStep,
  GoalActiveJob,
  GoalActor,
  GoalEvent,
  GoalState,
  GroupOriginContext,
  GroupOriginExcerpt,
  LogicalAsset,
  ModelTokenOverride,
  Persona,
  RewindFileActionResult,
  RewindFilePreviewItem,
  RewindMode,
  RewindPreviewResult,
  RewindResult,
  RolloverEvent,
  RoomAuthAction,
  RoomAuthCapability,
  RoomAuthPreset,
  RoomAuthState,
  RoomGoal,
  RoomGoalState,
  RoomGoalStatus,
  RoomSquadState,
  ScheduledTask,
  ScheduledTaskKind,
  ScheduledTaskMode,
  ScheduledTaskPurpose,
  ScheduledTaskSelfCheckMeta,
  ScheduledTaskStatus,
  SegmentBookmark,
  SopActivationSummary,
  SopBackpropResult,
  SopGraphValidationResult,
  SopHubSnapshot,
  SopTopologyBrokenRef,
  SopTopologyDiagnostics,
  SopTopologyEdge,
  SopTopologyMountStatus,
  SopTopologyNode,
  SopTopologyNodeKind,
  SopTopologyReport,
  SopTopologyTrailsHealth,
  SopUpstreamUpdateCheck,
  SquadDelegateSpec,
  SquadDispatchRunRecord,
  SquadLiveFlowSnapshot,
  SquadPlanSpec,
  SquadRemoveSpec,
  SquadTaskNode,
  SquadTaskNodeStatus,
  InteractivePromptPayload,
  InteractiveQuestion,
  InteractiveQuestionKind,
  InteractiveQuestionOption,
  TaskPlanStep,
  TaskPlanStepStatus,
  ToolErrorLogEntry,
  TrailEntry,
  TrailSign,
  TurnTrace,
  UndoRewindResult,
  UpstreamCoreStatus,
  VirtualRoom,
} from "@chat-sop/sop-kernel";
import type {
  ApprovalDecision,
  AuthAuditEntry,
  CreatedEmployeePresetPolicy,
  HarnessAuthPolicy,
  ManagerDispatchMode,
  PendingApprovalRequest,
  PermissionProfilePreset,
  WorkspaceGovernanceConfig,
} from "@chat-sop/harness-auth";
import type {
  ApiProtocol,
  ClientCompatibilityProfile,
  ModelMetadataEntry,
  ProviderModulePublicState,
  ProviderPluginDescriptor,
  ReasoningEffort,
} from "@chat-sop/provider-plugins";
export type { ReasoningEffort };
import type { TrafficLightSnapshot } from "@chat-sop/harness-pi";

export type SopMaintenanceInterval = "weekly" | "biweekly" | "monthly" | "manual";
export type SopMaintenanceDeliveryMode = "notify_only" | "dispatch_partner";
export type SopMaintenanceStatus = "never" | "healthy" | "attention" | "disconnected";

export interface SopMaintenanceConfig {
  enabled: boolean;
  interval: SopMaintenanceInterval;
  deliveryMode: SopMaintenanceDeliveryMode;
  targetPersonaId: string | null;
  lastCheckAt: string | null;
  lastStatus: SopMaintenanceStatus;
  lastIssueCount: number;
  lastSummary: string;
  lastDispatchedAt: string | null;
  nextDueAt: string | null;
  updatedAt: string;
}

export interface SopMaintenanceCheckOutcome {
  report: SopTopologyReport;
  config: SopMaintenanceConfig;
  prompt: string;
  skippedZeroToken: boolean;
  dispatchedRoomId: string | null;
}

export type { TrafficLightSnapshot };

export {
  ALL_PERSONA_AVATARS,
  buildPixelAvatarUri,
  createRandomPixelAvatar,
  EMOJI_AVATAR_CATEGORIES,
  GROUP_ICON_PRESETS,
  isPixelAvatar,
  parsePixelAvatar,
  PIXEL_BG_PALETTES,
  UNKNOWN_PERSONA_AVATAR,
};

export type { PixelAvatarTraits };

export type {
  ChatArchiveStats,
  ChatAttachment,
  ChatDatasetRecord,
  ChatMessage,
  ContextStrategyConfig,
  ConversationSummaryBaton,
  ExecutionStep,
  GoalActiveJob,
  GoalActor,
  GoalEvent,
  GoalState,
  GroupOriginContext,
  GroupOriginExcerpt,
  LogicalAsset,
  ModelTokenOverride,
  Persona,
  RewindFileActionResult,
  RewindFilePreviewItem,
  RewindMode,
  RewindPreviewResult,
  RewindResult,
  RolloverEvent,
  RoomAuthAction,
  RoomAuthCapability,
  RoomAuthPreset,
  RoomAuthState,
  RoomGoal,
  RoomGoalState,
  RoomGoalStatus,
  RoomSquadState,
  ScheduledTask,
  ScheduledTaskKind,
  ScheduledTaskMode,
  ScheduledTaskPurpose,
  ScheduledTaskSelfCheckMeta,
  ScheduledTaskStatus,
  SegmentBookmark,
  SopActivationSummary,
  SopBackpropResult,
  SopGraphValidationResult,
  SopHubSnapshot,
  SopTopologyBrokenRef,
  SopTopologyDiagnostics,
  SopTopologyEdge,
  SopTopologyMountStatus,
  SopTopologyNode,
  SopTopologyNodeKind,
  SopTopologyReport,
  SopTopologyTrailsHealth,
  SopUpstreamUpdateCheck,
  SquadDelegateSpec,
  SquadDispatchRunRecord,
  SquadLiveFlowSnapshot,
  SquadPlanSpec,
  SquadRemoveSpec,
  SquadTaskNode,
  SquadTaskNodeStatus,
  InteractivePromptPayload,
  InteractiveQuestion,
  InteractiveQuestionKind,
  InteractiveQuestionOption,
  TaskPlanStep,
  TaskPlanStepStatus,
  ToolErrorLogEntry,
  TrailEntry,
  TrailSign,
  TurnTrace,
  UndoRewindResult,
  UpstreamCoreStatus,
  VirtualRoom,
};

export interface ZenGateModelInfo {
  id: string;
  contextWindow: number;
  state: string;
}

export type SummaryScope = "room_only" | "group_with_members";

export interface SummarySourceStat {
  kind: "direct" | "group" | "member_direct";
  roomId: string;
  label: string;
  personaId?: string;
  personaName?: string;
  messageCount: number;
  startAt: string | null;
  endAt: string | null;
}

export interface SummaryMemberOption {
  personaId: string;
  name: string;
  avatar: string;
  role: string;
  directRoomId: string;
  directMessageCount: number;
}

export interface EnhancedSummaryBaton extends ConversationSummaryBaton {
  scope: SummaryScope;
  isGroup: boolean;
  generatedBy: "llm" | "local";
  modelUsed?: string;
  summaryMarkdown: string;
  handoffText: string;
  sources: SummarySourceStat[];
  availableMembers?: SummaryMemberOption[];
  cached?: boolean;
}

export type {
  ApiProtocol,
  ApprovalDecision,
  AuthAuditEntry,
  ClientCompatibilityProfile,
  HarnessAuthPolicy,
  ModelMetadataEntry,
  PendingApprovalRequest,
  PermissionProfilePreset,
  ProviderModulePublicState,
  ProviderPluginDescriptor,
};

// Runtime descriptors shared with the server/harness so the four wire protocols are described
// in exactly one place (labels, default base URLs, default API versions, canDiscover).
export {
  API_PROTOCOL_DESCRIPTORS,
  API_VERSION_TOKEN_RE,
  CLIENT_COMPATIBILITY_PROFILES,
  getApiProtocolDescriptor,
  isApiProtocol,
  isClientCompatibilityProfile,
  isValidApiVersion,
} from "@chat-sop/provider-plugins";

/** Optional standalone Model API connection fields shared by config + discovery requests. */
export interface ModelConnectionFields {
  apiProtocol?: ApiProtocol;
  apiVersion?: string;
  clientCompatibility?: ClientCompatibilityProfile;
  /** Extra request headers. Values are write-only: public state exposes only headerNames. */
  headers?: Record<string, string>;
  modelMetadata?: Record<string, ModelMetadataEntry>;
}

/** PATCH `/api/config/llm/modules/:id` payload for the standalone Model API slot. */
export interface UpdateProviderModulePayload extends ModelConnectionFields {
  enabled?: boolean;
  defaultModel?: string;
  baseUrl?: string;
  apiKey?: string;
  models?: string[];
  /** Explicit key removal; leave apiKey empty/omitted to keep the stored key. */
  clearApiKey?: boolean;
}

/** Explicit per-model token override accepted by `POST /api/config/context`. */
export interface ContextTokenOverrideInput {
  key?: string;
  provider?: string;
  model?: string;
  softTokenLimit: number | null;
  source?: "calibrated" | "manual";
  note?: string;
}

export type UpdateContextConfigPayload = Partial<ContextStrategyConfig> & {
  modelTokenOverride?: ContextTokenOverrideInput;
};

export interface UpdateContextConfigResponse {
  context: ContextStrategyConfig;
  tokenOptimization?: ActiveTokenOptimizationState;
  hub?: SopHubSnapshot;
  defaultWorkDir?: string;
}

export interface DiscoveredLlmModel {
  id: string;
  name?: string;
  contextWindow?: number;
  maxTokens?: number;
  reasoning?: boolean;
}

export interface LlmModelDiscoveryResponse {
  ok: boolean;
  endpoint?: string;
  models?: DiscoveredLlmModel[];
  warnings?: string[];
  error?: string;
  code?: string;
  status?: number | null;
}

export interface DetectedCliRuntime {
  id:
    | "gemini-cli"
    | "deepseek-harness"
    | "claude-cli"
    | "codebuddy-cli"
    | "codex-cli"
    | "opencode-cli"
    | "ninerouter"
    | "zengate"
    | "ollama";
  binary: string;
  installed: boolean;
  resolvedPath: string | null;
}

export type LlmProviderMode =
  | "gemini-cli"
  | "deepseek-harness"
  | "claude-cli"
  | "codebuddy-cli"
  | "codex-cli"
  | "opencode-cli"
  | "ninerouter"
  | "zengate"
  | "ollama"
  | "openai-compatible"
  | "demo";

export type ChannelCircuitState = "healthy" | "flaky" | "cooling" | "unavailable";

export interface ChannelHealthStatus {
  mode: LlmProviderMode;
  circuitState: ChannelCircuitState;
  fluencyScore: number;
  successCount: number;
  failureCount: number;
  consecutiveFailures: number;
  successRate: number | null;
  avgTtftMs: number | null;
  avgLatencyMs: number | null;
  lastLatencyMs: number | null;
  cooldownUntil: string | null;
  cooldownRemainingSec: number;
  lastOkAt: string | null;
  lastErrorAt: string | null;
  lastErrorKind: string | null;
  lastErrorMessage: string | null;
  lastProbe: {
    ok: boolean;
    latencyMs: number;
    detail?: string;
    error?: string;
    probedAt: string;
    stage?: "local" | "binary" | "dns_tcp_tls" | "http_status" | "auth" | "protocol";
    httpStatus?: number;
    reachable?: boolean;
    retryable?: boolean;
    standby?: boolean;
    localOffline?: boolean;
    targetUrl?: string;
  } | null;
  statusLabelZh: string;
  statusLabelEn: string;
}

export interface FallbackPolicyStatus {
  configuredModuleId: LlmProviderMode | null;
  effectiveModuleId: LlmProviderMode | null;
  effectiveModel: string | null;
  effectiveReason:
    | "configured"
    | "last_working"
    | "free_gateway"
    | "available_module"
    | "none";
  lastWorking: { mode: LlmProviderMode; model: string; updatedAt: string } | null;
}

export type LanSleepGuardMode = "off" | "ac-only" | "always";

export interface LanInterfaceEndpoint {
  interfaceName: string;
  ip: string;
  kind: "lan" | "tailscale" | "custom" | "other";
  url: string;
  pairUrl: string;
}

export interface LanAccessStatus {
  ok: boolean;
  enabled: boolean;
  authenticated: boolean;
  isLoopback: boolean;
  requiresAuth?: boolean;
  port?: number;
  sleepGuardMode?: LanSleepGuardMode;
  sleepGuardIdleMinutes?: number;
  sleepGuard?: {
    supported: boolean;
    active: boolean;
    activeRoomIds: string[];
    globalMode: LanSleepGuardMode;
    assertionFlag: "-i" | "-s" | null;
    pid: number | null;
    idleTimeoutMs?: number;
    idleTimedOut?: boolean;
    idleRemainingMs?: number | null;
    lastActivityAt?: number;
  };
  passcode?: string;
  customRemoteUrl?: string;
  endpoints?: LanInterfaceEndpoint[];
  listener?: {
    boundIps: string[];
    errors: Record<string, string>;
  };
}

export interface ModelTokenProfileInfo {
  matched: boolean;
  familyLabel: string;
  recommendedSoftTokenLimit: number | null;
  recommendedHardTokenLimit: number | null;
  contextTier: "large-200k+" | "mid-64k-128k" | "local-compact" | "unknown";
  referenceInputUsdPer1M: number;
  referenceOutputUsdPer1M?: number;
  reasonZh: string;
  reasonEn: string;
}

export interface ActiveTokenOptimizationState {
  mode: "auto" | "manual";
  configuredLimit: number;
  effectiveLimit: number;
  effectiveSource?: "calibrated" | "manual" | "builtin" | "fallback";
  modelKey?: string;
  activeOverride?: ModelTokenOverride | null;
  presets: number[];
  provider: string;
  model: string;
  profile: ModelTokenProfileInfo;
}

export type TokenBenchmarkId = "conservative" | "standard" | "large_window";

export interface TokenBenchmarkProfile {
  id: TokenBenchmarkId;
  labelZh: string;
  labelEn: string;
  shortLabelZh: string;
  shortLabelEn: string;
  compactThresholdTokens: number;
  cliffThresholdTokens: number;
  cliffMultiplier: number;
}

export interface TokenOptimizationDailyPoint {
  date: string;
  turns: number;
  freshInputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  rawTotalTokens: number;
  rawApiEquivalentUsd: number;
  tedcubBillableTokens: number;
  baselineBillableTokens: number;
  estimatedSavedTokens: number;
  estimatedSavedUsd: number;
  rolloverCount: number;
}

export interface TokenRawModelBreakdown {
  provider: string;
  model: string;
  familyLabel: string;
  turns: number;
  toolCalls: number;
  freshInputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  totalTokens: number;
  apiEquivalentUsd: number;
  apiEquivalentCny: number;
  referenceInputUsdPer1M: number;
  referenceOutputUsdPer1M: number;
}

export interface TokenRawUsageSummary {
  turns: number;
  toolCalls: number;
  freshInputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  totalTokens: number;
  apiEquivalentUsd: number;
  apiEquivalentCny: number;
  byModel: TokenRawModelBreakdown[];
}

export interface TokenOptimizationMechanisms {
  rollover: {
    count: number;
    tedcubMedianDepth: number;
    baselineAvgDepth: number;
    savedTokens: number;
  };
  cliffShield: {
    safeRate: number;
    tedcubCliffTurns: number;
    baselineCliffTurns: number;
    savedTokens: number;
  };
  sopPrefixLock: {
    cacheHitRate: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    avgSystemPromptChars: number;
    uniqueSegments: number;
  };
}

export interface TokenOptimizationSummaryResponse {
  summary: {
    days: number;
    benchmark: TokenBenchmarkProfile;
    cacheDiscountFactor: number;
    usdToCnyRate: number;
    totals: {
      turns: number;
      freshInputTokens: number;
      cacheReadTokens: number;
      cacheWriteTokens: number;
      outputTokens: number;
      totalPromptTokens: number;
      cacheHitRate: number;
      rolloverCount: number;
      tedcubBillableTokens: number;
      baselineBillableTokens: number;
      netSavingsRate: number;
      estimatedSavedTokens: number;
      estimatedSavedUsd: number;
      estimatedSavedCny: number;
    };
    mechanisms: TokenOptimizationMechanisms;
    rawUsage: TokenRawUsageSummary;
    dailySeries: TokenOptimizationDailyPoint[];
  };
  context: ContextStrategyConfig;
  tokenOptimization: ActiveTokenOptimizationState;
}

export interface CoreHealthAlert {
  id: string;
  kind: "security_session_stale" | "provider_auth_required" | "provider_tls_broken";
  severity: "warning" | "error";
  provider?: LlmProviderMode;
  model?: string;
  title: string;
  detail: string;
  actionHint: string;
  canRestartCore: boolean;
  autoRestartScheduled: boolean;
  detectedAtMs: number;
  updatedAtMs: number;
  occurrences: number;
  dismissed: boolean;
  diagnostics?: {
    runningLoginSessionId?: string | null;
    observedLoginSessionId?: string | null;
    shellPidAlive?: boolean;
    keychainProbeOk?: boolean;
    keychainProbeError?: string;
  };
}

export interface HealthInfo {
  ok: boolean;
  app?: {
    name: string;
    version: string;
    build: string;
    displayVersion: string;
  };
  capabilityVersions?: {
    tedcub?: string | null;
    sopCore?: string | null;
    piSdk?: string | null;
    cuaDriver?: string | null;
    agentlimb?: string | null;
    iosSimulator?: string | null;
  };
  runtime?: {
    pid?: number;
    shellSupervised?: boolean;
    healthAlert?: CoreHealthAlert | null;
    startedAtMs?: number;
    prototypeRoot?: string;
    isDevMode?: boolean;
    backendStale?: boolean;
    activeTurnCount?: number;
  };
  kernelConfig: ContextStrategyConfig;
  tokenOptimization?: ActiveTokenOptimizationState;
  llm: {
    mode: LlmProviderMode;
    apiProtocol: ApiProtocol;
    apiVersion?: string;
    clientCompatibility?: ClientCompatibilityProfile;
    modelMetadata?: Record<string, ModelMetadataEntry>;
    /** Names only (never values) of configured extra request headers. */
    headerNames?: string[];
    baseUrl: string;
    model: string;
    reasoningEffort?: ReasoningEffort;
    fastMode?: boolean;
    hasApiKey: boolean;
    nineRouterRunning?: boolean;
    zenGateRunning: boolean;
    ollamaRunning?: boolean;
    availableModels: ZenGateModelInfo[];
    geminiCliModels?: string[];
    fallback?: FallbackPolicyStatus;
    channelHealth?: Record<string, ChannelHealthStatus>;
  };
  modules?: ProviderModulePublicState[];
  providers?: Array<ProviderPluginDescriptor & { active: boolean }>;
  detectedClis?: DetectedCliRuntime[];
  auth?: {
    preset: PermissionProfilePreset;
    defaultPreset?: PermissionProfilePreset;
    sandboxMode: string;
    approvalPolicy: string;
    allowedDirectoriesCount: number;
    pendingCount: number;
    governance?: WorkspaceGovernanceConfig;
  };
  trafficLight?: TrafficLightSnapshot;
  sopCore: UpstreamCoreStatus;
  hub: {
    connected: boolean;
    hubName: string;
    workspaceVersion: string;
    nodeCount: number;
    trailCount: number;
    mountsCount: number;
    runsCount: number;
  };
}

export interface RoomAuthSnapshot {
  roomId: string;
  authState: RoomAuthState;
  effectivePolicy: HarnessAuthPolicy;
  focusedDirs: string[];
  inheritedFromGroupId?: string;
  sessionGrants: string[];
}

export interface RoomAuthResponse {
  room?: VirtualRoom;
  snapshot: RoomAuthSnapshot;
  pending: PendingApprovalRequest[];
  audit: AuthAuditEntry[];
  platform?: string;
}

export interface SegmentResponse {
  segmentId: string;
  previousSegmentId: string | null;
  nextSegmentId: string | null;
  messages: ChatMessage[];
  hasMoreOlder?: boolean;
  nextBeforeTs?: number | null;
  nextBeforeId?: string | null;
  windowStartIso?: string | null;
  windowEndIso?: string | null;
}

export type TrashCharacterItem = VirtualRoom & {
  messageCount: number;
  trashReason?: "unfollowed" | "chat_cleared" | "hidden";
  trashedAt?: string;
};

export interface PagedTrashResponse {
  deletedRooms: TrashCharacterItem[];
  hasMore: boolean;
  nextBeforeTs: number | null;
  totalCount: number;
}

export interface PagedDatasetResponse {
  records: ChatDatasetRecord[];
  count: number;
  hasMore: boolean;
  nextBeforeTs: number | null;
  nextBeforeId: string | null;
  windowStartIso: string | null;
  windowEndIso: string | null;
  mode: "day_window" | "search";
}

export interface ParsedChatSearchQuery {
  raw: string;
  keywords: string[];
  sinceTs: number | null;
  untilTs: number | null;
  dateLabel: string | null;
}

export interface GlobalMessageSearchHit {
  messageId: string;
  roomId: string;
  roomName: string;
  roomKind: "direct" | "group";
  segmentId: string;
  role: ChatMessage["role"];
  personaId?: string;
  personaName?: string;
  snippet: string;
  createdAt: string;
  createdTs: number;
}

export interface GlobalMessageSearchRoomGroup {
  roomId: string;
  roomName: string;
  roomKind: "direct" | "group";
  totalHits: number;
  latestHit: GlobalMessageSearchHit;
  hits: GlobalMessageSearchHit[];
}

export interface GlobalMessageSearchResult {
  query: string;
  parsed: ParsedChatSearchQuery;
  totalHits: number;
  groups: GlobalMessageSearchRoomGroup[];
}

export interface LlmSwitchedEvent {
  type: "llm_switched";
  roomId: string;
  mode: LlmProviderMode;
  model: string;
  previousMode: LlmProviderMode;
  previousModel: string;
  reason: "fallback";
  temporary?: boolean;
  room?: VirtualRoom;
  llm?: HealthInfo["llm"];
  modules?: ProviderModulePublicState[];
}

export interface StreamHandlers {
  onRunStarted?: (ev: {
    runId: string;
    roomId: string | null;
    kind?: "chat" | "group_review";
  }) => void;
  onRoomCreated?: (room: VirtualRoom) => void;
  onSpeakerResolved?: (persona: Persona, room: VirtualRoom) => void;
  onPersonaInitialized?: (persona: Persona, room: VirtualRoom) => void;
  onLlmSwitched?: (ev: LlmSwitchedEvent) => void;
  onStatus?: (text: string) => void;
  onStepUpsert?: (step: ExecutionStep) => void;
  onPlanUpdate?: (steps: TaskPlanStep[]) => void;
  onInteractivePrompt?: (prompt: InteractivePromptPayload) => void;
  onDelta?: (delta: string) => void;
  onToolStart?: (toolName: string) => void;
  onToolEnd?: (toolName: string, status: string, durationMs: number) => void;
  onPermissionRequest?: (request: PendingApprovalRequest) => void;
  onPermissionResolved?: (ev: {
    requestId: string;
    roomId?: string;
    allowed: boolean;
    decision: string;
    reason: string;
  }) => void;
  onAborted?: (ev: {
    roomId: string;
    partialSaved: boolean;
    userMessage?: ChatMessage;
    assistantMessage?: ChatMessage;
    restoredUserText?: string;
    restoredAttachments?: ChatAttachment[];
    room?: VirtualRoom;
  }) => void | Promise<void>;
  onDone?: (result: {
    userMessage: ChatMessage;
    assistantMessage: ChatMessage;
    rollover: RolloverEvent;
    room: VirtualRoom;
    steps?: ExecutionStep[];
    plan?: TaskPlanStep[];
    interactivePrompt?: InteractivePromptPayload;
    sopActivation?: SopActivationSummary;
    trace: TurnTrace;
  }) => void | Promise<void>;
  onReviewStarted?: GroupReviewHandlers["onStarted"];
  onReviewMemberStart?: GroupReviewHandlers["onMemberStart"];
  onReviewMemberDelta?: GroupReviewHandlers["onMemberDelta"];
  onReviewMemberDone?: GroupReviewHandlers["onMemberDone"];
  onReviewLeadStart?: GroupReviewHandlers["onLeadStart"];
  onReviewLeadDelta?: GroupReviewHandlers["onLeadDelta"];
  onReviewLeadDone?: GroupReviewHandlers["onLeadDone"];
  onReviewAborted?: GroupReviewHandlers["onAborted"];
  onReviewDone?: GroupReviewHandlers["onDone"];
  onTurnSnapshot?: (snap: ActiveTurnSnapshot) => void;
  onTurnIdle?: (
    roomId: string,
    meta?: { recentlyFinishedAt: number | null; lastStatus: string | null },
  ) => void;
  onError?: (message: string) => void | Promise<void>;
}

export interface ActiveGroupReviewMemberSnapshot {
  personaId: string;
  name: string;
  avatar: string;
  role: string;
  focus?: string;
  status: "waiting" | "streaming" | "done" | "error";
  text: string;
  durationMs?: number;
  error?: string;
}

export interface ActiveGroupReviewLeadSummarySnapshot {
  personaId: string;
  name: string;
  avatar: string;
  role: string;
  status: "streaming" | "done" | "error";
  text: string;
  error?: string;
}

export interface ActiveGroupReviewSnapshot {
  reviewId: string;
  topic: string;
  members: ActiveGroupReviewMemberSnapshot[];
  leadSummary?: ActiveGroupReviewLeadSummarySnapshot;
}

export interface ActiveTurnSnapshot {
  type: "turn_snapshot";
  kind?: "chat" | "group_review";
  runId: string;
  roomId: string;
  startedAt: number;
  userText: string;
  attachments?: ChatAttachment[];
  persona?: Persona;
  room?: VirtualRoom;
  steps: ExecutionStep[];
  plan?: TaskPlanStep[];
  interactivePrompt?: InteractivePromptPayload;
  pendingApprovals?: PendingApprovalRequest[];
  text: string;
  model?: string;
  review?: ActiveGroupReviewSnapshot;
}

export interface GroupReviewHandlers {
  onRunStarted?: (ev: { runId: string; roomId: string | null }) => void;
  onStarted?: (ev: {
    reviewId: string;
    topicMessage: ChatMessage;
    members: Array<{ personaId: string; name: string; avatar: string; role: string; focus?: string }>;
    sopActivation?: SopActivationSummary;
  }) => void;
  onMemberStart?: (ev: {
    reviewId: string;
    personaId: string;
    personaName: string;
    personaAvatar: string;
    personaRole: string;
  }) => void;
  onMemberDelta?: (ev: { reviewId: string; personaId: string; text: string }) => void;
  onMemberDone?: (ev: {
    reviewId: string;
    personaId: string;
    message: ChatMessage;
    durationMs: number;
    error?: string;
  }) => void;
  onLeadStart?: (ev: {
    reviewId: string;
    personaId: string;
    personaName: string;
    personaAvatar: string;
    personaRole: string;
  }) => void;
  onLeadDelta?: (ev: { reviewId: string; personaId: string; text: string }) => void;
  onLeadDone?: (ev: {
    reviewId: string;
    personaId: string;
    message?: ChatMessage;
    error?: string;
  }) => void;
  onAborted?: (ev: {
    reviewId: string;
    room: VirtualRoom;
    topicMessage: ChatMessage;
    opinions: ChatMessage[];
  }) => void | Promise<void>;
  onDone?: (ev: {
    reviewId: string;
    room: VirtualRoom;
    topicMessage: ChatMessage;
    opinions: ChatMessage[];
    leadSummaryMessage?: ChatMessage;
  }) => void | Promise<void>;
  onError?: (message: string) => void | Promise<void>;
}

export interface ActiveTurnStatusItem {
  roomId: string;
  runId: string;
  status: "running" | "waiting_approval";
  startedAt: number;
}

export interface RoomTurnStatusEvent {
  type: "turn_status";
  roomId: string;
  runId: string;
  source?: "chat" | "schedule" | "dispatch";
  status: "running" | "waiting_approval" | "completed" | "aborted" | "error";
  startedAt?: number;
  room?: VirtualRoom;
  partialSaved?: boolean;
  hasInteractivePrompt?: boolean;
  error?: string;
  timestamp: number;
}

export interface SchedulerTriggeredEvent {
  type: "scheduler_triggered";
  taskId: string;
  mode: ScheduledTaskMode;
  purpose?: ScheduledTaskPurpose;
  selfCheckMeta?: ScheduledTaskSelfCheckMeta;
  title: string;
  prompt: string;
  preview?: string;
  roomId: string;
  roomName: string;
  personaId?: string;
  personaName?: string;
  personaAvatar?: string;
  triggeredAt: string;
}

export interface PluginOpenPaneEvent {
  type: "plugin_open_pane";
  pluginId: string;
  reason?: string;
  ts: number;
}

export interface DesktopControlStatus {
  id: "desktop-control";
  enabled: boolean;
  bundled: boolean;
  externalConfigured: boolean;
  owner: "tedcub" | "external" | "none";
  binaryPath: string | null;
  version: string | null;
  platformSupported: boolean;
  ready: boolean;
  reason?: string;
}

export interface BrowserControlStatus {
  id: "browser-control";
  enabled: boolean;
  bundled: boolean;
  externalConfigured: boolean;
  owner: "tedcub" | "external" | "none";
  hostScriptPath: string | null;
  extensionSourceDir: string | null;
  extensionDir: string;
  vendorTargetDir?: string;
  extensionReady: boolean;
  version: string | null;
  connected: boolean;
  bridgeRunning?: boolean;
  liveConnected?: boolean;
  pairedClients: number;
  ready: boolean;
  reason?: string;
  extensionReloadNeeded?: boolean;
  extensionAutoSyncedFrom?: string | null;
}

export interface CoreCapabilitiesStatusSnapshot {
  checkedAt: string;
  desktop: DesktopControlStatus;
  browser: BrowserControlStatus;
}

export interface PrepareExtensionResult {
  ok: boolean;
  extensionDir: string;
  version: string | null;
  synced: boolean;
  message: string;
  status: CoreCapabilitiesStatusSnapshot;
}

export interface IosSimulatorPluginStatus {
  id: "ios-simulator";
  platformSupported: boolean;
  xcodeAvailable: boolean;
  repoUrl: string;
  installDir: string;
  installed: boolean;
  helpersBuilt: boolean;
  enabled: boolean;
  autoShutdownOnTabClose: boolean;
  running: boolean;
  port: number | null;
  pid: number | null;
  installing: boolean;
  installStage: string;
  installError: string | null;
  commitSha: string | null;
  installedAt: string | null;
}

export interface GlobalTurnEventsHandlers {
  onSnapshot?: (payload: {
    runningRoomIds: string[];
    recentlyFinishedRoomIds?: string[];
    statuses: ActiveTurnStatusItem[];
  }) => void;
  onStatus?: (ev: RoomTurnStatusEvent) => void;
  onSchedulerUpdated?: () => void;
  onSchedulerTriggered?: (ev: SchedulerTriggeredEvent) => void;
  onPluginOpenPane?: (ev: PluginOpenPaneEvent) => void;
  onRoomUpdated?: (room: VirtualRoom) => void;
  onRoomDeleted?: (roomId: string) => void;
  onRoomMessagesUpdated?: (ev: { roomId: string; room?: VirtualRoom }) => void;
  onPendingApprovalsSnapshot?: (pending: PendingApprovalRequest[]) => void;
  onPermissionRequest?: (request: PendingApprovalRequest) => void;
  onPermissionResolved?: (ev: { requestId: string; roomId?: string }) => void;
  onTrafficLightUpdated?: (snapshot: TrafficLightSnapshot) => void;
  onCoreHealthAlert?: (alert: CoreHealthAlert | null) => void;
}

export interface WorkspaceTreeNode {
  name: string;
  path: string;
  type: "dir" | "file";
  ignored?: boolean;
  size?: number;
  mtime?: number;
  change?: "A" | "M" | "D";
  children?: WorkspaceTreeNode[];
}

export interface UsageAlertConfig {
  enabled: boolean;
  dailyCostUsd: number;
  monthlyCostUsd: number;
  failureRatePct: number;
  minSamplesForRate: number;
  windowHours: number;
  warnRatio: number;
  emitAuditLog: boolean;
  updatedAt: string;
}

export interface UsageAlertItem {
  id: string;
  kind: "daily_cost" | "monthly_cost" | "failure_rate";
  severity: "warn" | "danger";
  current: number;
  threshold: number;
  ratio: number;
  unit: "usd" | "pct";
  windowLabel: string;
  message: string;
  messageEn: string;
}

export interface UsageAlertMetrics {
  windowHours: number;
  windowTurns: number;
  windowFailedTurns: number;
  windowFailureRatePct: number;
  windowCostUsd: number;
  windowCostCny: number;
  monthCostUsd: number;
  monthCostCny: number;
  monthTurns: number;
  evaluatedAt: string;
}

export interface ConcurrencyPrecondition {
  expectedUpdatedAt?: string;
  expectedVersion?: string;
  ifMatch?: string;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  currentEtag?: string;
  currentUpdatedAt?: string;
  data?: Record<string, unknown>;

  constructor(
    message: string,
    status: number,
    meta?: {
      code?: string;
      currentEtag?: string;
      currentUpdatedAt?: string;
      data?: Record<string, unknown>;
    },
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = meta?.code;
    this.currentEtag = meta?.currentEtag;
    this.currentUpdatedAt = meta?.currentUpdatedAt;
    this.data = meta?.data;
  }
}

export function isConflictError(err: unknown): err is ApiError {
  return (
    err instanceof ApiError &&
    (err.status === 409 || err.code === "CONFLICT_PRECONDITION_FAILED")
  );
}

function buildConcurrencyHeaders(precondition?: ConcurrencyPrecondition): Record<string, string> {
  if (!precondition) return {};
  const tag = precondition.ifMatch || precondition.expectedVersion;
  if (tag && tag.trim()) {
    return { "If-Match": tag.trim() };
  }
  return {};
}

const inflightGetRequests = new Map<string, Promise<unknown>>();

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const method = (init?.method || "GET").toUpperCase();
  const canDedup = method === "GET" && !init?.signal && !init?.body;
  if (canDedup) {
    const existing = inflightGetRequests.get(url);
    if (existing) return existing as Promise<T>;
  }

  const mergedHeaders: HeadersInit = {
    "Content-Type": "application/json",
    ...(init?.headers && !(init.headers instanceof Headers) && !Array.isArray(init.headers)
      ? init.headers
      : {}),
  };

  const run = (async (): Promise<T> => {
    const res = await fetch(url, {
      cache: "no-store",
      ...init,
      headers: mergedHeaders,
    });
    if (!res.ok) {
      const errText = await res.text();
      try {
        const parsed = JSON.parse(errText) as Record<string, unknown>;
        if (res.status === 401 && parsed?.lanAuthRequired && typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("tedcub:lan-auth-required"));
        }
        const message =
          typeof parsed.error === "string" && parsed.error
            ? parsed.error
            : errText || `HTTP ${res.status}`;
        throw new ApiError(message, res.status, {
          code: typeof parsed.code === "string" ? parsed.code : undefined,
          currentEtag: typeof parsed.currentEtag === "string" ? parsed.currentEtag : undefined,
          currentUpdatedAt:
            typeof parsed.currentUpdatedAt === "string" ? parsed.currentUpdatedAt : undefined,
          data: parsed,
        });
      } catch (e) {
        if (e instanceof ApiError) throw e;
        if (e instanceof Error && e.message !== errText) throw e;
        throw new ApiError(errText || `HTTP ${res.status}`, res.status);
      }
    }
    return (await res.json()) as T;
  })();

  if (!canDedup) return run;
  inflightGetRequests.set(url, run);
  try {
    return await run;
  } finally {
    if (inflightGetRequests.get(url) === run) {
      inflightGetRequests.delete(url);
    }
  }
}

async function consumeRawSseStream(
  url: string,
  payload: Record<string, unknown> | null,
  onEvent: (ev: Record<string, any>) => void | Promise<void>,
  signal?: AbortSignal,
) {
  let res: Response;
  try {
    res = await fetch(
      url,
      payload === null
        ? {
            method: "GET",
            headers: {
              Accept: "text/event-stream",
            },
            signal,
          }
        : {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Accept: "text/event-stream",
            },
            body: JSON.stringify(payload),
            signal,
          },
    );
  } catch (err) {
    if (signal?.aborted || (err as Error)?.name === "AbortError") {
      return;
    }
    throw err;
  }
  if (!res.ok || !res.body) {
    throw new Error(`HTTP ${res.status}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const processChunk = async (chunk: string) => {
    const dataLines = chunk
      .split(/\r?\n/)
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trim());
    if (dataLines.length === 0) return;
    const dataStr = dataLines.join("\n");
    try {
      const ev = JSON.parse(dataStr) as Record<string, any>;
      await onEvent(ev);
    } catch {
      // ignore malformed / heartbeat
    }
  };

  const readWithWatchdog = createSseReadWatchdog(reader, 35_000);

  try {
    while (true) {
      const { value, done } = await readWithWatchdog();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const chunks = buffer.split(/\r?\n\r?\n/);
      buffer = chunks.pop() || "";
      for (const chunk of chunks) {
        await processChunk(chunk);
      }
    }
    if (buffer.trim()) {
      await processChunk(buffer);
    }
  } catch (err) {
    if (signal?.aborted || (err as Error)?.name === "AbortError") {
      return;
    }
    throw err;
  }
}

async function consumeSseStream(
  url: string,
  payload: Record<string, unknown> | null,
  handlers: StreamHandlers,
  signal?: AbortSignal,
) {
  await consumeRawSseStream(
    url,
    payload,
    async (ev) => {
      if (ev.type === "run_started" && ev.runId) {
        handlers.onRunStarted?.({
          runId: String(ev.runId),
          roomId: typeof ev.roomId === "string" ? ev.roomId : null,
          kind: ev.kind === "group_review" ? "group_review" : "chat",
        });
      } else if (ev.type === "turn_snapshot") {
        handlers.onTurnSnapshot?.(ev as ActiveTurnSnapshot);
      } else if (ev.type === "turn_idle") {
        handlers.onTurnIdle?.(String(ev.roomId || ""), {
          recentlyFinishedAt:
            typeof ev.recentlyFinishedAt === "number" ? ev.recentlyFinishedAt : null,
          lastStatus: typeof ev.lastStatus === "string" ? ev.lastStatus : null,
        });
      } else if (ev.type === "room_created" && ev.room) {
        handlers.onRoomCreated?.(ev.room);
      } else if (ev.type === "speaker_resolved" && ev.persona && ev.room) {
        handlers.onSpeakerResolved?.(ev.persona, ev.room);
      } else if (ev.type === "persona_initialized" && ev.persona && ev.room) {
        handlers.onPersonaInitialized?.(ev.persona, ev.room);
      } else if (ev.type === "llm_switched" && ev.mode && ev.model) {
        handlers.onLlmSwitched?.(ev as LlmSwitchedEvent);
      } else if (ev.type === "status") handlers.onStatus?.(ev.text);
      else if (ev.type === "step_upsert" && ev.step) handlers.onStepUpsert?.(ev.step);
      else if (ev.type === "plan_update" && Array.isArray(ev.steps)) {
        handlers.onPlanUpdate?.(ev.steps as TaskPlanStep[]);
      } else if (ev.type === "interactive_prompt" && ev.prompt) {
        handlers.onInteractivePrompt?.(ev.prompt as InteractivePromptPayload);
      } else if (ev.type === "delta") handlers.onDelta?.(ev.text);
      else if (ev.type === "tool_start") handlers.onToolStart?.(ev.toolName);
      else if (ev.type === "tool_end") handlers.onToolEnd?.(ev.toolName, ev.status, ev.durationMs);
      else if (ev.type === "permission_request" && ev.request) {
        handlers.onPermissionRequest?.(ev.request as PendingApprovalRequest);
      } else if (ev.type === "permission_resolved" && ev.requestId) {
        handlers.onPermissionResolved?.({
          requestId: String(ev.requestId),
          roomId: typeof ev.roomId === "string" ? ev.roomId : undefined,
          allowed: Boolean(ev.allowed),
          decision: String(ev.decision || ""),
          reason: String(ev.reason || ""),
        });
      } else if (ev.type === "review_started") handlers.onReviewStarted?.(ev as any);
      else if (ev.type === "review_member_start") handlers.onReviewMemberStart?.(ev as any);
      else if (ev.type === "review_member_delta") handlers.onReviewMemberDelta?.(ev as any);
      else if (ev.type === "review_member_done") handlers.onReviewMemberDone?.(ev as any);
      else if (ev.type === "review_lead_start") handlers.onReviewLeadStart?.(ev as any);
      else if (ev.type === "review_lead_delta") handlers.onReviewLeadDelta?.(ev as any);
      else if (ev.type === "review_lead_done") handlers.onReviewLeadDone?.(ev as any);
      else if (ev.type === "review_aborted") await handlers.onReviewAborted?.(ev as any);
      else if (ev.type === "review_done") await handlers.onReviewDone?.(ev as any);
      else if (ev.type === "aborted") await handlers.onAborted?.(ev as any);
      else if (ev.type === "done") await handlers.onDone?.(ev.result);
      else if (ev.type === "error") await handlers.onError?.(ev.message || ev.error || "未知错误");
      else if (ev.error) await handlers.onError?.(ev.error);
    },
    signal,
  );
}

export interface PiToolDescriptor {
  name: string;
  label: string;
  category: "sop" | "filesystem" | "channel";
  capability: "read" | "edit" | "exec" | "web" | "mcp";
  description: string;
  layer: "pi-core";
}

export type PiSkillSource =
  | "builtin"
  | "sop-hub"
  | "pi"
  | "local";

export interface PiSkillDescriptor {
  id: string;
  name: string;
  description: string;
  source: PiSkillSource;
  path: string;
}

export interface PiMcpServerDescriptor {
  name: string;
  transport: "stdio" | "http" | "sse" | "unknown";
  commandOrUrl: string;
  source: "tedcub" | "pi" | "external";
  disabled?: boolean;
  configPath: string;
  description?: string;
  toolCount?: number;
  toolNames?: string[];
  runtimeInjected?: boolean;
}

export interface PiContextPluginDescriptor {
  id: string;
  name: string;
  description?: string;
  linkedUiPluginId?: string;
}

export interface PiProviderPluginDescriptor {
  id: string;
  name: string;
  nameZh?: string;
  shortName: string;
  shortNameZh?: string;
  kind: "model-api" | "external-agent";
  active: boolean;
  description: string;
  descriptionZh?: string;
  capabilities: {
    streamingThought: boolean;
    permissionBridge: boolean;
    ownsHarnessTools: boolean;
    usageSemantics: "per-step" | "turn-cumulative";
  };
}

export interface PiCapabilitiesSnapshot {
  scannedAt: string;
  piSdkVersion: string;
  layerBoundary: {
    uiLayer: string;
    piLayer: string;
    providerLayer: string;
  };
  tools: PiToolDescriptor[];
  skills: PiSkillDescriptor[];
  mcpServers: PiMcpServerDescriptor[];
  contextPlugins?: PiContextPluginDescriptor[];
  providerPlugins?: PiProviderPluginDescriptor[];
  counts: {
    tools: number;
    skills: number;
    mcpServers: number;
    contextPlugins?: number;
    providerPlugins?: number;
  };
}

export interface ArtifactMeta {
  name: string;
  path: string;
  dirPath: string;
  ext: string;
  isDirectory: boolean;
  isPackage?: boolean;
  size: number;
  mtime: string;
  mimeType: string;
  previewKind:
    | "markdown"
    | "html"
    | "image"
    | "svg"
    | "pdf"
    | "video"
    | "audio"
    | "docx"
    | "spreadsheet"
    | "model3d"
    | "archive"
    | "robotics"
    | "json"
    | "code"
    | "text"
    | "unsupported";
  textContent?: string;
  truncated?: boolean;
  rawUrl: string;
}

export type {
  CliProviderAccountsPublicState,
  CliAccountPublicState,
  CliRoutingPolicy,
  CliAccountIsolationMode,
  CliContainerRuntime,
  CliAccountSandboxConfig,
  CliAccountSandboxCheckResult,
  AgyQuotaBucket,
  AgyQuotaGroup,
  AgyAccountLiveUsage,
} from "@chat-sop/provider-plugins";

export interface HotContextData {
  version: string;
  updatedAt: string;
  projects: Array<{
    id: string;
    label: string;
    root: string;
    topic?: string;
    partners: string[];
    keyFiles: string[];
    hits: number;
    lastActive: string;
    pinned?: boolean;
  }>;
  scripts: Array<{
    label: string;
    path: string;
    purpose?: string;
    lastUsed: string;
    hits: number;
    inScratch?: boolean;
  }>;
  decisions: Array<{
    decision: string;
    room: string;
    partner?: string;
    timestamp: string;
  }>;
}

const cliAccountsUrl = (provider: string, ...rest: string[]) =>
  ["/api/config/llm/cli-accounts", encodeURIComponent(provider), ...rest.map(encodeURIComponent)].join("/");

export function isOpenGoalState(state: GoalState | string | undefined | null): boolean {
  return state === "active" || state === "waiting_job" || state === "paused_approval" || state === "paused";
}

export const api = {
  getCliAccounts: (provider: string) =>
    jsonFetch<{ ok: boolean; providers: import("@chat-sop/provider-plugins").CliProviderAccountsPublicState[] }>(
      `/api/config/llm/cli-accounts?provider=${encodeURIComponent(provider)}`,
    ),
  addCliAccount: (
    provider: string,
    body: {
      label?: string;
      proxyUrl?: string;
      isolationMode?: import("@chat-sop/provider-plugins").CliAccountIsolationMode;
      sandboxConfig?: import("@chat-sop/provider-plugins").CliAccountSandboxConfig;
    },
  ) =>
    jsonFetch<{ ok: boolean; state: import("@chat-sop/provider-plugins").CliProviderAccountsPublicState }>(
      cliAccountsUrl(provider),
      { method: "POST", body: JSON.stringify(body) },
    ),
  updateCliAccount: (
    provider: string,
    id: string,
    body: {
      label?: string;
      enabled?: boolean;
      priority?: number;
      proxyUrl?: string | null;
      isolationMode?: import("@chat-sop/provider-plugins").CliAccountIsolationMode;
      sandboxConfig?: import("@chat-sop/provider-plugins").CliAccountSandboxConfig | null;
    },
  ) =>
    jsonFetch<{ ok: boolean; state: import("@chat-sop/provider-plugins").CliProviderAccountsPublicState }>(
      cliAccountsUrl(provider, id),
      { method: "PUT", body: JSON.stringify(body) },
    ),
  deleteCliAccount: (provider: string, id: string, wipeProfile = false) =>
    jsonFetch<{ ok: boolean; state: import("@chat-sop/provider-plugins").CliProviderAccountsPublicState }>(
      `${cliAccountsUrl(provider, id)}${wipeProfile ? "?wipeProfile=1" : ""}`,
      { method: "DELETE" },
    ),
  activateCliAccount: (provider: string, id: string) =>
    jsonFetch<{ ok: boolean; state: import("@chat-sop/provider-plugins").CliProviderAccountsPublicState }>(
      cliAccountsUrl(provider, id, "activate"),
      { method: "POST" },
    ),
  probeCliAccount: (provider: string, id: string) =>
    jsonFetch<{
      ok: boolean;
      probeMode?: string;
      checkedAt?: string;
      account?: import("@chat-sop/provider-plugins").CliAccountPublicState;
      state?: import("@chat-sop/provider-plugins").CliProviderAccountsPublicState;
    }>(cliAccountsUrl(provider, id, "probe"), { method: "POST" }),
  liveVerifyAgyCliAccount: (id: string) =>
    jsonFetch<{
      ok: boolean;
      liveChecked: boolean;
      cached: boolean;
      cooldownRemainingSec: number;
      unsupportedReason?: string;
      usage?: import("@chat-sop/provider-plugins").AgyAccountLiveUsage;
      account?: import("@chat-sop/provider-plugins").CliAccountPublicState;
      state?: import("@chat-sop/provider-plugins").CliProviderAccountsPublicState;
    }>(cliAccountsUrl("gemini-cli", id, "live-verify"), { method: "POST" }),
  resetCliAccountHealth: (provider: string, id: string) =>
    jsonFetch<{ ok: boolean; state: import("@chat-sop/provider-plugins").CliProviderAccountsPublicState }>(
      cliAccountsUrl(provider, id, "reset-health"),
      { method: "POST" },
    ),
  testCliAccountProxy: (provider: string, id: string, opts?: { checkExitIp?: boolean }) =>
    jsonFetch<{
      ok: boolean;
      reachable: boolean;
      latencyMs: number;
      target: string;
      hostTimezone?: string;
      exitIp?: string;
      country?: string;
      city?: string;
      timezone?: string;
      org?: string;
      timezoneMismatch?: boolean;
      collidingAccounts?: Array<{ provider: string; accountId: string; label: string }>;
      exitProbeError?: string;
      error?: string;
    }>(cliAccountsUrl(provider, id, "test-proxy"), {
      method: "POST",
      body: JSON.stringify(opts ?? { checkExitIp: true }),
    }),
  checkCliAccountSandbox: (
    provider: string,
    id: string,
    body?: {
      isolationMode?: import("@chat-sop/provider-plugins").CliAccountIsolationMode;
      sandboxConfig?: import("@chat-sop/provider-plugins").CliAccountSandboxConfig;
    },
  ) =>
    jsonFetch<import("@chat-sop/provider-plugins").CliAccountSandboxCheckResult>(
      cliAccountsUrl(provider, id, "check-sandbox"),
      { method: "POST", body: JSON.stringify(body ?? {}) },
    ),
  launchIsolatedCliLogin: (
    provider: string,
    id: string,
    body?: { launchWindow?: boolean; lang?: string; initialUrl?: string },
  ) =>
    jsonFetch<{
      ok: boolean;
      browserName: string;
      profileDir: string;
      wrapperScriptPath: string;
      localProxyUrl?: string;
      maskedProxy?: string;
      launchedWindow: boolean;
      isolatedLoginCommand: string;
      error?: string;
    }>(cliAccountsUrl(provider, id, "launch-isolated-login"), {
      method: "POST",
      body: JSON.stringify(body ?? { launchWindow: false }),
    }),
  getBrowserProfiles: () =>
    jsonFetch<{
      ok: boolean;
      profiles: Array<{
        profileId: string;
        label: string;
        driver: "native-webview" | "isolated-chrome" | "external-cdp";
        isDefault?: boolean;
        provider?: string;
        accountId?: string;
        proxyConfigured?: boolean;
        proxyDisplay?: string;
        externalCdpUrl?: string;
      }>;
    }>("/api/browser/profiles"),
  prepareBrowserProfileRelay: (profileId: string) =>
    jsonFetch<{
      ok: boolean;
      profileId: string;
      proxyConfigured?: boolean;
      localProxyUrl?: string;
      maskedProxy?: string;
      error?: string;
    }>(`/api/browser/profiles/${encodeURIComponent(profileId)}/prepare-relay`, {
      method: "POST",
    }),
  openBuiltinBrowserExternal: (url: string) =>
    jsonFetch<{ ok: boolean; url?: string; openedCount?: number; error?: string }>(
      "/api/builtin-browser/open-external",
      {
        method: "POST",
        body: JSON.stringify({ url }),
      },
    ),
  openBuiltinBrowserExternalBatch: (urls: string[]) =>
    jsonFetch<{
      ok: boolean;
      openedCount?: number;
      skippedCount?: number;
      urls?: string[];
      error?: string;
    }>("/api/builtin-browser/open-external", {
      method: "POST",
      body: JSON.stringify({ urls }),
    }),
  updateCliAccountPolicy: (
    provider: string,
    body: {
      routingPolicy?: "sticky" | "auto-failover";
      rebalanceToPrimary?: boolean;
      primaryAccountId?: string;
      maxConcurrentPerAccount?: number;
      minSwitchIntervalSec?: number;
      minRequestGapMs?: number;
      failoverHandoffGapSec?: number;
      softHourlyLimitPerAccount?: number;
    },
  ) =>
    jsonFetch<{ ok: boolean; state: import("@chat-sop/provider-plugins").CliProviderAccountsPublicState }>(
      cliAccountsUrl(provider, "policy"),
      { method: "PUT", body: JSON.stringify(body) },
    ),
  health: () => jsonFetch<HealthInfo>("/api/health"),
  devReloadCore: () =>
    jsonFetch<{
      ok: boolean;
      restarting?: boolean;
      busy?: boolean;
      activeTurnCount?: number;
      error?: string;
    }>("/api/dev/reload-core", {
      method: "POST",
    }),
  recoverCore: (opts?: { force?: boolean; reason?: string }) =>
    jsonFetch<{
      ok: boolean;
      restarting?: boolean;
      forced?: boolean;
      busy?: boolean;
      activeTurnCount?: number;
      error?: string;
    }>("/api/runtime/recover-core", {
      method: "POST",
      body: JSON.stringify(opts || {}),
    }),
  dismissCoreHealthAlert: (alertId?: string) =>
    jsonFetch<{ ok: boolean; dismissed: boolean; alert: CoreHealthAlert | null }>(
      "/api/runtime/health-alert/dismiss",
      {
        method: "POST",
        body: JSON.stringify(alertId ? { alertId } : {}),
      },
    ),
  getHub: () => jsonFetch<{ hub: SopHubSnapshot; sopCore: UpstreamCoreStatus }>("/api/hub"),
  syncSopCore: (source: "local" | "upstream") =>
    jsonFetch<{ ok: boolean; status: UpstreamCoreStatus; message: string }>("/api/sop/sync", {
      method: "POST",
      body: JSON.stringify({ source }),
    }),
  checkSopUpdate: () => jsonFetch<SopUpstreamUpdateCheck>("/api/sop/check-update"),
  checkAppUpdate: (lang: "en" | "zh-CN" = "zh-CN") =>
    jsonFetch<{
      status:
        | "idle"
        | "checking"
        | "up_to_date"
        | "available"
        | "downloading"
        | "verifying"
        | "installing"
        | "error";
      currentVersion: string;
      currentBuild: number;
      progress: number;
      message?: string;
      checkedAt?: number;
      manifestUrl?: string;
      release?: {
        version: string;
        build: number;
        downloadUrl: string;
        publishedAt?: string;
        sizeBytes?: number;
        notes?: string;
        releasePageUrl?: string;
      };
    }>(`/api/update/check?lang=${lang === "en" ? "en" : "zh-Hans"}`),
  validateSopGraph: () => jsonFetch<SopGraphValidationResult>("/api/sop/validate"),
  backpropSopNote: (unitRef: string, title: string, note: string) =>
    jsonFetch<SopBackpropResult>("/api/sop/backprop", {
      method: "POST",
      body: JSON.stringify({ unitRef, title, note }),
    }),
  getSopTopology: () =>
    jsonFetch<{
      report: SopTopologyReport;
      maintenanceConfig: SopMaintenanceConfig;
      defaultHubDir?: string;
    }>("/api/sop/topology"),
  initSopHub: (payload?: { dir?: string; workspaceMountPath?: string | null }) =>
    jsonFetch<{
      ok: boolean;
      hubDir: string;
      createdFiles: string[];
      skippedFiles: string[];
      report: SopTopologyReport;
      maintenanceConfig: SopMaintenanceConfig;
    }>("/api/sop/hub/init", {
      method: "POST",
      body: JSON.stringify(payload || {}),
    }),
  getSopMaintenanceConfig: () =>
    jsonFetch<{ config: SopMaintenanceConfig }>("/api/sop/maintenance-config"),
  updateSopMaintenanceConfig: (
    patch: Partial<
      Pick<SopMaintenanceConfig, "enabled" | "interval" | "deliveryMode" | "targetPersonaId">
    >,
  ) =>
    jsonFetch<{ config: SopMaintenanceConfig }>("/api/sop/maintenance-config", {
      method: "PUT",
      body: JSON.stringify(patch),
    }),
  runSopMaintenanceCheck: (payload?: { allowDispatch?: boolean; locale?: "zh-CN" | "en" }) =>
    jsonFetch<SopMaintenanceCheckOutcome>("/api/sop/maintenance-check", {
      method: "POST",
      body: JSON.stringify(payload || {}),
    }),
  testSopActivate: (query: string) =>
    jsonFetch<{ summary: SopActivationSummary; promptBlock: string }>("/api/sop/activate", {
      method: "POST",
      body: JSON.stringify({ query }),
    }),

  listRooms: () => jsonFetch<{ rooms: VirtualRoom[]; personas: Persona[] }>("/api/rooms"),
  listPersonas: () => jsonFetch<{ personas: Persona[] }>("/api/personas"),
  createPersona: (payload: {
    name: string;
    role?: string;
    bio?: string;
    systemPrompt?: string;
    avatar?: string;
    inContacts?: boolean;
  }) =>
    jsonFetch<{ persona: Persona }>("/api/personas", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updatePersona: (
    personaId: string,
    payload: Partial<
      Pick<Persona, "name" | "avatar" | "role" | "bio" | "systemPrompt" | "accentColor" | "inContacts">
    >,
  ) =>
    jsonFetch<{ persona: Persona; rooms: VirtualRoom[]; personas?: Persona[] }>(`/api/personas/${personaId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  setPersonaInContacts: (personaId: string, inContacts: boolean) =>
    jsonFetch<{ persona: Persona; rooms: VirtualRoom[]; personas: Persona[] }>(
      `/api/personas/${personaId}/contacts`,
      {
        method: "POST",
        body: JSON.stringify({ inContacts }),
      },
    ),

  updateRoom: (
    roomId: string,
    payload: {
      name?: string;
      icon?: string;
      description?: string;
      goal?: string;
      pinned?: boolean;
      archived?: boolean;
      preventSleep?: boolean;
      sopMemoryMuted?: boolean;
      sharedBrief?: string;
      latestTopicSummary?: string;
      primaryPersonaId?: string;
      squadState?: RoomSquadState | null;
      preferredLlm?: {
        mode: string;
        model: string;
        accountId?: string;
        reasoningEffort?: ReasoningEffort;
        fastMode?: boolean;
      } | null;
      expectedUpdatedAt?: string;
      expectedVersion?: string;
    },
    concurrency?: ConcurrencyPrecondition,
  ) =>
    jsonFetch<{ room: VirtualRoom; etag?: string; rooms: VirtualRoom[]; personas: Persona[] }>(
      `/api/rooms/${roomId}`,
      {
        method: "PATCH",
        headers: buildConcurrencyHeaders(concurrency),
        body: JSON.stringify(payload),
      },
    ),

  updateRoomGoal: (
    roomId: string,
    payload: {
      autoContinue?: boolean;
      maxHops?: number;
      status?: RoomGoalStatus;
      objective?: string;
      pauseReason?: string;
      reset?: boolean;
    },
  ) =>
    jsonFetch<{
      room: VirtualRoom;
      goalState?: RoomGoalState;
      rooms: VirtualRoom[];
      personas: Persona[];
    }>(`/api/rooms/${roomId}/goal`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  getRoomGoal: (roomId: string) =>
    jsonFetch<{ goal: RoomGoal | null; events: GoalEvent[] }>(
      `/api/rooms/${encodeURIComponent(roomId)}/goal`,
    ),

  postRoomGoalAction: (
    roomId: string,
    action: "pause" | "resume" | "stop",
    reason?: string,
  ) =>
    jsonFetch<{ goal: RoomGoal | null; events: GoalEvent[] }>(
      `/api/rooms/${encodeURIComponent(roomId)}/goal/action`,
      {
        method: "POST",
        body: JSON.stringify({ action, ...(reason ? { reason } : {}) }),
      },
    ),

  getRoom: (roomId: string) =>
    jsonFetch<{ room: VirtualRoom }>(`/api/rooms/${roomId}`),

  clearRoomChat: (roomId: string) =>
    jsonFetch<{ cleared: boolean; room: VirtualRoom | null; rooms: VirtualRoom[]; personas: Persona[] }>(
      `/api/rooms/${roomId}/clear-chat`,
      { method: "POST" },
    ),

  deleteRoom: (roomId: string) =>
    jsonFetch<{ deleted: boolean; rooms: VirtualRoom[]; personas: Persona[] }>(
      `/api/rooms/${roomId}`,
      { method: "DELETE" },
    ),

  dissolveGroup: (groupId: string) =>
    jsonFetch<{
      dissolvedGroupId: string;
      releasedRoomIds: string[];
      rooms: VirtualRoom[];
      personas: Persona[];
    }>(`/api/groups/${groupId}/dissolve`, { method: "POST" }),

  getGroupMemberRooms: (groupId: string) =>
    jsonFetch<{ memberRooms: Record<string, VirtualRoom>; rooms: VirtualRoom[] }>(
      `/api/groups/${groupId}/member-rooms`,
    ),

  listSegmentBookmarks: (roomId: string) =>
    jsonFetch<{ bookmarks: SegmentBookmark[] }>(`/api/rooms/${roomId}/segments`),

  runGroupReviewStream: (
    groupId: string,
    topic: string,
    handlers: GroupReviewHandlers,
    memberPersonaIds?: string[],
    signal?: AbortSignal,
    runId?: string,
    locale?: "en" | "zh-CN",
    options?: {
      memberFocusById?: Record<string, string>;
      leadPersonaId?: string;
      skipTopicMessage?: boolean;
    },
  ) =>
    consumeRawSseStream(
      `/api/groups/${groupId}/review/stream`,
      {
        topic,
        memberPersonaIds,
        runId,
        locale,
        ...(options?.memberFocusById ? { memberFocusById: options.memberFocusById } : {}),
        ...(options?.leadPersonaId ? { leadPersonaId: options.leadPersonaId } : {}),
        ...(options?.skipTopicMessage ? { skipTopicMessage: true } : {}),
      },
      async (ev) => {
        if (ev.type === "run_started" && ev.runId) {
          handlers.onRunStarted?.({
            runId: String(ev.runId),
            roomId: typeof ev.roomId === "string" ? ev.roomId : null,
          });
        } else if (ev.type === "review_started") handlers.onStarted?.(ev as any);
        else if (ev.type === "review_member_start") handlers.onMemberStart?.(ev as any);
        else if (ev.type === "review_member_delta") handlers.onMemberDelta?.(ev as any);
        else if (ev.type === "review_member_done") handlers.onMemberDone?.(ev as any);
        else if (ev.type === "review_lead_start") handlers.onLeadStart?.(ev as any);
        else if (ev.type === "review_lead_delta") handlers.onLeadDelta?.(ev as any);
        else if (ev.type === "review_lead_done") handlers.onLeadDone?.(ev as any);
        else if (ev.type === "review_aborted") await handlers.onAborted?.(ev as any);
        else if (ev.type === "review_done") await handlers.onDone?.(ev as any);
        else if (ev.type === "error") await handlers.onError?.(ev.message || ev.error || "未知错误");
        else if (ev.error) await handlers.onError?.(ev.error);
      },
      signal,
    ),

  createGroup: (payload: {
    name?: string;
    icon?: string;
    goal?: string;
    leadPersonaId?: string;
    personaIds: string[];
  }) =>
    jsonFetch<{ room: VirtualRoom; rooms: VirtualRoom[] }>("/api/groups", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  addOrMergeMember: (targetRoomId: string, personaId: string) =>
    jsonFetch<{
      room: VirtualRoom;
      createdNewGroup: boolean;
      alreadyMember?: boolean;
      addedPersona: Persona;
      rooms: VirtualRoom[];
    }>(`/api/rooms/${targetRoomId}/members`, {
      method: "POST",
      body: JSON.stringify({ personaId }),
    }),

  removeGroupMember: (roomId: string, personaId: string) =>
    jsonFetch<{ room: VirtualRoom; rooms: VirtualRoom[] }>(
      `/api/rooms/${roomId}/members/${personaId}`,
      { method: "DELETE" },
    ),

  getMessages: (
    roomId: string,
    segmentId?: string,
    options?: { beforeTs?: number; beforeId?: string; limit?: number; windowHours?: number },
  ) => {
    const sp = new URLSearchParams();
    if (segmentId) sp.set("segmentId", segmentId);
    if (options?.beforeTs !== undefined) sp.set("beforeTs", String(options.beforeTs));
    if (options?.beforeId) sp.set("beforeId", options.beforeId);
    if (options?.limit !== undefined) sp.set("limit", String(options.limit));
    if (options?.windowHours !== undefined) sp.set("windowHours", String(options.windowHours));
    const qs = sp.toString();
    return jsonFetch<SegmentResponse>(`/api/rooms/${roomId}/messages${qs ? `?${qs}` : ""}`);
  },

  openDirectChat: (
    personaId: string,
    options?: { observeOnly?: boolean; groupRoomId?: string },
  ) =>
    jsonFetch<{ room: VirtualRoom; rooms: VirtualRoom[]; personas: Persona[] }>(
      `/api/personas/${personaId}/open-direct`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(options || {}),
      },
    ),

  unfollowPersona: (personaId: string) =>
    jsonFetch<{ unfollowed: boolean; rooms: VirtualRoom[]; personas: Persona[] }>(
      `/api/personas/${personaId}/unfollow`,
      { method: "POST" },
    ),

  uploadFile: async (file: File): Promise<ChatAttachment> => {
    const base64Data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("读取文件失败"));
      reader.readAsDataURL(file);
    });
    const res = await jsonFetch<{ attachment: ChatAttachment }>("/api/uploads", {
      method: "POST",
      body: JSON.stringify({
        name: file.name,
        mimeType: file.type || "application/octet-stream",
        base64Data,
      }),
    });
    return res.attachment;
  },

  deleteUpload: async (
    storageName: string,
  ): Promise<{
    deleted: boolean;
    reason?: "not_found" | "referenced" | "invalid";
    error?: string;
  }> => {
    const res = await fetch(`/api/uploads/${encodeURIComponent(storageName)}`, {
      method: "DELETE",
      cache: "no-store",
    });
    const parsed = (await res.json().catch(() => ({}))) as {
      deleted?: boolean;
      reason?: "not_found" | "referenced" | "invalid";
      error?: string;
    };
    if (res.ok) {
      return { deleted: Boolean(parsed.deleted) };
    }
    if (res.status === 404) {
      return { deleted: false, reason: "not_found", error: parsed.error };
    }
    if (res.status === 409) {
      return { deleted: false, reason: "referenced", error: parsed.error };
    }
    if (res.status === 400) {
      return { deleted: false, reason: "invalid", error: parsed.error };
    }
    throw new Error(parsed.error || `HTTP ${res.status}`);
  },

  generateSummary: (
    roomId: string,
    options?: {
      scope?: SummaryScope;
      memberPersonaIds?: string[];
      forceRefresh?: boolean;
      mode?: "auto" | "fast";
      signal?: AbortSignal;
    },
  ) =>
    jsonFetch<{ summary: EnhancedSummaryBaton }>(`/api/rooms/${roomId}/summary`, {
      method: "POST",
      body: JSON.stringify({
        scope: options?.scope,
        memberPersonaIds: options?.memberPersonaIds,
        forceRefresh: options?.forceRefresh,
        mode: options?.mode,
      }),
      signal: options?.signal,
    }),

  getArchiveStats: () => jsonFetch<{ stats: ChatArchiveStats }>("/api/archive/stats"),
  listDeletedRooms: (params?: { beforeTs?: number; limit?: number }) => {
    const sp = new URLSearchParams();
    if (params?.beforeTs !== undefined) sp.set("beforeTs", String(params.beforeTs));
    if (params?.limit !== undefined) sp.set("limit", String(params.limit));
    const qs = sp.toString();
    return jsonFetch<PagedTrashResponse>(`/api/archive/deleted${qs ? `?${qs}` : ""}`);
  },
  restoreDeletedRoom: (roomId: string) =>
    jsonFetch<{
      room: VirtualRoom;
      rooms: VirtualRoom[];
      personas: Persona[];
      deletedRooms: TrashCharacterItem[];
      hasMore?: boolean;
      nextBeforeTs?: number | null;
      totalCount?: number;
      stats: ChatArchiveStats;
    }>(`/api/archive/rooms/${roomId}/restore`, { method: "POST" }),
  purgeDeletedRoom: (roomId: string) =>
    jsonFetch<{
      purged: boolean;
      deletedRooms: TrashCharacterItem[];
      hasMore?: boolean;
      nextBeforeTs?: number | null;
      totalCount?: number;
      stats: ChatArchiveStats;
    }>(`/api/archive/rooms/${roomId}`, { method: "DELETE" }),
  purgeDeletedRoomsBatch: (payload: { roomIds?: string[]; purgeAll?: boolean }) =>
    jsonFetch<{
      purgedCount: number;
      deletedRooms: TrashCharacterItem[];
      hasMore?: boolean;
      nextBeforeTs?: number | null;
      totalCount?: number;
      stats: ChatArchiveStats;
    }>("/api/archive/trash/purge-batch", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  importChatArchive: (payload: unknown) =>
    jsonFetch<{
      ok: boolean;
      importedPersonas: number;
      skippedPersonas: number;
      importedRooms: number;
      skippedRooms: number;
      importedMessages: number;
      skippedMessages: number;
      warnings: string[];
      rooms: VirtualRoom[];
      personas: Persona[];
      deletedRooms: TrashCharacterItem[];
      hasMore?: boolean;
      nextBeforeTs?: number | null;
      totalCount?: number;
      stats: ChatArchiveStats;
      error?: string;
    }>("/api/archive/import", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getRoomExportUrl: (
    roomId: string,
    format: "markdown" | "html" | "json",
    options?: { includeSystem?: boolean; locale?: "zh-CN" | "en" },
  ) => {
    const sp = new URLSearchParams();
    sp.set("format", format);
    if (options?.includeSystem) sp.set("includeSystem", "1");
    if (options?.locale) sp.set("locale", options.locale);
    return `/api/rooms/${encodeURIComponent(roomId)}/export?${sp.toString()}`;
  },
  clearAllActiveChats: () =>
    jsonFetch<{
      clearedCount: number;
      rooms: VirtualRoom[];
      personas: Persona[];
      deletedRooms: TrashCharacterItem[];
      hasMore?: boolean;
      nextBeforeTs?: number | null;
      totalCount?: number;
      stats: ChatArchiveStats;
    }>("/api/archive/clear-all-chats", { method: "POST" }),
  queryDataset: (params?: {
    q?: string;
    roomId?: string;
    beforeTs?: number;
    beforeId?: string;
    windowHours?: number;
    limit?: number;
    includeDeleted?: boolean;
  }) => {
    const sp = new URLSearchParams();
    if (params?.q) sp.set("q", params.q);
    if (params?.roomId) sp.set("roomId", params.roomId);
    if (params?.beforeTs !== undefined) sp.set("beforeTs", String(params.beforeTs));
    if (params?.beforeId) sp.set("beforeId", params.beforeId);
    if (params?.windowHours !== undefined) sp.set("windowHours", String(params.windowHours));
    if (params?.limit) sp.set("limit", String(params.limit));
    if (params?.includeDeleted !== undefined) {
      sp.set("includeDeleted", params.includeDeleted ? "1" : "0");
    }
    const qs = sp.toString();
    return jsonFetch<PagedDatasetResponse>(`/api/dataset/query${qs ? `?${qs}` : ""}`);
  },

  sendDraftMessageStream: (
    text: string,
    handlers: StreamHandlers,
    options?: {
      attachments?: ChatAttachment[];
      signal?: AbortSignal;
      locale?: "en" | "zh-CN";
      runId?: string;
      disabledContextPlugins?: string[];
      authPreset?: PermissionProfilePreset;
    },
  ) =>
    consumeSseStream(
      "/api/chats/draft/messages/stream",
      {
        text,
        attachments: options?.attachments,
        locale: options?.locale,
        runId: options?.runId,
        disabledContextPlugins: options?.disabledContextPlugins,
        authPreset: options?.authPreset,
      },
      handlers,
      options?.signal,
    ),

  recordRoomMessage: (
    roomId: string,
    payload: {
      role: "user" | "assistant" | "system";
      content: string;
      personaId?: string;
      meta?: Record<string, unknown>;
    },
  ) =>
    jsonFetch<{ message: ChatMessage; room: VirtualRoom; rooms: VirtualRoom[] }>(
      `/api/rooms/${roomId}/messages/record`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  sendMessageStream: (
    roomId: string,
    text: string,
    handlers: StreamHandlers,
    options?: {
      personaId?: string;
      groupContextId?: string;
      attachments?: ChatAttachment[];
      autoHostIfUnspecified?: boolean;
      signal?: AbortSignal;
      locale?: "en" | "zh-CN";
      runId?: string;
      disabledContextPlugins?: string[];
      skipPersistUserMessage?: boolean;
      steerContinuation?: boolean;
      steerMode?: "steer_and_continue" | "pause_and_answer";
    },
  ) =>
    consumeSseStream(
      `/api/rooms/${roomId}/messages/stream`,
      {
        text,
        personaId: options?.personaId,
        groupContextId: options?.groupContextId,
        attachments: options?.attachments,
        autoHostIfUnspecified: options?.autoHostIfUnspecified,
        locale: options?.locale,
        runId: options?.runId,
        disabledContextPlugins: options?.disabledContextPlugins,
        skipPersistUserMessage: options?.skipPersistUserMessage,
        steerContinuation: options?.steerContinuation,
        steerMode: options?.steerMode,
      },
      handlers,
      options?.signal,
    ),

  listActiveTurns: () =>
    jsonFetch<{
      runningRoomIds: string[];
      recentlyFinishedRoomIds?: string[];
      statuses?: ActiveTurnStatusItem[];
    }>("/api/rooms/active-turns"),

  subscribeGlobalTurnEvents: (handlers: GlobalTurnEventsHandlers): (() => void) => {
    if (typeof EventSource === "undefined") {
      return () => {};
    }
    const es = new EventSource("/api/rooms/turn-events");
    const onSnapshot = (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data) as {
          runningRoomIds?: string[];
          recentlyFinishedRoomIds?: string[];
          statuses?: ActiveTurnStatusItem[];
        };
        handlers.onSnapshot?.({
          runningRoomIds: Array.isArray(data.runningRoomIds) ? data.runningRoomIds : [],
          recentlyFinishedRoomIds: Array.isArray(data.recentlyFinishedRoomIds)
            ? data.recentlyFinishedRoomIds
            : [],
          statuses: Array.isArray(data.statuses) ? data.statuses : [],
        });
      } catch {
        // Ignore malformed frame
      }
    };
    const onTurnStatus = (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data) as RoomTurnStatusEvent;
        if (data && data.roomId) {
          handlers.onStatus?.(data);
        }
      } catch {
        // Ignore malformed frame
      }
    };
    const onSchedulerUpdated = () => {
      handlers.onSchedulerUpdated?.();
    };
    const onSchedulerTriggered = (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data) as SchedulerTriggeredEvent;
        if (data && data.taskId) {
          handlers.onSchedulerTriggered?.(data);
        }
      } catch {
        // Ignore malformed frame
      }
    };
    const onPluginOpenPane = (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data) as PluginOpenPaneEvent;
        if (data && data.pluginId) {
          handlers.onPluginOpenPane?.(data);
        }
      } catch {
        // Ignore malformed frame
      }
    };
    const onRoomUpdated = (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data) as { room?: VirtualRoom };
        if (data?.room?.id) {
          handlers.onRoomUpdated?.(data.room);
        }
      } catch {
        // Ignore malformed frame
      }
    };
    const onRoomDeleted = (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data) as { roomId?: string };
        if (data?.roomId) {
          handlers.onRoomDeleted?.(data.roomId);
        }
      } catch {
        // Ignore malformed frame
      }
    };
    const onRoomMessagesUpdated = (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data) as { roomId?: string; room?: VirtualRoom };
        if (data?.roomId) {
          handlers.onRoomMessagesUpdated?.({ roomId: data.roomId, room: data.room });
        }
      } catch {
        // Ignore malformed frame
      }
    };
    const onPendingApprovalsSnapshot = (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data) as { pending?: PendingApprovalRequest[] };
        if (Array.isArray(data?.pending)) {
          handlers.onPendingApprovalsSnapshot?.(data.pending);
        }
      } catch {
        // Ignore malformed frame
      }
    };
    const onPermissionRequest = (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data) as { request?: PendingApprovalRequest };
        if (data?.request?.requestId) {
          handlers.onPermissionRequest?.(data.request);
        }
      } catch {
        // Ignore malformed frame
      }
    };
    const onPermissionResolved = (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data) as { requestId?: string; roomId?: string };
        if (data?.requestId) {
          handlers.onPermissionResolved?.({ requestId: data.requestId, roomId: data.roomId });
        }
      } catch {
        // Ignore malformed frame
      }
    };
    const onTrafficLightUpdated = (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data) as { trafficLight?: TrafficLightSnapshot };
        if (data?.trafficLight) {
          handlers.onTrafficLightUpdated?.(data.trafficLight);
        }
      } catch {
        // Ignore malformed frame
      }
    };
    const onCoreHealthAlert = (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data) as { alert?: CoreHealthAlert | null };
        handlers.onCoreHealthAlert?.(data?.alert ?? null);
      } catch {
        // Ignore malformed frame
      }
    };
    es.addEventListener("turn_statuses_snapshot", onSnapshot as EventListener);
    es.addEventListener("turn_status", onTurnStatus as EventListener);
    es.addEventListener("scheduler_updated", onSchedulerUpdated as EventListener);
    es.addEventListener("scheduler_triggered", onSchedulerTriggered as EventListener);
    es.addEventListener("plugin_open_pane", onPluginOpenPane as EventListener);
    es.addEventListener("room_updated", onRoomUpdated as EventListener);
    es.addEventListener("room_deleted", onRoomDeleted as EventListener);
    es.addEventListener("room_messages_updated", onRoomMessagesUpdated as EventListener);
    es.addEventListener("pending_approvals_snapshot", onPendingApprovalsSnapshot as EventListener);
    es.addEventListener("permission_request", onPermissionRequest as EventListener);
    es.addEventListener("permission_resolved", onPermissionResolved as EventListener);
    es.addEventListener("traffic_light_updated", onTrafficLightUpdated as EventListener);
    es.addEventListener("core_health_alert", onCoreHealthAlert as EventListener);
    return () => {
      es.removeEventListener("turn_statuses_snapshot", onSnapshot as EventListener);
      es.removeEventListener("turn_status", onTurnStatus as EventListener);
      es.removeEventListener("scheduler_updated", onSchedulerUpdated as EventListener);
      es.removeEventListener("scheduler_triggered", onSchedulerTriggered as EventListener);
      es.removeEventListener("plugin_open_pane", onPluginOpenPane as EventListener);
      es.removeEventListener("room_updated", onRoomUpdated as EventListener);
      es.removeEventListener("room_deleted", onRoomDeleted as EventListener);
      es.removeEventListener("room_messages_updated", onRoomMessagesUpdated as EventListener);
      es.removeEventListener("pending_approvals_snapshot", onPendingApprovalsSnapshot as EventListener);
      es.removeEventListener("permission_request", onPermissionRequest as EventListener);
      es.removeEventListener("permission_resolved", onPermissionResolved as EventListener);
      es.removeEventListener("traffic_light_updated", onTrafficLightUpdated as EventListener);
      es.removeEventListener("core_health_alert", onCoreHealthAlert as EventListener);
      es.close();
    };
  },

  getSquadState: () =>
    jsonFetch<{
      records: SquadDispatchRunRecord[];
      liveFlows: Record<string, SquadLiveFlowSnapshot>;
    }>("/api/squads/state"),

  subscribeSquadEvents: (handlers: {
    onSnapshot?: (ev: {
      records: SquadDispatchRunRecord[];
      liveFlows: Record<string, SquadLiveFlowSnapshot>;
    }) => void;
    onProgress?: (ev: { record: SquadDispatchRunRecord; room?: VirtualRoom }) => void;
    onLiveFlow?: (ev: { groupRoomId: string; snapshot: SquadLiveFlowSnapshot | null }) => void;
    onMessagesUpdated?: (ev: { groupRoomId: string; room?: VirtualRoom }) => void;
    onNotice?: (ev: { roomId?: string; message: string }) => void;
  }): (() => void) => {
    if (typeof EventSource === "undefined") {
      return () => {};
    }
    const es = new EventSource("/api/squads/events");
    const onSnapshot = (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data) as {
          records?: SquadDispatchRunRecord[];
          liveFlows?: Record<string, SquadLiveFlowSnapshot>;
        };
        handlers.onSnapshot?.({
          records: Array.isArray(data.records) ? data.records : [],
          liveFlows: data.liveFlows && typeof data.liveFlows === "object" ? data.liveFlows : {},
        });
      } catch {
        // ignore malformed frame
      }
    };
    const onProgress = (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data) as {
          record?: SquadDispatchRunRecord;
          room?: VirtualRoom;
        };
        if (data?.record) {
          handlers.onProgress?.({ record: data.record, room: data.room });
        }
      } catch {
        // ignore
      }
    };
    const onLiveFlow = (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data) as {
          groupRoomId?: string;
          snapshot?: SquadLiveFlowSnapshot | null;
        };
        if (data?.groupRoomId) {
          handlers.onLiveFlow?.({
            groupRoomId: data.groupRoomId,
            snapshot: data.snapshot ?? null,
          });
        }
      } catch {
        // ignore
      }
    };
    const onMessagesUpdated = (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data) as { groupRoomId?: string; room?: VirtualRoom };
        if (data?.groupRoomId) {
          handlers.onMessagesUpdated?.({ groupRoomId: data.groupRoomId, room: data.room });
        }
      } catch {
        // ignore
      }
    };
    const onNotice = (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data) as { roomId?: string; message?: string };
        if (data?.message) {
          handlers.onNotice?.({ roomId: data.roomId, message: data.message });
        }
      } catch {
        // ignore
      }
    };
    es.addEventListener("squad_snapshot", onSnapshot as EventListener);
    es.addEventListener("squad_progress", onProgress as EventListener);
    es.addEventListener("squad_live_flow", onLiveFlow as EventListener);
    es.addEventListener("squad_messages_updated", onMessagesUpdated as EventListener);
    es.addEventListener("squad_notice", onNotice as EventListener);
    return () => {
      es.removeEventListener("squad_snapshot", onSnapshot as EventListener);
      es.removeEventListener("squad_progress", onProgress as EventListener);
      es.removeEventListener("squad_live_flow", onLiveFlow as EventListener);
      es.removeEventListener("squad_messages_updated", onMessagesUpdated as EventListener);
      es.removeEventListener("squad_notice", onNotice as EventListener);
      es.close();
    };
  },

  executeSquadDispatch: (payload: {
    recordKey: string;
    sourceRoomId: string;
    originalUserMessage?: string;
    hadEarlierDirectHistory?: boolean;
    priorDirectExcerpts?: GroupOriginExcerpt[];
    plan: SquadPlanSpec;
    selectedDelegates: SquadDelegateSpec[];
    selectedRemovals?: SquadRemoveSpec[];
    locale?: "en" | "zh-CN";
  }) =>
    jsonFetch<{
      groupRoom: VirtualRoom;
      record: SquadDispatchRunRecord;
      rooms: VirtualRoom[];
      personas: Persona[];
    }>("/api/squads/execute", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  resumeSquadFlow: (payload: {
    recordKey: string;
    mode: "with_latest" | "skip_current";
    locale?: "en" | "zh-CN";
  }) =>
    jsonFetch<{
      groupRoom: VirtualRoom;
      record: SquadDispatchRunRecord;
      rooms: VirtualRoom[];
      personas: Persona[];
    }>("/api/squads/resume", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  stopSquadFlow: (payload: {
    roomId: string;
    source: "group" | "member";
    reason?: string;
    keepUserMessage?: boolean;
    wait?: boolean;
    followUpText?: string;
    locale?: "en" | "zh-CN";
  }) =>
    jsonFetch<{
      stopped: boolean;
      groupRoomId: string | null;
      abortedBackendRoomId: string | null;
      record: SquadDispatchRunRecord | null;
      rooms: VirtualRoom[];
    }>("/api/squads/stop", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  abandonSquadFlow: (groupRoomId: string, locale?: "en" | "zh-CN") =>
    jsonFetch<{ ok: boolean; rooms: VirtualRoom[] }>("/api/squads/abandon", {
      method: "POST",
      body: JSON.stringify({ groupRoomId, locale }),
    }),

  recordSquadFollowUp: (groupRoomId: string, text: string) =>
    jsonFetch<{ room: VirtualRoom | null; rooms: VirtualRoom[] }>("/api/squads/follow-up", {
      method: "POST",
      body: JSON.stringify({ groupRoomId, text }),
    }),

  attachActiveTurnStream: (
    roomId: string,
    handlers: StreamHandlers,
    signal?: AbortSignal,
  ) =>
    consumeSseStream(`/api/rooms/${roomId}/active-turn/stream`, null, handlers, signal),

  abortRun: (runId: string) =>
    jsonFetch<{ ok: boolean; aborted: boolean; runId: string; roomId: string | null }>(
      `/api/runs/${encodeURIComponent(runId)}/abort`,
      {
        method: "POST",
      },
    ),

  abortRoomTurn: (
    roomId: string,
    options?: { reason?: string; keepUserMessage?: boolean; wait?: boolean },
  ) =>
    jsonFetch<{ ok: boolean; aborted: boolean; settled?: boolean; roomId: string }>(
      `/api/rooms/${roomId}/abort`,
      {
        method: "POST",
        ...(options ? { body: JSON.stringify(options) } : {}),
      },
    ),

  previewRewind: (roomId: string, messageId: string, mode: RewindMode = "before") => {
    const qs = new URLSearchParams({ messageId, mode });
    return jsonFetch<{ preview: RewindPreviewResult }>(
      `/api/rooms/${roomId}/rewind/preview?${qs.toString()}`,
    );
  },

  rewindToMessage: (
    roomId: string,
    messageId: string,
    mode: RewindMode = "after",
    revertPaths?: string[],
  ) =>
    jsonFetch<{ rewind: RewindResult; segment: SegmentResponse; rooms: VirtualRoom[] }>(
      `/api/rooms/${roomId}/rewind`,
      {
        method: "POST",
        body: JSON.stringify({
          messageId,
          mode,
          ...(revertPaths && revertPaths.length > 0 ? { revertPaths } : {}),
        }),
      },
    ),

  undoRewind: (roomId: string, rewindId?: string) =>
    jsonFetch<{ undo: UndoRewindResult; segment: SegmentResponse; rooms: VirtualRoom[] }>(
      `/api/rooms/${roomId}/rewind/undo`,
      {
        method: "POST",
        body: JSON.stringify({ rewindId }),
      },
    ),

  listTraces: () =>
    jsonFetch<{ traces: TurnTrace[]; toolErrors?: ToolErrorLogEntry[] }>("/api/diagnostics/traces"),
  clearTraces: () => jsonFetch<{ ok: boolean }>("/api/diagnostics/traces", { method: "DELETE" }),

  forceRollover: (roomId: string) =>
    jsonFetch<{ rollover: RolloverEvent; room: VirtualRoom; segment: SegmentResponse }>(
      `/api/rooms/${roomId}/rollover`,
      { method: "POST", body: JSON.stringify({ reason: "用户手动触发无感切段" }) },
    ),

  addPersonaToRoom: (
    roomId: string,
    payload: { name: string; role: string; bio?: string; systemPrompt: string; avatar?: string },
  ) =>
    jsonFetch<{ persona: Persona; room: VirtualRoom; rooms: VirtualRoom[]; personas: Persona[] }>(
      `/api/rooms/${roomId}/personas`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  setActivePersona: (roomId: string, personaId: string) =>
    jsonFetch<{ room: VirtualRoom }>(`/api/rooms/${roomId}/active-persona`, {
      method: "POST",
      body: JSON.stringify({ personaId }),
    }),

  searchHistory: (roomId: string, q: string) =>
    jsonFetch<{ hits: ChatMessage[]; parsed?: ParsedChatSearchQuery }>(
      `/api/rooms/${roomId}/search?q=${encodeURIComponent(q)}`,
    ),

  searchGlobalMessages: (
    q: string,
    opts?: { roomId?: string; limitRooms?: number; maxHitsPerRoom?: number },
  ) => {
    const params = new URLSearchParams({ q });
    if (opts?.roomId) params.set("roomId", opts.roomId);
    if (opts?.limitRooms) params.set("limitRooms", String(opts.limitRooms));
    if (opts?.maxHitsPerRoom) params.set("maxHitsPerRoom", String(opts.maxHitsPerRoom));
    return jsonFetch<GlobalMessageSearchResult>(`/api/search/messages?${params.toString()}`);
  },

  listTrails: () => jsonFetch<{ trails: TrailEntry[] }>("/api/trails"),
  appendTrail: (payload: {
    sign: TrailSign;
    target: string;
    note: string;
    until?: string;
    req?: string[];
    targetHub?: boolean;
    force?: boolean;
  }) =>
    jsonFetch<{ entry: TrailEntry; trails: TrailEntry[] }>("/api/trails", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateTrail: (payload: {
    target: string;
    matchSign?: TrailSign;
    timestamp?: string;
    source?: "hub" | "local";
    sign?: TrailSign;
    note?: string;
    until?: string;
  }) =>
    jsonFetch<{ entry: TrailEntry; trails: TrailEntry[] }>("/api/trails", {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteTrail: (payload: {
    target: string;
    sign?: TrailSign;
    timestamp?: string;
    source?: "hub" | "local";
  }) =>
    jsonFetch<{ removed: boolean; trails: TrailEntry[] }>("/api/trails", {
      method: "DELETE",
      body: JSON.stringify(payload),
    }),

  getHotContext: () =>
    jsonFetch<{
      path: string;
      defaultWorkDir: string;
      hotContext: HotContextData;
    }>("/api/hot-context"),
  pinHotProject: (payload: { root: string; label?: string; topic?: string }) =>
    jsonFetch<{ project: unknown; hotContext: unknown }>("/api/hot-context/pin", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  unpinHotProject: (payload: { root: string }) =>
    jsonFetch<{ project: unknown; hotContext: unknown }>("/api/hot-context/unpin", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  removeHotProject: (payload: { root: string }) =>
    jsonFetch<{ removed: boolean; hotContext: unknown }>("/api/hot-context/project", {
      method: "DELETE",
      body: JSON.stringify(payload),
    }),
  removeHotDecision: (payload: { decision: string; timestamp?: string }) =>
    jsonFetch<{ removed: boolean; hotContext: unknown }>("/api/hot-context/decision", {
      method: "DELETE",
      body: JSON.stringify(payload),
    }),
  removeHotScript: (payload: { path: string }) =>
    jsonFetch<{ removed: boolean; hotContext: unknown }>("/api/hot-context/script", {
      method: "DELETE",
      body: JSON.stringify(payload),
    }),

  getUserMemory: () =>
    jsonFetch<{
      path: string;
      content: string;
      chars: number;
      estimatedTokens: number;
      maxChars: number;
      updatedAt: string | null;
    }>("/api/memory"),
  saveUserMemory: (payload: { content: string; applyNow?: boolean; roomId?: string }) =>
    jsonFetch<{
      ok: boolean;
      error?: string;
      appliedToRoom?: boolean;
      memory: {
        path: string;
        content: string;
        chars: number;
        estimatedTokens: number;
        maxChars: number;
        updatedAt: string | null;
      };
    }>("/api/memory", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  updateLlmConfig: (payload: ModelConnectionFields & {
    mode: LlmProviderMode;
    baseUrl?: string;
    apiKey?: string;
    model?: string;
    reasoningEffort?: ReasoningEffort;
    fastMode?: boolean;
    roomId?: string;
    /** Explicit key removal; leave apiKey empty/omitted to keep the stored key. */
    clearApiKey?: boolean;
  }) =>
    jsonFetch<{
      ok?: boolean;
      applied?: boolean;
      warning?: string | null;
      llm: HealthInfo["llm"];
      modules?: ProviderModulePublicState[];
      providers?: HealthInfo["providers"];
      detectedClis?: DetectedCliRuntime[];
      room?: VirtualRoom;
      /** Fresh context strategy after the mutation (may have auto-synced to the new model). */
      kernelConfig?: ContextStrategyConfig;
      /** Fresh effective token rule for the active model after the mutation. */
      tokenOptimization?: ActiveTokenOptimizationState;
    }>("/api/config/llm", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updateProviderModule: (id: LlmProviderMode, payload: UpdateProviderModulePayload) =>
    jsonFetch<{
      ok: boolean;
      applied: boolean;
      warning: string | null;
      notice?: string | null;
      serviceAction?: "started" | "stopped_managed" | "already_stopped" | "external_kept" | null;
      autoActivatedFallback?: LlmProviderMode | null;
      module: ProviderModulePublicState | null;
      llm: HealthInfo["llm"];
      modules: ProviderModulePublicState[];
      providers?: HealthInfo["providers"];
      detectedClis?: DetectedCliRuntime[];
      /** Fresh context strategy after the mutation (may have auto-synced to the new model). */
      kernelConfig?: ContextStrategyConfig;
      /** Fresh effective token rule for the active model after the mutation. */
      tokenOptimization?: ActiveTokenOptimizationState;
    }>(`/api/config/llm/modules/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  pullOllamaModelStream: async (
    payload: { model: string; autoSelect?: boolean; activateAsDefault?: boolean },
    handlers: {
      onProgress?: (ev: {
        model: string;
        status: string;
        percent: number;
        completedBytes?: number;
        totalBytes?: number;
      }) => void;
      onDone?: (ev: {
        model: string;
        llm: HealthInfo["llm"];
        modules: ProviderModulePublicState[];
        kernelConfig?: ContextStrategyConfig;
        tokenOptimization?: ActiveTokenOptimizationState;
      }) => void | Promise<void>;
      onError?: (message: string) => void;
    },
    signal?: AbortSignal,
  ) => {
    await consumeRawSseStream(
      "/api/ollama/pull",
      payload,
      async (ev) => {
        if (ev.type === "progress") {
          handlers.onProgress?.({
            model: String(ev.model || payload.model),
            status: String(ev.status || ""),
            percent: Number(ev.percent) || 0,
            completedBytes: typeof ev.completedBytes === "number" ? ev.completedBytes : undefined,
            totalBytes: typeof ev.totalBytes === "number" ? ev.totalBytes : undefined,
          });
        } else if (ev.type === "done") {
          await handlers.onDone?.({
            model: String(ev.model || payload.model),
            llm: ev.llm,
            modules: Array.isArray(ev.modules) ? ev.modules : [],
            ...(ev.kernelConfig ? { kernelConfig: ev.kernelConfig } : {}),
            ...(ev.tokenOptimization ? { tokenOptimization: ev.tokenOptimization } : {}),
          });
        } else if (ev.type === "error") {
          handlers.onError?.(String(ev.message || "Ollama pull failed"));
        }
      },
      signal,
    );
  },

  setFallbackModule: (moduleId: LlmProviderMode | null) =>
    jsonFetch<{
      ok: boolean;
      applied: boolean;
      warning: string | null;
      fallback: FallbackPolicyStatus;
      llm: HealthInfo["llm"];
      modules: ProviderModulePublicState[];
      providers?: HealthInfo["providers"];
      detectedClis?: DetectedCliRuntime[];
      /** Fresh context strategy (a fallback pin may enable/activate a module, e.g. from demo). */
      kernelConfig?: ContextStrategyConfig;
      /** Fresh effective token rule for the active model after the fallback mutation. */
      tokenOptimization?: ActiveTokenOptimizationState;
    }>("/api/config/llm/fallback", {
      method: "PUT",
      body: JSON.stringify({ moduleId }),
    }),

  /**
   * Discovers candidate models for the standalone Model API via its native /models endpoint.
   * Never changes the saved selection. When baseUrl/apiProtocol differ from the saved slot and
   * apiKey is omitted/empty, the backend refuses to reuse the old key (re-enter it explicitly).
   * Errors come back as `{ ok: false, error, code, status }` and never include key/header values.
   */
  discoverLlmModels: (
    payload: ModelConnectionFields & {
      baseUrl?: string;
      apiKey?: string;
      timeoutMs?: number;
    },
    signal?: AbortSignal,
  ) =>
    jsonFetch<LlmModelDiscoveryResponse>("/api/config/llm/models/discover", {
      method: "POST",
      body: JSON.stringify(payload),
      ...(signal ? { signal } : {}),
    }),

  evaluateLlmChannels: (timeoutMs?: number) =>
    jsonFetch<{
      ok: boolean;
      channels: ChannelHealthStatus[];
      evaluatedAt: string;
      llm: HealthInfo["llm"];
      modules: ProviderModulePublicState[];
    }>("/api/config/llm/evaluate", {
      method: "POST",
      body: JSON.stringify(typeof timeoutMs === "number" ? { timeoutMs } : {}),
    }),

  getTokenOptimizationSummary: (days = 14, baseline: TokenBenchmarkId = "standard") =>
    jsonFetch<TokenOptimizationSummaryResponse>(
      `/api/token-optimization/summary?days=${encodeURIComponent(String(days))}&baseline=${encodeURIComponent(baseline)}`,
    ),

  updateContextConfig: (payload: UpdateContextConfigPayload) =>
    jsonFetch<UpdateContextConfigResponse>(
      "/api/config/context",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  openTokenCalibrator: (locale?: string) =>
    jsonFetch<{
      ok: boolean;
      room: VirtualRoom;
      rooms: VirtualRoom[];
      personas: Persona[];
      prompt: string;
      tokenOptimization: ActiveTokenOptimizationState;
    }>("/api/token-optimization/open-calibrator", {
      method: "POST",
      body: JSON.stringify({ locale }),
    }),

  listProviders: () =>
    jsonFetch<{
      providers: Array<ProviderPluginDescriptor & { active: boolean }>;
      activeMode: string;
    }>("/api/providers"),

  getAuthPolicy: () =>
    jsonFetch<{
      policy: HarnessAuthPolicy;
      managers?: Array<{
        roomId: string;
        name: string;
        role: string;
        avatar?: string;
        orchestrate: ManagerDispatchMode;
        dispatchesToday: number;
        dailyOverrideActive: boolean;
      }>;
      pending: PendingApprovalRequest[];
      audit: AuthAuditEntry[];
      platform: string;
    }>("/api/auth/policy"),

  updateAuthPolicy: (
    patch: Partial<HarnessAuthPolicy> & { applyPresetOnly?: PermissionProfilePreset },
  ) =>
    jsonFetch<{
      policy: HarnessAuthPolicy;
      managers?: Array<{
        roomId: string;
        name: string;
        role: string;
        avatar?: string;
        orchestrate: ManagerDispatchMode;
        dispatchesToday: number;
        dailyOverrideActive: boolean;
      }>;
      pending: PendingApprovalRequest[];
      audit: AuthAuditEntry[];
    }>("/api/auth/policy", {
      method: "PUT",
      body: JSON.stringify(patch),
    }),

  addAllowedDirectory: (dirPath: string) =>
    jsonFetch<{ policy: HarnessAuthPolicy }>("/api/auth/directories", {
      method: "POST",
      body: JSON.stringify({ path: dirPath }),
    }),

  removeAllowedDirectory: (dirPath: string) =>
    jsonFetch<{ policy: HarnessAuthPolicy }>("/api/auth/directories", {
      method: "DELETE",
      body: JSON.stringify({ path: dirPath }),
    }),

  getRoomAuth: (roomId: string) =>
    jsonFetch<RoomAuthResponse>(`/api/rooms/${encodeURIComponent(roomId)}/auth`),

  updateRoomAuth: (
    roomId: string,
    patch: {
      preset?: RoomAuthPreset;
      capabilities?: Partial<Record<RoomAuthCapability, RoomAuthAction | null>>;
      allowedDirectories?: string[];
      addDirectory?: string;
      removeDirectory?: string;
      autoBindFocusDir?: boolean;
      clearSessionGrants?: boolean;
      removeSessionGrant?: string;
      reset?: boolean;
    },
  ) =>
    jsonFetch<RoomAuthResponse>(`/api/rooms/${encodeURIComponent(roomId)}/auth`, {
      method: "PUT",
      body: JSON.stringify(patch),
    }),

  addRoomAuthDirectory: (roomId: string, dirPath: string) =>
    jsonFetch<{ room: VirtualRoom; snapshot: RoomAuthSnapshot }>(
      `/api/rooms/${encodeURIComponent(roomId)}/auth/directories`,
      {
        method: "POST",
        body: JSON.stringify({ path: dirPath }),
      },
    ),

  removeRoomAuthDirectory: (roomId: string, dirPath: string) =>
    jsonFetch<{ room: VirtualRoom; snapshot: RoomAuthSnapshot }>(
      `/api/rooms/${encodeURIComponent(roomId)}/auth/directories`,
      {
        method: "DELETE",
        body: JSON.stringify({ path: dirPath }),
      },
    ),

  listPendingApprovals: (roomId?: string) =>
    jsonFetch<{ pending: PendingApprovalRequest[] }>(
      `/api/auth/pending${roomId ? `?roomId=${encodeURIComponent(roomId)}` : ""}`,
    ),

  resolvePendingApproval: (requestId: string, decision: ApprovalDecision) =>
    jsonFetch<{
      ok: boolean;
      requestId: string;
      decision: ApprovalDecision;
      policy: HarnessAuthPolicy;
      pending: PendingApprovalRequest[];
      room?: VirtualRoom;
      roomAuth?: RoomAuthSnapshot;
    }>(`/api/auth/pending/${encodeURIComponent(requestId)}/resolve`, {
      method: "POST",
      body: JSON.stringify({ decision }),
    }),

  getPiCapabilities: () =>
    jsonFetch<{
      capabilities: PiCapabilitiesSnapshot;
      engineMode: string;
      model: string;
    }>("/api/pi/capabilities"),

  getArtifactMeta: (filePath: string) =>
    jsonFetch<{ artifact: ArtifactMeta }>(
      `/api/artifacts/meta?path=${encodeURIComponent(filePath)}`,
    ),

  getArtifactAudioPeaks: (filePath: string, bins = 800) =>
    jsonFetch<{
      ok: boolean;
      peaks: number[] | null;
      durationSec: number | null;
      rmsDb: number | null;
      peakDb: number | null;
      bins: number;
      source: "ffmpeg" | "unavailable";
    }>(
      `/api/artifacts/audio-peaks?path=${encodeURIComponent(filePath)}&bins=${encodeURIComponent(String(bins))}`,
    ),

  getArtifactSiblings: (filePath: string) =>
    jsonFetch<{
      ok: boolean;
      kind: "image" | "audio" | "video" | "other";
      siblings: Array<{
        name: string;
        path: string;
        rawUrl: string;
        ext: string;
        size: number;
        mtimeMs: number;
        isCurrent: boolean;
      }>;
      subtitles: Array<{
        name: string;
        path: string;
        rawUrl: string;
        ext: string;
        matched: boolean;
      }>;
    }>(`/api/artifacts/siblings?path=${encodeURIComponent(filePath)}`),

  getArtifactAnnotations: (filePath: string) =>
    jsonFetch<{
      ok: boolean;
      path: string;
      kind: "image" | "svg" | "diff" | "video" | "pdf";
      currentFingerprint: string | null;
      storedFingerprint: string | null;
      width: number | null;
      height: number | null;
      counts: {
        total: number;
        open: number;
        pendingReview: number;
        resolved: number;
        stale: number;
      };
      annotations: Array<{
        id: string;
        kind: "image" | "svg" | "diff" | "video" | "pdf";
        status: "open" | "pending_review" | "resolved";
        comment: string;
        tag?: string;
        createdAt: number;
        updatedAt?: number;
        versionFingerprint?: string;
        reviewNote?: string;
        side?: "a" | "b" | "old" | "new" | "mixed";
        stale?: boolean;
        payload: Record<string, unknown>;
      }>;
    }>(`/api/artifacts/annotations?path=${encodeURIComponent(filePath)}`),

  saveArtifactAnnotations: (payload: {
    path: string;
    kind: "image" | "svg" | "diff" | "video" | "pdf";
    fingerprint?: string | null;
    width?: number;
    height?: number;
    annotations: Array<{
      id: string;
      kind: "image" | "svg" | "diff" | "video" | "pdf";
      status: "open" | "pending_review" | "resolved";
      comment: string;
      tag?: string;
      createdAt: number;
      updatedAt?: number;
      versionFingerprint?: string;
      reviewNote?: string;
      side?: "a" | "b" | "old" | "new" | "mixed";
      payload: Record<string, unknown>;
    }>;
  }) =>
    jsonFetch<{
      ok: boolean;
      path: string;
      currentFingerprint: string | null;
      storedFingerprint: string | null;
      counts: {
        total: number;
        open: number;
        pendingReview: number;
        resolved: number;
        stale: number;
      };
    }>("/api/artifacts/annotations", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  getArtifactAnnotationsSummary: (paths: string[]) =>
    jsonFetch<{
      ok: boolean;
      summary: Record<
        string,
        {
          total: number;
          open: number;
          pendingReview: number;
          resolved: number;
          stale: number;
        }
      >;
    }>(`/api/artifacts/annotations/summary?paths=${encodeURIComponent(paths.join("\n"))}`),

  resolveArtifactElement: (payload: { path?: string; u: number; v: number }) =>
    jsonFetch<{
      ok: boolean;
      source?: string;
      objectName?: string | null;
      materialName?: string | null;
      location?: number[] | null;
      normal?: number[] | null;
      reason?: string;
      message?: string;
    }>("/api/artifacts/resolve-element", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getArtifactVideoFrameUrl: (filePath: string, timeSec: number, width = 160) =>
    `/api/artifacts/video-frame?path=${encodeURIComponent(filePath)}&t=${encodeURIComponent(
      (Math.round(Math.max(0, timeSec) * 2) / 2).toFixed(2),
    )}&w=${encodeURIComponent(String(width))}`,

  revealArtifact: (filePath: string) =>
    jsonFetch<{ ok: boolean; revealedPath: string; openedParentFallback?: boolean }>(
      "/api/artifacts/reveal",
      {
        method: "POST",
        body: JSON.stringify({ path: filePath }),
      },
    ),

  getRoomWorkspace: (roomId: string) =>
    jsonFetch<{
      ok: boolean;
      workspace: { effectiveDir?: string; mode?: string; projectDir?: string | null };
    }>(`/api/rooms/${encodeURIComponent(roomId)}/workspace`),

  getWorkspaceTree: (params: {
    dir?: string;
    roomId?: string;
    showIgnored?: boolean;
    depth?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.dir) qs.set("dir", params.dir);
    if (params.roomId) qs.set("roomId", params.roomId);
    if (params.showIgnored) qs.set("showIgnored", "1");
    if (params.depth) qs.set("depth", String(params.depth));
    return jsonFetch<{
      ok: boolean;
      error?: string;
      root: { name: string; path: string };
      git: { isRepo: boolean };
      counts: { files: number; changed: number };
      truncated: boolean;
      tree: WorkspaceTreeNode;
    }>(`/api/workspace/tree?${qs.toString()}`);
  },

  listSchedules: (roomId?: string) =>
    jsonFetch<{ tasks: ScheduledTask[] }>(
      `/api/schedules${roomId ? `?roomId=${encodeURIComponent(roomId)}` : ""}`,
    ),

  createSchedule: (payload: {
    title?: string;
    mode?: ScheduledTaskMode;
    roomId: string;
    personaId?: string;
    personaName?: string;
    personaAvatar?: string;
    prompt: string;
    kind: ScheduledTaskKind;
    runAt?: string;
    delaySeconds?: number;
    intervalSeconds?: number;
    cronExpr?: string;
    maxRuns?: number | null;
  }) =>
    jsonFetch<{ task: ScheduledTask }>("/api/schedules", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updateSchedule: (
    id: string,
    patch: {
      title?: string;
      mode?: ScheduledTaskMode;
      roomId?: string;
      personaId?: string;
      personaName?: string;
      personaAvatar?: string;
      prompt?: string;
      kind?: ScheduledTaskKind;
      runAt?: string;
      delaySeconds?: number;
      intervalSeconds?: number;
      cronExpr?: string;
      status?: ScheduledTaskStatus;
      maxRuns?: number | null;
      viewed?: boolean;
      viewedAt?: string | null;
    },
  ) =>
    jsonFetch<{ task: ScheduledTask }>(`/api/schedules/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  runScheduleNow: (id: string) =>
    jsonFetch<{ started: boolean; task: ScheduledTask; reason?: string }>(
      `/api/schedules/${encodeURIComponent(id)}/run`,
      { method: "POST" },
    ),

  deleteSchedule: (id: string) =>
    jsonFetch<{ ok: boolean; id: string }>(`/api/schedules/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),

  clearCompletedSchedules: (mode?: ScheduledTaskMode) =>
    jsonFetch<{ ok: boolean; removed: number }>(
      `/api/schedules/completed${mode ? `?mode=${encodeURIComponent(mode)}` : ""}`,
      {
        method: "DELETE",
      },
    ),

  runAutoBootstrapStream: (
    options: {
      allowAutoInstall?: boolean;
      preserveActiveMode?: boolean;
      lang?: "zh" | "en";
    },
    handlers: {
      onProgress?: (ev: { percent: number; stage: string; message: string }) => void;
      onLog?: (ev: {
        level: "cmd" | "info" | "ok" | "warn" | "error";
        tag: string;
        text: string;
        ts: number;
      }) => void;
      onNode?: (ev: {
        nodeId: "cli" | "ninerouter" | "zengate" | "ollama";
        status: "pending" | "checking" | "installing" | "ready" | "skipped" | "error";
        detail: string;
        modelsCount?: number;
      }) => void;
      onDone?: (summary: {
        ready: boolean;
        activeMode: LlmProviderMode;
        activeModel: string;
        enabledModules: LlmProviderMode[];
        detectedClis: Array<{ id: LlmProviderMode; label: string; version?: string }>;
        freeFallbackChain: Array<"ninerouter" | "zengate">;
        fallbackModule: LlmProviderMode | null;
        installedNineRouterNow: boolean;
        durationMs: number;
      }) => void;
      onSnapshot?: (ev: Record<string, any>) => void | Promise<void>;
      onError?: (message: string) => void;
    },
    signal?: AbortSignal,
  ) =>
    consumeRawSseStream(
      "/api/setup/auto-bootstrap",
      options,
      async (ev) => {
        if (ev.type === "progress") {
          handlers.onProgress?.({
            percent: Number(ev.percent) || 0,
            stage: String(ev.stage || ""),
            message: String(ev.message || ""),
          });
        } else if (ev.type === "log") {
          handlers.onLog?.({
            level: (ev.level || "info") as "cmd" | "info" | "ok" | "warn" | "error",
            tag: String(ev.tag || "INFO"),
            text: String(ev.text || ""),
            ts: Number(ev.ts) || Date.now(),
          });
        } else if (ev.type === "node") {
          handlers.onNode?.({
            nodeId: ev.nodeId,
            status: ev.status,
            detail: String(ev.detail || ""),
            modelsCount: typeof ev.modelsCount === "number" ? ev.modelsCount : undefined,
          });
        } else if (ev.type === "done" && ev.summary) {
          handlers.onDone?.(ev.summary);
        } else if (ev.type === "snapshot") {
          await handlers.onSnapshot?.(ev);
        } else if (ev.type === "error") {
          handlers.onError?.(String(ev.message || "自动配置失败"));
        }
      },
      signal,
    ),

  getCoreCapabilitiesStatus: (probe = false) =>
    jsonFetch<{ ok: boolean; status: CoreCapabilitiesStatusSnapshot }>(
      `/api/capabilities/status${probe ? "?probe=1" : ""}`,
    ),

  toggleCoreCapability: (id: "desktop-control" | "browser-control", enabled: boolean) =>
    jsonFetch<{ ok: boolean; status: CoreCapabilitiesStatusSnapshot; error?: string }>(
      "/api/capabilities/toggle",
      {
        method: "POST",
        body: JSON.stringify({ id, enabled }),
      },
    ),

  prepareAgentLimbExtension: (reveal = false) =>
    jsonFetch<PrepareExtensionResult>("/api/capabilities/agentlimb/prepare-extension", {
      method: "POST",
      body: JSON.stringify({ reveal }),
    }),

  getIosSimulatorStatus: (probe = false) =>
    jsonFetch<{ ok: boolean; status: IosSimulatorPluginStatus }>(
      `/api/plugins/ios-simulator/status${probe ? "?probe=1" : ""}`,
    ),

  installIosSimulatorPlugin: (opts?: {
    repoUrl?: string;
    enableAfter?: boolean;
    updateIfExists?: boolean;
  }) =>
    jsonFetch<{ ok: boolean; status: IosSimulatorPluginStatus; error?: string }>(
      "/api/plugins/ios-simulator/install",
      {
        method: "POST",
        body: JSON.stringify(opts || {}),
      },
    ),

  toggleIosSimulatorPlugin: (patch: {
    enabled?: boolean;
    autoShutdownOnTabClose?: boolean;
  }) =>
    jsonFetch<{ ok: boolean; status: IosSimulatorPluginStatus; error?: string }>(
      "/api/plugins/ios-simulator/toggle",
      {
        method: "POST",
        body: JSON.stringify(patch),
      },
    ),

  uninstallIosSimulatorPlugin: () =>
    jsonFetch<{ ok: boolean; status: IosSimulatorPluginStatus }>(
      "/api/plugins/ios-simulator/uninstall",
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    ),

  startIosSimulatorPlugin: () =>
    jsonFetch<{
      ok: boolean;
      port?: number;
      pid?: number;
      status: IosSimulatorPluginStatus;
      error?: string;
    }>("/api/plugins/ios-simulator/start", {
      method: "POST",
      body: JSON.stringify({}),
    }),

  sleepIosSimulatorPlugin: () =>
    jsonFetch<{ ok: boolean }>("/api/plugins/ios-simulator/sleep", {
      method: "POST",
      body: JSON.stringify({}),
    }),

  notifyIosSimulatorTabClosed: () =>
    jsonFetch<{
      ok: boolean;
      vmShutdown: boolean;
      skippedExternalLease: boolean;
      serverStopped: boolean;
      status: IosSimulatorPluginStatus;
    }>("/api/plugins/ios-simulator/tab-closed", {
      method: "POST",
      body: JSON.stringify({}),
    }),

  getLanStatus: () => jsonFetch<LanAccessStatus>("/api/lan/status"),

  updateLanConfig: (patch: {
    enabled?: boolean;
    sleepGuardMode?: LanSleepGuardMode;
    sleepGuardIdleMinutes?: number;
    customRemoteUrl?: string;
  }) =>
    jsonFetch<LanAccessStatus>("/api/lan/config", {
      method: "POST",
      body: JSON.stringify(patch),
    }),

  rotateLanPasscode: () =>
    jsonFetch<LanAccessStatus>("/api/lan/rotate", {
      method: "POST",
      body: JSON.stringify({}),
    }),

  loginLan: (payload: { passcode?: string; pairToken?: string }) =>
    jsonFetch<{ ok: boolean; authenticated: boolean }>("/api/lan/login", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  logoutLan: () =>
    jsonFetch<{ ok: boolean }>("/api/lan/logout", {
      method: "POST",
      body: JSON.stringify({}),
    }),

  forkRoom: (
    roomId: string,
    payload: {
      messageId: string;
      mode?: "after" | "before";
      name?: string;
      label?: string;
      preferredLlm?: { mode: string; model: string };
    },
  ) =>
    jsonFetch<{
      room: VirtualRoom;
      copiedCount: number;
      sourceSegmentId: string;
      rooms: VirtualRoom[];
    }>(`/api/rooms/${encodeURIComponent(roomId)}/fork`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  compareModelsInRoom: (
    roomId: string,
    payload: {
      prompt: string;
      messageId?: string;
      includeContext?: boolean;
      targets: AbCompareTarget[];
    },
    signal?: AbortSignal,
  ) =>
    jsonFetch<AbCompareResponse>(`/api/rooms/${encodeURIComponent(roomId)}/compare`, {
      method: "POST",
      body: JSON.stringify(payload),
      signal,
    }),

  getMissionControlSnapshot: () =>
    jsonFetch<MissionControlSnapshot>("/api/mission-control/snapshot"),

  missionControlAbortAll: () =>
    jsonFetch<{ ok: boolean; abortedCount: number; runIds: string[] }>(
      "/api/mission-control/abort-all",
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    ),

  listTemplates: (params?: { category?: string; q?: string }) => {
    const qs = new URLSearchParams();
    if (params?.category) qs.set("category", params.category);
    if (params?.q) qs.set("q", params.q);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return jsonFetch<{ templates: WorkflowTemplate[] }>(`/api/templates${suffix}`);
  },

  createTemplate: (payload: {
    name: string;
    description?: string;
    category?: WorkflowTemplateCategory;
    kind?: "direct" | "group";
    icon?: string;
    tags?: string[];
    sopName?: string;
    sopGoal?: string;
    kickoffPrompt?: string;
    personas: TemplatePersonaSpec[];
  }) =>
    jsonFetch<{ template: WorkflowTemplate }>("/api/templates", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updateTemplate: (
    id: string,
    payload: Partial<{
      name: string;
      description: string;
      category: WorkflowTemplateCategory;
      kind: "direct" | "group";
      icon: string;
      tags: string[];
      sopName: string;
      sopGoal: string;
      kickoffPrompt: string;
      personas: TemplatePersonaSpec[];
      expectedUpdatedAt: string;
      expectedVersion: string;
    }>,
    concurrency?: ConcurrencyPrecondition,
  ) =>
    jsonFetch<{ template: WorkflowTemplate; etag?: string }>(
      `/api/templates/${encodeURIComponent(id)}`,
      {
        method: "PUT",
        headers: buildConcurrencyHeaders(concurrency),
        body: JSON.stringify(payload),
      },
    ),

  deleteTemplate: (id: string) =>
    jsonFetch<{ ok: boolean }>(`/api/templates/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),

  saveTemplateFromRoom: (
    roomId: string,
    payload?: { name?: string; description?: string; category?: WorkflowTemplateCategory; kickoffPrompt?: string; tags?: string[] },
  ) =>
    jsonFetch<{ template: WorkflowTemplate }>(
      `/api/templates/from-room/${encodeURIComponent(roomId)}`,
      {
        method: "POST",
        body: JSON.stringify(payload || {}),
      },
    ),

  instantiateTemplate: (id: string, payload?: { name?: string; goal?: string }) =>
    jsonFetch<{ room: VirtualRoom; kickoffPrompt: string; rooms: VirtualRoom[] }>(
      `/api/templates/${encodeURIComponent(id)}/instantiate`,
      {
        method: "POST",
        body: JSON.stringify(payload || {}),
      },
    ),

  getUnifiedAuditLogs: (params?: {
    category?: string;
    outcome?: string;
    roomId?: string;
    q?: string;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.category) qs.set("category", params.category);
    if (params?.outcome) qs.set("outcome", params.outcome);
    if (params?.roomId) qs.set("roomId", params.roomId);
    if (params?.q) qs.set("q", params.q);
    if (params?.limit) qs.set("limit", String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return jsonFetch<UnifiedAuditResponse>(`/api/audit-logs${suffix}`);
  },

  clearCustomAuditLogs: () =>
    jsonFetch<{ ok: boolean }>("/api/audit-logs/clear", {
      method: "POST",
      body: JSON.stringify({}),
    }),

  listWebhooks: () =>
    jsonFetch<{ webhooks: PublicWebhookRule[]; availableEvents: LifecycleEventName[] }>("/api/webhooks"),

  createWebhook: (payload: {
    name: string;
    url: string;
    enabled?: boolean;
    secret?: string;
    events: LifecycleEventName[];
    allowLoopback?: boolean;
    timeoutMs?: number;
  }) =>
    jsonFetch<{ webhook: PublicWebhookRule }>("/api/webhooks", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updateWebhook: (
    id: string,
    payload: Partial<{
      name: string;
      url: string;
      enabled: boolean;
      secret: string;
      events: LifecycleEventName[];
      allowLoopback: boolean;
      timeoutMs: number;
    }>,
  ) =>
    jsonFetch<{ webhook: PublicWebhookRule }>(`/api/webhooks/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  deleteWebhook: (id: string) =>
    jsonFetch<{ ok: boolean }>(`/api/webhooks/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),

  testWebhook: (id: string) =>
    jsonFetch<{ ok: boolean; status: number | null; durationMs: number; error?: string }>(
      `/api/webhooks/${encodeURIComponent(id)}/test`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    ),

  listHooks: () =>
    jsonFetch<{ hooks: LifecycleHookRule[]; phases: HookPhase[] }>("/api/hooks"),

  createHook: (payload: {
    name: string;
    phase: HookPhase;
    command: string;
    args?: string[];
    cwd?: string;
    enabled?: boolean;
    timeoutMs?: number;
  }) =>
    jsonFetch<{ hook: LifecycleHookRule }>("/api/hooks", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updateHook: (
    id: string,
    payload: Partial<{
      name: string;
      phase: HookPhase;
      command: string;
      args: string[];
      cwd: string;
      enabled: boolean;
      timeoutMs: number;
    }>,
  ) =>
    jsonFetch<{ hook: LifecycleHookRule }>(`/api/hooks/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  deleteHook: (id: string) =>
    jsonFetch<{ ok: boolean }>(`/api/hooks/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),

  testHook: (id: string) =>
    jsonFetch<{ ok: boolean; exitCode: number | null; durationMs: number; output: string; error?: string }>(
      `/api/hooks/${encodeURIComponent(id)}/test`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    ),

  // --- Local Installable Plugin Protocol (Tedcub Plugin Manifest v1) ---
  listLocalPlugins: () =>
    jsonFetch<LocalPluginsListResponse>("/api/local-plugins"),

  getLocalPluginManifestSchema: () =>
    jsonFetch<Record<string, unknown>>("/api/local-plugins/manifest-schema"),

  validateLocalPlugin: (payload: { dirPath?: string; manifest?: unknown }) =>
    jsonFetch<LocalPluginValidationResult>("/api/local-plugins/validate", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  installLocalPlugin: (payload: {
    dirPath?: string;
    manifest?: unknown;
    files?: Record<string, string>;
    enableIfSafe?: boolean;
  }) =>
    jsonFetch<{ plugin: InstalledLocalPlugin; warnings?: string[] }>("/api/local-plugins/install", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  setLocalPluginEnabled: (id: string, enabled: boolean) =>
    jsonFetch<{ plugin: InstalledLocalPlugin }>(`/api/local-plugins/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ enabled }),
    }),

  reloadLocalPlugin: (id: string) =>
    jsonFetch<{ plugin: InstalledLocalPlugin; warnings?: string[] }>(
      `/api/local-plugins/${encodeURIComponent(id)}/reload`,
      { method: "POST", body: JSON.stringify({}) },
    ),

  syncLocalPluginTemplates: (id: string) =>
    jsonFetch<{ ok: boolean; createdCount: number; skippedCount: number }>(
      `/api/local-plugins/${encodeURIComponent(id)}/sync-templates`,
      { method: "POST", body: JSON.stringify({}) },
    ),

  readLocalPluginSkill: (id: string, skillId: string) =>
    jsonFetch<{ skill: { id: string; name: string; entry: string; description?: string }; content: string }>(
      `/api/local-plugins/${encodeURIComponent(id)}/skills/${encodeURIComponent(skillId)}`,
    ),

  uninstallLocalPlugin: (id: string) =>
    jsonFetch<{ ok: boolean; id: string }>(`/api/local-plugins/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),

  // --- Scoped OpenAPI v1 Key Management ---
  listScopedApiKeys: () =>
    jsonFetch<{ scopes: ScopedApiScope[]; keys: PublicScopedApiKey[] }>("/api/openapi/keys"),

  getScopedOpenApiSpec: () =>
    jsonFetch<Record<string, unknown>>("/api/openapi/spec"),

  createScopedApiKey: (payload: {
    name: string;
    description?: string;
    scopes: ScopedApiScope[];
    roomIds?: string[];
    enabled?: boolean;
    rateLimitPerMin?: number;
    expiresAt?: string | null;
  }) =>
    jsonFetch<{ key: PublicScopedApiKey; token: string }>("/api/openapi/keys", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updateScopedApiKey: (
    id: string,
    payload: Partial<{
      name: string;
      description: string;
      scopes: ScopedApiScope[];
      roomIds: string[] | null;
      enabled: boolean;
      rateLimitPerMin: number;
      expiresAt: string | null;
    }>,
  ) =>
    jsonFetch<{ key: PublicScopedApiKey }>(`/api/openapi/keys/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  rotateScopedApiKey: (id: string) =>
    jsonFetch<{ key: PublicScopedApiKey; token: string }>(
      `/api/openapi/keys/${encodeURIComponent(id)}/rotate`,
      { method: "POST", body: JSON.stringify({}) },
    ),

  deleteScopedApiKey: (id: string) =>
    jsonFetch<{ ok: boolean; id: string }>(`/api/openapi/keys/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),

  listWorkflows: (params?: { category?: string; q?: string }) => {
    const qs = new URLSearchParams();
    if (params?.category) qs.set("category", params.category);
    if (params?.q) qs.set("q", params.q);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return jsonFetch<WorkflowsListResponse>(`/api/workflows${suffix}`);
  },

  getWorkflow: (id: string) =>
    jsonFetch<{ workflow: WorkflowPlaybook; validation: WorkflowValidationResult }>(
      `/api/workflows/${encodeURIComponent(id)}`,
    ),

  createWorkflow: (input: CreateWorkflowPayload) =>
    jsonFetch<{ workflow: WorkflowPlaybook; validation: WorkflowValidationResult }>(
      "/api/workflows",
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    ),

  updateWorkflow: (
    id: string,
    patch: Partial<CreateWorkflowPayload> & {
      expectedUpdatedAt?: string;
      expectedVersion?: string;
    },
    concurrency?: ConcurrencyPrecondition,
  ) =>
    jsonFetch<{ workflow: WorkflowPlaybook; validation: WorkflowValidationResult; etag?: string }>(
      `/api/workflows/${encodeURIComponent(id)}`,
      {
        method: "PUT",
        headers: buildConcurrencyHeaders(concurrency),
        body: JSON.stringify(patch),
      },
    ),

  getUsageAlerts: () =>
    jsonFetch<{
      ok: boolean;
      config: UsageAlertConfig;
      etag?: string;
      alerts: UsageAlertItem[];
      metrics: UsageAlertMetrics;
    }>("/api/usage/alerts"),

  updateUsageAlerts: (
    patch: Partial<UsageAlertConfig> & {
      expectedUpdatedAt?: string;
      expectedVersion?: string;
    },
    concurrency?: ConcurrencyPrecondition,
  ) =>
    jsonFetch<{
      ok: boolean;
      config: UsageAlertConfig;
      etag?: string;
      alerts: UsageAlertItem[];
      metrics: UsageAlertMetrics;
    }>("/api/usage/alerts", {
      method: "PUT",
      headers: buildConcurrencyHeaders(concurrency),
      body: JSON.stringify(patch),
    }),

  deleteWorkflow: (id: string) =>
    jsonFetch<{ ok: boolean }>(`/api/workflows/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),

  duplicateWorkflow: (id: string, name?: string) =>
    jsonFetch<{ workflow: WorkflowPlaybook; validation: WorkflowValidationResult }>(
      `/api/workflows/${encodeURIComponent(id)}/duplicate`,
      {
        method: "POST",
        body: JSON.stringify(name ? { name } : {}),
      },
    ),

  validateWorkflow: (nodes: WorkflowNode[], edges: WorkflowEdge[]) =>
    jsonFetch<{ validation: WorkflowValidationResult }>("/api/workflows/validate", {
      method: "POST",
      body: JSON.stringify({ nodes, edges }),
    }),

  autoLayoutWorkflow: (nodes: WorkflowNode[], edges: WorkflowEdge[]) =>
    jsonFetch<{ nodes: WorkflowNode[] }>("/api/workflows/auto-layout", {
      method: "POST",
      body: JSON.stringify({ nodes, edges }),
    }),

  createWorkflowFromTemplate: (templateId: string) =>
    jsonFetch<{ workflow: WorkflowPlaybook; validation: WorkflowValidationResult }>(
      `/api/workflows/from-template/${encodeURIComponent(templateId)}`,
      { method: "POST", body: JSON.stringify({}) },
    ),

  createWorkflowFromRoom: (roomId: string) =>
    jsonFetch<{ workflow: WorkflowPlaybook; validation: WorkflowValidationResult }>(
      `/api/workflows/from-room/${encodeURIComponent(roomId)}`,
      { method: "POST", body: JSON.stringify({}) },
    ),

  getWorkflowReplay: (
    id: string,
    params?: { scope?: "linked" | "room" | "all"; roomId?: string; days?: number; maxSteps?: number },
  ) => {
    const qs = new URLSearchParams();
    if (params?.scope) qs.set("scope", params.scope);
    if (params?.roomId) qs.set("roomId", params.roomId);
    if (params?.days !== undefined) qs.set("days", String(params.days));
    if (params?.maxSteps !== undefined) qs.set("maxSteps", String(params.maxSteps));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return jsonFetch<{ report: WorkflowReplayReport }>(
      `/api/workflows/${encodeURIComponent(id)}/replay${suffix}`,
    );
  },

  instantiateWorkflow: (id: string, payload?: { name?: string; goal?: string }) =>
    jsonFetch<{ room: VirtualRoom; kickoffPrompt: string; rooms: VirtualRoom[] }>(
      `/api/workflows/${encodeURIComponent(id)}/instantiate`,
      {
        method: "POST",
        body: JSON.stringify(payload || {}),
      },
    ),

  scheduleWorkflow: (
    id: string,
    payload: {
      kind: "once" | "interval" | "cron";
      cronExpr?: string;
      intervalSeconds?: number;
      delaySeconds?: number;
      title?: string;
      roomId?: string;
    },
  ) =>
    jsonFetch<{ task: ScheduledTask; room: VirtualRoom }>(
      `/api/workflows/${encodeURIComponent(id)}/schedule`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),
};

export type WorkflowTemplateCategory =
  | "engineering"
  | "debugging"
  | "audit"
  | "content"
  | "research"
  | "custom";

export interface TemplatePersonaSpec {
  name: string;
  avatar: string;
  role: string;
  bio?: string;
  systemPrompt: string;
  accentColor?: string;
}

export interface WorkflowTemplate {
  id: string;
  builtin: boolean;
  name: string;
  nameEn: string;
  description: string;
  descriptionEn: string;
  category: WorkflowTemplateCategory;
  kind: "direct" | "group";
  icon: string;
  tags: string[];
  sopName?: string;
  sopGoal: string;
  kickoffPrompt: string;
  personas: TemplatePersonaSpec[];
  createdAt: string;
  updatedAt: string;
}

export type LifecycleEventName =
  | "turn.started"
  | "turn.completed"
  | "turn.failed"
  | "turn.aborted"
  | "approval.requested"
  | "template.instantiated";

export type HookPhase =
  | "pre_turn"
  | "post_turn"
  | "pre_tool"
  | "post_tool"
  | "on_error"
  | "on_abort";

export type UnifiedAuditCategory =
  | "auth"
  | "browser"
  | "webhook"
  | "hook"
  | "turn"
  | "template"
  | "plugin"
  | "openapi"
  | "workflow"
  | "system";

export type UnifiedAuditOutcome = "allow" | "deny" | "ok" | "error" | "info";

export interface UnifiedAuditEntry {
  id: string;
  timestamp: string;
  category: UnifiedAuditCategory;
  action: string;
  outcome: UnifiedAuditOutcome;
  roomId?: string;
  roomName?: string;
  title: string;
  detail?: string;
  durationMs?: number;
  meta?: Record<string, string | number | boolean | null>;
}

export interface UnifiedAuditResponse {
  entries: UnifiedAuditEntry[];
  total: number;
  countsByCategory: Record<string, number>;
  countsByOutcome: Record<string, number>;
}

export interface PublicWebhookRule {
  id: string;
  name: string;
  enabled: boolean;
  url: string;
  hasSecret: boolean;
  events: LifecycleEventName[];
  roomIds?: string[];
  allowLoopback?: boolean;
  timeoutMs: number;
  createdAt: string;
  updatedAt: string;
  lastTriggeredAt?: string;
  lastStatus?: number | null;
  lastError?: string | null;
}

export interface LifecycleHookRule {
  id: string;
  name: string;
  enabled: boolean;
  phase: HookPhase;
  command: string;
  args: string[];
  cwd?: string;
  roomIds?: string[];
  timeoutMs: number;
  createdAt: string;
  updatedAt: string;
  lastTriggeredAt?: string;
  lastExitCode?: number | null;
  lastError?: string | null;
}

export interface AbCompareTarget {
  mode?: string;
  model?: string;
  label?: string;
}

export interface AbCompareResultItem {
  slot: string;
  label: string;
  ok: boolean;
  mode: string;
  model: string;
  text: string;
  durationMs: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  truncated?: boolean;
  error?: string;
}

export interface AbCompareResponse {
  ok: boolean;
  roomId: string;
  prompt: string;
  contextIncluded: boolean;
  results: AbCompareResultItem[];
}

export interface MissionControlActiveRun {
  roomId: string;
  roomName: string;
  roomIcon: string;
  roomKind: string;
  runId: string;
  kind: "chat" | "group_review";
  source: "chat" | "schedule" | "dispatch";
  status: "running" | "waiting_approval";
  startedAt: number;
  elapsedMs: number;
  model?: string;
  personaName?: string;
  userTextPreview: string;
  stepCount: number;
  pendingApprovalCount: number;
}

export interface MissionControlPendingApproval extends PendingApprovalRequest {
  roomName: string;
  ageMs: number;
}

export interface MissionControlGoalRoom {
  roomId: string;
  name: string;
  icon: string;
  kind: string;
  goal: string;
  status: RoomGoalStatus;
  autoContinue: boolean;
  hopsUsed: number;
  maxHops: number;
  pauseReason: string;
  updatedAt: string;
}

export interface MissionControlScheduledTaskItem {
  id: string;
  title: string;
  mode: ScheduledTaskMode;
  kind: ScheduledTaskKind;
  status: ScheduledTaskStatus;
  roomId: string;
  roomName: string;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastError: string | null;
  runCount: number;
}

export interface MissionControlForkedRoom {
  roomId: string;
  name: string;
  icon: string;
  sourceRoomId: string;
  sourceRoomName: string;
  sourceMessageId: string;
  copiedMessageCount: number;
  forkedAt: string;
  label: string;
  preferredModel: string;
}

export interface MissionControlBrowserHandoff {
  tabId: string;
  roomId?: string;
  roomName?: string;
  reason: "login" | "captcha" | "2fa" | "payment" | "draft" | "manual" | "custom";
  message: string;
  createdAt: number;
  waiting: boolean;
  ageMs: number;
}

export interface MissionControlBrowserApproval {
  id: string;
  tabId?: string;
  roomId?: string;
  roomName?: string;
  action: string;
  tier: "read" | "interact" | "script";
  url?: string;
  summary: string;
  createdAt: number;
  expiresAt: number;
  ageMs: number;
}

export interface MissionControlCliAccountAlert {
  provider: string;
  accountId: string;
  label: string;
  healthStatus: string;
  cooldownRemainingSec: number;
  hourlyRequests: number;
  softHourlyLimit: number;
  overSoftHourlyLimit: boolean;
  lastErrorMessage?: string | null;
}

export interface MissionControlSnapshot {
  timestamp: string;
  uptimeMs: number;
  pid: number;
  activeMode: string;
  activeModel: string;
  trafficLight: TrafficLightSnapshot;
  summary: {
    runningCount: number;
    waitingApprovalCount: number;
    pendingApprovalCount: number;
    browserHandoffCount?: number;
    browserApprovalCount?: number;
    cliAccountAlertCount?: number;
    decisionInboxCount?: number;
    goalActiveCount: number;
    goalPausedCount: number;
    scheduleActiveCount: number;
    scheduleErrorCount: number;
    scheduleDueSoonCount: number;
    forkedCount: number;
    totalRooms: number;
  };
  activeRuns: MissionControlActiveRun[];
  pendingApprovals: MissionControlPendingApproval[];
  browserHandoffs?: MissionControlBrowserHandoff[];
  browserApprovals?: MissionControlBrowserApproval[];
  browserCoDrivingMode?: "semi-auto" | "full-auto";
  cliAccountAlerts?: MissionControlCliAccountAlert[];
  goalRooms: MissionControlGoalRoom[];
  scheduleCounts: {
    total: number;
    active: number;
    paused: number;
    completed: number;
    error: number;
    dueSoon: number;
  };
  scheduledTasks: MissionControlScheduledTaskItem[];
  forkedRooms: MissionControlForkedRoom[];
  recentAudit: AuthAuditEntry[];
}

export interface LocalPluginManifestV1 {
  manifestVersion: 1;
  id: string;
  name: string;
  version: string;
  description?: string;
  author?: string;
  homepage?: string;
  permissions?: string[];
  capabilities?: {
    mcpServers?: Array<{ id: string; command: string; args?: string[]; description?: string }>;
    skills?: Array<{ id: string; name: string; entry: string; description?: string }>;
    hooks?: Array<{ id: string; phase: HookPhase; command: string; args?: string[]; timeoutMs?: number }>;
    templates?: Array<{ id: string; name: string; kind?: "direct" | "group"; description?: string; sopGoal?: string }>;
  };
}

export interface InstalledLocalPlugin {
  id: string;
  enabled: boolean;
  source: "directory" | "manifest";
  sourcePath?: string;
  dirPath: string;
  installedAt: string;
  updatedAt: string;
  requiresReview?: boolean;
  manifest: LocalPluginManifestV1;
  warnings?: string[];
}

export interface LocalPluginsListResponse {
  manifestVersion: number;
  pluginsDir: string;
  plugins: InstalledLocalPlugin[];
  summary: {
    total: number;
    enabled: number;
    activeMcpServers: number;
    activeSkills: number;
    activeHooks: number;
    activeTemplates: number;
  };
}

export interface LocalPluginValidationResult {
  ok: boolean;
  manifest?: LocalPluginManifestV1;
  errors?: string[];
  warnings?: string[];
  requiresReview?: boolean;
  error?: string;
}

export type ScopedApiScope =
  | "rooms:read"
  | "messages:read"
  | "messages:write"
  | "schedules:read"
  | "schedules:write"
  | "templates:read"
  | "templates:write"
  | "mission:read"
  | "audit:read"
  | "plugins:read";

export interface PublicScopedApiKey {
  id: string;
  name: string;
  description?: string;
  prefix: string;
  scopes: ScopedApiScope[];
  roomIds?: string[];
  enabled: boolean;
  rateLimitPerMin: number;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  requestCount: number;
}

export type WorkflowNodeKind =
  | "trigger"
  | "persona_step"
  | "decision"
  | "approval"
  | "tool_action"
  | "output"
  | "parallel_fork"
  | "merge_join"
  | "loop_iterator"
  | "delay_timer"
  | "browser_action"
  | "mcp_tool"
  | "http_request"
  | "code_script"
  | "sub_workflow"
  | "sticky_note";

export type WorkflowEdgeBranch = "default" | "true" | "false" | "fallback";
export type WorkflowNodeErrorPolicy = "stop" | "continue" | "fallback";

export interface WorkflowNode {
  id: string;
  kind: WorkflowNodeKind;
  title: string;
  subtitle?: string;
  x: number;
  y: number;
  personaName?: string;
  personaAvatar?: string;
  accentColor?: string;
  model?: string;
  prompt?: string;
  condition?: string;
  sopUnitRef?: string;
  toolHint?: string;
  budgetUsd?: number;
  estimatedInputTokens?: number;
  estimatedOutputTokens?: number;
  disabled?: boolean;
  timeoutSec?: number;
  retryCount?: number;
  onError?: WorkflowNodeErrorPolicy;
  inputMapping?: string;
  outputKey?: string;
  accountId?: string;
  httpMethod?: "GET" | "POST" | "PUT" | "DELETE" | "PATCH";
  httpUrl?: string;
  scriptLang?: "js" | "ts" | "python" | "powershell";
  delaySec?: number;
  loopExpr?: string;
  subWorkflowId?: string;
  browserAction?: "navigate" | "extract_markdown" | "click" | "screenshot" | "eval";
  mcpServer?: string;
  width?: number;
  height?: number;
  notes?: string;
}

export interface WorkflowEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
  branch?: WorkflowEdgeBranch;
}

export interface WorkflowPlaybook {
  id: string;
  builtin: boolean;
  name: string;
  nameEn: string;
  description: string;
  descriptionEn: string;
  category: WorkflowTemplateCategory;
  icon: string;
  tags: string[];
  sopName?: string;
  sopGoal: string;
  sourceTemplateId?: string;
  linkedRoomIds: string[];
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateWorkflowPayload {
  name: string;
  nameEn?: string;
  description?: string;
  descriptionEn?: string;
  category?: WorkflowTemplateCategory;
  icon?: string;
  tags?: string[];
  sopName?: string;
  sopGoal?: string;
  sourceTemplateId?: string;
  linkedRoomIds?: string[];
  nodes?: WorkflowNode[];
  edges?: WorkflowEdge[];
}

export interface WorkflowsListResponse {
  workflows: WorkflowPlaybook[];
  summary: {
    total: number;
    builtin: number;
    custom: number;
  };
}

export interface WorkflowValidationIssue {
  level: "error" | "warning";
  code: string;
  nodeId?: string;
  edgeId?: string;
  message: string;
  messageEn: string;
}

export interface WorkflowValidationResult {
  ok: boolean;
  nodeCount: number;
  edgeCount: number;
  hasCycle: boolean;
  topologicalOrder: string[];
  orphanNodeIds: string[];
  estimatedCostUsd: number;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  issues: WorkflowValidationIssue[];
}

export interface WorkflowNodeReplayStats {
  nodeId: string;
  hits: number;
  okCount: number;
  slowCount: number;
  errorCount: number;
  successRate: number;
  totalUsd: number;
  avgUsd: number;
  avgDurationMs: number;
  totalTokens: number;
  toolCalls: number;
  toolErrors: number;
  lastStatus: "ok" | "slow" | "error" | null;
}

export interface WorkflowEdgeFlowStats {
  edgeId: string;
  source: string;
  target: string;
  count: number;
}

export interface WorkflowReplayStep {
  stepIndex: number;
  traceId: string;
  timestamp: string;
  roomId: string;
  roomName: string;
  personaName: string;
  engineMode: string;
  model: string;
  status: "ok" | "slow" | "error";
  mappedNodeId: string | null;
  prevNodeId: string | null;
  matchReason: "persona" | "sop_unit" | "approval" | "tool" | "fallback";
  durationMs: number;
  ttftMs: number | null;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number;
  costCny: number;
  toolCalls: number;
  toolErrors: number;
  userPreview: string;
  bottleneckHint: string;
  error?: string;
  sopMatched?: string;
  toolEvents: Array<{ name: string; status: string; durationMs: number }>;
}

export interface WorkflowReplayReport {
  workflowId: string;
  workflowName: string;
  scope: "linked" | "room" | "all";
  roomId: string | null;
  days: number;
  usdToCnyRate: number;
  generatedAt: string;
  summary: {
    totalRuns: number;
    okCount: number;
    slowCount: number;
    errorCount: number;
    successRate: number;
    slowRate: number;
    errorRate: number;
    totalTokens: number;
    freshInputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    outputTokens: number;
    cacheHitRate: number;
    totalUsd: number;
    totalCny: number;
    avgUsdPerRun: number;
    avgDurationMs: number;
    avgTtftMs: number | null;
    totalToolCalls: number;
    toolErrorCount: number;
    toolErrorRate: number;
    estimatedStaticUsd: number;
  };
  nodeStats: WorkflowNodeReplayStats[];
  edgeFlow: WorkflowEdgeFlowStats[];
  timeline: WorkflowReplayStep[];
  roomCandidates: Array<{
    roomId: string;
    name: string;
    runs: number;
    errorCount: number;
    lastTimestamp: string;
    linked: boolean;
  }>;
}

export interface BrowserExtensionRecord {
  id: string;
  name: string;
  version: string;
  description?: string;
  platform: "chrome" | "edge" | "github" | "local";
  storeId?: string;
  homepageUrl?: string;
  unpackedPath: string;
  installedAt: number;
}

export interface BrowserExtensionSearchResult {
  id: string;
  name: string;
  description?: string;
  platform: "chrome" | "edge" | "github";
  storeUrl?: string;
  version?: string;
  publisher?: string;
  iconText?: string;
}

export async function searchBrowserExtensions(
  platform: "chrome" | "edge" | "github" | "all",
  q: string,
): Promise<BrowserExtensionSearchResult[]> {
  const qs = new URLSearchParams({ platform, q });
  const data = await jsonFetch<
    BrowserExtensionSearchResult[] | { ok?: boolean; results?: BrowserExtensionSearchResult[] }
  >(`/api/browser/extensions/search?${qs.toString()}`);
  if (Array.isArray(data)) return data;
  return Array.isArray(data?.results) ? data.results : [];
}

export async function listServerBrowserExtensions(): Promise<BrowserExtensionRecord[]> {
  const data = await jsonFetch<
    BrowserExtensionRecord[] | { ok?: boolean; extensions?: BrowserExtensionRecord[] }
  >("/api/browser/extensions/installed");
  if (Array.isArray(data)) return data;
  return Array.isArray(data?.extensions) ? data.extensions : [];
}

export async function installBrowserExtension(payload: {
  platform: "chrome" | "edge" | "github" | "local";
  queryOrUrl?: string;
  unpackedDirPath?: string;
  fileName?: string;
  archiveBase64?: string;
}): Promise<{ ok: boolean; extension: BrowserExtensionRecord; error?: string }> {
  return jsonFetch<{ ok: boolean; extension: BrowserExtensionRecord; error?: string }>(
    "/api/browser/extensions/install",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

export async function removeServerBrowserExtension(
  id: string,
): Promise<{ ok: boolean; id?: string; error?: string }> {
  return jsonFetch<{ ok: boolean; id?: string; error?: string }>(
    `/api/browser/extensions/${encodeURIComponent(id)}`,
    { method: "DELETE" },
  );
}
