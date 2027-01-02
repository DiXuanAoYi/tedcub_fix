import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import {
  Check,
  ChevronDown,
  Download,
  Loader2,
  Search,
  Settings2,
  X,
  Zap,
} from "lucide-react";
import {
  foldAgyModels,
  formatReasoningEffortLabel,
  getSupportedReasoningEfforts,
  normalizeReasoningEffort,
  resolveAgyModelWithEffort,
  snapReasoningEffortToSupported,
  splitAgyModelEffortSuffix,
  supportsFastMode,
  type AgyEffortSuffix,
  type FoldedAgyModelEntry,
  type ReasoningEffort,
} from "@chat-sop/provider-plugins";
import type {
  HealthInfo,
  LlmProviderMode,
  ProviderModulePublicState,
  VirtualRoom,
} from "../api";
import {
  formatBytes,
  getAvailableModelsForMode,
  getProviderShortLabelForMode,
} from "../utils/composer-options";
import { RoomCliAccountSelect } from "./RoomCliAccountSelect";

const EXTERNAL_CLI_MODE_IDS = new Set<string>([
  "gemini-cli",
  "claude-cli",
  "codebuddy-cli",
  "codex-cli",
  "opencode-cli",
  "deepseek-harness",
]);

export interface StandalonePickerItem {
  id: string;
  name: string;
  enabled: boolean;
  isActive: boolean;
  isBackup?: boolean;
  defaultModel?: string;
  models?: string[];
}

export interface OllamaPullProgressState {
  model: string;
  status: string;
  percent: number;
  completedBytes?: number;
  totalBytes?: number;
  error?: string;
}

/**
 * Authentic inline brand vector SVGs for every supported CLI / provider module.
 */
export function ProviderCliIcon({
  mode,
  className = "h-4 w-4",
}: {
  mode: LlmProviderMode | string;
  className?: string;
}) {
  const gradId = useId();
  switch (mode) {
    case "gemini-cli": {
      // Authentic Google Antigravity stylized arch/A with Google 4-color gradient
      const agyGradId = `agy-grad-${gradId.replace(/:/g, "")}`;
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <defs>
            <linearGradient id={agyGradId} x1="3" y1="20" x2="21" y2="4" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#4285F4" />
              <stop offset="38%" stopColor="#EA4335" />
              <stop offset="70%" stopColor="#FBBC05" />
              <stop offset="100%" stopColor="#34A853" />
            </linearGradient>
          </defs>
          <path
            d="M4.2 19.6C6.9 12.8 9.4 5.2 12 3.8C14.6 5.2 17.1 12.8 19.8 19.6C18.2 18.4 16.4 16.9 15.1 15.5C13.9 14.2 13.1 12.6 12 10.6C10.9 12.6 10.1 14.2 8.9 15.5C7.6 16.9 5.8 18.4 4.2 19.6Z"
            fill={`url(#${agyGradId})`}
          />
          <path
            d="M7.8 16.6C9.6 15.3 14.4 15.3 16.2 16.6"
            stroke={`url(#${agyGradId})`}
            strokeWidth="2.1"
            strokeLinecap="round"
          />
        </svg>
      );
    }
    case "deepseek-harness":
      // Authentic DeepSeek whale silhouette (#4D6BFE)
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            fill="#4D6BFE"
            d="M21.4 8.3c-.9-.4-1.8.1-2.5.8-.5.5-.9.9-1.4.8-.6-.1-1-.9-1.7-1.6-1.3-1.4-3.3-2.3-5.6-2.3C6.2 6 3 9 3 12.8c0 3.7 3.2 6.4 7.7 6.4 3.4 0 6.1-1.4 7.4-3.7.7-.2 1.5-.6 2.2-1.4.9-1 1.4-2.4 1.5-4.1.1-.8-.1-1.5-.4-1.7zm-11.2 4.3a1.15 1.15 0 1 1 0-2.3 1.15 1.15 0 0 1 0 2.3zm2.9 3.6c-1.8.3-3.6-.1-4.8-1.1-.3-.3-.3-.7 0-1 .3-.2.7-.2 1 0 .9.7 2.3 1 3.7.8.4-.1.8.2.8.6.1.3-.2.7-.7.7z"
          />
          <path
            fill="#4D6BFE"
            d="M11.6 5.4c.1-1.1.8-2 1.9-2.2.4-.1.8.2.8.6s-.2.7-.6.8c-.5.1-.8.4-.9.9-.1.4-.4.6-.8.6-.3-.1-.5-.4-.4-.7z"
          />
        </svg>
      );
    case "claude-cli":
      // Official Anthropic/Claude 12-ray starburst (#D97757)
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            fill="#D97757"
            d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z"
          />
        </svg>
      );
    case "codex-cli":
      // Official OpenAI 6-petal interwoven blossom
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
          <path d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855l-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023l-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135l-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365l2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z" />
        </svg>
      );
    case "codebuddy-cli":
      // CodeBuddy dual-chevron + AI spark
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M8.5 7.2L3.8 12L8.5 16.8M15.5 7.2L20.2 12L15.5 16.8"
            stroke="#10B981"
            strokeWidth="2.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M12 7.5L13.1 10.9L16.5 12L13.1 13.1L12 16.5L10.9 13.1L7.5 12L10.9 10.9L12 7.5Z"
            fill="#10B981"
          />
        </svg>
      );
    case "opencode-cli":
      // Official OpenCode thick terminal-grid O frame
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
          <path fillRule="evenodd" clipRule="evenodd" d="M16 6H8v12h8V6zm4 16H4V2h16v20z" />
        </svg>
      );
    case "ninerouter":
      // 9Router triangular node gateway
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <circle cx="12" cy="5.5" r="2.3" fill="currentColor" />
          <circle cx="6" cy="17.5" r="2.3" fill="currentColor" />
          <circle cx="18" cy="17.5" r="2.3" fill="currentColor" />
          <path
            d="M10.9 7.6L7.1 15.4M13.1 7.6L16.9 15.4M8.3 17.5H15.7"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
        </svg>
      );
    case "zengate":
      // ZenGate sharp geometric Z badge
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="4.5" stroke="currentColor" strokeWidth="1.8" />
          <path
            d="M7.5 8H16.5L7.5 16H16.5"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "ollama":
      // Ollama iconic llama head silhouette
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M8.2 9.2V4.5C8.2 3.7 9.1 3.3 9.7 3.8L11.2 5.4H12.8L14.3 3.8C14.9 3.3 15.8 3.7 15.8 4.5V9.2C17.4 10.1 18.4 11.8 18.4 13.8C18.4 17.1 15.6 19.6 12 19.6C8.4 19.6 5.6 17.1 5.6 13.8C5.6 11.8 6.6 10.1 8.2 9.2Z"
            stroke="currentColor"
            strokeWidth="1.85"
            strokeLinejoin="round"
          />
          <circle cx="9.8" cy="12.5" r="1" fill="currentColor" />
          <circle cx="14.2" cy="12.5" r="1" fill="currentColor" />
          <path
            d="M10.4 15.4C11 16 13 16 13.6 15.4"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      );
    case "openai-compatible":
      // Standalone API globe/relay
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="1.85" />
          <path
            d="M4.3 12H19.7M12 4.1C14.3 6.5 14.3 17.5 12 19.9M12 4.1C9.7 6.5 9.7 17.5 12 19.9"
            stroke="currentColor"
            strokeWidth="1.65"
          />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M12 4L14.2 9.8L20 12L14.2 14.2L12 20L9.8 14.2L4 12L9.8 9.8L12 4Z"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
        </svg>
      );
  }
}

