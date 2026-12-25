import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { CliAccountsManagerPanel } from "./CliAccountsManagerPanel";
const EXTERNAL_CLI_IDS = new Set<string>(["gemini-cli", "claude-cli", "codebuddy-cli", "codex-cli", "opencode-cli", "deepseek-harness"]);
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FolderOpen,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Terminal,
  Wrench,
  X,
} from "lucide-react";
import {
  api,
  type HealthInfo,
  type LlmProviderMode,
  type ProviderModulePublicState,
} from "../api";
import { useAppPreferences } from "../preferences";
import { shellBridge } from "../shell-bridge";
import { AutoBootstrapPanel } from "./AutoBootstrapPanel";
import {
  extractLlmSettingsFormSnapshot,
  shouldSeedLlmSettingsForm,
} from "./llmSettingsFormSync";
import {
  applyCustomFormPatch,
  buildContextSavePayload,
  buildCustomApiSavePayload,
  buildModelDiscoveryPayload,
  contextTokenStateFromHealth,
  createInitialLlmSettingsFormState,
  createLlmSettingsFormState,
  discoveryConnectionSignature,
  extractSavedCustomApiState,
  parseModelIds,
  rebaseCustomApiFormAfterSave,
  resolveContextEffectiveLimit,
  withMetadataDraft,
  type ContextSaveResult,
  type LlmFormFieldErrors,
  type LlmHealthMutationPatch,
  type LlmSettingsFormState,
  type LlmSettingsSavePayload,
  type ModelDiscoveryUiState,
  type ModelMetadataDraft,
} from "./llm-settings-form";
import { OpenAiApiSettingsFields } from "./openai-api-settings-fields";
import { StandaloneApiManagerPanel } from "./StandaloneApiManagerPanel";

const MODULE_GROUPS: Array<{
  key: string;
  titleZh: string;
  titleEn: string;
  ids: LlmProviderMode[];
}> = [
  {
    key: "fallback",
    titleZh: "免费保底模型",
    titleEn: "Free Fallback Models",
    ids: ["ninerouter", "zengate"],
  },
  {
    key: "cli",
    titleZh: "本机外接 CLI",
    titleEn: "Local External CLIs",
    ids: ["gemini-cli", "claude-cli", "codebuddy-cli", "codex-cli", "opencode-cli", "deepseek-harness"],
  },
  {
    key: "custom",
    titleZh: "独立模型 API",
    titleEn: "Custom Model API",
    ids: ["openai-compatible"],
  },
  {
    key: "offline",
    titleZh: "离线本地模型",
    titleEn: "Offline Local Models",
    ids: ["ollama"],
  },
];

function formatPullBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function getCurrentApiBase(): string {
  if (typeof window !== "undefined" && /^https?:\/\//i.test(window.location.origin)) {
    return window.location.origin.replace(/\/$/, "");
  }
  return "http://127.0.0.1:3789";
}

function buildModuleAiSetupPrompt(params: {
  id: LlmProviderMode;
  title: string;
  installCommand?: string;
  loginCommand?: string;
  isZh: boolean;
}): string {
  const { id, title, installCommand, loginCommand, isZh } = params;
  const apiBase = getCurrentApiBase();
  const moduleEndpoint = `${apiBase}/api/config/llm/modules/${encodeURIComponent(id)}`;
  const healthUrl = `${apiBase}/api/health`;

  if (id === "openai-compatible") {
    return isZh
      ? [
          `请帮我给本机 Tedcub 开启「独立模型 API」模块：`,
          `1. 询问或读取环境变量中的 Base URL、API Key 与模型名（多个模型用逗号分隔）。`,
          `2. 调用本地接口持久化配置并开启模块：`,
          "```bash",
          `curl -s -X PATCH ${moduleEndpoint} -H "Content-Type: application/json" \\`,
          `  -d '{"enabled":true,"baseUrl":"<BaseURL>","apiKey":"<API_KEY>","models":["<模型名>"]}'`,
          "```",
          `3. 确认返回 \`"applied":true\` 且 \`curl -s ${healthUrl}\` 正常，完成后通知我。`,
        ].join("\n")
      : [
          `Please configure and enable the Custom OpenAI-Compatible API module in local Tedcub:`,
          `1. Ask me for (or detect from env) Base URL, API Key, and model ID(s).`,
          `2. Persist and enable the module via:`,
          "```bash",
          `curl -s -X PATCH ${moduleEndpoint} -H "Content-Type: application/json" \\`,
          `  -d '{"enabled":true,"baseUrl":"<BASE_URL>","apiKey":"<API_KEY>","models":["<MODEL_ID>"]}'`,
          "```",
          `3. Confirm \`"applied":true\` and \`curl -s ${healthUrl}\` succeeds.`,
        ].join("\n");
  }

  const stepsZh: string[] = [`请帮我在本机安装并打通 Tedcub 的「${title}」模块（\`${id}\`）：`];
  const stepsEn: string[] = [`Please install and enable the "${title}" (\`${id}\`) module in my local Tedcub:`];
  let stepNo = 1;
  if (installCommand) {
    stepsZh.push(`${stepNo}. 若未安装运行环境，请协助执行：\`${installCommand}\``);
    stepsEn.push(`${stepNo}. If not installed yet, run: \`${installCommand}\``);
    stepNo += 1;
  }
  if (loginCommand) {
    stepsZh.push(`${stepNo}. 完成登录或启动本机服务：\`${loginCommand}\``);
    stepsEn.push(`${stepNo}. Sign in or start the local service: \`${loginCommand}\``);
    stepNo += 1;
  }
  if (id === "ollama") {
    stepsZh.push(
      `${stepNo}. 如本机尚无模型，可顺手拉取一个常用模型（如 \`ollama pull qwen3:8b\`），然后开启原生 Ollama 模块：`,
    );
    stepsEn.push(
      `${stepNo}. If no models exist in \`ollama list\`, pull one (e.g. \`ollama pull qwen3:8b\`), then enable the native Ollama module:`,
    );
  } else {
    stepsZh.push(`${stepNo}. 调用 Tedcub 模块接口开启该通道：`);
    stepsEn.push(`${stepNo}. Enable this provider module in Tedcub:`);
  }
  const curlBlock = [
    "```bash",
    `curl -s -X PATCH ${moduleEndpoint} -H "Content-Type: application/json" -d '{"enabled":true}'`,
    "```",
  ].join("\n");
  stepsZh.push(curlBlock);
  stepsEn.push(curlBlock);
  stepNo += 1;
  stepsZh.push(
    `${stepNo}. 确认返回 \`"applied":true\` 且 \`curl -s ${healthUrl}\` 中该模块已就绪，完成后告诉我即可。`,
  );
  stepsEn.push(
    `${stepNo}. Confirm \`"applied":true\` and verify readiness via \`curl -s ${healthUrl}\`.`,
  );
  return (isZh ? stepsZh : stepsEn).join("\n");
}

function buildCustomExternalIntegrationPrompt(params: {
  targetTool: string;
  isZh: boolean;
}): string {
  const { targetTool, isZh } = params;
  const apiBase = getCurrentApiBase();
  const targetLabel =
    targetTool.trim() ||
    (isZh
      ? "<请填写你要接入的软件 / CLI / API 名称，例如 WorkBuddy、Cursor CLI>"
      : "<Enter the app / CLI / API name to connect, e.g. WorkBuddy, Cursor CLI>");

  if (isZh) {
    return [
      `我想在 Tedcub 里自行接入一个外部 AI 软件 / CLI / 模型通道：`,
      `目标软件：${targetLabel}`,
      ``,
      `（如果上面还是占位符，请先问我想接入哪款软件，再开始排查。）`,
      `请按下面步骤帮我评估并接通：`,
      `1. 先摸底该软件在本机的形态：它是否提供兼容 OpenAI 的本地/远端 HTTP 接口，还是自带无头 CLI（如 \`-p\` / \`stream-json\` / \`--acp\`）或 MCP 服务？`,
      `2. 检查它的合法授权方式（只使用官方 CLI \`/login\` 或 API Key，不读取或绕过桌面端加密凭证），把可行方案与前提条件列给我确认后再动手。`,
      `3. 选择最轻量的方式帮我接通：`,
      `   - 若有 OpenAI 兼容端点：直接调用本机 \`PATCH ${apiBase}/api/config/llm/modules/openai-compatible\` 配置 \`baseUrl\`、\`apiKey\` 和 \`models\` 并验证 \`${apiBase}/api/health\`；`,
      `   - 若需在源码中新增 CLI 模块：对照 \`packages/provider-plugins/src/types.ts\`、\`registry.ts\` 与 \`packages/harness-pi/src/external-cli.ts\` 完成注册、探活、流式解析和界面同步，跑通 \`npm run typecheck\` 与 \`npm run test:clis\`；`,
      `   - 若它偏向工具能力而非模型通道，则按 MCP 服务方式接入。`,
    ].join("\n");
  }

  return [
    `I want to connect an external AI app, CLI, or model provider into Tedcub:`,
    `Target tool: ${targetLabel}`,
    ``,
    `(If the placeholder above is still blank, ask me which software/CLI I want to connect first.)`,
    `Please inspect and integrate it step by step:`,
    `1. Probe how this tool runs locally: does it expose an OpenAI-compatible HTTP endpoint, a headless CLI (\`-p\` / \`stream-json\` / \`--acp\`), or an MCP server?`,
    `2. Verify its official auth method (CLI \`/login\` or API key only — never read or bypass encrypted desktop credentials), and share the options & prerequisites for confirmation before editing.`,
    `3. Wire it up in the cleanest minimal way:`,
    `   - If OpenAI-compatible: configure and enable via \`PATCH ${apiBase}/api/config/llm/modules/openai-compatible\` (\`baseUrl\`, \`apiKey\`, \`models\`) and verify \`${apiBase}/api/health\`;`,
    `   - If adding a new CLI module in source: update \`packages/provider-plugins/src/{types,registry}.ts\`, \`packages/harness-pi/src/external-cli.ts\`, and \`packages/web-chat\`, then verify with \`npm run typecheck\` and \`npm run test:clis\`;`,
    `   - If it is a tool provider rather than a model runner, register it as an MCP server instead.`,
  ].join("\n");
}

