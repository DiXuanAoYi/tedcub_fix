/**
 * Pure, dependency-free wire-protocol descriptors shared by the server, the
 * harness and the web client. Keep this file free of Node.js imports so it can
 * be bundled into the browser.
 */
export type ApiProtocol =
  | "openai-completions"
  | "openai-responses"
  | "anthropic-messages"
  | "google-generative-ai";

export type ClientCompatibilityProfile =
  | "default"
  | "claude-code"
  | "codex-cli"
  | "gemini-cli";

export type ReasoningLevel = "off" | "low" | "medium" | "high" | "xhigh";

export interface ModelMetadataEntry {
  contextWindow?: number;
  maxTokens?: number;
  reasoning?: boolean;
  input?: Array<"text" | "image">;
}

export interface ApiProtocolDescriptor {
  id: ApiProtocol;
  label: string;
  labelZh: string;
  defaultBaseUrl: string;
  defaultApiVersion?: string;
  supportsModelDiscovery: boolean;
  modelListMode: "openai" | "anthropic" | "gemini";
}

export const API_PROTOCOL_DESCRIPTORS: readonly ApiProtocolDescriptor[] = [
  {
    id: "openai-completions",
    label: "OpenAI Chat Completions",
    labelZh: "OpenAI Chat Completions",
    defaultBaseUrl: "https://api.openai.com/v1",
    supportsModelDiscovery: true,
    modelListMode: "openai",
  },
  {
    id: "openai-responses",
    label: "OpenAI Responses",
    labelZh: "OpenAI Responses",
    defaultBaseUrl: "https://api.openai.com/v1",
    supportsModelDiscovery: true,
    modelListMode: "openai",
  },
  {
    id: "anthropic-messages",
    label: "Anthropic Messages",
    labelZh: "Anthropic Messages",
    defaultBaseUrl: "https://api.anthropic.com",
    defaultApiVersion: "2023-06-01",
    supportsModelDiscovery: true,
    modelListMode: "anthropic",
  },
  {
    id: "google-generative-ai",
    label: "Google Gemini generateContent",
    labelZh: "Google Gemini 原生 generateContent",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    supportsModelDiscovery: true,
    modelListMode: "gemini",
  },
];

export function isApiProtocol(value: unknown): value is ApiProtocol {
  return API_PROTOCOL_DESCRIPTORS.some((descriptor) => descriptor.id === value);
}

export function getApiProtocolDescriptor(protocol: ApiProtocol): ApiProtocolDescriptor {
  return (
    API_PROTOCOL_DESCRIPTORS.find((descriptor) => descriptor.id === protocol) ||
    API_PROTOCOL_DESCRIPTORS[0]
  );
}

export const CLIENT_COMPATIBILITY_PROFILES: readonly ClientCompatibilityProfile[] = [
  "default",
  "claude-code",
  "codex-cli",
  "gemini-cli",
];

export function isClientCompatibilityProfile(
  value: unknown,
): value is ClientCompatibilityProfile {
  return (
    typeof value === "string" &&
    (CLIENT_COMPATIBILITY_PROFILES as readonly string[]).includes(value)
  );
}

export const REASONING_LEVELS: readonly ReasoningLevel[] = ["off", "low", "medium", "high", "xhigh"];

export interface ReasoningCapability {
  supported: boolean;
  levels: ReasoningLevel[];
  defaultLevel: ReasoningLevel;
  reasonZh?: string;
  reasonEn?: string;
}

/**
 * Resolves actual reasoning/thinking effort levels supported by a given provider mode + model ID.
 * - Unsupported CLIs / non-reasoning models return `supported: false` with a clear explanation.
 * - Fixed 3-level reasoning models (o1/o3/o4-mini/deepseek-reasoner/codex-cli) expose low/medium/high.
 * - 4-level hybrid reasoning models (Claude 3.7/4/4.5, Gemini 2.5, Qwen3) expose off/low/medium/high.
 * - 5-level flagship models (GPT-5.2+, Claude Opus 4.5+/5, Gemini 4) expose off/low/medium/high/xhigh.
 */