export interface ResolvedModelEffortContext {
  displayModelName: string;
  activeAgyFolded: FoldedAgyModelEntry | null;
  supportedEfforts: readonly ReasoningEffort[];
  effectiveEffort: ReasoningEffort;
}

/**
 * Resolves the display model name, Antigravity folded metadata (if applicable),
 * supported reasoning effort tiers, and active effort for a `(mode, modelId)` pair.
 */
export function resolveActiveModelEffortContext(params: {
  mode: LlmProviderMode;
  modelId: string;
  health: HealthInfo | null;
  roomPreferredLlm?: {
    mode: string;
    model: string;
    accountId?: string;
    reasoningEffort?: ReasoningEffort;
  } | null;
}): ResolvedModelEffortContext {
  const { mode, modelId, health, roomPreferredLlm } = params;
  const agyModels =
    mode === "gemini-cli" ? getAvailableModelsForMode("gemini-cli", health, modelId) : [];
  const foldedAgyList = mode === "gemini-cli" ? foldAgyModels(agyModels) : [];
  const split = mode === "gemini-cli" ? splitAgyModelEffortSuffix(modelId) : null;
  const activeAgyFolded =
    mode === "gemini-cli" && split
      ? foldedAgyList.find((e) => e.baseModel === split.baseModel && e.isSuffixed) || null
      : null;

  const supportedEfforts = getSupportedReasoningEfforts(mode, {
    agySuffixes: activeAgyFolded?.isSuffixed ? activeAgyFolded.suffixes : undefined,
  });

  if (activeAgyFolded && activeAgyFolded.isSuffixed) {
    const fromSlug = split?.suffix ?? undefined;
    const effectiveEffort = snapReasoningEffortToSupported(
      fromSlug ?? roomPreferredLlm?.reasoningEffort ?? health?.llm.reasoningEffort,
      supportedEfforts,
    );
    return {
      displayModelName: activeAgyFolded.baseModel,
      activeAgyFolded,
      supportedEfforts,
      effectiveEffort,
    };
  }

  const modState = health?.modules?.find((m) => m.id === mode);
  const rawEffort =
    (roomPreferredLlm?.mode === mode ? roomPreferredLlm.reasoningEffort : undefined) ??
    modState?.reasoningEffort ??
    (health?.llm.mode === mode ? health.llm.reasoningEffort : undefined) ??
    "default";
  const effectiveEffort = snapReasoningEffortToSupported(
    normalizeReasoningEffort(rawEffort) ?? "default",
    supportedEfforts,
  );

  return {
    displayModelName: modelId,
    activeAgyFolded: null,
    supportedEfforts,
    effectiveEffort,
  };
}

interface DiscreteEffortSliderProps {
  supportedEfforts: readonly ReasoningEffort[];
  value: ReasoningEffort;
  isZh: boolean;
  disabled?: boolean;
  fastModeSupported?: boolean;
  fastMode?: boolean;
  onToggleFastMode?: () => void;
  onDraggingChange?: (dragging: boolean) => void;
  onChange: (next: ReasoningEffort) => void;
}

