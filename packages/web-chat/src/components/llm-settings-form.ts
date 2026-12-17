/**
 * Pure state/validation helpers for the standalone Model API settings form.
 *
 * Kept dependency-free from React/DOM so the reducer-like helpers can be unit
 * tested with `node --test` without a DOM environment. Runtime imports come
 * only from the shared `@chat-sop/provider-plugins` descriptor module.
 */
import {
  API_PROTOCOL_DESCRIPTORS,
  CLIENT_COMPATIBILITY_PROFILES,
  REASONING_LEVELS,
  getApiProtocolDescriptor,
  isApiProtocol,
  isClientCompatibilityProfile,
  isReasoningLevel,
  isValidApiVersion,
  type ApiProtocol,
  type ClientCompatibilityProfile,
  type ModelMetadataEntry,
  type ProviderModulePublicState,
  type ReasoningLevel,
} from "@chat-sop/provider-plugins";
import type { DiscoveredLlmModel, HealthInfo, ModelConnectionFields } from "../api";

export {
  API_PROTOCOL_DESCRIPTORS,
  CLIENT_COMPATIBILITY_PROFILES,
  REASONING_LEVELS,
  getApiProtocolDescriptor,
};

/** Hard limits mirrored from the backend header sanitizer (`model-gateway.ts`). */
export const MAX_CUSTOM_HEADER_COUNT = 32;
export const MAX_CUSTOM_HEADER_NAME_LENGTH = 128;
export const MAX_CUSTOM_HEADER_VALUE_LENGTH = 8_192;
export const MAX_CUSTOM_HEADER_TOTAL_BYTES = 16_384;
export const MAX_MODEL_METADATA_NUMBER = 10_000_000;

const RFC_TOKEN_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
// CR, LF, NUL and every other control character except horizontal tab are rejected;
// non ISO-8859-1 characters are rejected as well (same rule as the backend).
const INVALID_HEADER_VALUE_RE = /[\u0000-\u0008\u000a-\u001f\u007f]|[^\u0000-\u00ff]/;

/** Headers owned by the transport layer or by the wire protocol's authentication scheme. */
export const RESERVED_CUSTOM_HEADERS: ReadonlySet<string> = new Set([
  "host",
  "content-length",
  "transfer-encoding",
  "connection",
  "keep-alive",
  "proxy-connection",
  "proxy-authenticate",
  "proxy-authorization",
  "upgrade",
  "te",
  "trailer",
  "cookie",
  "set-cookie",
  "authorization",
  "x-api-key",
  "api-key",
  "x-goog-api-key",
  "anthropic-version",
  "content-type",
  "accept-encoding",
]);

export type LlmFieldErrorCode =
  | "baseUrl.required"
  | "baseUrl.invalid"
  | "baseUrl.protocol"
  | "apiKey.required"
  | "apiKey.requiredAfterClear"
  | "apiKey.requiredAfterConnectionChange"
  | "apiVersion.invalid"
  | "models.empty"
  | "defaultModel.required"
  | "defaultModel.notInList"
  | "headers.syntax"
  | "headers.invalidName"
  | "headers.reservedName"
  | "headers.duplicate"
  | "headers.valueTooLong"
  | "headers.invalidValue"
  | "headers.tooMany"
  | "headers.tooLarge"
  | "metadata.contextWindow.invalid"
  | "metadata.contextWindow.tooLarge"
  | "metadata.maxTokens.invalid"
  | "metadata.maxTokens.tooLarge"
  | "metadata.maxTokens.exceedsContextWindow";

export interface LlmFieldError {
  code: LlmFieldErrorCode;
  line?: number;
  name?: string;
  max?: number;
}

export interface ModelMetadataFieldErrors {
  contextWindow?: LlmFieldError;
  maxOutputTokens?: LlmFieldError;
}

export interface LlmFormFieldErrors {
  baseUrl?: LlmFieldError;
  apiKey?: LlmFieldError;
  apiVersion?: LlmFieldError;
  models?: LlmFieldError;
  defaultModel?: LlmFieldError;
  headers?: LlmFieldError;
  metadata?: Record<string, ModelMetadataFieldErrors>;
}

/** Text draft for the per-model capability override of one model id. */
export interface ModelMetadataDraft {
  contextWindow: string;
  maxTokens: string;
  reasoning: "" | "true" | "false";
}

export interface LlmSettingsFormState {
  apiProtocol: ApiProtocol;
  apiVersion: string;
  baseUrl: string;
  apiKey: string;
  /** User explicitly asked to remove the stored key on save (until a new key is typed / save succeeds). */
  clearApiKey: boolean;
  modelsText: string;
  defaultModel: string;
  clientCompatibility: ClientCompatibilityProfile;
  /** "" = leave unset (server keeps whatever was saved before / default). */
  reasoningLevel: ReasoningLevel | "";
  modelMetadataDrafts: Record<string, ModelMetadataDraft>;
  /** New header lines (`Name: Value` per line); write-only, never seeded from saved values. */
  headersText: string;
  /** User explicitly asked to remove all saved custom headers on save. */
  headersCleared: boolean;
}

/** Seedable snapshot extracted from `/api/health` (full replacement for form state on open). */
export interface LlmSettingsFormSnapshot {
  customBaseUrl: string;
  customApiKey: string;
  customModelsText: string;
  customApiProtocol: ApiProtocol;
  customApiVersion: string;
  customDefaultModel: string;
  customClientCompatibility: ClientCompatibilityProfile;
  customReasoningLevel: ReasoningLevel | "";
  customContextWindow?: number;
  customMaxOutputTokens?: number;
  customModelMetadata: Record<string, ModelMetadataEntry>;
  hasSavedCustomHeaders: boolean;
  savedCustomHeaderNames: string[];
  softTokenLimit: number;
  autoRolloverBaton: boolean;
  carryoverTurns: number;
  sopHubDir: string;
  workspaceRootDir: string;
}

/** Persisted (public) state of the `openai-compatible` module relevant to the form. */
export interface SavedCustomApiState {
  apiProtocol: ApiProtocol;
  apiVersion: string;
  baseUrl: string;
  defaultModel: string;
  models: string[];
  apiKeySaved: boolean;
  clientCompatibility: ClientCompatibilityProfile;
  reasoningLevel: ReasoningLevel | "";
  modelMetadata: Record<string, ModelMetadataEntry>;
  headerNames: string[];
}