export function resolveReasoningCapability(params: {
  mode?: string | null;
  model?: string | null;
  explicitReasoningMeta?: boolean;
}): ReasoningCapability {
  const mode = (params.mode || "").trim().toLowerCase();
  const model = (params.model || "").trim().toLowerCase();

  if (!mode || mode === "demo") {
    return {
      supported: false,
      levels: [],
      defaultLevel: "off",
      reasonZh: "演示模式不支持调节思考强度",
      reasonEn: "Demo mode does not support reasoning effort control",
    };
  }
  if (mode === "gemini-cli") {
    return {
      supported: false,
      levels: [],
      defaultLevel: "off",
      reasonZh: "Antigravity CLI 思考档位由模型名后缀（如 -high / -xhigh）直接决定",
      reasonEn: "Antigravity CLI reasoning effort is selected via model name suffix",
    };
  }
  if (mode === "claude-cli" || mode === "codebuddy-cli" || mode === "opencode-cli") {
    return {
      supported: false,
      levels: [],
      defaultLevel: "off",
      reasonZh: "当前外接 CLI 运行器由其内部自动控制思考预算，不支持外部调节档位",
      reasonEn: "This external CLI manages reasoning internally and does not expose effort levels",
    };
  }
  if (mode === "codex-cli") {
    return {
      supported: true,
      levels: ["low", "medium", "high"],
      defaultLevel: "medium",
    };
  }

  // Model-based capability inference for Model APIs / gateways / Ollama
  if (
    /(?:gpt-5\.[2-9]|gpt-5-pro|codex-5|claude-opus-4-5|claude-opus-5|claude-sonnet-5|gemini-4)/i.test(
      model,
    )
  ) {
    return {
      supported: true,
      levels: ["off", "low", "medium", "high", "xhigh"],
      defaultLevel: "medium",
    };
  }
  if (/(?:^|\/)(?:o1|o3|o4|deepseek-r1|deepseek-reasoner|qwq)/i.test(model)) {
    return {
      supported: true,
      levels: ["low", "medium", "high"],
      defaultLevel: "medium",
    };
  }
  if (
    params.explicitReasoningMeta === true ||
    /(?:claude-(?:3\.7|3-7|4|sonnet-4|opus-4)|gemini-2\.5|gemini-3|qwen3|gpt-5|thinking|reason|r1)/i.test(
      model,
    )
  ) {
    return {
      supported: true,
      levels: ["off", "low", "medium", "high"],
      defaultLevel: "off",
    };
  }
  if (/(?:gpt-4o-mini|gpt-3\.5|deepseek-chat|text-embedding|whisper)/i.test(model)) {
    return {
      supported: false,
      levels: [],
      defaultLevel: "off",
      reasonZh: "当前非推理模型不支持思考强度调节（若为自定义思考模型，可在独立 API 齿轮中开启「深度思考」）",
      reasonEn: "This non-reasoning model does not support effort adjustment",
    };
  }

  // Generic standalone/gateway models: offer standard 4-tier control safely
  return {
    supported: true,
    levels: ["off", "low", "medium", "high"],
    defaultLevel: "off",
  };
}

export function isReasoningLevel(value: unknown): value is ReasoningLevel {
  return typeof value === "string" && (REASONING_LEVELS as readonly string[]).includes(value);
}

/** API version tokens (e.g. Anthropic `2023-06-01`, Gemini `v1beta`) are bounded and path-safe. */
export const API_VERSION_TOKEN_RE = /^[A-Za-z0-9._-]{1,32}$/;

export function isValidApiVersion(value: unknown): value is string {
  return typeof value === "string" && API_VERSION_TOKEN_RE.test(value);
}
