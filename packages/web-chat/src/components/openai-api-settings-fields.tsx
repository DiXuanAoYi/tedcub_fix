import React, { useState } from "react";
import { ChevronDown, ChevronRight, Loader2, RefreshCw, Trash2 } from "lucide-react";
import type {
  ApiProtocol,
  ClientCompatibilityProfile,
  ReasoningLevel,
} from "@chat-sop/provider-plugins";
import {
  API_PROTOCOL_DESCRIPTORS,
  CLIENT_COMPATIBILITY_CAVEAT_EN,
  CLIENT_COMPATIBILITY_CAVEAT_ZH,
  CLIENT_COMPATIBILITY_PROFILES,
  REASONING_LEVELS,
  buildEndpointPreview,
  formatLlmFieldError,
  getApiProtocolDescriptor,
  metadataDraftFor,
  parseModelIds,
  type LlmFieldError,
  type LlmFormFieldErrors,
  type LlmSettingsFormState,
  type ModelDiscoveryUiState,
  type ModelMetadataDraft,
} from "./llm-settings-form";

const PROTOCOL_HINTS: Record<ApiProtocol, { zh: string; en: string }> = {
  "openai-completions": {
    zh: "OpenAI Chat Completions：请求 {Base URL}/chat/completions，适用于 OpenAI 及大多数兼容端点（DeepSeek、Qwen、Ollama 等）。",
    en: "OpenAI Chat Completions: calls {Base URL}/chat/completions — works with OpenAI and most compatible endpoints (DeepSeek, Qwen, Ollama…).",
  },
  "openai-responses": {
    zh: "OpenAI Responses：请求 {Base URL}/responses，适用于支持 Responses API 的服务。",
    en: "OpenAI Responses: calls {Base URL}/responses — for services that support the Responses API.",
  },
  "anthropic-messages": {
    zh: "Anthropic Messages：请求 {Base URL}/v1/messages；API version 留空时默认 2023-06-01。",
    en: "Anthropic Messages: calls {Base URL}/v1/messages; API version defaults to 2023-06-01 when empty.",
  },
  "google-generative-ai": {
    zh: "Google Gemini 原生 generateContent：请求 {Base URL}/models/{model}:generateContent；Base URL 通常以 /v1beta 结尾，API version 留空时默认 v1beta。",
    en: "Google Gemini native generateContent: calls {Base URL}/models/{model}:generateContent; the base URL usually ends with /v1beta, and API version defaults to v1beta.",
  },
};

const COMPAT_LABELS: Record<ClientCompatibilityProfile, string> = {
  default: "Default (Tedcub UA)",
  "claude-code": "Claude Code CLI (UA)",
  "codex-cli": "Codex CLI (UA)",
  "gemini-cli": "Gemini CLI (UA)",
};

const REASONING_LABELS: Record<ReasoningLevel, string> = {
  off: "Off",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
};

const COMPAT_CAVEAT_ZH = CLIENT_COMPATIBILITY_CAVEAT_ZH;
const COMPAT_CAVEAT_EN = CLIENT_COMPATIBILITY_CAVEAT_EN;

const INPUT_CLASS =
  "w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px] outline-none focus:border-blue-500 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-400";
const INPUT_ERROR_CLASS = "border-rose-300 focus:border-rose-500";
const LABEL_CLASS = "mb-1 block text-[11px] font-medium text-slate-600";

function fieldInputClass(hasError: boolean): string {
  return hasError ? `${INPUT_CLASS} ${INPUT_ERROR_CLASS}` : INPUT_CLASS;
}

function FieldError({
  id,
  error,
  isZh,
}: {
  id: string;
  error: LlmFieldError | undefined;
  isZh: boolean;
}) {
  if (!error) return null;
  return (
    <p id={id} role="alert" className="mt-1 text-[11px] leading-snug text-rose-600">
      {formatLlmFieldError(error, isZh)}
    </p>
  );
}