export interface CustomApiSavePayload extends ModelConnectionFields {
  enabled?: boolean;
  defaultModel?: string;
  baseUrl?: string;
  apiKey?: string;
  models?: string[];
  clearApiKey?: boolean;
}

export type ModelDiscoveryPayload = ModelConnectionFields & {
  baseUrl: string;
  apiKey?: string;
};

export interface CustomApiValidationContext {
  enableAfterSave: boolean;
  hasSavedApiKey: boolean;
  savedBaseUrl: string;
  savedApiProtocol: ApiProtocol;
  savedDefaultModel: string;
}

export interface ModelDiscoveryContext {
  hasSavedApiKey: boolean;
  savedBaseUrl: string;
  savedApiProtocol: ApiProtocol;
  savedApiVersion?: string;
  hasSavedHeaders: boolean;
}

/** Backend default context window (model-gateway `DEFAULT_CONTEXT_WINDOW`). */
export const DEFAULT_CONTEXT_WINDOW = 128_000;
/** Backend default max output tokens (model-gateway `DEFAULT_MAX_TOKENS`). */
export const DEFAULT_MAX_TOKENS = 8_192;

export interface CustomApiValidationResult {
  payload: CustomApiSavePayload | null;
  errors: LlmFormFieldErrors;
}

export interface ModelDiscoveryValidationResult {
  payload: ModelDiscoveryPayload | null;
  errors: LlmFormFieldErrors;
}

export interface ModelDiscoveryUiState {
  status: "idle" | "loading" | "success" | "empty" | "error";
  /** Candidates from the last successful discovery; retained across later errors. */
  models: DiscoveredLlmModel[];
  /** `discoveryConnectionSignature(state)` of the draft the candidates were discovered for. */
  signature?: string;
  error?: string;
  warnings?: string[];
  endpoint?: string;
}

// ---------------------------------------------------------------------------
// Saved state extraction
// ---------------------------------------------------------------------------

/**
 * Client compatibility presets only change request headers. They are NOT an OAuth/CLI login and
 * never grant official CLI entitlements; the UI must always show this caveat next to the select.
 */
export const CLIENT_COMPATIBILITY_CAVEAT_ZH =
  "仅更改请求头，不是 OAuth/CLI 登录，不提供官方 CLI 专属权益。";
export const CLIENT_COMPATIBILITY_CAVEAT_EN =
  "Only changes request headers — this is not an OAuth/CLI login and grants no official CLI-exclusive benefits.";

export function isLoopbackBaseUrl(raw: string): boolean {
  return /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(\/|$)/i.test(raw.trim());
}

function originOfUrl(raw: string): string {
  try {
    return new URL(raw.trim()).origin;
  } catch {
    return "";
  }
}

/**
 * Reads the persisted public state of the standalone Model API module. Falls back to
 * `health.llm` only when the module list has no `openai-compatible` slot and the active
 * mode is itself `openai-compatible`. Never invents a hardcoded model name.
 */
export function extractSavedCustomApiState(health: HealthInfo): SavedCustomApiState {
  const customMod = health.modules?.find((m) => m.id === "openai-compatible");
  const llmIsCustom = health.llm.mode === "openai-compatible";
  const llm = health.llm;

  const apiProtocol: ApiProtocol = isApiProtocol(customMod?.apiProtocol)
    ? customMod.apiProtocol
    : !customMod && llmIsCustom && isApiProtocol(llm.apiProtocol)
      ? llm.apiProtocol
      : "openai-completions";

  const apiVersion = customMod
    ? customMod.apiVersion || ""
    : llmIsCustom
      ? llm.apiVersion || ""
      : "";

  const baseUrl = (customMod?.baseUrl || (llmIsCustom ? llm.baseUrl : "") || "").trim();

  const moduleModels = Array.isArray(customMod?.models)
    ? customMod.models.map((m) => String(m).trim()).filter(Boolean)
    : [];
  const models =
    moduleModels.length > 0
      ? moduleModels
      : llmIsCustom && llm.model
        ? [String(llm.model).trim()].filter(Boolean)
        : [];

  const moduleDefaultModel = (customMod?.defaultModel || "").trim();
  const llmDefaultModel = llmIsCustom ? (llm.model || "").trim() : "";
  // Prefer the persisted module default; only fall back to the live runtime model (never a
  // hardcoded vendor model name).
  const defaultModel = moduleDefaultModel || llmDefaultModel;

  const clientCompatibility: ClientCompatibilityProfile = isClientCompatibilityProfile(
    customMod?.clientCompatibility,
  )
    ? customMod.clientCompatibility
    : !customMod && llmIsCustom && isClientCompatibilityProfile(llm.clientCompatibility)
      ? llm.clientCompatibility
      : "default";

  const reasoningLevel: ReasoningLevel | "" = isReasoningLevel(customMod?.reasoningLevel)
    ? customMod.reasoningLevel
    : !customMod && llmIsCustom && isReasoningLevel(llm.reasoningLevel)
      ? llm.reasoningLevel
      : "";

  const rawMetadata =
    customMod?.modelMetadata ??
    (!customMod && llmIsCustom ? llm.modelMetadata : undefined) ??
    {};
  const modelMetadata: Record<string, ModelMetadataEntry> = {};
  for (const [id, entry] of Object.entries(rawMetadata)) {
    if (!entry || typeof entry !== "object") continue;
    modelMetadata[id] = { ...entry };
  }

  const rawHeaderNames =
    customMod?.headerNames ?? (!customMod && llmIsCustom ? llm.headerNames : undefined) ?? [];
  const headerNames = rawHeaderNames.map((n) => String(n));

  const apiKeySaved = customMod
    ? Boolean(customMod.hasApiKey)
    : llmIsCustom
      ? Boolean(llm.hasApiKey)
      : false;

  return {
    apiProtocol,
    apiVersion,
    baseUrl,
    defaultModel,
    models,
    apiKeySaved,
    clientCompatibility,
    reasoningLevel,
    modelMetadata,
    headerNames,
  };
}

// ---------------------------------------------------------------------------
// Form state construction
// ---------------------------------------------------------------------------

export function createEmptyMetadataDraft(): ModelMetadataDraft {
  return { contextWindow: "", maxTokens: "", reasoning: "" };
}

