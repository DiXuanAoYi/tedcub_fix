import type {
  ApiProtocol,
  ClientCompatibilityProfile,
  ModelMetadataEntry,
} from "./api-protocols.js";
import type { ReasoningEffort } from "./reasoning-effort.js";

export type {
  ApiProtocol,
  ClientCompatibilityProfile,
  ModelMetadataEntry,
} from "./api-protocols.js";
export type { ReasoningEffort } from "./reasoning-effort.js";

export type ExternalCliPluginId =
  | "gemini-cli"
  | "deepseek-harness"
  | "claude-cli"
  | "codebuddy-cli"
  | "codex-cli"
  | "opencode-cli";

export const EXTERNAL_CLI_PLUGIN_IDS: readonly ExternalCliPluginId[] = [
  "gemini-cli",
  "claude-cli",
  "codebuddy-cli",
  "codex-cli",
  "opencode-cli",
  "deepseek-harness",
] as const;

export type ProviderPluginId =
  | ExternalCliPluginId
  | "ninerouter"
  | "zengate"
  | "ollama"
  | "openai-compatible"
  | "demo";

export function isExternalCliMode(mode: string | undefined | null): mode is ExternalCliPluginId {
  return (
    mode === "gemini-cli" ||
    mode === "deepseek-harness" ||
    mode === "claude-cli" ||
    mode === "codebuddy-cli" ||
    mode === "codex-cli" ||
    mode === "opencode-cli"
  );
}

/**
 * Architectural boundary between two fundamentally different provider classes:
 * - "model-api": Pure LLM API feeding Tedcub's own Pi-derived Harness (tools/MCP/Skills owned 100% by Tedcub).
 * - "external-agent": External CLI/IDE agent runtime (Antigravity `agy` ACP, DeepSeek Harness `dsh` ACP,
 *   Claude Code `claude`, OpenAI `codex`, OpenCode `opencode`) bridged into Tedcub's segmented memory
 *   and authorization layer.
 */
export type ProviderPluginKind = "model-api" | "external-agent";

export type ProviderUsageSemantics = "per-step" | "turn-cumulative";

export interface ProviderPluginCapabilities {
  streamingThought: boolean;
  permissionBridge: boolean;
  ownsHarnessTools: boolean;
  supportsCustomBaseUrl: boolean;
  supportsApiKey: boolean;
  /**
   * Declares whether the provider's reported usage tokens represent a single LLM step's live
   * context window ("per-step", e.g. direct Model APIs) or a cumulative multi-tool sum across
   * an entire agent turn ("turn-cumulative", e.g. external black-box CLIs).
   */
  usageSemantics: ProviderUsageSemantics;
}

export interface ProviderPluginDescriptor {
  id: ProviderPluginId;
  name: string;
  nameZh?: string;
  shortName: string;
  shortNameZh?: string;
  kind: ProviderPluginKind;
  description: string;
  descriptionZh?: string;
  defaultModel: string;
  presetModels?: string[];
  capabilities: ProviderPluginCapabilities;
  requiresBinary?: string;
  installCommand?: string;
  loginCommand?: string;
  setupHint?: string;
  setupHintZh?: string;
}

/**
 * Persisted configuration slot for one independently toggleable provider module.
 * Kept minimal so Tedcub stays a thin dispatcher without building a heavy multi-account gateway.
 */
export interface ProviderModuleConfig {
  enabled: boolean;
  defaultModel?: string;
  baseUrl?: string;
  apiKey?: string;
  /** Optional custom model IDs (e.g. for openai-compatible endpoints). */
  models?: string[];
  /** Wire protocol used by the standalone Model API slot (defaults to openai-completions). */
  apiProtocol?: ApiProtocol;
  /** Optional API version override (e.g. Anthropic `anthropic-version`). */
  apiVersion?: string;
  /** Request-header compatibility preset; only changes User-Agent. Never grants CLI entitlements. */
  clientCompatibility?: ClientCompatibilityProfile;
  /** Extra request headers (validated; never echoed back in public state). */
  headers?: Record<string, string>;
  /** Per-model capability overrides, keyed by model id. */
  modelMetadata?: Record<string, ModelMetadataEntry>;
  /** Default reasoning / thinking effort tier for this provider module. */
  reasoningEffort?: ReasoningEffort;
  /** Native Fast Mode toggle (only applicable to supported CLIs: codex-cli, claude-cli). */
  fastMode?: boolean;
}