/**
 * Tracks concurrent async operations by key (e.g. `module:openai-compatible`, `discover:custom`,
 * `context:save`) so an older operation finishing can never clear another module's busy state.
 */
function useOperationSet() {
  const activeRef = useRef<Set<string>>(new Set());
  const [active, setActive] = useState<readonly string[]>([]);
  const begin = useCallback((key: string) => {
    if (activeRef.current.has(key)) return;
    activeRef.current.add(key);
    setActive(Array.from(activeRef.current));
  }, []);
  const end = useCallback((key: string) => {
    if (!activeRef.current.delete(key)) return;
    setActive(Array.from(activeRef.current));
  }, []);
  const has = useCallback((key: string) => active.includes(key), [active]);
  /** Synchronous (ref-backed) duplicate-start guard for event handlers. */
  const busy = useCallback((key: string) => activeRef.current.has(key), []);
  const any = useCallback(
    (prefix: string) => active.some((key) => key.startsWith(prefix)),
    [active],
  );
  return { active, begin, end, has, busy, any };
}

/**
 * Serializes module-mutating operations from this dialog (PATCH module / default switch / fallback
 * pin / channel evaluate) so their full `modules` snapshots can never race each other. Individual
 * single-module PATCH responses are additionally merged only for the affected module ids.
 */
const MODULE_MUTATION_LOCK = "modules:mutate";

interface ModuleMutationResponse {
  llm: HealthInfo["llm"];
  modules?: ProviderModulePublicState[];
  providers?: HealthInfo["providers"];
  tokenOptimization?: HealthInfo["tokenOptimization"];
  kernelConfig?: HealthInfo["kernelConfig"];
}

/** Builds the health patch consumed by the host from a module-mutation response. */
function buildModuleHealthPatch(
  res: ModuleMutationResponse,
  moduleIds: string[],
): LlmHealthMutationPatch {
  return {
    llm: res.llm,
    ...(res.modules ? { modules: res.modules, moduleIds } : {}),
    ...(res.providers ? { providers: res.providers } : {}),
    ...(res.tokenOptimization ? { tokenOptimization: res.tokenOptimization } : {}),
    ...(res.kernelConfig ? { kernelConfig: res.kernelConfig } : {}),
  };
}