export function metadataDraftsFromEntries(
  entries: Record<string, ModelMetadataEntry> | undefined | null,
): Record<string, ModelMetadataDraft> {
  const drafts: Record<string, ModelMetadataDraft> = {};
  if (!entries) return drafts;
  for (const [rawId, entry] of Object.entries(entries)) {
    const id = String(rawId).trim();
    if (!id || !entry || typeof entry !== "object") continue;
    drafts[id] = {
      contextWindow:
        typeof entry.contextWindow === "number" && Number.isFinite(entry.contextWindow)
          ? String(entry.contextWindow)
          : "",
      maxTokens:
        typeof entry.maxTokens === "number" && Number.isFinite(entry.maxTokens)
          ? String(entry.maxTokens)
          : "",
      reasoning: entry.reasoning === true ? "true" : entry.reasoning === false ? "false" : "",
    };
  }
  return drafts;
}

export function createInitialLlmSettingsFormState(): LlmSettingsFormState {
  return {
    apiProtocol: "openai-completions",
    apiVersion: "",
    baseUrl: "",
    apiKey: "",
    clearApiKey: false,
    modelsText: "",
    defaultModel: "",
    clientCompatibility: "default",
    reasoningLevel: "",
    modelMetadataDrafts: {},
    headersText: "",
    headersCleared: false,
  };
}

export function createLlmSettingsFormState(
  snapshot: LlmSettingsFormSnapshot,
): LlmSettingsFormState {
  const modelMetadataDrafts = metadataDraftsFromEntries(snapshot.customModelMetadata);
  const defaultModel = (snapshot.customDefaultModel || "").trim();
  if (defaultModel) {
    const draft = modelMetadataDrafts[defaultModel] ?? createEmptyMetadataDraft();
    if (
      !draft.contextWindow &&
      typeof snapshot.customContextWindow === "number" &&
      Number.isFinite(snapshot.customContextWindow)
    ) {
      draft.contextWindow = String(snapshot.customContextWindow);
    }
    if (
      !draft.maxTokens &&
      typeof snapshot.customMaxOutputTokens === "number" &&
      Number.isFinite(snapshot.customMaxOutputTokens)
    ) {
      draft.maxTokens = String(snapshot.customMaxOutputTokens);
    }
    if (draft.contextWindow || draft.maxTokens || draft.reasoning) {
      modelMetadataDrafts[defaultModel] = draft;
    }
  }
  return {
    apiProtocol: isApiProtocol(snapshot.customApiProtocol)
      ? snapshot.customApiProtocol
      : "openai-completions",
    apiVersion: snapshot.customApiVersion || "",
    baseUrl: snapshot.customBaseUrl || "",
    apiKey: "",
    clearApiKey: false,
    modelsText: snapshot.customModelsText || "",
    defaultModel,
    clientCompatibility: isClientCompatibilityProfile(snapshot.customClientCompatibility)
      ? snapshot.customClientCompatibility
      : "default",
    reasoningLevel: isReasoningLevel(snapshot.customReasoningLevel)
      ? snapshot.customReasoningLevel
      : "",
    modelMetadataDrafts,
    // Saved header values are write-only and never exposed, so the text box always starts empty.
    headersText: "",
    headersCleared: false,
  };
}

export function metadataDraftFor(state: LlmSettingsFormState, modelId: string): ModelMetadataDraft {
  const key = (modelId || "").trim();
  if (!key) return createEmptyMetadataDraft();
  return state.modelMetadataDrafts[key] ?? createEmptyMetadataDraft();
}

export function withMetadataDraft(
  state: LlmSettingsFormState,
  modelId: string,
  patch: Partial<ModelMetadataDraft>,
): LlmSettingsFormState {
  const key = (modelId || "").trim();
  if (!key) return state;
  const current = state.modelMetadataDrafts[key] ?? createEmptyMetadataDraft();
  return {
    ...state,
    modelMetadataDrafts: {
      ...state.modelMetadataDrafts,
      [key]: { ...current, ...patch },
    },
  };
}

/** Identity of the inputs that determine a model-discovery request's endpoint/credentials. */
export function discoveryConnectionSignature(state: LlmSettingsFormState): string {
  return JSON.stringify({
    apiProtocol: state.apiProtocol,
    baseUrl: state.baseUrl.trim(),
    apiVersion: state.apiVersion.trim(),
    clientCompatibility: state.clientCompatibility,
    apiKey: state.apiKey,
    headersText: state.headersText,
    headersCleared: state.headersCleared,
  });
}

export interface CustomFormPatchResult {
  state: LlmSettingsFormState;
  /** True when an origin/protocol change dropped typed header text / a pending clear. */
  clearedHeaders: boolean;
  /** Model ids whose metadata drafts were pruned because they are no longer configured. */
  prunedMetadataModels: string[];
  /** True when anything affecting model discovery changed (callers must invalidate results). */
  discoveryConnectionChanged: boolean;
}

/**
 * Applies a field patch to the custom API draft with the safety side effects:
 * - changing the wire protocol or moving to a *valid, different* endpoint origin clears typed
 *   custom-header text (and a pending header-clear), so header secrets never linger or get
 *   silently carried to a new endpoint. Transient invalid/empty URL edits (typing/deleting a URL)
 *   never wipe header text;
 * - removing a model from the id list prunes its capability draft so stale validation errors can
 *   never silently block a save.
 */
export function applyCustomFormPatch(
  state: LlmSettingsFormState,
  patch: Partial<LlmSettingsFormState>,
  baseline?: { baseUrl?: string },
): CustomFormPatchResult {
  const next: LlmSettingsFormState = { ...state, ...patch };
  let clearedHeaders = false;
  const protocolChanged =
    patch.apiProtocol !== undefined && patch.apiProtocol !== state.apiProtocol;
  const nextOrigin = originOfUrl(patch.baseUrl ?? state.baseUrl);
  const prevOrigin = originOfUrl(state.baseUrl);
  const baselineOrigin = originOfUrl(baseline?.baseUrl ?? "");
  // Only a valid new origin can clear header secrets:
  // - valid previous origin -> valid different origin, or
  // - previous URL was transiently cleared/invalid -> valid origin differing from the saved
  //   baseline origin (covers "delete the URL, then type a different endpoint").
  const originChanged =
    nextOrigin !== "" &&
    ((prevOrigin !== "" && prevOrigin !== nextOrigin) ||
      (prevOrigin === "" && baselineOrigin !== "" && baselineOrigin !== nextOrigin));
  if ((protocolChanged || originChanged) && (next.headersText !== "" || next.headersCleared)) {
    next.headersText = "";
    next.headersCleared = false;
    clearedHeaders = true;
  }
  let prunedMetadataModels: string[] = [];
  if ("modelsText" in patch || "defaultModel" in patch) {
    const models = new Set(parseModelIds(next.modelsText));
    const keep = next.defaultModel.trim();
    const keptDrafts: Record<string, ModelMetadataDraft> = {};
    for (const [id, draft] of Object.entries(next.modelMetadataDrafts)) {
      if (models.has(id) || (keep && id === keep)) {
        keptDrafts[id] = draft;
      } else {
        prunedMetadataModels.push(id);
      }
    }
    if (prunedMetadataModels.length > 0) next.modelMetadataDrafts = keptDrafts;
  }
  return {
    state: next,
    clearedHeaders,
    prunedMetadataModels,
    discoveryConnectionChanged:
      discoveryConnectionSignature(state) !== discoveryConnectionSignature(next),
  };
}