export interface StandaloneApiProviderConfig {
  id: string;
  name: string;
  enabled: boolean;
  isBackup?: boolean;
  apiProtocol: ApiProtocol;
  apiVersion?: string;
  baseUrl: string;
  apiKey?: string;
  defaultModel?: string;
  models?: string[];
  pinnedModels?: string[];
  clientCompatibility?: ClientCompatibilityProfile;
  headers?: Record<string, string>;
  modelMetadata?: Record<string, ModelMetadataEntry>;
}

export interface StandaloneApiProviderPublicState
  extends Omit<StandaloneApiProviderConfig, "apiKey" | "headers"> {
  hasApiKey: boolean;
  headerNames: string[];
  isActive: boolean;
}

export type ProviderLifecycleKind = "resident-service" | "on-demand-cli" | "remote-api";

/**
 * Read-only runtime projection exposed to the UI and API clients for each provider module.
 */
export interface ProviderModulePublicState {
  id: ProviderPluginId;
  enabled: boolean;
  available: boolean;
  running?: boolean;
  isFallback?: boolean;
  /** Background process behavior of this module. */
  lifecycle?: ProviderLifecycleKind;
  /** True when this resident service process was spawned & managed by Tedcub. */
  managedByTedcub?: boolean;
  /** True when disabling this module is rigidly prevented to guarantee >=1 usable AI in Tedcub. */
  lockedAsLastActive?: boolean;
  defaultModel: string;
  baseUrl?: string;
  hasApiKey?: boolean;
  models: string[];
  /** Effective wire protocol of this module. */
  apiProtocol: ApiProtocol;
  apiVersion?: string;
  clientCompatibility?: ClientCompatibilityProfile;
  /** Names (never values) of configured extra request headers. */
  headerNames?: string[];
  modelMetadata?: Record<string, ModelMetadataEntry>;
  /** Default reasoning / thinking effort tier configured for this provider module. */
  reasoningEffort?: ReasoningEffort;
  /** Native Fast Mode toggle configured for this provider module. */
  fastMode?: boolean;
  statusHint?: string;
  statusHintZh?: string;
  installCommand?: string;
  loginCommand?: string;
  setupHint?: string;
  setupHintZh?: string;
  /** Summary of configured multi-account state for external CLIs (no credentials). */
  cliAccountsSummary?: {
    total: number;
    enabled: number;
    activeAccountId: string;
    activeAccountLabel: string;
    routingPolicy: CliRoutingPolicy;
  };
}

export type CliRoutingPolicy = "sticky" | "auto-failover";

export type CliAccountHealthStatus =
  | "ready"
  | "cooling"
  | "auth_expired"
  | "blocked";

export interface AgyQuotaBucket {
  id: string;
  name: string;
  window: string;
  remainingFraction: number;
  resetTime?: string;
  description?: string;
}

export interface AgyQuotaGroup {
  name: string;
  description?: string;
  buckets: AgyQuotaBucket[];
}

export interface AgyAccountLiveUsage {
  email?: string;
  signedIn: boolean;
  checkedAt: string;
  groups: AgyQuotaGroup[];
  cached?: boolean;
  error?: string;
}

export type CliAccountIsolationMode = "dir" | "os-user" | "container";
export type CliContainerRuntime = "docker" | "podman" | "wsl";