export function LlmSettingsDialog({
  open,
  onOpenChange,
  health,
  onSave,
  onRefreshHealth,
  embedded = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  health: HealthInfo | null;
  /** Persists context settings only (must NOT call POST /api/config/llm). */
  onSave: (payload: LlmSettingsSavePayload) => Promise<ContextSaveResult | void>;
  /**
   * Refreshes health. When called with a mutation response patch (`llm` / `modules` / `providers`)
   * the host applies it directly (and invalidates older in-flight health polls).
   */
  onRefreshHealth?: (patch?: LlmHealthMutationPatch) => Promise<void> | void;
  embedded?: boolean;
}) {
  const { language } = useAppPreferences();
  const isZh = language === "zh-CN";

  const [showAutoBootstrap, setShowAutoBootstrap] = useState(false);
  const [showAdvancedContext, setShowAdvancedContext] = useState(false);
  const [showCustomBridgePrompt, setShowCustomBridgePrompt] = useState(false);
  const [customBridgeTarget, setCustomBridgeTarget] = useState("");

  // Module interactive state
  const ops = useOperationSet();
  const [expandedModuleId, setExpandedModuleId] = useState<LlmProviderMode | null>(null);
  const [copiedCmdKey, setCopiedCmdKey] = useState<string | null>(null);
  const [moduleNotice, setModuleNotice] = useState<{
    id: LlmProviderMode;
    kind: "warn" | "ok";
    text: string;
  } | null>(null);
  const [ollamaPullState, setOllamaPullState] = useState<{
    model: string;
    status: string;
    percent: number;
    completedBytes?: number;
    totalBytes?: number;
    error?: string;
  } | null>(null);
  const [ollamaCustomModel, setOllamaCustomModel] = useState("");
  const ollamaPullAbortRef = useRef<AbortController | null>(null);
  // Model discovery request generation + abort handle: late responses are always ignored.
  const discoverySeqRef = useRef(0);
  const discoveryAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      ollamaPullAbortRef.current?.abort();
      discoverySeqRef.current += 1;
      discoveryAbortRef.current?.abort();
    };
  }, []);

  // Custom OpenAI-compatible inline editor state (draft survives background health refreshes)
  const [customForm, setCustomForm] = useState<LlmSettingsFormState>(() =>
    createInitialLlmSettingsFormState(),
  );
  const [customErrors, setCustomErrors] = useState<LlmFormFieldErrors>({});
  const [discovery, setDiscovery] = useState<ModelDiscoveryUiState>({
    status: "idle",
    models: [],
  });

  // Context & workspace settings state
  const [softTokenLimit, setSoftTokenLimit] = useState(60000);
  const [customSoftLimitInput, setCustomSoftLimitInput] = useState("");
  const [autoRolloverBaton, setAutoRolloverBaton] = useState(true);
  const [carryoverTurns, setCarryoverTurns] = useState(2);
  const [sopHubDir, setSopHubDir] = useState("");
  const [workspaceRootDir, setWorkspaceRootDir] = useState("");
  const [dirPickNotice, setDirPickNotice] = useState<string | null>(null);
  const [contextError, setContextError] = useState<string | null>(null);
  const [contextEffectiveLimit, setContextEffectiveLimit] = useState<number | null>(null);
  const [contextSavedFlash, setContextSavedFlash] = useState(false);
  const [lastEvaluatedAt, setLastEvaluatedAt] = useState<string | null>(null);
  const seededForOpenRef = useRef(false);
  const savingContext = ops.has("context:save");
  const evaluatingChannels = ops.has("channels:evaluate");
  const modulesLocked = ops.has(MODULE_MUTATION_LOCK);

  const handleEvaluateChannels = async () => {
    const key = "channels:evaluate";
    if (ops.busy(key) || ops.busy(MODULE_MUTATION_LOCK)) return;
    ops.begin(MODULE_MUTATION_LOCK);
    ops.begin(key);
    try {
      const res = await api.evaluateLlmChannels();
      setLastEvaluatedAt(res.evaluatedAt);
      // Use the mutation response directly instead of a full refreshAll (rooms/traces etc.).
      await onRefreshHealth?.({ llm: res.llm, modules: res.modules });
    } catch (err) {
      setModuleNotice({
        id: "ninerouter",
        kind: "warn",
        text: (err as Error)?.message || (isZh ? "通道体检失败" : "Channel check failed"),
      });
    } finally {
      ops.end(key);
      ops.end(MODULE_MUTATION_LOCK);
    }
  };

  const modulesById = useMemo(() => {
    const map = new Map<LlmProviderMode, ProviderModulePublicState>();
    for (const m of health?.modules || []) {
      map.set(m.id as LlmProviderMode, m);
    }
    return map;
  }, [health?.modules]);

  const providersById = useMemo(() => {
    const map = new Map<LlmProviderMode, NonNullable<HealthInfo["providers"]>[number]>();
    for (const p of health?.providers || []) {
      map.set(p.id as LlmProviderMode, p);
    }
    return map;
  }, [health?.providers]);

  /** Drops any in-flight discovery and its candidates (connection edited, saved or re-seeded). */
  const invalidateDiscovery = useCallback(() => {
    discoverySeqRef.current += 1;
    discoveryAbortRef.current?.abort();
    discoveryAbortRef.current = null;
    // Releasing the busy key here lets a new discovery start immediately; the aborted old
    // request's finally block sees a stale generation and does not touch the new request's key.
    ops.end("discover:custom");
    setDiscovery({ status: "idle", models: [] });
  }, [ops.end]);

  useEffect(() => {
    const decision = shouldSeedLlmSettingsForm(open, Boolean(health), seededForOpenRef.current);
    seededForOpenRef.current = decision.nextSeeded;
    if (!decision.shouldSeed || !health) return;
    const snap = extractLlmSettingsFormSnapshot(health);
    setCustomForm(createLlmSettingsFormState(snap));
    setCustomErrors({});
    invalidateDiscovery();
    setSoftTokenLimit(snap.softTokenLimit);
    setAutoRolloverBaton(snap.autoRolloverBaton);
    setCarryoverTurns(snap.carryoverTurns);
    setSopHubDir(snap.sopHubDir);
    setWorkspaceRootDir(snap.workspaceRootDir);
    setDirPickNotice(null);
    setContextError(null);
    setContextEffectiveLimit(null);
  }, [open, health, invalidateDiscovery]);

  /** Saved (persisted) baseline for the standalone API slot; drives key/header/default checks. */
  const savedCustom = useMemo(
    () => (health ? extractSavedCustomApiState(health) : null),
    [health],
  );

  const clearCustomFieldErrors = useCallback((keys: Array<keyof LlmFormFieldErrors>) => {
    setCustomErrors((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const key of keys) {
        if (next[key] !== undefined) {
          delete next[key];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, []);

  const handleCustomFormChange = useCallback(
    (patch: Partial<LlmSettingsFormState>) => {
      const result = applyCustomFormPatch(customForm, patch, {
        baseUrl: savedCustom?.baseUrl,
      });
      setCustomForm(result.state);
      const toClear: Array<keyof LlmFormFieldErrors> = [];
      // The key requirement depends on base URL origin + protocol, so editing those clears it too.
      if ("baseUrl" in patch) toClear.push("baseUrl", "apiKey");
      if ("apiKey" in patch || "clearApiKey" in patch || "apiProtocol" in patch) {
        toClear.push("apiKey");
      }
      if ("apiVersion" in patch) toClear.push("apiVersion");
      if ("modelsText" in patch) toClear.push("models", "defaultModel");
      if ("defaultModel" in patch) toClear.push("defaultModel");
      if ("headersText" in patch || "headersCleared" in patch) toClear.push("headers");
      if ("modelMetadataDrafts" in patch) toClear.push("metadata");
      // Side effects of the reducer: origin/protocol change dropped header text; removed models pruned drafts.
      if (result.clearedHeaders) toClear.push("headers");
      if (result.prunedMetadataModels.length > 0) toClear.push("metadata");
      if (toClear.length > 0) clearCustomFieldErrors(toClear);
      // Any change to the discovery-relevant draft invalidates in-flight/last candidates.
      if (result.discoveryConnectionChanged) invalidateDiscovery();
    },
    [customForm, savedCustom, clearCustomFieldErrors, invalidateDiscovery],
  );

  const handleMetadataDraftChange = useCallback(
    (modelId: string, patch: Partial<ModelMetadataDraft>) => {
      setCustomForm((prev) => withMetadataDraft(prev, modelId, patch));
      clearCustomFieldErrors(["metadata"]);
    },
    [clearCustomFieldErrors],
  );

  const handleClearMetadataDraft = useCallback(
    (modelId: string) => {
      setCustomForm((prev) => {
        if (!(modelId in prev.modelMetadataDrafts)) return prev;
        const nextDrafts = { ...prev.modelMetadataDrafts };
        delete nextDrafts[modelId];
        return { ...prev, modelMetadataDrafts: nextDrafts };
      });
      clearCustomFieldErrors(["metadata"]);
    },
    [clearCustomFieldErrors],
  );

  const handlePickContextDir = async (target: "sopHub" | "workspaceRoot") => {
    setDirPickNotice(null);
    if (!window.TedcubNativeShell?.pickDirectory) {
      setDirPickNotice(
        isZh
          ? "当前为浏览器模式，无法唤起系统文件夹选择器，请直接粘贴目录路径。"
          : "System folder picker requires the desktop app. Paste the directory path directly.",
      );
      return;
    }
    try {
      const prompt =
        target === "sopHub"
          ? isZh
            ? "选择 SOP 个人中枢目录"
            : "Select SOP Hub Directory"
          : isZh
            ? "选择常用工作大本营根目录"
            : "Select Workspace Root Directory";
      const picked = await shellBridge.pickDirectory(prompt);
      if (picked) {
        if (target === "sopHub") setSopHubDir(picked);
        else setWorkspaceRootDir(picked);
      }
    } catch (err) {
      setDirPickNotice(
        isZh
          ? `打开文件夹选择器失败：${(err as Error)?.message || "未知错误"}`
          : `Failed to open folder picker: ${(err as Error)?.message || "Unknown error"}`,
      );
    }
  };

  const enabledCount = useMemo(
    () => (health?.modules || []).filter((m) => m.enabled).length,
    [health?.modules],
  );

  const handleToggleModule = async (id: LlmProviderMode, nextEnabled: boolean) => {
    setModuleNotice(null);
    if (nextEnabled && id === "openai-compatible") {
      const mod = modulesById.get(id);
      if (!mod?.available && !customForm.baseUrl.trim()) {
        setExpandedModuleId(id);
        setModuleNotice({
          id,
          kind: "warn",
          text: isZh
            ? "请先填写 Base URL 与 API Key（本机 Ollama 可免密钥），再点击下方「保存并开启」。"
            : "Enter Base URL and API Key (optional for localhost Ollama), then click Save & Enable.",
        });
        return;
      }
    }
    const key = `module:${id}`;
    if (ops.busy(key) || ops.busy(MODULE_MUTATION_LOCK)) return;
    ops.begin(MODULE_MUTATION_LOCK);
    ops.begin(key);
    try {
      const res = await api.updateProviderModule(id, { enabled: nextEnabled });
      // Consume the mutation response directly; no full refreshAll (rooms/traces etc.).
      const affectedIds = [id, ...(res.autoActivatedFallback ? [res.autoActivatedFallback] : [])];
      await onRefreshHealth?.(buildModuleHealthPatch(res, affectedIds));
      if (!res.applied && res.warning) {
        const latestMod = res.modules?.find((m) => m.id === id) || modulesById.get(id);
        if (!latestMod?.available || id === "openai-compatible") {
          setExpandedModuleId(id);
        }
        setModuleNotice({ id, kind: "warn", text: res.warning });
      } else {
        setModuleNotice({
          id,
          kind: "ok",
          text:
            res.notice ||
            (nextEnabled
              ? isZh
                ? "模块已开启，可在聊天窗口底部随时切换"
                : "Module enabled and ready in chat picker"
              : isZh
                ? "模块已关闭"
                : "Module disabled"),
        });
      }
    } catch (err) {
      setModuleNotice({ id, kind: "warn", text: (err as Error).message });
    } finally {
      ops.end(key);
      ops.end(MODULE_MUTATION_LOCK);
    }
  };

  const handleChangeModuleDefaultModel = async (id: LlmProviderMode, nextModel: string) => {
    const trimmed = nextModel.trim();
    if (!trimmed) return;
    const key = `module:${id}`;
    if (ops.busy(key) || ops.busy(MODULE_MUTATION_LOCK)) return;
    ops.begin(MODULE_MUTATION_LOCK);
    ops.begin(key);
    setModuleNotice(null);
    try {
      const res = await api.updateProviderModule(id, { defaultModel: trimmed });
      await onRefreshHealth?.(buildModuleHealthPatch(res, [id]));
      if (!res.applied && res.warning) {
        setModuleNotice({ id, kind: "warn", text: res.warning });
      }
    } catch (err) {
      setModuleNotice({ id, kind: "warn", text: (err as Error).message });
    } finally {
      ops.end(key);
      ops.end(MODULE_MUTATION_LOCK);
    }
  };

  const handleSetAsDefaultModule = async (id: LlmProviderMode, defaultModel?: string) => {
    const key = `module:${id}`;
    if (ops.busy(key) || ops.busy(MODULE_MUTATION_LOCK)) return;
    ops.begin(MODULE_MUTATION_LOCK);
    ops.begin(key);
    setModuleNotice(null);
    try {
      const res = await api.updateLlmConfig({
        mode: id,
        model: defaultModel,
      });
      await onRefreshHealth?.(buildModuleHealthPatch(res, [id]));
      if (res.warning) {
        setModuleNotice({ id, kind: "warn", text: res.warning });
      } else {
        setModuleNotice({
          id,
          kind: "ok",
          text: isZh ? "已设为新建对话默认通道" : "Set as default for new chats",
        });
      }
    } catch (err) {
      setModuleNotice({ id, kind: "warn", text: (err as Error).message });
    } finally {
      ops.end(key);
      ops.end(MODULE_MUTATION_LOCK);
    }
  };

  const handleSetFallbackModule = async (id: LlmProviderMode | null) => {
    const busyTarget = id || (health?.llm.fallback?.configuredModuleId as LlmProviderMode) || "ninerouter";
    const key = `module:${busyTarget}`;
    if (ops.busy(key) || ops.busy(MODULE_MUTATION_LOCK)) return;
    const previousFallbackId = health?.llm.fallback?.configuredModuleId ?? null;
    ops.begin(MODULE_MUTATION_LOCK);
    ops.begin(key);
    setModuleNotice(null);
    try {
      const res = await api.setFallbackModule(id);
      const affectedIds = [previousFallbackId, res.fallback?.configuredModuleId].filter(
        (value): value is LlmProviderMode => Boolean(value),
      );
      await onRefreshHealth?.(buildModuleHealthPatch(res, affectedIds));
      if (!res.applied && res.warning) {
        if (id) setExpandedModuleId(id);
        setModuleNotice({ id: busyTarget, kind: "warn", text: res.warning });
      } else if (id) {
        setModuleNotice({
          id,
          kind: "ok",
          text: isZh
            ? "已设为全局保底通道（其他通道出错时将自动由此代答）"
            : "Pinned as global fallback channel",
        });
      }
    } catch (err) {
      setModuleNotice({ id: busyTarget, kind: "warn", text: (err as Error).message });
    } finally {
      ops.end(key);
      ops.end(MODULE_MUTATION_LOCK);
    }
  };

  const handleCopyCommand = async (key: string, cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = cmd;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    setCopiedCmdKey(key);
    setTimeout(() => setCopiedCmdKey((prev) => (prev === key ? null : prev)), 2000);
  };

  const handleRecheckModule = async (id: LlmProviderMode) => {
    const key = `module:${id}:recheck`;
    if (ops.busy(key)) return;
    ops.begin(key);
    setModuleNotice(null);
    try {
      await onRefreshHealth?.();
    } catch (err) {
      setModuleNotice({ id, kind: "warn", text: (err as Error).message });
    } finally {
      ops.end(key);
    }
  };

  const handleStartOllamaPull = async (rawName: string) => {
    const modelName = rawName.trim();
    if (!modelName) return;
    ollamaPullAbortRef.current?.abort();
    const controller = new AbortController();
    ollamaPullAbortRef.current = controller;
    setModuleNotice(null);
    setOllamaPullState({
      model: modelName,
      status: isZh ? "正在连接 Ollama 仓库…" : "Connecting to Ollama registry…",
      percent: 1,
    });
    let completedModel: string | null = null;
    let completedHealth: LlmHealthMutationPatch | null = null;
    try {
      await api.pullOllamaModelStream(
        { model: modelName, autoSelect: true },
        {
          onProgress: (ev) => {
            setOllamaPullState({
              model: ev.model,
              status: ev.status,
              percent: ev.percent,
              completedBytes: ev.completedBytes,
              totalBytes: ev.totalBytes,
            });
          },
          onDone: (ev) => {
            completedModel = ev.model;
            completedHealth = buildModuleHealthPatch(ev, ["ollama"]);
          },
          onError: (msg) => {
            setOllamaPullState((prev) => ({
              model: prev?.model || modelName,
              status: isZh ? "下载失败" : "Download failed",
              percent: prev?.percent || 0,
              error: msg,
            }));
          },
        },
        controller.signal,
      );
      if (!controller.signal.aborted && completedModel) {
        setOllamaPullState(null);
        setOllamaCustomModel("");
        const done = completedHealth as LlmHealthMutationPatch | null;
        if (done) await onRefreshHealth?.(done);
        setModuleNotice({
          id: "ollama",
          kind: "ok",
          text: isZh
            ? `本地模型 ${completedModel} 下载完成，已加入可用列表并设为 Ollama 默认模型。`
            : `Local model ${completedModel} downloaded and set as Ollama default.`,
        });
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setOllamaPullState({
          model: modelName,
          status: isZh ? "下载中断" : "Download interrupted",
          percent: 0,
          error: (err as Error)?.message || (isZh ? "下载失败" : "Download failed"),
        });
      }
    }
  };

  const handleCancelOllamaPull = () => {
    ollamaPullAbortRef.current?.abort();
    ollamaPullAbortRef.current = null;
    setOllamaPullState(null);
  };

  const handleSaveCustomApiModule = async (enableAfterSave: boolean) => {
    if (!savedCustom) return;
    // Validate first: any field error blocks the PATCH entirely. (Discovered, unpersisted context
    // windows are not used for maxTokens validation — only the explicit override or the backend's
    // 128k default, i.e. what will actually be saved.)
    const built = buildCustomApiSavePayload(customForm, {
      enableAfterSave,
      hasSavedApiKey: savedCustom.apiKeySaved,
      savedBaseUrl: savedCustom.baseUrl,
      savedApiProtocol: savedCustom.apiProtocol,
      savedDefaultModel: savedCustom.defaultModel,
    });
    if (!built.payload) {
      setCustomErrors(built.errors);
      setModuleNotice(null);
      return;
    }
    const key = "module:openai-compatible";
    if (ops.busy(key) || ops.busy(MODULE_MUTATION_LOCK)) return;
    ops.begin(MODULE_MUTATION_LOCK);
    ops.begin(key);
    setCustomErrors({});
    setModuleNotice(null);
    const payload = built.payload;
    try {
      const res = await api.updateProviderModule("openai-compatible", payload);
      await onRefreshHealth?.(buildModuleHealthPatch(res, ["openai-compatible"]));
      const keyWasCleared = Boolean(payload.clearApiKey) && !res.module?.hasApiKey;
      if (!res.applied && res.warning) {
        if (keyWasCleared) {
          // Clearing the only key of a remote endpoint disables the slot by design; reflect the
          // persisted (keyless, disabled) state instead of leaving a stale "pending clear" draft.
          setCustomForm((prev) => rebaseCustomApiFormAfterSave(prev, res.module));
          invalidateDiscovery();
          setModuleNotice({
            id: "openai-compatible",
            kind: "ok",
            text: isZh
              ? "已清除保存的 API Key；远端独立 API 已停用，重新填写 Key 后可再次开启。"
              : "Saved API key cleared; the remote slot was disabled. Enter a new key to enable it again.",
          });
        } else {
          setModuleNotice({ id: "openai-compatible", kind: "warn", text: res.warning });
        }
      } else {
        setCustomForm((prev) => rebaseCustomApiFormAfterSave(prev, res.module));
        // Candidates were discovered for the pre-save draft: never let them be added after save.
        invalidateDiscovery();
        setModuleNotice({
          id: "openai-compatible",
          kind: "ok",
          text:
            res.notice ||
            (isZh
              ? `独立 API 已保存（${payload.models?.length ?? 0} 个模型，默认 ${payload.defaultModel}）`
              : `Custom API saved (${payload.models?.length ?? 0} models, default ${payload.defaultModel})`),
        });
      }
    } catch (err) {
      setModuleNotice({ id: "openai-compatible", kind: "warn", text: (err as Error).message });
    } finally {
      ops.end(key);
      ops.end(MODULE_MUTATION_LOCK);
    }
  };

  const handleDiscoverCustomModels = async () => {
    if (!health || !savedCustom) return;
    const built = buildModelDiscoveryPayload(customForm, {
      hasSavedApiKey: savedCustom.apiKeySaved,
      savedBaseUrl: savedCustom.baseUrl,
      savedApiProtocol: savedCustom.apiProtocol,
      savedApiVersion: savedCustom.apiVersion,
      hasSavedHeaders: savedCustom.headerNames.length > 0,
    });
    if (!built.payload) {
      // Field errors only: never update the discovered list or change defaultModel.
      setCustomErrors((prev) => ({ ...prev, ...built.errors }));
      return;
    }
    const key = "discover:custom";
    if (ops.busy(key)) return;
    ops.begin(key);
    const signature = discoveryConnectionSignature(customForm);
    // Generation token + AbortController: only the latest request for the current connection
    // may ever apply its result; late responses are ignored even if they still resolve.
    discoveryAbortRef.current?.abort();
    const controller = new AbortController();
    discoveryAbortRef.current = controller;
    const requestSeq = discoverySeqRef.current + 1;
    discoverySeqRef.current = requestSeq;
    setCustomErrors((prev) => {
      const next = { ...prev };
      delete next.baseUrl;
      delete next.apiKey;
      delete next.apiVersion;
      delete next.headers;
      return next;
    });
    // Retain the previous candidate list while loading / after errors (same connection only).
    setDiscovery((prev) => ({
      status: "loading",
      models: prev.signature === signature ? prev.models : [],
      signature,
      warnings: undefined,
      error: undefined,
    }));
    try {
      const res = await api.discoverLlmModels(built.payload, controller.signal);
      if (requestSeq !== discoverySeqRef.current) return;
      if (res.ok) {
        const models = Array.isArray(res.models) ? res.models : [];
        setDiscovery({
          status: models.length > 0 ? "success" : "empty",
          models,
          signature,
          warnings: res.warnings,
          endpoint: res.endpoint,
        });
      } else {
        setDiscovery((prev) => ({
          status: "error",
          models: prev.signature === signature ? prev.models : [],
          signature,
          error: res.error || (isZh ? "获取模型失败" : "Failed to fetch models"),
          warnings: res.warnings,
          endpoint: res.endpoint,
        }));
      }
    } catch (err) {
      if (requestSeq !== discoverySeqRef.current || controller.signal.aborted) return;
      setDiscovery((prev) => ({
        status: "error",
        models: prev.signature === signature ? prev.models : [],
        signature,
        error: (err as Error)?.message || (isZh ? "获取模型失败" : "Failed to fetch models"),
      }));
    } finally {
      // Only the still-current request may release the busy key; invalidation already released it.
      if (requestSeq === discoverySeqRef.current) ops.end(key);
    }
  };

  const handleAddDiscoveredModel = (modelId: string) => {
    // Never add candidates discovered for a different protocol/URL/credential draft.
    if (discovery.signature !== discoveryConnectionSignature(customForm)) return;
    if (!discovery.models.some((model) => model.id === modelId)) return;
    setCustomForm((prev) => {
      const existing = parseModelIds(prev.modelsText);
      if (existing.includes(modelId)) return prev;
      // Only appends to the candidate list; defaultModel is never changed implicitly.
      const next = applyCustomFormPatch(prev, {
        modelsText: [...existing, modelId].join(", "),
      });
      return next.state;
    });
    setCustomErrors((prev) => {
      if (prev.models === undefined && prev.defaultModel === undefined) return prev;
      const next = { ...prev };
      delete next.models;
      delete next.defaultModel;
      return next;
    });
  };

  const handleSaveContext = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!health) return;
    const key = "context:save";
    if (ops.busy(key)) return;
    ops.begin(key);
    setContextError(null);
    try {
      const payload = buildContextSavePayload(
        {
          softTokenLimit,
          autoRolloverBaton,
          carryoverTurns,
          sopHubDir,
          workspaceRootDir,
        },
        contextTokenStateFromHealth(health),
      );
      // Context saving only: api.updateContextConfig is called by the host, never POST /api/config/llm.
      const result = await onSave({ context: payload });
      if (result?.context) {
        const context = result.context;
        const effective = resolveContextEffectiveLimit(result, softTokenLimit);
        // Write the server response back so the form shows what is actually in effect.
        setSoftTokenLimit(effective);
        setContextEffectiveLimit(result.tokenOptimization?.effectiveLimit ?? effective);
        setAutoRolloverBaton(context.autoRolloverBaton !== false);
        setCarryoverTurns(context.rolloverCarryoverTurns ?? 2);
        setSopHubDir(context.sopHubDir || "");
        setWorkspaceRootDir(context.workspaceRootDir || "");
      }
      setContextSavedFlash(true);
      setTimeout(() => setContextSavedFlash(false), 1800);
      if (!embedded) {
        onOpenChange(false);
      }
    } catch (err) {
      setContextError(
        (err as Error)?.message || (isZh ? "保存上下文设置失败" : "Failed to save context settings"),
      );
    } finally {
      ops.end(key);
    }
  };

  const renderModuleCard = (id: LlmProviderMode) => {
    const mod = modulesById.get(id);
    const meta = providersById.get(id);
    if (!mod && !meta) return null;

    const enabled = Boolean(mod?.enabled);
    const available = Boolean(mod?.available);
    const lockedAsLastActive = Boolean(mod?.lockedAsLastActive);
    const lifecycle =
      mod?.lifecycle ||
      (id === "ninerouter" || id === "zengate" || id === "ollama"
        ? "resident-service"
        : id === "openai-compatible"
          ? "remote-api"
          : "on-demand-cli");
    const isDefault = health?.llm.mode === id;
    const isFallback = Boolean(mod?.isFallback || health?.llm.fallback?.configuredModuleId === id);
    const channelStatus = health?.llm.channelHealth?.[id];
    const isExpanded = expandedModuleId === id;
    const isModuleBusy = ops.has(`module:${id}`);
    // Global module-mutation lock: all module actions are disabled while one runs (serialized).
    const isBusy = isModuleBusy || modulesLocked;
    const isRechecking = ops.has(`module:${id}:recheck`);
    const title = isZh
      ? meta?.nameZh || meta?.shortNameZh || id
      : meta?.name || meta?.shortName || id;
    const hint = isZh ? mod?.statusHintZh || mod?.statusHint : mod?.statusHint;
    const setupHint = isZh
      ? mod?.setupHintZh || meta?.setupHintZh || mod?.setupHint || meta?.setupHint
      : mod?.setupHint || meta?.setupHint;
    const installCommand = mod?.installCommand || meta?.installCommand;
    const loginCommand = mod?.loginCommand || meta?.loginCommand;
    const models =
      id === "ollama"
        ? mod?.models || []
        : mod?.models?.length
          ? mod.models
          : meta?.presetModels || [];
    const noticeForThis = moduleNotice?.id === id ? moduleNotice : null;
    const canShowSwitch = available || enabled;
    const setupButtonLabel =
      lifecycle === "resident-service"
        ? isZh
          ? "安装 / 启动"
          : "Install / Start"
        : lifecycle === "remote-api"
          ? isZh
            ? "去配置"
            : "Configure"
          : isZh
            ? "未安装 · 去配置"
            : "Not installed · Setup";

    return (
      <div
        key={id}
        className={`rounded-xl border transition ${
          enabled
            ? "border-slate-300/90 bg-white shadow-2xs"
            : "border-slate-200/80 bg-slate-50/60"
        }`}
      >
        <div className="flex items-center justify-between gap-2.5 px-3 py-2.5">
          <button
            type="button"
            onClick={() => setExpandedModuleId(isExpanded ? null : id)}
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
          >
            {isExpanded ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            )}
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                enabled && available
                  ? "bg-emerald-500"
                  : available
                    ? "bg-slate-300"
                    : "bg-slate-200"
              }`}
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="truncate font-medium text-slate-800">{title}</span>
                {isDefault && (
                  <span className="rounded-md bg-slate-900 px-1.5 py-0.5 text-[10px] font-medium text-white">
                    {isZh ? "默认" : "Default"}
                  </span>
                )}
                {isFallback && (
                  <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                    {isZh ? "保底" : "Fallback"}
                  </span>
                )}
                {lockedAsLastActive && enabled && (
                  <span className="inline-flex items-center gap-0.5 rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 ring-1 ring-emerald-200/70">
                    <Lock className="h-2.5 w-2.5" />
                    <span>{isZh ? "最后保底" : "Last Guard"}</span>
                  </span>
                )}
                {id === "ninerouter" && (
                  <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                    {isZh ? "免费首选" : "Free #1"}
                  </span>
                )}
                {channelStatus && available && (
                  <span
                    title={
                      channelStatus.lastErrorMessage ||
                      channelStatus.lastProbe?.detail ||
                      (isZh ? channelStatus.statusLabelZh : channelStatus.statusLabelEn)
                    }
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                      channelStatus.circuitState === "healthy"
                        ? "bg-emerald-50 text-emerald-700"
                        : channelStatus.circuitState === "flaky"
                          ? "bg-amber-50 text-amber-700"
                          : channelStatus.circuitState === "cooling"
                            ? "bg-orange-100 text-orange-800"
                            : "bg-rose-50 text-rose-700"
                    }`}
                  >
                    {isZh ? channelStatus.statusLabelZh : channelStatus.statusLabelEn}
                  </span>
                )}
                {id === "ollama" && (
                  <span className="rounded-md bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-700">
                    {isZh ? "离线模型" : "Offline"}
                  </span>
                )}
              </div>
              {hint && <div className="mt-0.5 truncate text-[10.5px] text-slate-500">{hint}</div>}
            </div>
          </button>

          <div className="flex shrink-0 items-center gap-2">
            {isModuleBusy && <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />}
            {canShowSwitch ? (
              <button
                type="button"
                role="switch"
                aria-checked={enabled}
                disabled={isBusy}
                onClick={() => void handleToggleModule(id, !enabled)}
                title={
                  lockedAsLastActive && enabled
                    ? isZh
                      ? "全局至少保留 1 个可用 AI 模块；先开启其他通道后即可关闭"
                      : "At least 1 active AI module is required; enable another module first"
                    : enabled
                      ? lifecycle === "resident-service"
                        ? isZh
                          ? "点击关闭此模块并自动停止托管后台进程"
                          : "Disable module and stop managed daemon"
                        : isZh
                          ? "点击关闭此模块"
                          : "Disable this module"
                      : lifecycle === "resident-service"
                        ? isZh
                          ? "点击开启并自动拉起本地服务"
                          : "Enable and start local service"
                        : isZh
                          ? "点击开启此模块"
                          : "Enable this module"
                }
                className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition disabled:opacity-50 ${
                  enabled
                    ? lockedAsLastActive
                      ? "bg-emerald-600/80 ring-2 ring-emerald-200"
                      : "bg-emerald-600"
                    : "bg-slate-300"
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition ${
                    enabled ? "translate-x-4.5" : "translate-x-1"
                  }`}
                />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setExpandedModuleId(isExpanded ? null : id)}
                className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[10.5px] font-medium transition ${
                  isExpanded
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-200/90 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                <Wrench className="h-3 w-3 opacity-80" />
                <span>{setupButtonLabel}</span>
              </button>
            )}
          </div>
        </div>

        {noticeForThis && (
          <div
            role={noticeForThis.kind === "warn" ? "alert" : "status"}
            aria-live={noticeForThis.kind === "warn" ? "assertive" : "polite"}
            className={`mx-3 mb-2 rounded-lg px-2.5 py-1.5 text-[11px] ${
              noticeForThis.kind === "warn"
                ? "bg-amber-50 text-amber-800"
                : "bg-emerald-50 text-emerald-800"
            }`}
          >
            {noticeForThis.text}
          </div>
        )}

        {isExpanded && (
          <div className="space-y-2.5 border-t border-slate-100 px-3 py-2.5 text-[11.5px]">
            {id === "openai-compatible" ? (
              <StandaloneApiManagerPanel
                isZh={isZh}
                onSyncComplete={() => onRefreshHealth?.()}
              />
            ) : !available ? (
              <div className="space-y-2 rounded-xl border border-amber-200/80 bg-amber-50/60 p-2.5">
                <div className="text-[11px] leading-relaxed text-amber-900">
                  {setupHint ||
                    (isZh
                      ? "本机暂未检测到该通道运行环境，安装或登录后即可开启。"
                      : "This provider runtime was not detected locally. Install or sign in first.")}
                </div>
                {(installCommand || loginCommand) && (
                  <div className="space-y-1.5">
                    {installCommand && (
                      <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-200/70 bg-white/90 px-2.5 py-1.5">
                        <div className="min-w-0 flex-1">
                          <div className="text-[9.5px] font-medium text-slate-400">
                            {isZh ? "安装命令" : "Install"}
                          </div>
                          <code className="block truncate font-mono text-[11px] text-slate-800">
                            {installCommand}
                          </code>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleCopyCommand(`${id}:install`, installCommand)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[10.5px] font-medium text-slate-600 hover:bg-slate-100"
                        >
                          {copiedCmdKey === `${id}:install` ? (
                            <Check className="h-3 w-3 text-emerald-600" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          <span>
                            {copiedCmdKey === `${id}:install`
                              ? isZh
                                ? "已复制"
                                : "Copied"
                              : isZh
                                ? "复制"
                                : "Copy"}
                          </span>
                        </button>
                      </div>
                    )}
                    {loginCommand && (
                      <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-200/70 bg-white/90 px-2.5 py-1.5">
                        <div className="min-w-0 flex-1">
                          <div className="text-[9.5px] font-medium text-slate-400">
                            {isZh ? "登录 / 启动命令" : "Sign in / Start"}
                          </div>
                          <code className="block truncate font-mono text-[11px] text-slate-800">
                            {loginCommand}
                          </code>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleCopyCommand(`${id}:login`, loginCommand)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[10.5px] font-medium text-slate-600 hover:bg-slate-100"
                        >
                          {copiedCmdKey === `${id}:login` ? (
                            <Check className="h-3 w-3 text-emerald-600" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          <span>
                            {copiedCmdKey === `${id}:login`
                              ? isZh
                                ? "已复制"
                                : "Copied"
                              : isZh
                                ? "复制"
                                : "Copy"}
                          </span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyCommand(
                        `${id}:ai_prompt`,
                        buildModuleAiSetupPrompt({
                          id,
                          title,
                          installCommand,
                          loginCommand,
                          isZh,
                        }),
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-slate-800"
                  >
                    {copiedCmdKey === `${id}:ai_prompt` ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-400" />
                        <span>{isZh ? "已复制，粘给外部 AI 即可" : "Copied! Paste to AI"}</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-3 w-3" />
                        <span>{isZh ? "复制外部 AI 代配提示词" : "Copy AI Setup Prompt"}</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={isRechecking}
                    onClick={() => void handleRecheckModule(id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3 w-3 ${isRechecking ? "animate-spin" : ""}`} />
                    <span>{isZh ? "重新检测" : "Recheck"}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span className="shrink-0 text-[11px] text-slate-500">
                      {isZh ? "默认模型" : "Default model"}
                    </span>
                    {models.length > 0 ? (
                      <select
                        value={mod?.defaultModel || models[0]}
                        disabled={isBusy}
                        onChange={(e) => void handleChangeModuleDefaultModel(id, e.target.value)}
                        className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] outline-none focus:border-blue-500"
                      >
                        {mod?.defaultModel && !models.includes(mod.defaultModel) && (
                          <option value={mod.defaultModel}>{mod.defaultModel}</option>
                        )}
                        {models.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="font-mono text-[11px] text-slate-500">
                        {mod?.defaultModel ||
                          meta?.defaultModel ||
                          (isZh ? "暂无已拉取模型" : "No models yet")}
                      </span>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {enabled && !isDefault && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleSetAsDefaultModule(id, mod?.defaultModel)}
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                      >
                        {isZh ? "设为默认" : "Set Default"}
                      </button>
                    )}
                    {id !== "ollama" && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleSetFallbackModule(isFallback ? null : id)}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition disabled:opacity-50 ${
                          isFallback
                            ? "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
                            : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                        }`}
                      >
                        {isFallback
                          ? isZh
                            ? "取消保底"
                            : "Unpin Fallback"
                          : isZh
                            ? "设为保底"
                            : "Pin Fallback"}
                      </button>
                    )}
                  </div>
                </div>

                {/* Ollama Thin Bridge: Single-Row Native Pull */}
                {id === "ollama" && (
                  <div className="space-y-2 border-t border-slate-100 pt-2">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={ollamaCustomModel}
                        onChange={(e) => setOllamaCustomModel(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            void handleStartOllamaPull(ollamaCustomModel);
                          }
                        }}
                        disabled={Boolean(ollamaPullState && !ollamaPullState.error)}
                        placeholder={
                          isZh
                            ? "原生 ollama pull，输入模型名如 qwen3:8b"
                            : "Native ollama pull, e.g. qwen3:8b"
                        }
                        className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-700 outline-none focus:border-sky-500"
                      />
                      <button
                        type="button"
                        disabled={
                          !ollamaCustomModel.trim() ||
                          Boolean(ollamaPullState && !ollamaPullState.error)
                        }
                        onClick={() => void handleStartOllamaPull(ollamaCustomModel)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-slate-800 disabled:opacity-40"
                      >
                        <Download className="h-3 w-3" />
                        <span>{isZh ? "拉取" : "Pull"}</span>
                      </button>
                    </div>

                    {ollamaPullState && (
                      <div
                        className={`rounded-lg border px-2.5 py-2 ${
                          ollamaPullState.error
                            ? "border-rose-200 bg-rose-50/90 text-rose-800"
                            : "border-sky-200 bg-sky-50/90 text-sky-900"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5 font-mono text-[11px] font-semibold">
                            {!ollamaPullState.error && (
                              <Loader2 className="h-3 w-3 shrink-0 animate-spin text-sky-600" />
                            )}
                            <span className="truncate">{ollamaPullState.model}</span>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            {!ollamaPullState.error && (
                              <span className="font-mono text-[10.5px] font-semibold text-sky-700">
                                {ollamaPullState.percent}%
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={handleCancelOllamaPull}
                              className="rounded border border-slate-200/80 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-50"
                            >
                              {ollamaPullState.error
                                ? isZh
                                  ? "关闭"
                                  : "Dismiss"
                                : isZh
                                  ? "取消"
                                  : "Cancel"}
                            </button>
                          </div>
                        </div>
                        {!ollamaPullState.error ? (
                          <>
                            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-sky-100">
                              <div
                                className="h-full rounded-full bg-sky-500 transition-all duration-200"
                                style={{ width: `${Math.max(4, ollamaPullState.percent)}%` }}
                              />
                            </div>
                            <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-sky-700/90">
                              <span className="truncate">{ollamaPullState.status}</span>
                              {ollamaPullState.totalBytes ? (
                                <span className="shrink-0 font-mono">
                                  {formatPullBytes(ollamaPullState.completedBytes || 0)} /{" "}
                                  {formatPullBytes(ollamaPullState.totalBytes)}
                                </span>
                              ) : null}
                            </div>
                          </>
                        ) : (
                          <div className="mt-1 text-[10.5px]">{ollamaPullState.error}</div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
        {EXTERNAL_CLI_IDS.has(id) && <CliAccountsManagerPanel provider={id} isZh={isZh} />}
      </div>
    );
  };

  const formContent = (
    <div className="space-y-4 text-xs">
          {/* Global Safety-Net Fallback Banner */}
          {(() => {
            const fb = health?.llm.fallback;
            const effId = fb?.effectiveModuleId;
            const effMeta = effId ? providersById.get(effId) : undefined;
            const effName = effId
              ? isZh
                ? effMeta?.shortNameZh || effMeta?.shortName || effId
                : effMeta?.shortName || effId
              : null;
            const isPinned = Boolean(fb?.configuredModuleId);
            const reasonBadge =
              fb?.effectiveReason === "configured"
                ? isZh
                  ? "手动指定"
                  : "Pinned"
                : fb?.effectiveReason === "last_working"
                  ? isZh
                    ? "上次可用通道"
                    : "Last working"
                  : fb?.effectiveReason === "free_gateway"
                    ? isZh
                      ? "免费聚合保底"
                      : "Free gateway"
                    : fb?.effectiveReason === "available_module"
                      ? isZh
                        ? "自动可用兜底"
                        : "Auto ready"
                      : null;
            return (
              <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200/80 bg-slate-50/80 px-3 py-2.5">
                <div className="flex min-w-0 items-center gap-2">
                  <ShieldCheck
                    className={`h-4 w-4 shrink-0 ${
                      effName ? "text-emerald-600" : "text-amber-500"
                    }`}
                  />
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5 font-medium text-slate-800">
                    <span>{isZh ? "全局保底" : "Fallback"}</span>
                    {effName ? (
                      <>
                        <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-emerald-700">
                          {effName}
                        </span>
                        {reasonBadge && (
                          <span className="rounded-md bg-slate-200/70 px-1.5 py-0.5 text-[10px] font-normal text-slate-600">
                            {reasonBadge}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                        {isZh ? "未就绪" : "Not ready"}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={evaluatingChannels}
                    onClick={() => {
                      const next = !showAutoBootstrap;
                      setShowAutoBootstrap(next);
                      if (next) {
                        void handleEvaluateChannels();
                      }
                    }}
                    title={
                      lastEvaluatedAt
                        ? isZh
                          ? `上次体检：${new Date(lastEvaluatedAt).toLocaleTimeString()}`
                          : `Last checked: ${new Date(lastEvaluatedAt).toLocaleTimeString()}`
                        : undefined
                    }
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[10.5px] font-medium transition disabled:opacity-50 ${
                      showAutoBootstrap
                        ? "border-slate-900 bg-slate-900 text-white"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {evaluatingChannels ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Terminal className="h-3 w-3" />
                    )}
                    <span>
                      {isZh
                        ? showAutoBootstrap
                          ? "收起体检"
                          : "环境体检"
                        : showAutoBootstrap
                          ? "Hide Check"
                          : "Check & Setup"}
                    </span>
                  </button>
                  {isPinned && (
                    <button
                      type="button"
                      disabled={ops.any("module:")}
                      onClick={() => void handleSetFallbackModule(null)}
                      className="shrink-0 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[10.5px] font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50"
                    >
                      {isZh ? "恢复自动" : "Use Auto"}
                    </button>
                  )}
                </div>
              </div>
            );
          })()}

          {showAutoBootstrap && (
            <AutoBootstrapPanel
              compact
              preserveActiveMode
              onRefreshHealth={onRefreshHealth}
              onComplete={() => {
                setShowAutoBootstrap(false);
                void onRefreshHealth?.();
              }}
            />
          )}

          {/* Modular Provider Toggles */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="font-medium text-slate-800">
                {isZh ? "模型接口模块" : "Provider Modules"}
              </div>
              <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-medium text-slate-600">
                {isZh ? `已开 ${enabledCount} 个` : `${enabledCount} active`}
              </span>
            </div>

            {MODULE_GROUPS.map((group) => (
              <div key={group.key} className="space-y-1.5">
                <div className="px-0.5 text-[10.5px] font-medium text-slate-400">
                  {isZh ? group.titleZh : group.titleEn}
                </div>
                <div className="space-y-1.5">{group.ids.map((id) => renderModuleCard(id))}</div>
              </div>
            ))}

            {/* Self-service prompt card for connecting any other external software / CLI */}
            {(() => {
              const customPrompt = buildCustomExternalIntegrationPrompt({
                targetTool: customBridgeTarget,
                isZh,
              });
              const isCopied = copiedCmdKey === "custom-external-bridge";
              return (
                <div className="rounded-xl border border-dashed border-slate-300/90 bg-slate-50/70 px-3.5 py-3">
                  <div className="flex flex-wrap items-start justify-between gap-2.5">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5 font-medium text-slate-800">
                        <Sparkles className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                        <span>
                          {isZh
                            ? "想接入其他外部软件 / CLI？"
                            : "Connect another app or CLI?"}
                        </span>
                      </div>
                      <p className="text-[11px] leading-relaxed text-slate-500">
                        {isZh
                          ? "无需等官方内置。复制提示词，新建一个聊天粘贴发给 AI，即可自己排查并对接其他工具。"
                          : "No need to wait for built-in support. Copy this prompt and paste it into a new chat so AI can help connect it."}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setShowCustomBridgePrompt((v) => !v)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-600 transition hover:bg-slate-100"
                      >
                        {showCustomBridgePrompt ? (
                          <ChevronDown className="h-3 w-3" />
                        ) : (
                          <ChevronRight className="h-3 w-3" />
                        )}
                        <span>
                          {showCustomBridgePrompt
                            ? isZh
                              ? "收起"
                              : "Hide"
                            : isZh
                              ? "查看 / 填软件名"
                              : "Preview / Name"}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyCommand("custom-external-bridge", customPrompt)
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-medium text-white transition hover:bg-slate-800"
                      >
                        {isCopied ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-400" />
                            <span>
                              {isZh ? "已复制，新建聊天粘贴即可" : "Copied! Paste in New Chat"}
                            </span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            <span>{isZh ? "复制对接提示词" : "Copy Integration Prompt"}</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {showCustomBridgePrompt && (
                    <div className="mt-2.5 space-y-2 border-t border-slate-200/70 pt-2.5">
                      <input
                        type="text"
                        value={customBridgeTarget}
                        onChange={(e) => setCustomBridgeTarget(e.target.value)}
                        placeholder={
                          isZh
                            ? "选填：输入想接入的软件名（如 WorkBuddy、Cursor CLI），留空则保留占位符"
                            : "Optional: software/CLI name (e.g. WorkBuddy, Cursor CLI)"
                        }
                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] text-slate-700 outline-none focus:border-blue-500"
                      />
                      <pre className="max-h-52 overflow-y-auto whitespace-pre-wrap rounded-lg border border-slate-200/80 bg-white p-2.5 font-mono text-[10.5px] leading-relaxed text-slate-700 select-all">
                        {customPrompt}
                      </pre>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          {/* Collapsible Advanced: Context & Workspace Strategy Form */}
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/60">
            <button
              type="button"
              aria-expanded={showAdvancedContext}
              aria-controls="llm-context-advanced"
              onClick={() => setShowAdvancedContext((v) => !v)}
              className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition hover:bg-slate-100/60"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="font-medium text-slate-800">
                  {isZh ? "高级：上下文分段与工作目录" : "Advanced: Context & Directories"}
                </span>
                <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10.5px] text-slate-500 ring-1 ring-slate-200/70">
                  {Math.round(softTokenLimit / 1000)}K
                </span>
              </div>
              {showAdvancedContext ? (
                <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
              ) : (
                <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
              )}
            </button>

            {showAdvancedContext && (
          <form
            id="llm-context-advanced"
            onSubmit={handleSaveContext}
            className="space-y-3 border-t border-slate-200/70 p-3"
          >
            <div className="space-y-2.5">
              <div className="font-medium text-slate-700">
                {isZh ? "上下文分段" : "Segmented Context"}
              </div>

              <div>
                {(() => {
                  const effectiveLimit =
                    typeof health?.tokenOptimization?.effectiveLimit === "number"
                      ? health.tokenOptimization.effectiveLimit
                      : contextEffectiveLimit;
                  const mode = health?.tokenOptimization?.mode;
                  return (
                    <div className="mb-1 flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-500">
                      <span id="llm-context-soft-limit-label">
                        {isZh ? "单段上限" : "Soft segment token limit"}
                      </span>
                      {effectiveLimit !== null && (
                        <span className="text-[10.5px] text-slate-600" aria-live="polite">
                          {isZh
                            ? `当前实际生效 ${Math.round(effectiveLimit / 1000)}K · ${
                                mode === "manual"
                                  ? "手动固定"
                                  : health?.tokenOptimization?.profile?.matched
                                    ? "自动匹配"
                                    : "按配置"
                              }`
                            : `Currently effective ${Math.round(effectiveLimit / 1000)}K · ${
                                mode === "manual"
                                  ? "Manual"
                                  : health?.tokenOptimization?.profile?.matched
                                    ? "Auto-matched"
                                    : "Configured"
                              }`}
                        </span>
                      )}
                    </div>
                  );
                })()}
                <div className="grid grid-cols-3 gap-1 sm:grid-cols-6" role="group" aria-labelledby="llm-context-soft-limit-label">
                  {[
                    { value: 16000, label: "16K" },
                    { value: 32000, label: "32K" },
                    { value: 60000, label: "60K" },
                    { value: 90000, label: "90K" },
                    { value: 120000, label: "120K" },
                    { value: 256000, label: "256K" },
                  ].map((opt) => {
                    const isRec =
                      health?.tokenOptimization?.profile.matched &&
                      health.tokenOptimization.profile.recommendedSoftTokenLimit === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={softTokenLimit === opt.value}
                        onClick={() => {
                          setSoftTokenLimit(opt.value);
                          setCustomSoftLimitInput("");
                        }}
                        className={`rounded-lg border px-1.5 py-1.5 text-[11px] font-medium transition ${
                          softTokenLimit === opt.value
                            ? "border-slate-900 bg-slate-900 text-white"
                            : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                        }`}
                      >
                        {isRec ? `${opt.label}${isZh ? " 推荐" : " Rec"}` : opt.label}
                      </button>
                    );
                  })}
                </div>
                <div className="mt-1.5 flex items-center gap-1.5">
                  <span className="shrink-0 text-[10.5px] text-slate-500">
                    {isZh ? "自定义上限" : "Custom"}
                  </span>
                  <input
                    type="text"
                    value={customSoftLimitInput}
                    onChange={(e) => setCustomSoftLimitInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        const raw = customSoftLimitInput.trim().toUpperCase();
                        const m = /^(\d+(?:\.\d+)?)\s*([KM])?$/.exec(raw);
                        if (m) {
                          const num = Number(m[1]);
                          const mult = m[2] === "M" ? 1_000_000 : m[2] === "K" ? 1_000 : num <= 2000 ? 1_000 : 1;
                          setSoftTokenLimit(Math.max(4000, Math.min(1_000_000, Math.round(num * mult))));
                        }
                      }
                    }}
                    placeholder={isZh ? "如 180K、400000 或 1M（4K~1M）" : "e.g. 180K, 400000 or 1M"}
                    className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-700 outline-none focus:border-blue-500"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const raw = customSoftLimitInput.trim().toUpperCase();
                      const m = /^(\d+(?:\.\d+)?)\s*([KM])?$/.exec(raw);
                      if (!m) return;
                      const num = Number(m[1]);
                      const mult = m[2] === "M" ? 1_000_000 : m[2] === "K" ? 1_000 : num <= 2000 ? 1_000 : 1;
                      setSoftTokenLimit(Math.max(4000, Math.min(1_000_000, Math.round(num * mult))));
                    }}
                    className="shrink-0 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[10.5px] font-medium text-slate-700 hover:bg-slate-100"
                  >
                    {isZh ? "应用" : "Apply"}
                  </button>
                </div>
                {health?.tokenOptimization?.mode === "auto" && (
                  <p className="mt-1 text-[10.5px] leading-relaxed text-slate-500">
                    {isZh
                      ? "自动模式下若选择与当前生效值不同的档位，保存时会切换为手动固定，确保所选阈值真正生效。"
                      : "In auto mode, picking a limit that differs from the currently effective value saves as manual so the chosen threshold actually applies."}
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 pt-0.5">
                <div className="font-medium text-slate-700">
                  {isZh
                    ? "切段自动生成接力摘要 (Baton)"
                    : "Auto-generate Rollover Baton Summary"}
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoRolloverBaton}
                  aria-label={isZh ? "切段自动生成接力摘要 (Baton)" : "Auto-generate Rollover Baton Summary"}
                  onClick={() => setAutoRolloverBaton((v) => !v)}
                  className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition ${
                    autoRolloverBaton ? "bg-emerald-600" : "bg-slate-300"
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition ${
                      autoRolloverBaton ? "translate-x-4.5" : "translate-x-1"
                    }`}
                  />
                </button>
              </div>

              <div className="flex items-center justify-between gap-2">
                <label htmlFor="llm-context-carryover-turns" className="text-[11px] text-slate-500">
                  {isZh
                    ? "切段衔接原话"
                    : "Carryover turns"}
                </label>
                <select
                  id="llm-context-carryover-turns"
                  value={carryoverTurns}
                  onChange={(e) => setCarryoverTurns(Number(e.target.value))}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] outline-none focus:border-blue-500"
                >
                  <option value={0}>
                    {isZh ? "0 轮（纯摘要接力）" : "0 turns (Baton only)"}
                  </option>
                  <option value={1}>{isZh ? "1 轮原话" : "1 turn"}</option>
                  <option value={2}>{isZh ? "2 轮原话（推荐）" : "2 turns (Recommended)"}</option>
                  <option value={4}>{isZh ? "4 轮原话" : "4 turns"}</option>
                  <option value={8}>{isZh ? "8 轮原话" : "8 turns"}</option>
                  <option value={16}>{isZh ? "16 轮原话" : "16 turns"}</option>
                </select>
              </div>

              <div className="space-y-2 border-t border-slate-200/70 pt-2.5">
                <div>
                  <label
                    htmlFor="llm-context-sop-hub-dir"
                    className="mb-1 block text-[11px] font-medium text-slate-600"
                  >
                    {isZh ? "SOP 个人中枢目录" : "SOP Hub Directory"}
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      id="llm-context-sop-hub-dir"
                      type="text"
                      value={sopHubDir}
                      onChange={(e) => setSopHubDir(e.target.value)}
                      placeholder="~/Projects/sop-hub"
                      className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-700 outline-none focus:border-blue-500"
                    />
                    <button
                      type="button"
                      onClick={() => void handlePickContextDir("sopHub")}
                      title={isZh ? "选择目录" : "Choose folder"}
                      aria-label={isZh ? "选择 SOP 个人中枢目录" : "Choose SOP Hub directory"}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-100"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <div>
                  <label
                    htmlFor="llm-context-workspace-root-dir"
                    className="mb-1 block text-[11px] font-medium text-slate-600"
                  >
                    {isZh ? "默认工作大本营目录" : "Default Workspace Root"}
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      id="llm-context-workspace-root-dir"
                      type="text"
                      value={workspaceRootDir}
                      onChange={(e) => setWorkspaceRootDir(e.target.value)}
                      placeholder="~/Projects"
                      className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-700 outline-none focus:border-blue-500"
                    />
                    <button
                      type="button"
                      onClick={() => void handlePickContextDir("workspaceRoot")}
                      title={isZh ? "选择目录" : "Choose folder"}
                      aria-label={isZh ? "选择默认工作大本营目录" : "Choose default workspace root directory"}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-100"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                {dirPickNotice && (
                  <p role="alert" className="text-[11px] text-amber-600">{dirPickNotice}</p>
                )}
              </div>
            </div>

            {contextError && (
              <p
                role="alert"
                className="rounded-lg border border-rose-200 bg-rose-50/80 px-2.5 py-1.5 text-[11px] leading-relaxed text-rose-700"
              >
                {contextError}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              {contextSavedFlash && (
                <span
                  role="status"
                  aria-live="polite"
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600"
                >
                  <Check className="h-3.5 w-3.5" />
                  {isZh ? "上下文设置已保存" : "Saved"}
                </span>
              )}
              {!embedded && (
                <Dialog.Close asChild>
                  <button
                    type="button"
                    className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
                  >
                    {isZh ? "取消" : "Cancel"}
                  </button>
                </Dialog.Close>
              )}
              <button
                type="submit"
                disabled={savingContext}
                aria-busy={savingContext}
                className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {savingContext
                  ? isZh
                    ? "保存中…"
                    : "Saving…"
                  : isZh
                    ? "保存上下文设置"
                    : "Save Context Settings"}
              </button>
            </div>
          </form>
            )}
          </div>
    </div>
  );

  if (embedded) {
    return <div className="max-w-2xl px-6 py-5">{formContent}</div>;
  }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="tedcub-dialog-overlay fixed inset-0 z-40 bg-slate-900/28" />
        <Dialog.Content className="tedcub-dialog-content fixed left-1/2 top-1/2 z-50 max-h-[85vh] w-[92vw] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
          <div className="mb-4 flex items-center justify-between">
            <Dialog.Title className="text-base font-semibold text-slate-900">
              {isZh ? "模型模块与上下文设置" : "Model Modules & Context"}
            </Dialog.Title>
            <Dialog.Close asChild>
              <button
                type="button"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </Dialog.Close>
          </div>
          {formContent}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