/**
 * Concurrent-safe module merge: replace only the module entries a mutation actually affected
 * (using that response's snapshot for those ids) and keep every other module entry as-is, so a
 * late response from an older request can never clobber a newer module state.
 *
 * Cross-card derivation: `lockedAsLastActive` is computed by the backend from the whole module
 * set, so it is refreshed for every card from the latest snapshot even when that card's own
 * state is preserved.
 */
export function mergeAffectedModules(
  previous: ProviderModulePublicState[] | undefined,
  incoming: ProviderModulePublicState[] | undefined,
  affectedIds?: readonly string[],
): ProviderModulePublicState[] | undefined {
  if (!incoming) return previous;
  if (!previous) return incoming;
  if (!affectedIds) return incoming;
  if (affectedIds.length === 0) return previous;
  const affected = new Set(affectedIds);
  const incomingById = new Map(incoming.map((m) => [m.id as string, m]));
  let changed = false;
  const merged = previous.map((entry) => {
    const incomingEntry = incomingById.get(entry.id);
    if (affected.has(entry.id)) {
      if (!incomingEntry) return entry;
      changed = true;
      return incomingEntry;
    }
    // Unaffected card: keep its newer state, but pick up the derived cross-card lock flag.
    if (
      incomingEntry &&
      Boolean(incomingEntry.lockedAsLastActive) !== Boolean(entry.lockedAsLastActive)
    ) {
      changed = true;
      return { ...entry, lockedAsLastActive: incomingEntry.lockedAsLastActive };
    }
    return entry;
  });
  for (const entry of incoming) {
    if (!affected.has(entry.id)) continue;
    if (previous.some((p) => p.id === entry.id)) continue;
    merged.push(entry);
    changed = true;
  }
  return changed ? merged : previous;
}

/**
 * Pure health reducer used by App for mutation responses. Applies `llm` / `providers` / fresh
 * `tokenOptimization` + `kernelConfig`, and merges `modules` only for `moduleIds` when given
 * (concurrent-safe; a late response cannot clobber another module's state).
 */
export function applyHealthMutationPatch(
  health: HealthInfo,
  patch: LlmHealthMutationPatch,
): HealthInfo {
  const next: HealthInfo = { ...health };
  if (patch.llm) next.llm = patch.llm;
  if (patch.providers) next.providers = patch.providers;
  if (patch.tokenOptimization) next.tokenOptimization = patch.tokenOptimization;
  if (patch.kernelConfig) next.kernelConfig = patch.kernelConfig;
  if (patch.modules) {
    next.modules = patch.moduleIds
      ? mergeAffectedModules(health.modules, patch.modules, patch.moduleIds)
      : patch.modules;
  }
  return next;
}

/**
 * Re-bases the editable form on a freshly saved module projection: the draft now mirrors the
 * persisted state (models include the default, normalized metadata, secret input cleared).
 */
export function rebaseCustomApiFormAfterSave(
  state: LlmSettingsFormState,
  module: ProviderModulePublicState | null | undefined,
): LlmSettingsFormState {
  const base: LlmSettingsFormState = {
    ...state,
    apiKey: "",
    clearApiKey: false,
    // Saved header values are write-only: never keep secret text in the draft after a save.
    headersText: "",
    headersCleared: false,
  };
  if (!module) return base;
  return {
    ...base,
    apiProtocol: isApiProtocol(module.apiProtocol) ? module.apiProtocol : state.apiProtocol,
    apiVersion: module.apiVersion ?? "",
    baseUrl: module.baseUrl ?? state.baseUrl,
    clientCompatibility: isClientCompatibilityProfile(module.clientCompatibility)
      ? module.clientCompatibility
      : "default",
    reasoningLevel: isReasoningLevel(module.reasoningLevel) ? module.reasoningLevel : "",
    modelsText:
      Array.isArray(module.models) && module.models.length > 0
        ? module.models.join(", ")
        : state.modelsText,
    defaultModel: (module.defaultModel || "").trim() || state.defaultModel,
    modelMetadataDrafts: metadataDraftsFromEntries(module.modelMetadata ?? {}),
  };
}

// ---------------------------------------------------------------------------
// Parsing / validation primitives
// ---------------------------------------------------------------------------

export function parseModelIds(text: string): string[] {
  const seen = new Set<string>();
  const models: string[] = [];
  for (const part of String(text || "").split(/[,\n]+/)) {
    const id = part.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    models.push(id);
  }
  return models;
}

function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    bytes += cp <= 0x7f ? 1 : cp <= 0x7ff ? 2 : cp <= 0xffff ? 3 : 4;
  }
  return bytes;
}

/**
 * Parses the `Name: Value` per-line custom headers textarea. Mirrors the backend sanitizer:
 * RFC token names, reserved/transport-managed headers rejected, no CR/LF/control chars or
 * non-Latin-1 characters in values, bounded count/size. Error objects never include the value.
 */
