/**
 * P6-D: pure composer option helpers extracted verbatim from ChatComposer.tsx.
 * No React / no component state — safe to unit test in isolation.
 */
import type { HealthInfo, LlmProviderMode, PermissionProfilePreset } from "../api";

export const MAX_TEXTAREA_HEIGHT_PX = 180;

export function formatBytes(size: number): string {
  if (size < 1024) return `${size}B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)}KB`;
  if (size < 1024 * 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)}MB`;
  return `${(size / (1024 * 1024 * 1024)).toFixed(2)}GB`;
}

export function getProviderShortLabelForMode(
  mode: LlmProviderMode | string | undefined,
  health: HealthInfo | null | undefined,
  isZh: boolean,
): string {
  switch (mode) {
    case "gemini-cli":
      return "Antigravity";
    case "deepseek-harness":
      return "DeepSeek Harness";
    case "claude-cli":
      return "Claude";
    case "codebuddy-cli":
      return "CodeBuddy";
    case "codex-cli":
      return "Codex";
    case "opencode-cli":
      return "OpenCode";
    case "ninerouter":
      return "9Router";
    case "zengate":
      return "ZenGate";
    case "ollama":
      return "Ollama";
    case "openai-compatible":
      return isZh ? "独立 API" : "Custom API";
    case "demo":
      return isZh ? "离线演示" : "Demo";
    default: {
      const matched = health?.providers?.find((p) => p.id === mode);
      if (matched) return isZh ? matched.shortNameZh || matched.shortName : matched.shortName;
      return isZh ? "模型" : "Model";
    }
  }
}

export function getAvailableModelsForMode(
  mode: LlmProviderMode,
  health: HealthInfo | null | undefined,
  activeModelForMode?: string,
): string[] {
  if (!health) return [];
  const mod = health.modules?.find((m) => m.id === mode);
  let list: string[] = [];
  if (mod && mod.models.length > 0) {
    list = mod.models;
  } else if (mode === "gemini-cli") {
    list = health.llm.geminiCliModels || [
      "gemini-4-hydrogen-xhigh",
      "gemini-4-hydrogen-high",
      "gemini-4-hydrogen-medium",
      "gemini-4-hydrogen-low",
      "gemini-4-neon-xhigh",
      "gemini-4-neon-high",
      "gemini-4-neon-medium",
      "gemini-4-neon-low",
      "gemini-4-carbon-high",
      "gemini-4-carbon-medium",
      "gemini-4-carbon-low",
      "gemini-pro-orchestrator",
      "gemini-pro-orchestrator-neon",
      "gemini-pro-orchestrator-argon",
      "claude-opus-5-5-high",
      "claude-opus-5-5-medium",
      "claude-opus-5-5-low",
      "claude-sonnet-5-5-high",
      "claude-sonnet-5-5-medium",
      "claude-sonnet-5-5-low",
    ];
  } else if (
    mode === "claude-cli" ||
    mode === "codex-cli" ||
    mode === "opencode-cli" ||
    mode === "deepseek-harness"
  ) {
    const matched = health.providers?.find((p) => p.id === mode);
    list = matched?.presetModels || [];
  } else if (mode === "ollama") {
    list =
      health.llm.mode === "ollama"
        ? (health.llm.availableModels || []).map((m) => m.id)
        : [];
  } else if (mode === "ninerouter" || mode === "zengate") {
    const liveList =
      health.llm.mode === mode ? (health.llm.availableModels || []).map((m) => m.id) : [];
    if (liveList.length > 0) {
      list = liveList;
    } else {
      const matched = health.providers?.find((p) => p.id === mode);
      list = matched?.presetModels || [];
    }
  } else if (mode === "openai-compatible") {
    list = health.llm.mode === "openai-compatible" && health.llm.model ? [health.llm.model] : [];
  } else {
    list = ["demo-local"];
  }
  const unique = new Set<string>(list.filter(Boolean));
  if (activeModelForMode) unique.add(activeModelForMode);
  return Array.from(unique);
}

export interface AuthPresetOption {
  id: PermissionProfilePreset;
  shortZh: string;
  shortEn: string;
  titleZh: string;
  titleEn: string;
  badgeZh?: string;
  badgeEn?: string;
  descZh: string;
  descEn: string;
}

export const AUTH_PRESET_OPTIONS: AuthPresetOption[] = [
  {
    id: "readonly",
    shortZh: "只读观察",
    shortEn: "Read-Only",
    titleZh: "只读观察",
    titleEn: "Read-Only",
    badgeZh: "默认",
    badgeEn: "Default",
    descZh: "只读分析，禁止改文件，终端与扩展工具逐次确认",
    descEn: "Read & analyze only; blocks edits, asks before shell or external tools",
  },
  {
    id: "workspace",
    shortZh: "审批执行",
    shortEn: "Ask to Act",
    titleZh: "审批执行",
    titleEn: "Ask to Act",
    badgeZh: "平衡",
    badgeEn: "Balanced",
    descZh: "读取与安全查询自动放行，修改文件与执行命令前弹窗确认",
    descEn: "Safe reads auto-allow; edits & commands prompt for approval",
  },
  {
    id: "full-auto",
    shortZh: "全自动",
    shortEn: "Full Auto",
    titleZh: "全自动",
    titleEn: "Full Auto",
    badgeZh: "免打扰",
    badgeEn: "Hands-Free",
    descZh: "非高危操作免弹窗执行，仍硬拦截敏感路径与破坏性命令",
    descEn: "Auto-runs non-destructive actions; keeps sensitive guards",
  },
];
