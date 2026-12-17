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

export type ReasoningLevel = "off" | "low" | "medium" | "high";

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

export const REASONING_LEVELS: readonly ReasoningLevel[] = ["off", "low", "medium", "high"];

export function isReasoningLevel(value: unknown): value is ReasoningLevel {
  return typeof value === "string" && (REASONING_LEVELS as readonly string[]).includes(value);
}

/** API version tokens (e.g. Anthropic `2023-06-01`, Gemini `v1beta`) are bounded and path-safe. */
export const API_VERSION_TOKEN_RE = /^[A-Za-z0-9._-]{1,32}$/;

export function isValidApiVersion(value: unknown): value is string {
  return typeof value === "string" && API_VERSION_TOKEN_RE.test(value);
}