function DiscreteEffortSlider({
  supportedEfforts,
  value,
  isZh,
  disabled = false,
  fastModeSupported = false,
  fastMode = false,
  onToggleFastMode,
  onDraggingChange,
  onChange,
}: DiscreteEffortSliderProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const dragValueRef = useRef<ReasoningEffort | null>(null);
  const [dragValue, setDragValue] = useState<ReasoningEffort | null>(null);

  const displayedValue = dragValue ?? value;
  const count = supportedEfforts.length;
  const activeIdx = Math.max(0, supportedEfforts.indexOf(displayedValue));
  const pct = count <= 1 ? 100 : (activeIdx / (count - 1)) * 100;

  const resolveIndexFromClientX = useCallback(
    (clientX: number): number => {
      const rect = trackRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || count <= 1) return 0;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      return Math.round(ratio * (count - 1));
    },
    [count],
  );

  const previewAtClientX = useCallback(
    (clientX: number) => {
      const idx = resolveIndexFromClientX(clientX);
      const next = supportedEfforts[idx];
      if (next && next !== dragValueRef.current) {
        dragValueRef.current = next;
        setDragValue(next);
      }
    },
    [resolveIndexFromClientX, supportedEfforts],
  );

  const label = formatReasoningEffortLabel(displayedValue, isZh ? "zh-CN" : "en");

  return (
    <div
      className="flex items-center gap-2.5 px-3 py-2.5"
      style={{ borderTop: "1px solid var(--tc-border)" }}
    >
      <span
        className="shrink-0 text-[12px] font-medium select-none"
        style={{ color: "var(--tc-ink)" }}
      >
        {isZh ? "思考" : "Think"}
      </span>

      <div
        ref={trackRef}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={isZh ? "思考强度" : "Reasoning effort"}
        aria-valuemin={0}
        aria-valuemax={Math.max(0, count - 1)}
        aria-valuenow={activeIdx}
        aria-valuetext={label}
        aria-disabled={disabled}
        onKeyDown={(e) => {
          if (disabled || count <= 1) return;
          if (e.key === "ArrowRight" || e.key === "ArrowUp") {
            e.preventDefault();
            const next = supportedEfforts[Math.min(count - 1, activeIdx + 1)];
            if (next && next !== value) onChange(next);
          } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
            e.preventDefault();
            const next = supportedEfforts[Math.max(0, activeIdx - 1)];
            if (next && next !== value) onChange(next);
          }
        }}
        onPointerDown={(e) => {
          if (disabled || count <= 1) return;
          e.preventDefault();
          draggingRef.current = true;
          onDraggingChange?.(true);
          e.currentTarget.setPointerCapture(e.pointerId);
          previewAtClientX(e.clientX);
        }}
        onPointerMove={(e) => {
          if (!draggingRef.current) return;
          previewAtClientX(e.clientX);
        }}
        onPointerUp={(e) => {
          if (!draggingRef.current) return;
          draggingRef.current = false;
          onDraggingChange?.(false);
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
          const committed = dragValueRef.current;
          dragValueRef.current = null;
          setDragValue(null);
          if (committed && committed !== value) {
            onChange(committed);
          }
        }}
        onPointerCancel={() => {
          draggingRef.current = false;
          onDraggingChange?.(false);
          dragValueRef.current = null;
          setDragValue(null);
        }}
        className={`relative flex h-5 flex-1 touch-none items-center rounded-full select-none ${
          disabled && !dragValue ? "cursor-not-allowed opacity-50" : "cursor-pointer"
        }`}
        style={{ backgroundColor: "var(--tc-hover)" }}
      >
        {/* Filled active bar */}
        <div
          className="pointer-events-none absolute inset-y-0 left-0 rounded-full transition-[width] duration-150"
          style={{
            width: `calc(${pct}% + ${((100 - pct) / 100) * 18}px)`,
            maxWidth: "100%",
            backgroundColor: "var(--tc-accent)",
          }}
        />

        {/* Stepped dots */}
        <div className="pointer-events-none relative z-10 flex w-full items-center justify-between px-[6px]">
          {supportedEfforts.map((tier, idx) => {
            const isActive = idx === activeIdx;
            const isFilled = idx < activeIdx;
            return (
              <span
                key={tier}
                className="h-1.5 w-1.5 rounded-full transition-opacity"
                style={{
                  opacity: isActive ? 0 : isFilled ? 0.85 : 0.45,
                  backgroundColor: isFilled ? "#ffffff" : "var(--tc-ink-muted)",
                }}
              />
            );
          })}
        </div>

        {/* Circular thumb */}
        <div
          className="pointer-events-none absolute top-1/2 z-20 h-[18px] w-[18px] -translate-y-1/2 rounded-full bg-white shadow-sm transition-[left] duration-150"
          style={{
            left: `calc(${pct}% - ${(pct / 100) * 18}px)`,
            border: "1px solid var(--tc-border-strong)",
          }}
        />
      </div>

      <span
        className="w-11 shrink-0 text-right text-[12px] font-semibold tabular-nums select-none"
        style={{ color: "var(--tc-ink)" }}
      >
        {label}
      </span>

      {fastModeSupported && onToggleFastMode && (
        <button
          type="button"
          disabled={disabled}
          aria-pressed={fastMode}
          title={
            isZh
              ? fastMode
                ? "原生快速模式：已开启（点击关闭）"
                : "开启原生快速模式（更快响应）"
              : fastMode
                ? "Native Fast Mode: ON (click to turn off)"
                : "Enable native Fast Mode"
          }
          onClick={onToggleFastMode}
          className="inline-flex shrink-0 items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-medium transition disabled:opacity-50"
          style={
            fastMode
              ? {
                  backgroundColor: "var(--tc-accent-bg)",
                  color: "var(--tc-accent-ink)",
                  border: "1px solid var(--tc-accent)",
                }
              : {
                  backgroundColor: "var(--tc-hover)",
                  color: "var(--tc-ink-muted)",
                  border: "1px solid var(--tc-border)",
                }
          }
        >
          <Zap className="h-3 w-3 shrink-0" />
          <span>{isZh ? "快速" : "Fast"}</span>
        </button>
      )}
    </div>
  );
}

export interface ModelEffortPopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  health: HealthInfo;
  isZh: boolean;
  currentRoomId?: string;
  roomPreferredLlm?: {
    mode: string;
    model: string;
    accountId?: string;
    reasoningEffort?: ReasoningEffort;
    fastMode?: boolean;
  } | null;
  enabledModules: ProviderModulePublicState[];
  effectiveMode: LlmProviderMode;
  activeModelId: string;
  effectiveModuleState: ProviderModulePublicState | null;
  switchingModel: boolean;
  standalonePickerList: StandalonePickerItem[];
  ollamaPullState: OllamaPullProgressState | null;
  ollamaCustomModel: string;
  onOllamaCustomModelChange: (val: string) => void;
  onStartOllamaPull: (tag: string) => void;
  onCancelOllamaPull: () => void;
  onPickModel: (
    modelId: string,
    mode: LlmProviderMode,
    reasoningEffort?: ReasoningEffort,
    options?: { keepOpen?: boolean; fastMode?: boolean },
  ) => Promise<void> | void;
  onActivateStandaloneModel: (
    providerId: string,
    modelId: string,
    options?: { keepOpen?: boolean },
  ) => Promise<void> | void;
  onOpenModelSettings?: () => void;
  onRoomUpdated?: (room: VirtualRoom) => void;
}