export function parseCustomHeadersText(text: string): {
  headers: Record<string, string>;
  error: LlmFieldError | null;
} {
  const headers: Record<string, string> = {};
  const seen = new Map<string, number>();
  let totalBytes = 0;
  let count = 0;
  const lines = String(text || "").split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1;
    const raw = lines[i];
    if (!raw.trim()) continue;
    const colon = raw.indexOf(":");
    if (colon < 0) return { headers, error: { code: "headers.syntax", line: lineNo } };
    const name = raw.slice(0, colon).trim();
    const value = raw.slice(colon + 1).trim();
    const lower = name.toLowerCase();
    if (
      !name ||
      name.length > MAX_CUSTOM_HEADER_NAME_LENGTH ||
      !RFC_TOKEN_RE.test(name) ||
      lower === "__proto__"
    ) {
      return {
        headers,
        error: { code: "headers.invalidName", line: lineNo, name: name.slice(0, 40) },
      };
    }
    if (RESERVED_CUSTOM_HEADERS.has(lower)) {
      return {
        headers,
        error: { code: "headers.reservedName", line: lineNo, name: name.slice(0, 60) },
      };
    }
    if (value.length > MAX_CUSTOM_HEADER_VALUE_LENGTH) {
      return {
        headers,
        error: { code: "headers.valueTooLong", line: lineNo, name: name.slice(0, 60) },
      };
    }
    if (INVALID_HEADER_VALUE_RE.test(value)) {
      return {
        headers,
        error: { code: "headers.invalidValue", line: lineNo, name: name.slice(0, 60) },
      };
    }
    if (seen.has(lower)) {
      return {
        headers,
        error: { code: "headers.duplicate", line: lineNo, name: name.slice(0, 60) },
      };
    }
    if (count >= MAX_CUSTOM_HEADER_COUNT) {
      return { headers, error: { code: "headers.tooMany", max: MAX_CUSTOM_HEADER_COUNT } };
    }
    const size = utf8ByteLength(name) + utf8ByteLength(value) + 4;
    if (totalBytes + size > MAX_CUSTOM_HEADER_TOTAL_BYTES) {
      return { headers, error: { code: "headers.tooLarge", max: MAX_CUSTOM_HEADER_TOTAL_BYTES } };
    }
    totalBytes += utf8ByteLength(name) + utf8ByteLength(value);
    count += 1;
    seen.set(lower, lineNo);
    headers[name] = value;
  }
  return { headers, error: null };
}

function hasHeaderInput(text: string): boolean {
  return String(text || "")
    .split(/\r?\n/)
    .some((line) => line.trim().length > 0);
}

function parsePositiveIntText(
  text: string,
): { value?: number; error?: "invalid" | "tooLarge" } {
  const trimmed = String(text || "").trim();
  if (!trimmed) return {};
  if (!/^\d+$/.test(trimmed)) return { error: "invalid" };
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value <= 0) return { error: "invalid" };
  if (value > MAX_MODEL_METADATA_NUMBER) return { error: "tooLarge" };
  return { value };
}

export function buildModelMetadataFromDrafts(drafts: Record<string, ModelMetadataDraft>): {
  metadata: Record<string, ModelMetadataEntry>;
  errors: Record<string, ModelMetadataFieldErrors>;
} {
  const metadata: Record<string, ModelMetadataEntry> = {};
  const errors: Record<string, ModelMetadataFieldErrors> = {};
  for (const [rawId, draft] of Object.entries(drafts)) {
    const id = String(rawId).trim();
    if (!id || id === "__proto__" || id === "constructor" || id === "prototype") continue;
    const fieldErrors: ModelMetadataFieldErrors = {};
    const contextWindow = parsePositiveIntText(draft.contextWindow);
    const maxTokens = parsePositiveIntText(draft.maxTokens);
    if (contextWindow.error === "invalid") {
      fieldErrors.contextWindow = { code: "metadata.contextWindow.invalid" };
    } else if (contextWindow.error === "tooLarge") {
      fieldErrors.contextWindow = { code: "metadata.contextWindow.tooLarge" };
    }
    if (maxTokens.error === "invalid") {
      fieldErrors.maxOutputTokens = { code: "metadata.maxTokens.invalid" };
    } else if (maxTokens.error === "tooLarge") {
      fieldErrors.maxOutputTokens = { code: "metadata.maxTokens.tooLarge" };
    }
    // Without an explicit context-window override the backend falls back to its 128k default,
    // so maxTokens must still fit inside that budget. Discovered (unpersisted) context windows
    // are deliberately NOT used here: only what will actually be saved counts.
    const effectiveContextWindow = contextWindow.value ?? DEFAULT_CONTEXT_WINDOW;
    if (
      !fieldErrors.contextWindow &&
      !fieldErrors.maxOutputTokens &&
      maxTokens.value !== undefined &&
      maxTokens.value > effectiveContextWindow
    ) {
      fieldErrors.maxOutputTokens = { code: "metadata.maxTokens.exceedsContextWindow" };
    }
    if (Object.keys(fieldErrors).length > 0) {
      errors[id] = fieldErrors;
      continue;
    }
    const entry: ModelMetadataEntry = {};
    if (contextWindow.value !== undefined) entry.contextWindow = contextWindow.value;
    if (maxTokens.value !== undefined) entry.maxTokens = maxTokens.value;
    if (draft.reasoning === "true") entry.reasoning = true;
    else if (draft.reasoning === "false") entry.reasoning = false;
    if (Object.keys(entry).length > 0) metadata[id] = entry;
  }
  return { metadata, errors };
}

function validateBaseUrl(raw: string): LlmFieldError | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return { code: "baseUrl.required" };
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { code: "baseUrl.invalid" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { code: "baseUrl.protocol" };
  }
  if (!url.hostname) return { code: "baseUrl.invalid" };
  return undefined;
}

/**
 * Client mirror of the backend `normalizeBaseUrlForProtocol` (used by model discovery to decide
 * whether a saved key/header may be reused). A full normalized-URL comparison — not just the
 * origin — is required: path changes and, for host-only Gemini URLs, API-version changes alter
 * the request endpoint. Returns "" for empty/invalid input.
 */