export interface CliAccountSandboxConfig {
  /** Dedicated OS username for `os-user` (Unix `sudo -n -u`) or optional WSL distro username. */
  osUser?: string;
  /** Container/VM runtime (`docker`, `podman`, or `wsl` on Windows). */
  containerRuntime?: CliContainerRuntime;
  /** Container image for Docker/Podman runs (must include the target CLI binary). */
  containerImage?: string;
  /** WSL distro name on Windows (`wsl -d <distro>`, empty uses default distro). */
  wslDistro?: string;
  /** Optional Docker/Podman network mode (`bridge`, `none`, or custom proxy network). */
  networkMode?: string;
}

export interface CliAccountSandboxCheckResult {
  ok: boolean;
  ready: boolean;
  mode: CliAccountIsolationMode;
  platformSupported: boolean;
  summary: string;
  setupHint?: string;
}

export interface CliAccountConfig {
  id: string;
  provider: ExternalCliPluginId;
  label: string;
  enabled: boolean;
  isDefaultHost?: boolean;
  /** Optional sticky per-account egress proxy (`http://`, `https://`, `socks5://`, `socks4://`) for isolated accounts only. */
  proxyUrl?: string;
  /** Execution boundary beyond config-dir isolation: `dir` (default), `os-user`, or `container` (Docker/Podman/WSL2). */
  isolationMode?: CliAccountIsolationMode;
  sandboxConfig?: CliAccountSandboxConfig;
  priority: number;
  createdAt: string;
}

export interface CliProviderAccountSettings {
  activeAccountId: string;
  primaryAccountId?: string;
  rebalanceToPrimary?: boolean;
  routingPolicy: CliRoutingPolicy;
  maxConcurrentPerAccount: number;
  minSwitchIntervalSec: number;
  minRequestGapMs: number;
  /** Human-grade failover handoff median delay in seconds (0 = disabled, default 20) to break anti-correlated handoff waveforms. */
  failoverHandoffGapSec?: number;
  /** Optional soft hourly request cap per account (0 = unlimited). Accounts below cap are preferred on failover. */
  softHourlyLimitPerAccount?: number;
  accounts: CliAccountConfig[];
}

export interface CliAccountPublicState extends Omit<CliAccountConfig, "proxyUrl"> {
  isActive: boolean;
  isPrimary?: boolean;
  profileDir: string;
  authConfigured: boolean | null;
  authSummary?: string;
  /** True when an explicit per-account egress proxy is bound (host-default never accepts one). */
  proxyConfigured?: boolean;
  /** Masked proxy display (`http://***@host:port`) — never contains username or password. */
  proxyDisplay?: string;
  /** Latest in-memory manual `agy` live check result (gemini-cli host-default only, never persisted to disk). */
  liveUsage?: AgyAccountLiveUsage;
  healthStatus: CliAccountHealthStatus;
  activeRequests: number;
  cooldownUntil: string | null;
  cooldownRemainingSec: number;
  cooldownTotalSec?: number;
  cooldownProgressPct?: number;
  consecutiveFailures: number;
  totalRequests?: number;
  totalRateLimits?: number;
  totalAuthFailures?: number;
  /** Rolling 1-hour request count for soft rhythm awareness. */
  hourlyRequests?: number;
  /** True when rolling 1-hour requests reached or exceeded softHourlyLimitPerAccount. */
  overSoftHourlyLimit?: boolean;
  boundRooms?: Array<{ id: string; title: string }>;
  lastUsedAt: string | null;
  lastErrorMessage: string | null;
  loginCommand: string;
}

export interface CliProviderAccountsPublicState {
  provider: ExternalCliPluginId;
  activeAccountId: string;
  primaryAccountId?: string;
  rebalanceToPrimary?: boolean;
  routingPolicy: CliRoutingPolicy;
  maxConcurrentPerAccount: number;
  minSwitchIntervalSec: number;
  minRequestGapMs: number;
  failoverHandoffGapSec?: number;
  softHourlyLimitPerAccount?: number;
  lastAutoSwitchAt: string | null;
  accounts: CliAccountPublicState[];
}