export function ModelEffortPopover({
  open,
  onOpenChange,
  health,
  isZh,
  currentRoomId,
  roomPreferredLlm,
  enabledModules,
  effectiveMode,
  activeModelId,
  effectiveModuleState,
  switchingModel,
  standalonePickerList,
  ollamaPullState,
  ollamaCustomModel,
  onOllamaCustomModelChange,
  onStartOllamaPull,
  onCancelOllamaPull,
  onPickModel,
  onActivateStandaloneModel,
  onOpenModelSettings,
  onRoomUpdated,
}: ModelEffortPopoverProps) {
  const [viewingModuleId, setViewingModuleId] = useState<LlmProviderMode>(effectiveMode);
  const [searchQuery, setSearchQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const mouseLeaveTimerRef = useRef<number | null>(null);
  const isDraggingSliderRef = useRef(false);
  const wasOpenRef = useRef(false);

  const clearMouseLeaveTimer = useCallback(() => {
    if (mouseLeaveTimerRef.current !== null) {
      window.clearTimeout(mouseLeaveTimerRef.current);
      mouseLeaveTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!open) {
      clearMouseLeaveTimer();
      isDraggingSliderRef.current = false;
    }
    return () => {
      clearMouseLeaveTimer();
    };
  }, [open, clearMouseLeaveTimer]);

  const handleContentMouseEnter = useCallback(() => {
    clearMouseLeaveTimer();
  }, [clearMouseLeaveTimer]);

  const handleContentMouseLeave = useCallback(() => {
    if (isDraggingSliderRef.current) return;
    const activeEl = document.activeElement;
    if (
      activeEl &&
      contentRef.current?.contains(activeEl) &&
      (activeEl.tagName === "SELECT" ||
        (activeEl === searchInputRef.current && searchQuery.trim().length > 0))
    ) {
      return;
    }
    clearMouseLeaveTimer();
    mouseLeaveTimerRef.current = window.setTimeout(() => {
      mouseLeaveTimerRef.current = null;
      if (!isDraggingSliderRef.current) {
        onOpenChange(false);
      }
    }, 280);
  }, [clearMouseLeaveTimer, onOpenChange, searchQuery]);

  // Sync viewing module & reset search only on closed -> open transition
  // (so keepOpen model picks and background health polling do not wipe search or jump tabs)
  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened) return;
    setSearchQuery("");
    if (enabledModules.some((m) => m.id === effectiveMode)) {
      setViewingModuleId(effectiveMode);
    } else if (enabledModules.length > 0) {
      setViewingModuleId(enabledModules[0].id as LlmProviderMode);
    } else {
      setViewingModuleId(effectiveMode);
    }
  }, [open, effectiveMode, enabledModules]);

  const railModules = useMemo<ProviderModulePublicState[]>(() => {
    if (enabledModules.length > 0) return enabledModules;
    return health.modules || [];
  }, [enabledModules, health.modules]);

  const viewingModuleState = useMemo(
    () => railModules.find((m) => m.id === viewingModuleId) || null,
    [railModules, viewingModuleId],
  );

  const viewingModuleModels = useMemo(
    () =>
      getAvailableModelsForMode(
        viewingModuleId,
        health,
        viewingModuleId === effectiveMode ? activeModelId : undefined,
      ),
    [viewingModuleId, health, effectiveMode, activeModelId],
  );

  const foldedAgyViewingModels = useMemo<FoldedAgyModelEntry[]>(
    () => (viewingModuleId === "gemini-cli" ? foldAgyModels(viewingModuleModels) : []),
    [viewingModuleId, viewingModuleModels],
  );

  const activeEffortCtx = useMemo(
    () =>
      resolveActiveModelEffortContext({
        mode: effectiveMode,
        modelId: activeModelId,
        health,
        roomPreferredLlm,
      }),
    [effectiveMode, activeModelId, health, roomPreferredLlm],
  );

  const fastModeSupported = supportsFastMode(effectiveMode);
  const effectiveFastMode = useMemo(() => {
    if (!fastModeSupported) return false;
    if (
      roomPreferredLlm?.mode === effectiveMode &&
      typeof roomPreferredLlm.fastMode === "boolean"
    ) {
      return roomPreferredLlm.fastMode;
    }
    const modState = health.modules?.find((m) => m.id === effectiveMode);
    if (typeof modState?.fastMode === "boolean") return modState.fastMode;
    if (health.llm.mode === effectiveMode && typeof health.llm.fastMode === "boolean") {
      return health.llm.fastMode;
    }
    return false;
  }, [fastModeSupported, roomPreferredLlm, effectiveMode, health]);

  const handleToggleFastMode = useCallback(() => {
    if (!fastModeSupported) return;
    void onPickModel(activeModelId, effectiveMode, activeEffortCtx.effectiveEffort, {
      keepOpen: true,
      fastMode: !effectiveFastMode,
    });
  }, [
    fastModeSupported,
    onPickModel,
    activeModelId,
    effectiveMode,
    activeEffortCtx.effectiveEffort,
    effectiveFastMode,
  ]);

  const triggerEffortLabel = useMemo(() => {
    if (effectiveMode === "demo" || activeEffortCtx.supportedEfforts.length <= 1) {
      return "";
    }
    return formatReasoningEffortLabel(
      activeEffortCtx.effectiveEffort,
      isZh ? "zh-CN" : "en",
    );
  }, [effectiveMode, activeEffortCtx, isZh]);

  const providerShortLabel = useMemo(
    () => getProviderShortLabelForMode(effectiveMode, health, isZh),
    [effectiveMode, health, isZh],
  );

  // Cross-CLI global search results when searchQuery is non-empty
  const globalSearchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const results: Array<{
      key: string;
      mode: LlmProviderMode;
      modeLabel: string;
      displayName: string;
      rawModelId: string;
      agyFolded?: FoldedAgyModelEntry;
      standaloneProviderId?: string;
      standaloneProviderName?: string;
      selected: boolean;
    }> = [];

    for (const mod of railModules) {
      const modId = mod.id as LlmProviderMode;
      const modeLabel = getProviderShortLabelForMode(modId, health, isZh);
      if (modId === "openai-compatible" && standalonePickerList.length > 0) {
        for (const sp of standalonePickerList) {
          const spModels = Array.from(
            new Set(
              [
                ...(sp.defaultModel ? [sp.defaultModel] : []),
                ...(Array.isArray(sp.models) ? sp.models : []),
              ].filter(Boolean),
            ),
          );
          for (const m of spModels) {
            const haystack = `${m} ${sp.name} ${modeLabel} ${modId}`.toLowerCase();
            if (!haystack.includes(q)) continue;
            results.push({
              key: `${modId}:${sp.id}:${m}`,
              mode: modId,
              modeLabel: sp.name || modeLabel,
              displayName: m,
              rawModelId: m,
              standaloneProviderId: sp.id,
              standaloneProviderName: sp.name,
              selected:
                effectiveMode === "openai-compatible" &&
                sp.isActive &&
                m === activeModelId,
            });
          }
        }
        continue;
      }

      const models = getAvailableModelsForMode(
        modId,
        health,
        modId === effectiveMode ? activeModelId : undefined,
      );
      if (modId === "gemini-cli") {
        for (const entry of foldAgyModels(models)) {
          const haystack = `${entry.baseModel} ${entry.rawModels.join(" ")} ${modeLabel} antigravity agy`.toLowerCase();
          if (!haystack.includes(q)) continue;
          const isSelected =
            effectiveMode === "gemini-cli" &&
            (entry.rawModels.includes(activeModelId) ||
              splitAgyModelEffortSuffix(activeModelId).baseModel === entry.baseModel);
          results.push({
            key: `${modId}:${entry.baseModel}`,
            mode: modId,
            modeLabel,
            displayName: entry.baseModel,
            rawModelId: entry.isSuffixed
              ? resolveAgyModelWithEffort(
                  entry.baseModel,
                  activeEffortCtx.effectiveEffort,
                  entry.suffixes,
                )
              : entry.baseModel,
            agyFolded: entry,
            selected: isSelected,
          });
        }
      } else {
        for (const m of models) {
          const haystack = `${m} ${modeLabel} ${modId}`.toLowerCase();
          if (!haystack.includes(q)) continue;
          results.push({
            key: `${modId}:${m}`,
            mode: modId,
            modeLabel,
            displayName: m,
            rawModelId: m,
            selected: effectiveMode === modId && m === activeModelId,
          });
        }
      }
    }
    return results;
  }, [
    searchQuery,
    railModules,
    health,
    isZh,
    standalonePickerList,
    effectiveMode,
    activeModelId,
    activeEffortCtx.effectiveEffort,
  ]);

  const handleEffortChange = useCallback(
    (nextEffort: ReasoningEffort) => {
      if (activeEffortCtx.activeAgyFolded?.isSuffixed && effectiveMode === "gemini-cli") {
        const nextSlug = resolveAgyModelWithEffort(
          activeEffortCtx.activeAgyFolded.baseModel,
          nextEffort,
          activeEffortCtx.activeAgyFolded.suffixes,
        );
        void onPickModel(nextSlug, "gemini-cli", nextEffort, { keepOpen: true });
        return;
      }
      void onPickModel(activeModelId, effectiveMode, nextEffort, { keepOpen: true });
    },
    [activeEffortCtx, effectiveMode, activeModelId, onPickModel],
  );

  const handleSelectFoldedAgyModel = useCallback(
    (entry: FoldedAgyModelEntry) => {
      if (entry.isSuffixed) {
        const preferredSuffix: AgyEffortSuffix | ReasoningEffort =
          effectiveMode === "gemini-cli"
            ? activeEffortCtx.effectiveEffort
            : "high";
        const resolvedSlug = resolveAgyModelWithEffort(
          entry.baseModel,
          preferredSuffix,
          entry.suffixes,
        );
        const resolvedSuffix = splitAgyModelEffortSuffix(resolvedSlug).suffix ?? "high";
        void onPickModel(resolvedSlug, "gemini-cli", resolvedSuffix, { keepOpen: true });
        return;
      }
      void onPickModel(entry.baseModel, "gemini-cli", undefined, { keepOpen: true });
    },
    [effectiveMode, activeEffortCtx.effectiveEffort, onPickModel],
  );

  const isSearching = searchQuery.trim().length > 0;

  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger asChild>
        <button
          type="button"
          disabled={switchingModel}
          title={
            isZh
              ? `当前渠道：${providerShortLabel} · 模型：${activeEffortCtx.displayModelName}${
                  triggerEffortLabel ? ` · 思考：${triggerEffortLabel}` : ""
                }（点击切换，Shift+Tab 循环思考强度）`
              : `Provider: ${providerShortLabel} · Model: ${activeEffortCtx.displayModelName}${
                  triggerEffortLabel ? ` · Think: ${triggerEffortLabel}` : ""
                } (Click to switch, Shift+Tab to cycle effort)`
          }
          className="inline-flex h-8 min-w-0 max-w-[270px] items-center gap-1.5 rounded-full px-2.5 text-[12px] font-medium transition disabled:opacity-50"
          style={{
            color: "var(--tc-ink-muted)",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.backgroundColor = "var(--tc-hover)";
            e.currentTarget.style.color = "var(--tc-ink)";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.backgroundColor = "transparent";
            e.currentTarget.style.color = "var(--tc-ink-muted)";
          }}
        >
          {switchingModel ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
          ) : (
            <span className="relative inline-flex shrink-0 items-center justify-center">
              <ProviderCliIcon mode={effectiveMode} className="h-3.5 w-3.5" />
              {(effectiveMode === "demo" ||
                (effectiveModuleState && !effectiveModuleState.available)) && (
                <span className="absolute -right-0.5 -bottom-0.5 h-1.5 w-1.5 rounded-full bg-amber-400" />
              )}
            </span>
          )}
          <span className="truncate" style={{ color: "var(--tc-ink)" }}>
            {activeEffortCtx.displayModelName}
          </span>
          {triggerEffortLabel && (
            <span
              className="shrink-0 text-[11px] font-normal"
              style={{ color: "var(--tc-ink-muted)" }}
            >
              {triggerEffortLabel}
            </span>
          )}
          {fastModeSupported && effectiveFastMode && (
            <span
              className="inline-flex shrink-0 items-center"
              style={{ color: "var(--tc-accent)" }}
              title={isZh ? "快速模式已开启" : "Fast Mode ON"}
            >
              <Zap className="h-3 w-3" />
            </span>
          )}
          <ChevronDown className="h-3 w-3 shrink-0 opacity-65" />
        </button>
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Content
          ref={contentRef}
          side="top"
          align="start"
          sideOffset={8}
          onMouseEnter={handleContentMouseEnter}
          onMouseLeave={handleContentMouseLeave}
          className="z-50 w-[372px] max-w-[92vw] overflow-hidden rounded-2xl text-xs shadow-2xl outline-none"
          style={{
            backgroundColor: "var(--tc-surface-elevated)",
            border: "1px solid var(--tc-border-strong)",
            color: "var(--tc-ink)",
          }}
        >
          {/* Top Search Input */}
          <div
            className="flex items-center gap-2 px-3 py-2"
            style={{ borderBottom: "1px solid var(--tc-border)" }}
          >
            <Search
              className="h-3.5 w-3.5 shrink-0"
              style={{ color: "var(--tc-ink-muted)" }}
            />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={isZh ? "搜索所有模型..." : "Search all models..."}
              className="min-w-0 flex-1 bg-transparent text-[12.5px] outline-none placeholder:opacity-60"
              style={{ color: "var(--tc-input-text)" }}
            />
            {isSearching && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  searchInputRef.current?.focus();
                }}
                className="rounded p-0.5 transition hover:opacity-80"
                style={{ color: "var(--tc-ink-muted)" }}
                aria-label={isZh ? "清除搜索" : "Clear search"}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Body: Global Search Results OR Orca Two-Column Layout */}
          {isSearching ? (
            <div className="max-h-[268px] overflow-y-auto p-1.5">
              {globalSearchResults.length === 0 ? (
                <div
                  className="px-3 py-6 text-center text-[12px]"
                  style={{ color: "var(--tc-ink-muted)" }}
                >
                  {isZh ? "未找到匹配的模型" : "No matching models"}
                </div>
              ) : (
                <div className="space-y-0.5">
                  {globalSearchResults.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => {
                        if (item.standaloneProviderId) {
                          void onActivateStandaloneModel(
                            item.standaloneProviderId,
                            item.rawModelId,
                            { keepOpen: true },
                          );
                        } else if (item.agyFolded) {
                          handleSelectFoldedAgyModel(item.agyFolded);
                        } else {
                          void onPickModel(item.rawModelId, item.mode, undefined, { keepOpen: true });
                        }
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left transition"
                      style={{
                        backgroundColor: item.selected ? "var(--tc-hover)" : "transparent",
                        color: "var(--tc-ink)",
                      }}
                      onMouseEnter={(e) => {
                        if (!item.selected) {
                          e.currentTarget.style.backgroundColor = "var(--tc-hover)";
                        }
                      }}
                      onMouseLeave={(e) => {
                        if (!item.selected) {
                          e.currentTarget.style.backgroundColor = "transparent";
                        }
                      }}
                    >
                      <span className="flex min-w-0 flex-1 items-center gap-2">
                        <ProviderCliIcon
                          mode={item.mode}
                          className="h-3.5 w-3.5 shrink-0 opacity-80"
                        />
                        <span className="truncate font-mono text-[12px]">
                          {item.displayName}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        <span
                          className="rounded px-1.5 py-0.5 text-[10px]"
                          style={{
                            backgroundColor: "var(--tc-surface-subtle)",
                            color: "var(--tc-ink-muted)",
                          }}
                        >
                          {item.modeLabel}
                        </span>
                        {item.selected && (
                          <Check
                            className="h-3.5 w-3.5 shrink-0"
                            style={{ color: "var(--tc-accent)" }}
                          />
                        )}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="flex h-[268px] min-h-0">
              {/* Left Vertical CLI Icon Rail (scrollable, scrollbars hidden) */}
              <div
                className="tc-cli-icon-rail flex w-[48px] shrink-0 flex-col items-center gap-1 px-1.5 py-2"
                style={{ borderRight: "1px solid var(--tc-border)" }}
                role="tablist"
                aria-orientation="vertical"
                aria-label={isZh ? "CLI 与模型渠道" : "CLI & Model Providers"}
              >
                {railModules.map((mod) => {
                  const modId = mod.id as LlmProviderMode;
                  const isViewing = modId === viewingModuleId;
                  const isCurrentActive = modId === effectiveMode;
                  const shortName = getProviderShortLabelForMode(modId, health, isZh);
                  const ch = health.llm.channelHealth?.[modId];
                  const statusText = ch
                    ? isZh
                      ? ch.statusLabelZh
                      : ch.statusLabelEn
                    : mod.available
                      ? isZh
                        ? "已就绪"
                        : "Ready"
                      : isZh
                        ? "未就绪"
                        : "Unavailable";
                  const dotColorClass =
                    ch?.circuitState === "cooling" || ch?.circuitState === "flaky"
                      ? "bg-amber-400"
                      : ch?.circuitState === "unavailable" || !mod.available
                        ? "bg-rose-400"
                        : isCurrentActive
                          ? "bg-emerald-500"
                          : "bg-emerald-500/55";

                  return (
                    <button
                      key={mod.id}
                      type="button"
                      role="tab"
                      aria-selected={isViewing}
                      title={`${shortName} · ${statusText}`}
                      onClick={() => setViewingModuleId(modId)}
                      className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition"
                      style={{
                        backgroundColor: isViewing ? "var(--tc-hover)" : "transparent",
                        color: isViewing ? "var(--tc-ink)" : "var(--tc-ink-muted)",
                        border: isViewing
                          ? "1px solid var(--tc-border-strong)"
                          : "1px solid transparent",
                      }}
                      onMouseEnter={(e) => {
                        if (!isViewing) {
                          e.currentTarget.style.backgroundColor = "var(--tc-hover)";
                          e.currentTarget.style.color = "var(--tc-ink)";
                        }
                      }}
                      onMouseLeave={(e) => {
                        if (!isViewing) {
                          e.currentTarget.style.backgroundColor = "transparent";
                          e.currentTarget.style.color = "var(--tc-ink-muted)";
                        }
                      }}
                    >
                      <ProviderCliIcon mode={modId} className="h-[18px] w-[18px]" />
                      <span
                        className={`absolute right-1 bottom-1 h-1.5 w-1.5 rounded-full ${dotColorClass}`}
                      />
                    </button>
                  );
                })}
              </div>

              {/* Right Model List */}
              <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
                <div className="flex-1 space-y-0.5 overflow-y-auto p-1.5">
                  {viewingModuleId && EXTERNAL_CLI_MODE_IDS.has(viewingModuleId) && (
                    <RoomCliAccountSelect
                      provider={viewingModuleId}
                      roomId={currentRoomId}
                      roomPreferredLlm={roomPreferredLlm}
                      isZh={isZh}
                      onRoomUpdated={onRoomUpdated}
                    />
                  )}

                  {viewingModuleState && !viewingModuleState.available && (
                    <div
                      className="mb-1.5 rounded-xl px-2.5 py-1.5 text-[10.5px] leading-snug"
                      style={{
                        backgroundColor: "var(--tc-warn-bg)",
                        color: "var(--tc-warn-ink)",
                      }}
                    >
                      {isZh
                        ? "该模块当前未就绪，发送消息时将自动切换保底通道代答。"
                        : "Module unavailable right now; sending will auto-route via fallback."}
                    </div>
                  )}

                  {/* Pinned Live Ollama Download Progress Card */}
                  {viewingModuleId === "ollama" && ollamaPullState && (
                    <div
                      className="mb-1.5 rounded-xl px-2.5 py-2"
                      style={{
                        backgroundColor: "var(--tc-surface-subtle)",
                        border: "1px solid var(--tc-border)",
                        color: "var(--tc-ink)",
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5 font-mono text-[11px] font-semibold">
                          {!ollamaPullState.error && (
                            <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                          )}
                          <span className="truncate">{ollamaPullState.model}</span>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {!ollamaPullState.error && (
                            <span className="font-mono text-[10.5px] font-semibold">
                              {ollamaPullState.percent}%
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={onCancelOllamaPull}
                            className="rounded px-1.5 py-0.5 text-[10px] font-medium transition hover:opacity-80"
                            style={{ color: "var(--tc-ink-muted)" }}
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
                          <div
                            className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full"
                            style={{ backgroundColor: "var(--tc-hover)" }}
                          >
                            <div
                              className="h-full rounded-full transition-all duration-200"
                              style={{
                                width: `${Math.max(4, ollamaPullState.percent)}%`,
                                backgroundColor: "var(--tc-accent)",
                              }}
                            />
                          </div>
                          <div
                            className="mt-1 flex items-center justify-between gap-2 text-[10px]"
                            style={{ color: "var(--tc-ink-muted)" }}
                          >
                            <span className="truncate">{ollamaPullState.status}</span>
                            {ollamaPullState.totalBytes ? (
                              <span className="shrink-0 font-mono">
                                {formatBytes(ollamaPullState.completedBytes || 0)} /{" "}
                                {formatBytes(ollamaPullState.totalBytes)}
                              </span>
                            ) : null}
                          </div>
                        </>
                      ) : (
                        <div className="mt-1 text-[10.5px] leading-snug text-rose-500">
                          {ollamaPullState.error}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Standalone API grouped providers */}
                  {viewingModuleId === "openai-compatible" && standalonePickerList.length > 0 ? (
                    standalonePickerList.map((sp) => {
                      const spModels = Array.from(
                        new Set(
                          [
                            ...(sp.defaultModel ? [sp.defaultModel] : []),
                            ...(Array.isArray(sp.models) ? sp.models : []),
                          ].filter(Boolean),
                        ),
                      );
                      return (
                        <div key={sp.id} className="mb-1.5 last:mb-0">
                          <div
                            className="flex items-center justify-between px-2 py-1 text-[10px] font-semibold uppercase tracking-wide"
                            style={{ color: "var(--tc-ink-muted)" }}
                          >
                            <span className="truncate">{sp.name}</span>
                            <span className="ml-1 shrink-0">
                              {sp.isActive
                                ? isZh
                                  ? "主力"
                                  : "Active"
                                : sp.isBackup
                                  ? isZh
                                    ? "备用"
                                    : "Backup"
                                  : ""}
                            </span>
                          </div>
                          {spModels.length === 0 ? (
                            <div
                              className="px-2.5 py-1 text-[11px]"
                              style={{ color: "var(--tc-ink-muted)" }}
                            >
                              {isZh ? "暂无已配置模型" : "No models"}
                            </div>
                          ) : (
                            spModels.map((m) => {
                              const selected =
                                effectiveMode === "openai-compatible" &&
                                sp.isActive &&
                                m === activeModelId;
                              return (
                                <button
                                  key={`${sp.id}:${m}`}
                                  type="button"
                                  onClick={() =>
                                    void onActivateStandaloneModel(sp.id, m, { keepOpen: true })
                                  }
                                  className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left transition"
                                  style={{
                                    backgroundColor: selected
                                      ? "var(--tc-hover)"
                                      : "transparent",
                                    color: "var(--tc-ink)",
                                  }}
                                  onMouseEnter={(e) => {
                                    if (!selected) {
                                      e.currentTarget.style.backgroundColor = "var(--tc-hover)";
                                    }
                                  }}
                                  onMouseLeave={(e) => {
                                    if (!selected) {
                                      e.currentTarget.style.backgroundColor = "transparent";
                                    }
                                  }}
                                >
                                  <span className="truncate font-mono text-[12px]">{m}</span>
                                  {selected && (
                                    <Check
                                      className="h-3.5 w-3.5 shrink-0"
                                      style={{ color: "var(--tc-accent)" }}
                                    />
                                  )}
                                </button>
                              );
                            })
                          )}
                        </div>
                      );
                    })
                  ) : viewingModuleId === "gemini-cli" ? (
                    /* Antigravity folded model list */
                    foldedAgyViewingModels.map((entry) => {
                      const selected =
                        effectiveMode === "gemini-cli" &&
                        (entry.rawModels.includes(activeModelId) ||
                          splitAgyModelEffortSuffix(activeModelId).baseModel === entry.baseModel);
                      return (
                        <button
                          key={`agy:${entry.baseModel}`}
                          type="button"
                          onClick={() => handleSelectFoldedAgyModel(entry)}
                          className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left transition"
                          style={{
                            backgroundColor: selected ? "var(--tc-hover)" : "transparent",
                            color: "var(--tc-ink)",
                            fontWeight: selected ? 600 : 400,
                          }}
                          onMouseEnter={(e) => {
                            if (!selected) {
                              e.currentTarget.style.backgroundColor = "var(--tc-hover)";
                            }
                          }}
                          onMouseLeave={(e) => {
                            if (!selected) {
                              e.currentTarget.style.backgroundColor = "transparent";
                            }
                          }}
                        >
                          <span className="min-w-0 flex-1 truncate font-mono text-[12px]">
                            {entry.baseModel}
                          </span>
                          {selected && (
                            <Check
                              className="h-3.5 w-3.5 shrink-0"
                              style={{ color: "var(--tc-accent)" }}
                            />
                          )}
                        </button>
                      );
                    })
                  ) : (
                    /* Standard flat model list for DSH / Claude / CodeBuddy / Codex / OpenCode / 9Router / ZenGate / Ollama */
                    viewingModuleModels.map((m) => {
                      const selected = viewingModuleId === effectiveMode && m === activeModelId;
                      const isOllamaCloud =
                        viewingModuleId === "ollama" && m.toLowerCase().endsWith(":cloud");
                      return (
                        <button
                          key={`${viewingModuleId}:${m}`}
                          type="button"
                          onClick={() =>
                            void onPickModel(m, viewingModuleId, undefined, { keepOpen: true })
                          }
                          className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left transition"
                          style={{
                            backgroundColor: selected ? "var(--tc-hover)" : "transparent",
                            color: "var(--tc-ink)",
                            fontWeight: selected ? 600 : 400,
                          }}
                          onMouseEnter={(e) => {
                            if (!selected) {
                              e.currentTarget.style.backgroundColor = "var(--tc-hover)";
                            }
                          }}
                          onMouseLeave={(e) => {
                            if (!selected) {
                              e.currentTarget.style.backgroundColor = "transparent";
                            }
                          }}
                        >
                          <span className="min-w-0 flex-1 truncate font-mono text-[12px]">
                            {m}
                          </span>
                          <span className="flex shrink-0 items-center gap-1">
                            {viewingModuleId === "ollama" && (
                              <span
                                className="rounded px-1.5 py-0.5 text-[9.5px] font-medium"
                                style={{
                                  backgroundColor: "var(--tc-surface-subtle)",
                                  color: "var(--tc-ink-muted)",
                                }}
                              >
                                {isOllamaCloud
                                  ? isZh
                                    ? "云端免费"
                                    : "Cloud"
                                  : isZh
                                    ? "本地"
                                    : "Local"}
                              </span>
                            )}
                            {selected && (
                              <Check
                                className="h-3.5 w-3.5 shrink-0"
                                style={{ color: "var(--tc-accent)" }}
                              />
                            )}
                          </span>
                        </button>
                      );
                    })
                  )}

                  {/* Ollama Thin Bridge: empty hint + quick pull */}
                  {viewingModuleId === "ollama" && (
                    <>
                      {viewingModuleModels.length === 0 && (
                        <div
                          className="px-2.5 py-2 text-[11px]"
                          style={{ color: "var(--tc-ink-muted)" }}
                        >
                          {isZh
                            ? "本机 Ollama 暂无已拉取模型，可在下方直接拉取。"
                            : "No models in Ollama yet — pull a tag below."}
                        </div>
                      )}
                      <div
                        className="mt-1.5 px-1 pt-1.5"
                        style={{ borderTop: "1px solid var(--tc-border)" }}
                      >
                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            value={ollamaCustomModel}
                            onChange={(e) => onOllamaCustomModelChange(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                onStartOllamaPull(ollamaCustomModel);
                              }
                            }}
                            disabled={Boolean(ollamaPullState && !ollamaPullState.error)}
                            placeholder={
                              isZh
                                ? "ollama pull 模型名，如 qwen3:8b"
                                : "ollama pull tag, e.g. qwen3:8b"
                            }
                            className="min-w-0 flex-1 rounded-lg px-2 py-1 font-mono text-[10.5px] outline-none"
                            style={{
                              backgroundColor: "var(--tc-input-bg)",
                              color: "var(--tc-input-text)",
                              border: "1px solid var(--tc-border)",
                            }}
                          />
                          <button
                            type="button"
                            disabled={
                              !ollamaCustomModel.trim() ||
                              Boolean(ollamaPullState && !ollamaPullState.error)
                            }
                            onClick={() => onStartOllamaPull(ollamaCustomModel)}
                            className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-medium disabled:opacity-40"
                            style={{
                              backgroundColor: "var(--tc-accent-bg)",
                              color: "var(--tc-accent-ink)",
                            }}
                          >
                            <Download className="h-3 w-3" />
                            <span>{isZh ? "拉取" : "Pull"}</span>
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Bottom Integrated Discrete Thinking Slider */}
          {activeEffortCtx.supportedEfforts.length > 1 && (
            <DiscreteEffortSlider
              supportedEfforts={activeEffortCtx.supportedEfforts}
              value={activeEffortCtx.effectiveEffort}
              isZh={isZh}
              disabled={switchingModel}
              fastModeSupported={fastModeSupported}
              fastMode={effectiveFastMode}
              onToggleFastMode={handleToggleFastMode}
              onDraggingChange={(dragging) => {
                isDraggingSliderRef.current = dragging;
                if (dragging) clearMouseLeaveTimer();
              }}
              onChange={handleEffortChange}
            />
          )}

          {/* Bottom Popover Footer */}
          {onOpenModelSettings && (
            <div
              className="p-1.5"
              style={{ borderTop: "1px solid var(--tc-border)" }}
            >
              <button
                type="button"
                onClick={() => {
                  onOpenChange(false);
                  onOpenModelSettings();
                }}
                className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-[11.5px] transition"
                style={{ color: "var(--tc-ink-muted)" }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.backgroundColor = "var(--tc-hover)";
                  e.currentTarget.style.color = "var(--tc-ink)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.backgroundColor = "transparent";
                  e.currentTarget.style.color = "var(--tc-ink-muted)";
                }}
              >
                <Settings2 className="h-3.5 w-3.5" />
                <span>
                  {isZh ? "管理模型模块与上下文" : "Manage modules & context"}
                </span>
              </button>
            </div>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