export interface OpenAiApiSettingsFieldsProps {
  isZh: boolean;
  state: LlmSettingsFormState;
  errors: LlmFormFieldErrors;
  discovery: ModelDiscoveryUiState;
  hasSavedApiKey: boolean;
  savedHeaderNames: string[];
  savedDefaultModel: string;
  available: boolean;
  isFallback: boolean;
  isBusy: boolean;
  isDiscovering: boolean;
  /** Test-only / host override for the advanced disclosure's initial state. */
  initialAdvancedOpen?: boolean;
  onChange: (patch: Partial<LlmSettingsFormState>) => void;
  onMetadataChange: (modelId: string, patch: Partial<ModelMetadataDraft>) => void;
  /** Removes all capability-override drafts for a model (clears a blocking validation state). */
  onClearMetadataDraft: (modelId: string) => void;
  onSave: () => void;
  onToggleFallback: () => void;
  onDiscover: () => void;
  onAddDiscoveredModel: (modelId: string) => void;
}

/**
 * Editor for the single `openai-compatible` module slot: wire protocol, base URL, key lifecycle,
 * API version, discovery, default model selection, compatibility headers and capability overrides.
 */
export function OpenAiApiSettingsFields({
  isZh,
  state,
  errors,
  discovery,
  hasSavedApiKey,
  savedHeaderNames,
  savedDefaultModel,
  available,
  isFallback,
  isBusy,
  isDiscovering,
  initialAdvancedOpen = false,
  onChange,
  onMetadataChange,
  onClearMetadataDraft,
  onSave,
  onToggleFallback,
  onDiscover,
  onAddDiscoveredModel,
}: OpenAiApiSettingsFieldsProps) {
  const [showAdvanced, setShowAdvanced] = useState(initialAdvancedOpen);
  const protocolDescriptor = getApiProtocolDescriptor(state.apiProtocol);
  const listedModels = parseModelIds(state.modelsText);
  const selectedDefault = state.defaultModel.trim();
  const staleDefault =
    selectedDefault !== "" && listedModels.length > 0 && !listedModels.includes(selectedDefault);
  const staleDefaultIsPreserved = staleDefault && selectedDefault === savedDefaultModel.trim();
  const endpointPreview = buildEndpointPreview(
    state.baseUrl,
    state.apiProtocol,
    state.apiVersion.trim(),
    selectedDefault,
  );
  const metadataDraft = metadataDraftFor(state, selectedDefault);
  const metadataFieldErrors = selectedDefault ? errors.metadata?.[selectedDefault] : undefined;
  const metadataDisabled = !selectedDefault || isBusy;
  const hasSavedHeaders = savedHeaderNames.length > 0;
  // Capability-override validation errors for models other than the selected default: rendered
  // outside the collapsed advanced panel so a blocked save is always visible and fixable.
  const otherMetadataErrors = Object.entries(errors.metadata ?? {}).filter(
    ([modelId, entry]) =>
      modelId !== selectedDefault && Boolean(entry.contextWindow || entry.maxOutputTokens),
  );

  return (
    <form
      className="space-y-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        onSave();
      }}
    >
      {/* 1. Wire protocol */}
      <div>
        <label htmlFor="llm-custom-protocol" className={LABEL_CLASS}>
          {isZh ? "API 协议（线协议）" : "API protocol (wire format)"}
        </label>
        <select
          id="llm-custom-protocol"
          value={state.apiProtocol}
          disabled={isBusy}
          onChange={(e) => onChange({ apiProtocol: e.target.value as ApiProtocol })}
          className={`${INPUT_CLASS} font-sans`}
        >
          {API_PROTOCOL_DESCRIPTORS.map((descriptor) => (
            <option key={descriptor.id} value={descriptor.id}>
              {`${isZh ? descriptor.labelZh : descriptor.label} · ${descriptor.id}`}
            </option>
          ))}
        </select>
        <p className="mt-1 text-[10.5px] leading-relaxed text-slate-500">
          {isZh ? PROTOCOL_HINTS[state.apiProtocol].zh : PROTOCOL_HINTS[state.apiProtocol].en}
        </p>
      </div>

      {/* 2. Base URL */}
      <div>
        <label htmlFor="llm-custom-base-url" className={LABEL_CLASS}>
          Base URL
        </label>
        <input
          id="llm-custom-base-url"
          type="text"
          inputMode="url"
          spellCheck={false}
          value={state.baseUrl}
          disabled={isBusy}
          aria-invalid={Boolean(errors.baseUrl)}
          aria-describedby={errors.baseUrl ? "llm-custom-base-url-error" : undefined}
          onChange={(e) => onChange({ baseUrl: e.target.value })}
          placeholder={protocolDescriptor.defaultBaseUrl}
          className={fieldInputClass(Boolean(errors.baseUrl))}
        />
        <FieldError id="llm-custom-base-url-error" error={errors.baseUrl} isZh={isZh} />
        <p className="mt-1 break-all text-[10.5px] leading-relaxed text-slate-500">
          {endpointPreview ? (
            <>
              <span className="text-slate-400">{isZh ? "请求预览：" : "Endpoint preview: "}</span>
              <code className="font-mono text-slate-600">{endpointPreview}</code>
            </>
          ) : isZh ? (
            `默认地址：${protocolDescriptor.defaultBaseUrl}（已填写时显示实际请求 endpoint）`
          ) : (
            `Default: ${protocolDescriptor.defaultBaseUrl} (fill in a URL to preview the actual endpoint)`
          )}
        </p>
      </div>

      {/* 3. API key */}
      <div>
        <label htmlFor="llm-custom-api-key" className={LABEL_CLASS}>
          API Key{" "}
          {state.clearApiKey ? (
            <span className="font-normal text-amber-600">
              {isZh ? "（保存后将清除已保存的 Key）" : "(saved key will be cleared on save)"}
            </span>
          ) : hasSavedApiKey ? (
            <span className="font-normal text-emerald-600">
              {isZh ? "（已保存，留空不修改）" : "(saved, leave blank to keep)"}
            </span>
          ) : (
            <span className="font-normal text-slate-400">
              {isZh ? "（未保存）" : "(not saved)"}
            </span>
          )}
        </label>
        <div className="flex items-center gap-1.5">
          <input
            id="llm-custom-api-key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={state.apiKey}
            disabled={isBusy}
            aria-invalid={Boolean(errors.apiKey)}
            aria-describedby={errors.apiKey ? "llm-custom-api-key-error" : undefined}
            onChange={(e) => onChange({ apiKey: e.target.value, clearApiKey: false })}
            placeholder={
              state.clearApiKey
                ? isZh
                  ? "将清除已保存的 Key"
                  : "Saved key will be cleared"
                : hasSavedApiKey
                  ? isZh
                    ? "已保存；留空不改动"
                    : "Saved; leave blank to keep"
                  : isZh
                    ? "远端端点必填；本机 127.0.0.1 可留空"
                    : "Required for remote; optional for localhost"
            }
            className={`min-w-0 flex-1 ${fieldInputClass(Boolean(errors.apiKey))}`}
          />
          {hasSavedApiKey && !state.clearApiKey && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => onChange({ clearApiKey: true, apiKey: "" })}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-rose-200 bg-white px-2 py-1.5 text-[10.5px] font-medium text-rose-600 transition hover:bg-rose-50 disabled:opacity-50"
            >
              <Trash2 className="h-3 w-3" />
              <span>{isZh ? "清除已保存 Key" : "Clear saved key"}</span>
            </button>
          )}
          {state.clearApiKey && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => onChange({ clearApiKey: false })}
              className="shrink-0 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[10.5px] font-medium text-slate-600 transition hover:bg-slate-100 disabled:opacity-50"
            >
              {isZh ? "撤销清除" : "Undo clear"}
            </button>
          )}
        </div>
        <FieldError id="llm-custom-api-key-error" error={errors.apiKey} isZh={isZh} />
        <p className="mt-1 text-[10.5px] leading-relaxed text-slate-500">
          {isZh
            ? "Key 只写不回显；切换协议或端点域后需重新输入，清除后保存才会真正移除已存密钥。"
            : "Keys are write-only. Re-enter after changing protocol or endpoint origin; the saved key is only removed when you save with the clear flag."}
        </p>
      </div>

      {/* 4. API version */}
      <div>
        <label htmlFor="llm-custom-api-version" className={LABEL_CLASS}>
          {isZh ? "API Version（可选）" : "API version (optional)"}
        </label>
        <input
          id="llm-custom-api-version"
          type="text"
          spellCheck={false}
          value={state.apiVersion}
          disabled={isBusy}
          aria-invalid={Boolean(errors.apiVersion)}
          aria-describedby={errors.apiVersion ? "llm-custom-api-version-error" : undefined}
          onChange={(e) => onChange({ apiVersion: e.target.value })}
          placeholder={
            state.apiProtocol === "anthropic-messages"
              ? isZh
                ? "留空默认 2023-06-01"
                : "Default 2023-06-01 when empty"
              : state.apiProtocol === "google-generative-ai"
                ? isZh
                  ? "留空默认 v1beta"
                  : "Default v1beta when empty"
                : isZh
                  ? "一般留空（仅个别兼容服务需要）"
                  : "Usually empty (rarely required)"
          }
          className={fieldInputClass(Boolean(errors.apiVersion))}
        />
        <FieldError id="llm-custom-api-version-error" error={errors.apiVersion} isZh={isZh} />
      </div>

      {/* 5. Model IDs + discovery */}
      <div>
        <label htmlFor="llm-custom-models" className={LABEL_CLASS}>
          {isZh
            ? "模型 ID（逗号或换行分隔，可手动填写）"
            : "Model IDs (comma or newline separated, manual allowed)"}
        </label>
        <div className="flex items-stretch gap-1.5">
          <input
            id="llm-custom-models"
            type="text"
            spellCheck={false}
            value={state.modelsText}
            disabled={isBusy}
            aria-invalid={Boolean(errors.models)}
            aria-describedby={errors.models ? "llm-custom-models-error" : undefined}
            onChange={(e) => onChange({ modelsText: e.target.value })}
            placeholder={isZh ? "例如 gpt-4.1, deepseek-chat, qwen-max" : "e.g. gpt-4.1, deepseek-chat, qwen-max"}
            className={`min-w-0 flex-1 ${fieldInputClass(Boolean(errors.models))}`}
          />
          <button
            type="button"
            onClick={onDiscover}
            disabled={isDiscovering || isBusy}
            aria-busy={isDiscovering}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 transition hover:bg-slate-100 disabled:opacity-50"
          >
            {isDiscovering ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <RefreshCw className="h-3 w-3" />
            )}
            <span>{isDiscovering ? (isZh ? "获取中…" : "Fetching…") : isZh ? "获取模型" : "Fetch models"}</span>
          </button>
        </div>
        <FieldError id="llm-custom-models-error" error={errors.models} isZh={isZh} />

        {/* Discovery status (aria-live) */}
        <div className="mt-1.5 space-y-1.5" aria-live="polite">
          {discovery.status === "loading" && (
            <div
              role="status"
              className="flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50/80 px-2.5 py-1.5 text-[10.5px] text-sky-800"
            >
              <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
              <span>
                {isZh
                  ? `正在按 ${protocolDescriptor.labelZh} 协议获取模型列表…`
                  : `Fetching models via ${protocolDescriptor.label}…`}
              </span>
            </div>
          )}
          {discovery.status === "success" && (
            <div
              role="status"
              className="rounded-lg border border-emerald-200 bg-emerald-50/80 px-2.5 py-1.5 text-[10.5px] text-emerald-800"
            >
              {isZh
                ? `发现 ${discovery.models.length} 个模型（仅为候选，不会更改默认模型）`
                : `Found ${discovery.models.length} models (candidates only; the default model is unchanged)`}
            </div>
          )}
          {discovery.status === "empty" && (
            <div
              role="status"
              className="rounded-lg border border-amber-200 bg-amber-50/80 px-2.5 py-1.5 text-[10.5px] text-amber-800"
            >
              {isZh
                ? "接口返回了空列表（0 个模型）。可手动填写模型 ID。"
                : "The endpoint returned an empty list (0 models). Enter model IDs manually."}
            </div>
          )}
          {discovery.status === "error" && (
            <div
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50/80 px-2.5 py-1.5 text-[10.5px] leading-relaxed text-rose-800"
            >
              {isZh
                ? `获取模型失败：${discovery.error || "未知错误"}`
                : `Failed to fetch models: ${discovery.error || "Unknown error"}`}
            </div>
          )}
          {discovery.warnings && discovery.warnings.length > 0 && (
            <ul className="space-y-0.5 rounded-lg border border-amber-200/70 bg-amber-50/50 px-2.5 py-1.5 text-[10.5px] text-amber-800">
              {discovery.warnings.map((warning, index) => (
                <li key={`${index}-${warning}`}>· {warning}</li>
              ))}
            </ul>
          )}
          {discovery.models.length > 0 && (
            <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 px-2.5 py-1.5">
              <div className="mb-1 text-[10.5px] font-medium text-slate-600">
                {discovery.status === "error"
                  ? isZh
                    ? `上次发现的候选（${discovery.models.length}）— 点击加入模型列表`
                    : `Previous candidates (${discovery.models.length}) — click to add`
                  : isZh
                    ? `发现的候选（${discovery.models.length}）— 点击加入模型列表`
                    : `Candidates (${discovery.models.length}) — click to add`}
              </div>
              <div className="flex flex-wrap gap-1">
                {discovery.models.map((model) => {
                  const added = listedModels.includes(model.id);
                  return (
                    <button
                      key={model.id}
                      type="button"
                      disabled={added || isBusy}
                      onClick={() => onAddDiscoveredModel(model.id)}
                      title={
                        model.name && model.name !== model.id
                          ? `${model.name}${typeof model.contextWindow === "number" ? ` · ctx ${model.contextWindow}` : ""}`
                          : typeof model.contextWindow === "number"
                            ? `ctx ${model.contextWindow}`
                            : undefined
                      }
                      className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] transition ${
                        added
                          ? "cursor-default border-emerald-200 bg-emerald-50 text-emerald-700"
                          : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-100"
                      } disabled:opacity-80`}
                    >
                      {added ? `✓ ${model.id}` : `+ ${model.id}`}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 6. Default model selection */}
      <div>
        <label htmlFor="llm-custom-default-model" className={LABEL_CLASS}>
          {isZh ? "默认模型" : "Default model"}
        </label>
        <select
          id="llm-custom-default-model"
          value={state.defaultModel}
          disabled={isBusy}
          aria-invalid={Boolean(errors.defaultModel)}
          aria-describedby={
            [
              errors.defaultModel ? "llm-custom-default-model-error" : null,
              staleDefault ? "llm-custom-default-model-warning" : null,
            ]
              .filter(Boolean)
              .join(" ") || undefined
          }
          onChange={(e) => onChange({ defaultModel: e.target.value })}
          className={`${fieldInputClass(Boolean(errors.defaultModel))} font-sans`}
        >
          <option value="">{isZh ? "请选择默认模型" : "Select a default model"}</option>
          {selectedDefault && !listedModels.includes(selectedDefault) && (
            <option value={selectedDefault}>
              {isZh
                ? `${selectedDefault}（不在列表中${staleDefaultIsPreserved ? "，已保留" : ""}）`
                : `${selectedDefault} (not listed${staleDefaultIsPreserved ? ", kept" : ""})`}
            </option>
          )}
          {listedModels.map((model) => (
            <option key={model} value={model}>
              {model}
            </option>
          ))}
        </select>
        <FieldError
          id="llm-custom-default-model-error"
          error={errors.defaultModel}
          isZh={isZh}
        />
        {staleDefault && (
          <p
            id="llm-custom-default-model-warning"
            role="status"
            className="mt-1 rounded-lg border border-amber-200 bg-amber-50/80 px-2.5 py-1.5 text-[10.5px] leading-relaxed text-amber-800"
          >
            {staleDefaultIsPreserved
              ? isZh
                ? "已保存的默认模型不在当前模型列表中：已将其保留为候选项，不会自动换成列表第一项；只有你明确改选才会更换。"
                : "The saved default model is not in the list: it is kept as-is (never silently replaced by the first item) until you explicitly choose another."
              : isZh
                ? "当前默认模型不在模型列表中：请重新选择，或把它加回模型列表。"
                : "The selected default model is not in the list: pick another one or add it back to the model list."}
          </p>
        )}
      </div>

      {otherMetadataErrors.length > 0 && (
        <div
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50/80 px-2.5 py-1.5 text-[10.5px] leading-relaxed text-rose-800"
        >
          <div className="font-medium">
            {isZh
              ? "以下模型的能力覆盖无效，保存会被阻止："
              : "These models have invalid capability overrides that block saving:"}
          </div>
          <ul className="mt-1 space-y-1">
            {otherMetadataErrors.map(([modelId, entry]) => (
              <li key={modelId} className="flex items-start justify-between gap-2">
                <span className="min-w-0 break-all">
                  <code className="font-mono">{modelId}</code>
                  {" — "}
                  {[entry.contextWindow, entry.maxOutputTokens]
                    .filter((value): value is LlmFieldError => Boolean(value))
                    .map((value) => formatLlmFieldError(value, isZh))
                    .join(isZh ? "；" : "; ")}
                </span>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => onClearMetadataDraft(modelId)}
                  className="shrink-0 rounded border border-rose-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-rose-700 transition hover:bg-rose-50 disabled:opacity-50"
                >
                  {isZh ? "清除覆盖" : "Clear override"}
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-1 text-[10px] text-rose-700/90">
            {isZh
              ? "可在「默认模型」下拉选择该模型后修正数值，或点击「清除覆盖」移除该模型的元数据。"
              : "Select the model as the default to edit its values, or clear that model's override."}
          </div>
        </div>
      )}

      {/* 7. Advanced: capability overrides, reasoning level, compatibility, custom headers */}
      <div className="rounded-lg border border-slate-200/80 bg-slate-50/50">
        <button
          type="button"
          aria-expanded={showAdvanced}
          aria-controls="llm-custom-advanced"
          onClick={() => setShowAdvanced((value) => !value)}
          className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left text-[11px] font-medium text-slate-700 transition hover:bg-slate-100/60"
        >
          <span>
            {isZh
              ? "高级：模型能力覆盖、reasoning、客户端兼容与自定义请求头"
              : "Advanced: capability overrides, reasoning, client compatibility & custom headers"}
          </span>
          {showAdvanced ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          )}
        </button>
        {showAdvanced && (
          <div id="llm-custom-advanced" className="space-y-2.5 border-t border-slate-200/70 px-2.5 py-2.5">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="llm-custom-context-window" className={LABEL_CLASS}>
                  {isZh ? "上下文窗口（tokens）" : "Context window (tokens)"}
                </label>
                <input
                  id="llm-custom-context-window"
                  type="text"
                  inputMode="numeric"
                  value={metadataDraft.contextWindow}
                  disabled={metadataDisabled}
                  aria-invalid={Boolean(metadataFieldErrors?.contextWindow)}
                  aria-describedby={
                    metadataFieldErrors?.contextWindow
                      ? "llm-custom-context-window-error"
                      : undefined
                  }
                  onChange={(e) =>
                    onMetadataChange(selectedDefault, { contextWindow: e.target.value })
                  }
                  placeholder="128000"
                  className={fieldInputClass(Boolean(metadataFieldErrors?.contextWindow))}
                />
                <FieldError
                  id="llm-custom-context-window-error"
                  error={metadataFieldErrors?.contextWindow}
                  isZh={isZh}
                />
              </div>
              <div>
                <label htmlFor="llm-custom-max-output" className={LABEL_CLASS}>
                  {isZh ? "最大输出（tokens）" : "Max output (tokens)"}
                </label>
                <input
                  id="llm-custom-max-output"
                  type="text"
                  inputMode="numeric"
                  value={metadataDraft.maxTokens}
                  disabled={metadataDisabled}
                  aria-invalid={Boolean(metadataFieldErrors?.maxOutputTokens)}
                  aria-describedby={
                    metadataFieldErrors?.maxOutputTokens
                      ? "llm-custom-max-output-error"
                      : undefined
                  }
                  onChange={(e) => onMetadataChange(selectedDefault, { maxTokens: e.target.value })}
                  placeholder="8192"
                  className={fieldInputClass(Boolean(metadataFieldErrors?.maxOutputTokens))}
                />
                <FieldError
                  id="llm-custom-max-output-error"
                  error={metadataFieldErrors?.maxOutputTokens}
                  isZh={isZh}
                />
              </div>
            </div>
            <p className="text-[10.5px] leading-relaxed text-slate-500">
              {metadataDisabled
                ? isZh
                  ? "请先填写并选择默认模型，再设置该模型的上下文窗口 / 最大输出覆盖。"
                  : "Enter and select a default model first to edit its context window / max output overrides."
                : isZh
                  ? `仅作用于当前默认模型「${selectedDefault}」；留空表示不覆盖（后端默认上下文 128000、最大输出 8192）。`
                  : `Applies only to the selected default model "${selectedDefault}". Leave blank to keep the backend defaults (128000 context / 8192 max output).`}
            </p>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="llm-custom-reasoning-level" className={LABEL_CLASS}>
                  {isZh ? "Reasoning level" : "Reasoning level"}
                </label>
                <select
                  id="llm-custom-reasoning-level"
                  value={state.reasoningLevel}
                  disabled={isBusy}
                  onChange={(e) =>
                    onChange({ reasoningLevel: e.target.value as ReasoningLevel | "" })
                  }
                  className={`${INPUT_CLASS} font-sans`}
                >
                  <option value="">{isZh ? "默认（不设置）" : "Default (unset)"}</option>
                  {REASONING_LEVELS.map((level) => (
                    <option key={level} value={level}>
                      {REASONING_LABELS[level]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="llm-custom-model-reasoning" className={LABEL_CLASS}>
                  {isZh ? "模型 reasoning 能力覆盖" : "Model reasoning capability override"}
                </label>
                <select
                  id="llm-custom-model-reasoning"
                  value={metadataDraft.reasoning}
                  disabled={metadataDisabled}
                  onChange={(e) =>
                    onMetadataChange(selectedDefault, {
                      reasoning: e.target.value as ModelMetadataDraft["reasoning"],
                    })
                  }
                  className={`${INPUT_CLASS} font-sans`}
                >
                  <option value="">{isZh ? "未设置（不猜测）" : "Unset (do not guess)"}</option>
                  <option value="true">{isZh ? "支持 reasoning" : "Supports reasoning"}</option>
                  <option value="false">
                    {isZh ? "不支持 reasoning" : "Does not support reasoning"}
                  </option>
                </select>
              </div>
            </div>
            <p className="text-[10.5px] leading-relaxed text-slate-500">
              {isZh
                ? "只保存后端支持的模型能力覆盖字段（contextWindow / maxTokens / reasoning）；不提供 vision 等尚无后端字段的开关。"
                : "Only fields the backend actually stores are saved (contextWindow / maxTokens / reasoning); there is no fake vision toggle."}
            </p>

            <div>
              <label htmlFor="llm-custom-client-compat" className={LABEL_CLASS}>
                {isZh ? "客户端兼容标识（仅请求头）" : "Client compatibility profile (headers only)"}
              </label>
              <select
                id="llm-custom-client-compat"
                value={state.clientCompatibility}
                disabled={isBusy}
                aria-describedby="llm-custom-client-compat-caveat"
                onChange={(e) =>
                  onChange({ clientCompatibility: e.target.value as ClientCompatibilityProfile })
                }
                className={`${INPUT_CLASS} font-sans`}
              >
                {CLIENT_COMPATIBILITY_PROFILES.map((profile) => (
                  <option key={profile} value={profile}>
                    {COMPAT_LABELS[profile]}
                  </option>
                ))}
              </select>
              <p
                id="llm-custom-client-compat-caveat"
                className="mt-1 rounded-lg border border-amber-200 bg-amber-50/80 px-2.5 py-1.5 text-[10.5px] leading-relaxed text-amber-800"
              >
                {isZh ? COMPAT_CAVEAT_ZH : COMPAT_CAVEAT_EN}
              </p>
            </div>

            <div>
              <label htmlFor="llm-custom-headers" className={LABEL_CLASS}>
                {isZh ? "自定义请求头（每行 Name: Value）" : "Custom request headers (Name: Value per line)"}
              </label>
              <textarea
                id="llm-custom-headers"
                rows={3}
                spellCheck={false}
                value={state.headersText}
                disabled={isBusy}
                aria-invalid={Boolean(errors.headers)}
                aria-describedby={errors.headers ? "llm-custom-headers-error" : "llm-custom-headers-hint"}
                onChange={(e) =>
                  onChange({
                    headersText: e.target.value,
                    headersCleared: e.target.value.trim() ? false : state.headersCleared,
                  })
                }
                placeholder={"X-Title: Tedcub\nX-Custom-Header: value"}
                className={`${fieldInputClass(Boolean(errors.headers))} resize-y`}
              />
              <FieldError id="llm-custom-headers-error" error={errors.headers} isZh={isZh} />
              <div className="mt-1 flex flex-wrap items-center justify-between gap-1.5">
                <p id="llm-custom-headers-hint" className="min-w-0 flex-1 text-[10.5px] leading-relaxed text-slate-500">
                  {state.headersCleared ? (
                    <span className="text-amber-700">
                      {isZh
                        ? "已标记清除全部已保存的自定义请求头（保存后生效）。"
                        : "All saved custom headers are marked for removal (takes effect on save)."}
                    </span>
                  ) : hasSavedHeaders ? (
                    isZh
                      ? `已保存 ${savedHeaderNames.length} 个请求头：${savedHeaderNames.join(", ")}（值不回显；留空保持不变，填写则覆盖全部已保存请求头）`
                      : `Saved ${savedHeaderNames.length} header(s): ${savedHeaderNames.join(", ")} (values hidden; leave blank to keep, typing replaces all saved headers)`
                  ) : isZh ? (
                    "值只写不回显；Host / Content-Length / Connection / Cookie / Authorization / x-api-key 等由传输层或协议管理的请求头禁止覆盖。"
                  ) : (
                    "Values are write-only. Host / Content-Length / Connection / Cookie / Authorization / x-api-key and other transport-managed headers cannot be overridden."
                  )}
                </p>
                {state.headersCleared ? (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onChange({ headersCleared: false })}
                    className="shrink-0 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[10.5px] font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50"
                  >
                    {isZh ? "撤销清除" : "Undo clear"}
                  </button>
                ) : hasSavedHeaders ? (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onChange({ headersCleared: true, headersText: "" })}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-rose-200 bg-white px-2 py-1 text-[10.5px] font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>{isZh ? "清除已保存请求头" : "Clear saved headers"}</span>
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        {available ? (
          <button
            type="button"
            disabled={isBusy}
            onClick={onToggleFallback}
            className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition disabled:opacity-50 ${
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
        ) : (
          <span />
        )}
        <button
          type="submit"
          disabled={isBusy}
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-slate-800 disabled:opacity-50"
        >
          {isBusy && <Loader2 className="h-3 w-3 animate-spin" />}
          <span>{isZh ? "保存并开启模块" : "Save & Enable"}</span>
        </button>
      </div>
    </form>
  );
}