export function normalizeBaseUrlForProtocolClient(
  baseUrl: string,
  protocol: ApiProtocol,
  apiVersion?: string,
): string {
  const trimmed = String(baseUrl || "").trim();
  if (!trimmed) return "";
  if (apiVersion !== undefined && apiVersion !== "") {
    if (!isValidApiVersion(String(apiVersion).trim())) return "";
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return "";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "";
  let pathname = url.pathname.replace(/\/+$/, "");
  if (protocol === "openai-completions" || protocol === "openai-responses") {
    if (!pathname) pathname = "/v1";
  } else if (protocol === "anthropic-messages") {
    if (pathname === "/v1" || pathname.endsWith("/v1")) pathname = pathname.slice(0, -3);
  } else if (protocol === "google-generative-ai") {
    if (!pathname) {
      const version = (apiVersion || "").trim().replace(/^\/+|\/+$/g, "") || "v1beta";
      pathname = `/${version}`;
    }
  }
  return `${url.protocol}//${url.host}${pathname}`;
}

/** Builds the PATCH payload for `openai-compatible`, or returns field errors without a payload. */
export function buildCustomApiSavePayload(
  state: LlmSettingsFormState,
  context: CustomApiValidationContext,
): CustomApiValidationResult {
  const errors: LlmFormFieldErrors = {};
  const baseUrl = state.baseUrl.trim();
  const baseUrlError = validateBaseUrl(baseUrl);
  if (baseUrlError) errors.baseUrl = baseUrlError;

  const apiVersion = state.apiVersion.trim();
  if (apiVersion && !isValidApiVersion(apiVersion)) {
    errors.apiVersion = { code: "apiVersion.invalid" };
  }

  const models = parseModelIds(state.modelsText);
  if (models.length === 0) errors.models = { code: "models.empty" };

  const defaultModel = state.defaultModel.trim();
  const savedDefaultModel = (context.savedDefaultModel || "").trim();
  if (!defaultModel) {
    errors.defaultModel = { code: "defaultModel.required" };
  } else if (
    models.length > 0 &&
    !models.includes(defaultModel) &&
    defaultModel !== savedDefaultModel
  ) {
    errors.defaultModel = { code: "defaultModel.notInList" };
  }

  const headersHaveInput = hasHeaderInput(state.headersText);
  let headersToSend: Record<string, string> | undefined;
  if (headersHaveInput) {
    const parsedHeaders = parseCustomHeadersText(state.headersText);
    if (parsedHeaders.error) errors.headers = parsedHeaders.error;
    else headersToSend = parsedHeaders.headers;
  } else if (state.headersCleared) {
    headersToSend = {};
  }

  // Only drafts for models that are still part of this configuration may be validated/sent.
  // Stale drafts for removed models must never silently block a save (they are dropped).
  const metadataModels = new Set(models);
  if (defaultModel) metadataModels.add(defaultModel);
  const draftsToValidate: Record<string, ModelMetadataDraft> = {};
  for (const [rawId, draft] of Object.entries(state.modelMetadataDrafts)) {
    if (metadataModels.has(rawId.trim())) draftsToValidate[rawId] = draft;
  }
  const metadataResult = buildModelMetadataFromDrafts(draftsToValidate);
  if (Object.keys(metadataResult.errors).length > 0) errors.metadata = metadataResult.errors;

  const typedKey = state.apiKey.trim();
  // A pending explicit clear is a valid save on its own (the backend removes the stored key and
  // disables a remote slot that can no longer authenticate), so it suppresses the key requirement.
  if (
    context.enableAfterSave &&
    !baseUrlError &&
    !typedKey &&
    !state.clearApiKey &&
    !isLoopbackBaseUrl(baseUrl)
  ) {
    const hasSavedConfig =
      Boolean(context.savedBaseUrl.trim()) || context.hasSavedApiKey;
    const connectionChanged =
      hasSavedConfig &&
      (state.apiProtocol !== context.savedApiProtocol ||
        originOfUrl(baseUrl) !== originOfUrl(context.savedBaseUrl));
    if (connectionChanged) {
      errors.apiKey = { code: "apiKey.requiredAfterConnectionChange" };
    } else if (!context.hasSavedApiKey) {
      errors.apiKey = { code: "apiKey.required" };
    }
  }

  if (Object.keys(errors).length > 0) return { payload: null, errors };

  const payload: CustomApiSavePayload = {
    enabled: context.enableAfterSave,
    apiProtocol: state.apiProtocol,
    apiVersion,
    baseUrl,
    models,
    defaultModel,
    clientCompatibility: state.clientCompatibility,
    // Always send the metadata map so clearing a field on disk works ({} removes all overrides).
    modelMetadata: metadataResult.metadata,
    // Always send reasoningLevel: the unset option explicitly clears any saved level (null).
    reasoningLevel: state.reasoningLevel ? state.reasoningLevel : null,
    ...(typedKey ? { apiKey: typedKey } : {}),
    ...(state.clearApiKey && !typedKey ? { clearApiKey: true } : {}),
    ...(headersToSend !== undefined ? { headers: headersToSend } : {}),
  };
  return { payload, errors };
}

/** Builds the request for `POST /api/config/llm/models/discover` (never mutates saved state). */
export function buildModelDiscoveryPayload(
  state: LlmSettingsFormState,
  context: ModelDiscoveryContext,
): ModelDiscoveryValidationResult {
  const errors: LlmFormFieldErrors = {};
  const baseUrl = state.baseUrl.trim();
  const baseUrlError = validateBaseUrl(baseUrl);
  if (baseUrlError) errors.baseUrl = baseUrlError;

  const apiVersion = state.apiVersion.trim();
  if (apiVersion && !isValidApiVersion(apiVersion)) {
    errors.apiVersion = { code: "apiVersion.invalid" };
  }

  const headersHaveInput = hasHeaderInput(state.headersText);
  let headersToSend: Record<string, string> | undefined;
  if (headersHaveInput) {
    const parsedHeaders = parseCustomHeadersText(state.headersText);
    if (parsedHeaders.error) errors.headers = parsedHeaders.error;
    else headersToSend = parsedHeaders.headers;
  }

  const typedKey = state.apiKey.trim();
  // Mirror engine.discoverModels exactly: the saved key/headers may be reused only when the
  // protocol AND the normalized endpoint URL (incl. API-version-dependent Gemini path) match.
  const normalizedNext = normalizeBaseUrlForProtocolClient(baseUrl, state.apiProtocol, apiVersion);
  const normalizedSaved = context.savedBaseUrl
    ? normalizeBaseUrlForProtocolClient(
        context.savedBaseUrl,
        context.savedApiProtocol,
        context.savedApiVersion ?? "",
      )
    : "";
  const connectionChanged =
    state.apiProtocol !== context.savedApiProtocol ||
    normalizedNext.replace(/\/+$/, "") !== normalizedSaved.replace(/\/+$/, "");

  if (headersToSend === undefined) {
    if (state.headersCleared) {
      headersToSend = {};
    } else if (connectionChanged && context.hasSavedHeaders) {
      // Saved headers may be scoped to the old endpoint/protocol; never send them to a new one.
      headersToSend = {};
    }
  }

  if (!baseUrlError && !typedKey && !isLoopbackBaseUrl(baseUrl)) {
    if (state.clearApiKey) {
      errors.apiKey = { code: "apiKey.requiredAfterClear" };
    } else if (context.hasSavedApiKey && connectionChanged) {
      errors.apiKey = { code: "apiKey.requiredAfterConnectionChange" };
    } else if (!context.hasSavedApiKey) {
      errors.apiKey = { code: "apiKey.required" };
    }
  }

  if (Object.keys(errors).length > 0) return { payload: null, errors };

  const payload: ModelDiscoveryPayload = {
    apiProtocol: state.apiProtocol,
    baseUrl,
    apiVersion,
    clientCompatibility: state.clientCompatibility,
    ...(typedKey ? { apiKey: typedKey } : {}),
    ...(headersToSend !== undefined ? { headers: headersToSend } : {}),
  };
  return { payload, errors };
}

/** Endpoint hint shown while editing (mirrors the backend base-URL normalization rules). */
export function buildEndpointPreview(
  baseUrl: string,
  protocol: ApiProtocol,
  apiVersion?: string,
  model?: string,
): string {
  const trimmed = String(baseUrl || "").trim();
  if (!trimmed) return "";
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return "";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "";
  let pathname = url.pathname.replace(/\/+$/, "");
  const origin = `${url.protocol}//${url.host}`;
  switch (protocol) {
    case "openai-completions":
      if (!pathname) pathname = "/v1";
      return `${origin}${pathname}/chat/completions`;
    case "openai-responses":
      if (!pathname) pathname = "/v1";
      return `${origin}${pathname}/responses`;
    case "anthropic-messages":
      if (pathname === "/v1" || pathname.endsWith("/v1")) pathname = pathname.slice(0, -3);
      return `${origin}${pathname}/v1/messages`;
    case "google-generative-ai": {
      if (!pathname) {
        const version = (apiVersion || "").trim().replace(/^\/+|\/+$/g, "") || "v1beta";
        pathname = `/${version}`;
      }
      const modelId = (model || "").trim().replace(/^models\//, "") || "{model}";
      return `${origin}${pathname}/models/${modelId}:generateContent`;
    }
    default:
      return "";
  }
}

// ---------------------------------------------------------------------------
// Context strategy saving
// ---------------------------------------------------------------------------

export interface ContextFormValues {
  softTokenLimit: number;
  autoRolloverBaton: boolean;
  carryoverTurns: number;
  sopHubDir: string;
  workspaceRootDir: string;
}

/** Runtime token-limit facts needed to decide whether a custom threshold will actually apply. */
export interface ContextTokenState {
  mode: "auto" | "manual";
  effectiveLimit?: number;
  recommendedLimit?: number | null;
  profileMatched: boolean;
  activeOverrideLimit?: number | null;
}

export interface ContextSavePayload {
  rolloverSoftTokenLimit: number;
  rolloverSoftTokenMode?: "manual";
  autoRolloverBaton: boolean;
  rolloverCarryoverTurns: number;
  sopHubDir: string | null;
  workspaceRootDir: string | null;
  modelTokenOverride?: { softTokenLimit: number; source: "manual" };
}

export interface ContextSaveResult {
  context?: HealthInfo["kernelConfig"];
  tokenOptimization?: HealthInfo["tokenOptimization"];
}

export interface LlmSettingsSavePayload {
  context?: ContextSavePayload;
}

export interface LlmHealthMutationPatch {
  llm?: HealthInfo["llm"];
  modules?: HealthInfo["modules"];
  providers?: HealthInfo["providers"];
  /** Fresh runtime token rule returned by the mutation (POST /api/config/llm, PATCH module, …). */
  tokenOptimization?: HealthInfo["tokenOptimization"];
  /** Fresh context strategy returned by the mutation. */
  kernelConfig?: HealthInfo["kernelConfig"];
  /**
   * When set, only these module ids are updated from `modules` (concurrent-safe merge). Used by
   * single-module PATCHes so a late response can never clobber another module's newer state.
   */
  moduleIds?: string[];
}

export function contextTokenStateFromHealth(health: HealthInfo | null | undefined): ContextTokenState {
  const opt = health?.tokenOptimization;
  const cfg = health?.kernelConfig;
  const mode: "auto" | "manual" =
    opt?.mode ?? (cfg?.rolloverSoftTokenMode === "manual" ? "manual" : "auto");
  const recommended =
    opt?.profile?.matched && typeof opt.profile.recommendedSoftTokenLimit === "number"
      ? opt.profile.recommendedSoftTokenLimit
      : null;
  const activeOverrideLimit =
    opt?.activeOverride && typeof opt.activeOverride.softTokenLimit === "number"
      ? opt.activeOverride.softTokenLimit
      : null;
  return {
    mode,
    effectiveLimit:
      typeof opt?.effectiveLimit === "number"
        ? opt.effectiveLimit
        : typeof cfg?.rolloverSoftTokenLimit === "number"
          ? cfg.rolloverSoftTokenLimit
          : undefined,
    recommendedLimit: recommended,
    profileMatched: Boolean(opt?.profile?.matched),
    activeOverrideLimit,
  };
}

/**
 * Builds the `POST /api/config/context` body.
 *
 * In `auto` mode a matched model profile (or an active per-model override) always wins over the
 * configured soft limit, so a custom threshold would be silently ignored. When the user picks a
 * value that differs from the auto-resolved effective limit we explicitly switch the mode to
 * `manual`. If a per-model override is still active it takes precedence even in manual mode, so
 * we pin the chosen value onto that override as well (mirrors the Token Optimization panel).
 */
export function buildContextSavePayload(
  values: ContextFormValues,
  tokenState: ContextTokenState,
): ContextSavePayload {
  const chosen = values.softTokenLimit;
  const payload: ContextSavePayload = {
    rolloverSoftTokenLimit: chosen,
    autoRolloverBaton: values.autoRolloverBaton,
    rolloverCarryoverTurns: values.carryoverTurns,
    sopHubDir: values.sopHubDir.trim() || null,
    workspaceRootDir: values.workspaceRootDir.trim() || null,
  };
  const overrideLimit =
    typeof tokenState.activeOverrideLimit === "number" ? tokenState.activeOverrideLimit : null;
  const autoEffective = tokenState.effectiveLimit;
  const autoWouldOverrideChosen =
    tokenState.mode === "auto" &&
    (tokenState.profileMatched === true || overrideLimit !== null) &&
    typeof autoEffective === "number" &&
    chosen !== autoEffective;
  if (autoWouldOverrideChosen) {
    payload.rolloverSoftTokenMode = "manual";
  }
  if (overrideLimit !== null && overrideLimit !== chosen) {
    payload.modelTokenOverride = { softTokenLimit: chosen, source: "manual" };
  }
  return payload;
}

/** Effective limit to write back into the form after a context save (from the response). */
export function resolveContextEffectiveLimit(
  result: ContextSaveResult | void | null | undefined,
  fallback: number,
): number {
  const tokenOpt = result?.tokenOptimization;
  if (tokenOpt && typeof tokenOpt.effectiveLimit === "number" && Number.isFinite(tokenOpt.effectiveLimit)) {
    return tokenOpt.effectiveLimit;
  }
  const context = result?.context;
  if (context && typeof context.rolloverSoftTokenLimit === "number") {
    return context.rolloverSoftTokenLimit;
  }
  return fallback;
}

// ---------------------------------------------------------------------------
// Error formatting (zh / en)
// ---------------------------------------------------------------------------

export function formatLlmFieldError(error: LlmFieldError, isZh: boolean): string {
  switch (error.code) {
    case "baseUrl.required":
      return isZh ? "请填写 Base URL" : "Base URL is required";
    case "baseUrl.invalid":
      return isZh
        ? "Base URL 必须是有效的 http(s) 地址"
        : "Base URL must be a valid http(s) URL";
    case "baseUrl.protocol":
      return isZh
        ? "Base URL 仅支持 http:// 或 https://"
        : "Base URL must use http:// or https://";
    case "apiKey.required":
      return isZh
        ? "该端点需要 API Key（本机 127.0.0.1 / localhost 可留空）"
        : "This endpoint requires an API key (127.0.0.1 / localhost may stay empty)";
    case "apiKey.requiredAfterClear":
      return isZh
        ? "已标记清除已保存的 Key；请先输入新 Key 再保存或获取模型"
        : "The saved key is marked for removal; enter a new key first";
    case "apiKey.requiredAfterConnectionChange":
      return isZh
        ? "Base URL 或 API 协议已变更，请重新输入 API Key"
        : "Base URL or protocol changed; re-enter the API key";
    case "apiVersion.invalid":
      return isZh
        ? "API Version 仅允许 1-32 位字母、数字、点、下划线、连字符"
        : "API version allows only 1-32 letters, digits, dots, underscores or hyphens";
    case "models.empty":
      return isZh ? "至少填写一个模型 ID" : "Enter at least one model ID";
    case "defaultModel.required":
      return isZh ? "请选择默认模型" : "Select a default model";
    case "defaultModel.notInList":
      return isZh
        ? "默认模型必须是模型列表中的一项，或保留已保存的默认模型"
        : "Default model must be listed above or be the previously saved default";
    case "headers.syntax":
      return isZh
        ? `第 ${error.line} 行缺少 ":"，格式应为 Name: Value`
        : `Line ${error.line} is missing ":" (expected Name: Value)`;
    case "headers.invalidName":
      return isZh
        ? `第 ${error.line} 行的请求头名称不合法：${error.name ?? ""}`
        : `Line ${error.line}: invalid header name ${error.name ?? ""}`;
    case "headers.reservedName":
      return isZh
        ? `第 ${error.line} 行：请求头「${error.name ?? ""}」由传输层或协议管理，不能自定义覆盖`
        : `Line ${error.line}: header "${error.name ?? ""}" is managed by the transport/protocol and cannot be overridden`;
    case "headers.duplicate":
      return isZh
        ? `第 ${error.line} 行：请求头「${error.name ?? ""}」重复`
        : `Line ${error.line}: duplicate header "${error.name ?? ""}"`;
    case "headers.valueTooLong":
      return isZh
        ? `第 ${error.line} 行：请求头「${error.name ?? ""}」的值过长`
        : `Line ${error.line}: value of header "${error.name ?? ""}" is too long`;
    case "headers.invalidValue":
      return isZh
        ? `第 ${error.line} 行：请求头「${error.name ?? ""}」的值包含换行或非法字符（仅支持 ISO-8859-1）`
        : `Line ${error.line}: value of header "${error.name ?? ""}" contains invalid characters (ISO-8859-1 only)`;
    case "headers.tooMany":
      return isZh
        ? `自定义请求头数量超过上限（${error.max ?? MAX_CUSTOM_HEADER_COUNT} 个）`
        : `Too many custom headers (max ${error.max ?? MAX_CUSTOM_HEADER_COUNT})`;
    case "headers.tooLarge":
      return isZh
        ? `自定义请求头总长度超过上限（${error.max ?? MAX_CUSTOM_HEADER_TOTAL_BYTES} 字节）`
        : `Custom headers exceed the total size limit (${error.max ?? MAX_CUSTOM_HEADER_TOTAL_BYTES} bytes)`;
    case "metadata.contextWindow.invalid":
      return isZh ? "上下文窗口必须为正整数" : "Context window must be a positive integer";
    case "metadata.contextWindow.tooLarge":
      return isZh
        ? `上下文窗口过大（上限 ${MAX_MODEL_METADATA_NUMBER}）`
        : `Context window is too large (max ${MAX_MODEL_METADATA_NUMBER})`;
    case "metadata.maxTokens.invalid":
      return isZh ? "最大输出必须为正整数" : "Max output tokens must be a positive integer";
    case "metadata.maxTokens.tooLarge":
      return isZh
        ? `最大输出过大（上限 ${MAX_MODEL_METADATA_NUMBER}）`
        : `Max output tokens is too large (max ${MAX_MODEL_METADATA_NUMBER})`;
    case "metadata.maxTokens.exceedsContextWindow":
      return isZh
        ? "最大输出不能大于上下文窗口（未单独设置上下文窗口时按默认 128000 校验）"
        : "Max output tokens cannot exceed the context window (default 128000 when no context override is set)";
    default:
      return isZh ? "输入无效" : "Invalid input";
  }
}
