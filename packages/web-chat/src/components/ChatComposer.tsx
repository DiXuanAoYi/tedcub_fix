import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import {
  ArrowUp,
  AtSign,
  Brain,
  Check,
  ChevronDown,
  Download,
  FileText,
  Folder,
  Image as ImageIcon,
  Loader2,
  Mic,
  MicOff,
  Plus,
  Settings2,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Square,
  Upload,
  X,
} from "lucide-react";
import {
  api,
  type ChatAttachment,
  type HealthInfo,
  type LlmProviderMode,
  type PermissionProfilePreset,
  type Persona,
  type ProviderModulePublicState,
  type RoomAuthState,
  type SopHubSnapshot,
  type VirtualRoom,
} from "../api";
import {
  defaultComposerPluginRegistry,
  type ActiveTriggerResolution,
  type ComposerPluginRegistry,
  type ComposerSuggestion,
} from "../composer";
import { useAppPreferences } from "../preferences";
import { ContextUsagePill } from "./ContextUsagePill";
import { ContextUsageDrawer } from "./ContextUsageDrawer";
import {
  buildPastedFileName,
  parseSlashCommand,
  type ContextUsageInfo,
} from "../utils/composer-assists";
import { requestFileTreeFocus } from "../utils/filetree-bus";
import { shellBridge, type NativePickedLocalPathItem } from "../shell-bridge";
import { computeScrollIntoContainerTop } from "../utils/room-status";
import { PersonaAvatar } from "./PersonaAvatar";
import {
  clampReasoningLevel,
  getRoomReasoningOverride,
  resolveReasoningCapability,
  setRoomReasoningOverride,
  type ReasoningLevelValue,
} from "../utils/room-reasoning";
import { loadPromptPresets, type PromptPresetItem } from "../utils/prompt-presets";
import {
  appendSafeguardAudit,
  isClaudeTarget,
  loadSafeguardConfig,
  scanClaudeSafeguard,
  type SafeguardConfig,
  type SafeguardScanResult,
} from "../utils/safeguard-engine";
import {
  PromptOptimizerPopover,
  SafeguardConfigDrawer,
  SafeguardInterceptModal,
  SafeguardStatusPill,
} from "./PromptPresetsSafeguard";
import { RealtimeAsrRecorder, type AsrProviderId } from "../audio/asr-recorder";
import {
  AUTH_PRESET_OPTIONS,
  MAX_TEXTAREA_HEIGHT_PX,
  formatBytes,
  getAvailableModelsForMode,
  getProviderShortLabelForMode,
} from "../utils/composer-options";


const EMPTY_PERSONAS: Persona[] = [];
const EMPTY_ROOMS: VirtualRoom[] = [];
const EMPTY_STRING_LIST: string[] = [];

export function ChatComposer({
  value,
  attachments,
  disabled = false,
  streaming = false,
  stopping = false,
  allowSendWhileStreaming = false,
  placeholder,
  isGroup = false,
  currentRoomId,
  groupMembers = EMPTY_PERSONAS,
  rooms = EMPTY_ROOMS,
  runningRoomIds = EMPTY_STRING_LIST,
  health = null,
  roomPreferredLlm = null,
  roomAuthState = null,
  draftAuthPreset = null,
  pluginRegistry = defaultComposerPluginRegistry,
  enableMentions = true,
  autoFocus = false,
  minRows = 1,
  onChange,
  onAttachmentsChange,
  onSubmit,
  onStop,
  onRequestStopByEsc,
  onSelectModel,
  onOpenModelSettings,
  onSelectAuthPreset,
  onOpenAuthSettings,
  onOpenArtifact,
  onNotice,
  inputRefExternal,
  contextUsage = null,
}: {
  value: string;
  attachments: ChatAttachment[];
  disabled?: boolean;
  streaming?: boolean;
  stopping?: boolean;
  allowSendWhileStreaming?: boolean;
  placeholder?: string;
  isGroup?: boolean;
  currentRoomId?: string;
  groupMembers?: Persona[];
  rooms?: VirtualRoom[];
  runningRoomIds?: string[];
  hub?: SopHubSnapshot | null;
  health?: HealthInfo | null;
  roomPreferredLlm?: { mode: string; model: string } | null;
  roomAuthState?: RoomAuthState | null;
  draftAuthPreset?: PermissionProfilePreset | null;
  pluginRegistry?: ComposerPluginRegistry;
  enableMentions?: boolean;
  autoFocus?: boolean;
  minRows?: number;
  onChange: (val: string) => void;
  onAttachmentsChange: (
    next: ChatAttachment[] | ((prev: ChatAttachment[]) => ChatAttachment[]),
    targetRoomKey?: string,
  ) => void;
  onSubmit: () => void;
  onStop?: () => void;
  onRequestStopByEsc?: () => void;
  onSelectModel?: (modelId: string, mode?: LlmProviderMode) => Promise<void> | void;
  onOpenModelSettings?: () => void;
  onSelectAuthPreset?: (preset: PermissionProfilePreset) => Promise<void> | void;
  onOpenAuthSettings?: () => void;
  onOpenArtifact?: (path: string, label?: string) => void;
  onNotice?: (message: string) => void;
  inputRefExternal?: React.RefObject<HTMLTextAreaElement | null>;
  /** Context usage meter (computed in ChatStage from segment/message token estimates). */
  contextUsage?: ContextUsageInfo | null;
}) {
  const { language, fontScale, theme, resolvedTheme, setTheme } = useAppPreferences();
  const internalRef = useRef<HTMLTextAreaElement | null>(null);
  const textareaRef = inputRefExternal ?? internalRef;
  const composerRootRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mentionListRef = useRef<HTMLDivElement | null>(null);
  const [mentionPopoverLayout, setMentionPopoverLayout] = useState<{
    placement: "above" | "below";
    maxHeightPx: number;
  }>({ placement: "above", maxHeightPx: 320 });

  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [activeCaret, setActiveCaret] = useState<number | null>(null);
  const [activeSuggestionIdx, setActiveSuggestionIdx] = useState<number>(0);
  const [selectedMentionMap, setSelectedMentionMap] = useState<Map<string, ComposerSuggestion>>(
    () => new Map(),
  );
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [syncingReasoningDefault, setSyncingReasoningDefault] = useState(false);
  const [roomReasoningState, setRoomReasoningState] = useState<ReasoningLevelValue | undefined>(
    () => getRoomReasoningOverride(currentRoomId),
  );

  useEffect(() => {
    setRoomReasoningState(getRoomReasoningOverride(currentRoomId));
  }, [currentRoomId]);
  const [switchingModel, setSwitchingModel] = useState(false);
  const [authPickerOpen, setAuthPickerOpen] = useState(false);
  const [switchingAuth, setSwitchingAuth] = useState(false);
  const [pickerModuleId, setPickerModuleId] = useState<LlmProviderMode | null>(null);
  const [standalonePickerList, setStandalonePickerList] = useState<
    Array<{
      id: string;
      name: string;
      enabled: boolean;
      isActive: boolean;
      isBackup?: boolean;
      defaultModel?: string;
      models?: string[];
    }>
  >([]);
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
  const [asrStatus, setAsrStatus] = useState<"idle" | "connecting" | "recording">("idle");
  const [asrInterim, setAsrInterim] = useState("");
  const [asrError, setAsrError] = useState<string | null>(null);
  const asrRecorderRef = useRef<RealtimeAsrRecorder | null>(null);
  const latestValueRef = useRef(value);
  latestValueRef.current = value;
  const [steerMode, setSteerMode] = useState<"steer_and_continue" | "queue" | "pause_and_answer">(() => {
    const saved = window.localStorage.getItem("tedcub_steer_mode");
    if (saved === "pause_and_answer" || saved === "queue") return saved;
    return "steer_and_continue";
  });
  const [queuedFollowUps, setQueuedFollowUps] = useState<
    Array<{ id: string; text: string; attachments: ChatAttachment[] }>
  >([]);
  const [usageOpen, setUsageOpen] = useState(false);
  const [usageDetailOpen, setUsageDetailOpen] = useState(false);
  const [compactingContext, setCompactingContext] = useState(false);
  const [workspaceFiles, setWorkspaceFiles] = useState<string[]>([]);
  // `@` context references (terminal output / git diff / history / url) — picker state for history & url
  const [ctxPicker, setCtxPicker] = useState<{
    kind: "history" | "url";
    startIdx: number;
    endIdx: number;
  } | null>(null);
  const [ctxPickerQuery, setCtxPickerQuery] = useState("");
  const [ctxPickerHits, setCtxPickerHits] = useState<
    Array<{ id: string; role: string; personaName?: string; content: string; createdAt: string }>
  >([]);
  const [ctxPickerLoading, setCtxPickerLoading] = useState(false);
  const [ctxPickerError, setCtxPickerError] = useState<string | null>(null);
  const [promptPresets, setPromptPresets] = useState<PromptPresetItem[]>(() => loadPromptPresets());
  const [safeguardConfig, setSafeguardConfig] = useState<SafeguardConfig>(() => loadSafeguardConfig());
  const [safeguardDrawerOpen, setSafeguardDrawerOpen] = useState(false);
  const [pendingSafeguardScan, setPendingSafeguardScan] = useState<SafeguardScanResult | null>(null);
  const [originalBeforeOptimize, setOriginalBeforeOptimize] = useState<string | null>(null);
  const prevStreamingRef = useRef(streaming);

  const toggleSteerMode = () => {
    const next =
      steerMode === "steer_and_continue"
        ? "queue"
        : steerMode === "queue"
          ? "pause_and_answer"
          : "steer_and_continue";
    setSteerMode(next);
    try {
      window.localStorage.setItem("tedcub_steer_mode", next);
    } catch {
      // ignore
    }
  };

  // Queue drain: when the running turn settles, auto-send the first queued message
  // (text + its attachments), then the next queued one after its own turn finishes.
  useEffect(() => {
    if (prevStreamingRef.current && !streaming && queuedFollowUps.length > 0) {
      const [pending, ...rest] = queuedFollowUps;
      setQueuedFollowUps(rest);
      onChange(pending.text);
      if (pending.attachments.length > 0) {
        onAttachmentsChangeRef.current(
          () => pending.attachments,
          currentRoomIdRef.current || "__draft__",
        );
      }
      window.setTimeout(() => onSubmit(), pending.attachments.length > 0 ? 110 : 60);
    }
    prevStreamingRef.current = streaming;
  }, [streaming, queuedFollowUps, onChange, onSubmit]);

  useEffect(() => {
    const onInsertQuote = (ev: Event) => {
      const text = (ev as CustomEvent<{ text?: string }>).detail?.text || "";
      if (!text) return;
      const cur = latestValueRef.current;
      onChange(cur ? `${cur}
${text}` : text);
      textareaRef.current?.focus();
    };
    window.addEventListener("tedcub:insert-composer-quote", onInsertQuote);
    return () => window.removeEventListener("tedcub:insert-composer-quote", onInsertQuote);
  }, [onChange]);

  // Workspace file index for `@` file completion (flat relative paths, refreshed per room / 60s).
  useEffect(() => {
    if (!enableMentions || !currentRoomId) {
      setWorkspaceFiles((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    let cancelled = false;
    const load = () => {
      fetch(`/api/workspace/files?roomId=${encodeURIComponent(currentRoomId)}&limit=3000`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (cancelled || !data || !data.ok || !Array.isArray(data.files)) return;
          setWorkspaceFiles(data.files as string[]);
        })
        .catch(() => {
          // endpoint unavailable (older server build) — silently skip file completion
        });
    };
    load();
    const timer = window.setInterval(load, 60000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [enableMentions, currentRoomId]);

  // Command palette / shortcuts can trigger a slash command without touching the input
  // (dispatch `tedcub:run-composer-command` with { command: "/compact" }).
  const executeComposerSubmitRef = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    const onRunCommand = (ev: Event) => {
      const cmd = String((ev as CustomEvent<{ command?: string }>).detail?.command || "").trim();
      if (!cmd.startsWith("/")) return;
      onChange(cmd);
      latestValueRef.current = cmd;
      window.setTimeout(() => {
        void executeComposerSubmitRef.current();
      }, 30);
    };
    window.addEventListener("tedcub:run-composer-command", onRunCommand);
    return () => window.removeEventListener("tedcub:run-composer-command", onRunCommand);
  }, [onChange]);

  const runCompactContext = async () => {
    if (!currentRoomId) {
      onNotice?.(isZh ? "请先进入一个会话再执行 /compact" : "Open a room before running /compact");
      return;
    }
    setCompactingContext(true);
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(currentRoomId)}/compact`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "用户手动触发压缩（/compact）" }),
      });
      const data = await res.json().catch(() => ({} as { ok?: boolean; error?: string }));
      if (res.ok && data?.ok) {
        // 服务端已静默切到新段：把 room / segment 广播出去，让 App 立刻重载消息与水位条。
        // （不刷新的话界面还停留在旧段，进度条看起来「点了没反应」。）
        try {
          window.dispatchEvent(
            new CustomEvent("tedcub:context-compacted", {
              detail: { roomId: currentRoomId, room: (data as { room?: unknown }).room ?? null },
            }),
          );
        } catch {
          // ignore
        }
        onNotice?.(
          isZh
            ? "已切到新段（/compact）：旧段原样保留，新段已接上接力摘要与最近原话"
            : "Compacted (/compact): started a new segment; the previous segment is kept intact",
        );
      } else {
        onNotice?.(data?.error || (isZh ? "压缩失败" : "Compact failed"));
      }
    } catch {
      onNotice?.(isZh ? "/compact 请求失败" : "/compact failed");
    } finally {
      setCompactingContext(false);
    }
  };

  const executeComposerSubmit = async () => {
    const trimmed = latestValueRef.current.trim();
    // ---- Slash commands that ACTUALLY execute (Enter runs them; nothing is sent to the model) ----
    const slash = parseSlashCommand(trimmed);
    if (slash) {
      switch (slash.name) {
        case "compact": {
          onChange("");
          await runCompactContext();
          return;
        }
        case "think": {
          const lvl = (slash.args[0] || "").toLowerCase();
          if (!["off", "low", "medium", "high", "xhigh"].includes(lvl)) {
            onNotice?.(
              isZh
                ? "用法：/think off | low | medium | high | xhigh"
                : "Usage: /think off|low|medium|high|xhigh",
            );
            return;
          }
          setRoomReasoningOverride(currentRoomId || "__draft__", lvl as ReasoningLevelValue);
          setRoomReasoningState(lvl as ReasoningLevelValue);
          onChange("");
          onNotice?.(isZh ? `当前房间思考强度已临时切换为：${lvl}` : `Room reasoning set to ${lvl}`);
          return;
        }
        case "export": {
          onChange("");
          if (currentRoomId) {
            window.open(`/api/rooms/${encodeURIComponent(currentRoomId)}/export?format=md`, "_blank");
            onNotice?.(isZh ? "正在导出当前会话 Markdown 文档…" : "Exporting chat as Markdown…");
          }
          return;
        }
        case "help": {
          onChange("");
          try {
            window.dispatchEvent(new CustomEvent("tedcub:open-command-palette"));
          } catch {
            // ignore
          }
          return;
        }
        case "model": {
          onChange("");
          setModelPickerOpen(true);
          return;
        }
        case "usage": {
          onChange("");
          setUsageOpen(true);
          return;
        }
        case "tree": {
          onChange("");
          requestFileTreeFocus({ filter: "all" });
          onNotice?.(isZh ? "已打开右栏「文件树」" : "Opened the file tree");
          return;
        }
        case "theme": {
          const arg = (slash.args[0] || "").toLowerCase();
          if (arg && !["dark", "light", "system"].includes(arg)) {
            onNotice?.(
              isZh
                ? "用法：/theme dark | light | system（不带参数则浅/深互换）"
                : "Usage: /theme dark|light|system",
            );
            return;
          }
          const nextTheme = (arg || (resolvedTheme === "dark" ? "light" : "dark")) as
            | "light"
            | "dark"
            | "system";
          setTheme(nextTheme);
          onChange("");
          onNotice?.(
            isZh
              ? `主题已切换为：${nextTheme === "dark" ? "深色" : nextTheme === "light" ? "浅色" : "跟随系统"}`
              : `Theme → ${nextTheme}`,
          );
          return;
        }
        case "voice": {
          onChange("");
          void toggleVoiceInput();
          return;
        }
        case "stop": {
          onChange("");
          if (streaming) {
            onStop?.();
          } else {
            onNotice?.(isZh ? "当前没有正在运行的回合" : "Nothing is running right now");
          }
          return;
        }
        case "clear": {
          onChange("");
          onAttachmentsChange(
            (prev) => (prev.length > 0 ? [] : prev),
            currentRoomId || "__draft__",
          );
          setOriginalBeforeOptimize(null);
          return;
        }
        default:
          // Unknown `/word` falls through and is sent as a normal message.
          break;
      }
    }
    if (streaming && steerMode === "queue" && trimmed) {
      setQueuedFollowUps((prev) => [
        ...prev,
        {
          id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          text: trimmed,
          attachments: [...attachments],
        },
      ]);
      onChange("");
      onAttachmentsChange(
        (prev) => (prev.length > 0 ? [] : prev),
        currentRoomId || "__draft__",
      );
      onNotice?.(
        isZh
          ? `已加入排队（第 ${queuedFollowUps.length + 1} 条），当前轮次完成后将按顺序自动发送`
          : "Queued — will auto-send in order when the current turn finishes",
      );
      return;
    }
    if (isClaudeTarget(effectiveMode, activeModelId) && safeguardConfig.enabled && trimmed) {
      const scan = scanClaudeSafeguard({
        text: latestValueRef.current,
        attachments: attachments.map((a) => ({ name: a.name, localPath: a.localPath })),
        config: safeguardConfig,
      });
      if (scan.level === "block" || scan.level === "warn") {
        appendSafeguardAudit({
          model: activeModelId || effectiveMode,
          score: scan.score,
          decision: scan.level,
          hitCount: scan.hits.length + scan.riskyAttachments.length,
          summary: scan.hits.map((h) => h.label).slice(0, 3).join(" / ") || "高危附件拦截",
        });
        setPendingSafeguardScan(scan);
        return;
      }
      if (
        (scan.watermarkCount > 0 && safeguardConfig.autoStripWatermarks) ||
        (scan.hits.some((h) => h.dimId === "D3_TIME_LOCALE") && safeguardConfig.autoStripTimeFingerprint)
      ) {
        onChange(scan.sanitizedText);
        window.setTimeout(() => onSubmit(), 20);
        return;
      }
    }
    setOriginalBeforeOptimize(null);
    onSubmit();
  };
  executeComposerSubmitRef.current = executeComposerSubmit;

  const stopVoiceInput = () => {
    asrRecorderRef.current?.stop();
    asrRecorderRef.current = null;
    setAsrStatus("idle");
    setAsrInterim("");
  };

  const toggleVoiceInput = async () => {
    if (asrStatus !== "idle") {
      stopVoiceInput();
      return;
    }
    setAsrError(null);
    let provider: AsrProviderId = "browser";
    let autoStopSilenceSec = 5;
    let autoSendOnFinish = false;
    let hotwords: string[] = [];
    try {
      const res = await fetch("/api/settings/asr");
      if (res.ok) {
        const cfg = await res.json();
        provider = cfg.activeProvider || "browser";
        autoStopSilenceSec = cfg.autoStopSilenceSec || 5;
        autoSendOnFinish = Boolean(cfg.autoSendOnFinish);
        hotwords = Array.isArray(cfg.hotwords) ? cfg.hotwords : [];
        window.localStorage.setItem("tedcub_asr_trigger_mode", cfg.triggerMode === "hold" ? "hold" : "toggle");
      }
    } catch {
      // fallback to browser speech
    }

    const recorder = new RealtimeAsrRecorder(
      { provider, autoStopSilenceSec, language: isZh ? "zh-CN" : "en-US" },
      {
        onStatus: (st) => {
          if (st === "stopped") {
            setAsrStatus("idle");
            setAsrInterim("");
            asrRecorderRef.current = null;
            if (autoSendOnFinish && latestValueRef.current.trim()) {
              onSubmit();
            }
          } else {
            setAsrStatus(st);
          }
        },
        onInterim: (text) => setAsrInterim(text),
        onFinal: (text) => {
          let clean = text.trim();
          if (!clean) return;
          for (const hw of hotwords) {
            if (hw.length >= 3) {
              const escaped = hw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
              clean = clean.replace(new RegExp(escaped, "gi"), hw);
            }
          }
          const cur = latestValueRef.current;
          onChange(`${cur}${clean}`);
        },
        onError: (msg) => setAsrError(msg),
      },
    );
    asrRecorderRef.current = recorder;
    await recorder.start();
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && (e.key === "v" || e.key === "V") && !e.repeat) {
        e.preventDefault();
        const mode = window.localStorage.getItem("tedcub_asr_trigger_mode") || "toggle";
        if (mode === "hold") {
          if (asrStatus === "idle") void toggleVoiceInput();
        } else {
          void toggleVoiceInput();
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if ((e.key === "v" || e.key === "V" || e.key === "Alt") && asrStatus !== "idle") {
        const mode = window.localStorage.getItem("tedcub_asr_trigger_mode") || "toggle";
        if (mode === "hold") {
          stopVoiceInput();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      asrRecorderRef.current?.stop();
    };
  }, [asrStatus]);

  useEffect(() => {
    return () => {
      ollamaPullAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (autoFocus) {
      textareaRef.current?.focus();
    }
  }, [autoFocus, textareaRef]);

  // Smooth auto-growing height up to MAX_TEXTAREA_HEIGHT_PX, then switches to scrollable
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const minPx = minRows > 1 ? 62 : 42;
    const desired = Math.max(minPx, el.scrollHeight);
    if (desired > MAX_TEXTAREA_HEIGHT_PX) {
      el.style.height = `${MAX_TEXTAREA_HEIGHT_PX}px`;
      el.style.overflowY = "auto";
    } else {
      el.style.height = `${desired}px`;
      el.style.overflowY = "hidden";
    }
  }, [value, minRows, fontScale, textareaRef]);

  const activeTrigger = useMemo<ActiveTriggerResolution | null>(() => {
    if (!enableMentions || activeCaret === null) return null;
    return pluginRegistry.resolveAtCaret(value, activeCaret, {
      isGroup,
      currentRoomId,
      groupMembers,
      rooms,
      runningRoomIds,
      workspaceFiles,
    });
  }, [
    enableMentions,
    activeCaret,
    value,
    pluginRegistry,
    isGroup,
    currentRoomId,
    groupMembers,
    rooms,
    runningRoomIds,
    workspaceFiles,
  ]);

  const suggestions = activeTrigger?.suggestions ?? [];
  const isZh = language === "zh-CN";
  const resolvedPlaceholder =
    placeholder ||
    (isZh
      ? "输入消息，可拖入文件、粘贴图片或 @ 搭档接入摘要…"
      : "Message Tedcub, drop files, paste images, or @ mention a partner…");

  const enabledModules = useMemo<ProviderModulePublicState[]>(() => {
    const list = (health?.modules || []).filter((m) => m.enabled);
    if (list.length > 0) return list;
    return [];
  }, [health?.modules]);

  const effectiveMode: LlmProviderMode = useMemo(() => {
    if (!health) return "demo";
    const prefMode = roomPreferredLlm?.mode as LlmProviderMode | undefined;
    if (prefMode) {
      const prefEnabled = enabledModules.some((m) => m.id === prefMode);
      if (prefEnabled || prefMode === health.llm.mode) {
        return prefMode;
      }
    }
    return health.llm.mode;
  }, [health, roomPreferredLlm?.mode, enabledModules]);

  const activeModelId = useMemo(() => {
    if (!health) return "demo-local";
    if (roomPreferredLlm?.mode === effectiveMode && roomPreferredLlm.model?.trim()) {
      return roomPreferredLlm.model.trim();
    }
    if (health.llm.mode === effectiveMode && health.llm.model?.trim()) {
      return health.llm.model.trim();
    }
    const mod = enabledModules.find((m) => m.id === effectiveMode);
    return mod?.defaultModel || health.llm.model || "demo-local";
  }, [health, roomPreferredLlm, effectiveMode, enabledModules]);

  const providerShortLabel = useMemo(
    () => getProviderShortLabelForMode(effectiveMode, health, isZh),
    [effectiveMode, health, isZh],
  );

  // Synchronize picker tab to current room's active module whenever opened & load multi standalone APIs
  useEffect(() => {
    if (!modelPickerOpen) return;
    fetch("/api/config/llm/standalone")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && Array.isArray(data.providers)) {
          setStandalonePickerList(data.providers.filter((p: any) => p && p.enabled !== false));
        }
      })
      .catch(() => {});
    if (enabledModules.some((m) => m.id === effectiveMode)) {
      setPickerModuleId(effectiveMode);
    } else if (enabledModules.length > 0) {
      setPickerModuleId(enabledModules[0].id as LlmProviderMode);
    } else {
      setPickerModuleId(effectiveMode);
    }
  }, [modelPickerOpen, effectiveMode, enabledModules]);

  const viewingModuleId: LlmProviderMode = pickerModuleId || effectiveMode;
  const viewingModuleModels = useMemo(
    () =>
      getAvailableModelsForMode(
        viewingModuleId,
        health,
        viewingModuleId === effectiveMode ? activeModelId : undefined,
      ),
    [viewingModuleId, health, effectiveMode, activeModelId],
  );
  const viewingModuleShortLabel = useMemo(
    () => getProviderShortLabelForMode(viewingModuleId, health, isZh),
    [viewingModuleId, health, isZh],
  );
  const viewingModuleState = useMemo(
    () => enabledModules.find((m) => m.id === viewingModuleId) || null,
    [enabledModules, viewingModuleId],
  );
  const effectiveModuleState = useMemo(
    () => enabledModules.find((m) => m.id === effectiveMode) || null,
    [enabledModules, effectiveMode],
  );
  const hasMultipleModules = enabledModules.length >= 2;

  // ---- Reasoning effort (思考强度): shown inside the module/model picker popover ----
  const reasoningCap = resolveReasoningCapability({
    mode: effectiveMode,
    model: activeModelId,
  });
  const providerDefaultReasoning: ReasoningLevelValue = clampReasoningLevel(
    (health?.llm?.reasoningLevel as ReasoningLevelValue | undefined) ?? reasoningCap.defaultLevel,
    reasoningCap,
  );
  const effectiveReasoning: ReasoningLevelValue = clampReasoningLevel(
    roomReasoningState ?? providerDefaultReasoning,
    reasoningCap,
  );
  const isTempReasoningOverride = Boolean(
    reasoningCap.supported && roomReasoningState && roomReasoningState !== providerDefaultReasoning,
  );
  const reasoningLevelLabels: Record<ReasoningLevelValue, { zh: string; en: string }> = {
    off: { zh: "关", en: "Off" },
    low: { zh: "低", en: "Low" },
    medium: { zh: "中", en: "Med" },
    high: { zh: "高", en: "High" },
    xhigh: { zh: "极高", en: "Max" },
  };
  const handlePickReasoning = (lvl: ReasoningLevelValue) => {
    setRoomReasoningOverride(currentRoomId || "__draft__", lvl);
    setRoomReasoningState(lvl);
  };
  const handleResetReasoningToProviderDefault = () => {
    setRoomReasoningOverride(currentRoomId || "__draft__", undefined);
    setRoomReasoningState(undefined);
  };
  const handleSyncReasoningToDefault = async () => {
    setSyncingReasoningDefault(true);
    try {
      if (effectiveMode === "openai-compatible") {
        const listRes = await fetch("/api/config/llm/standalone");
        const listData = listRes.ok ? await listRes.json() : null;
        const activeId = listData?.activeStandaloneProviderId;
        if (activeId) {
          await fetch(`/api/config/llm/standalone/${encodeURIComponent(activeId)}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ reasoningLevel: effectiveReasoning, activate: true }),
          });
        }
      } else {
        await fetch(`/api/config/llm/modules/${encodeURIComponent(effectiveMode)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reasoningLevel: effectiveReasoning }),
        });
      }
      onNotice?.(
        isZh
          ? `已将思考强度「${reasoningLevelLabels[effectiveReasoning].zh}」同步为当前通道默认`
          : `Synced reasoning "${reasoningLevelLabels[effectiveReasoning].en}" as provider default`,
      );
    } catch {
      onNotice?.(isZh ? "同步通道默认失败" : "Failed to sync default reasoning");
    } finally {
      setSyncingReasoningDefault(false);
    }
  };

  useEffect(() => {
    setActiveSuggestionIdx(0);
  }, [activeTrigger?.match.query, activeTrigger?.plugin.id, suggestions.length]);

  useEffect(() => {
    if (!value) {
      setActiveCaret(null);
    }
  }, [value]);

  // Always reset multi-select picks whenever the `@` popup closes or room switches
  useEffect(() => {
    if (!activeTrigger) {
      setSelectedMentionMap((prev) => (prev.size === 0 ? prev : new Map()));
    }
  }, [activeTrigger]);

  // Clear transient composer UI state when switching rooms/roles
  useEffect(() => {
    setActiveCaret(null);
    setDragActive(false);
    setSelectedMentionMap(new Map());
  }, [currentRoomId]);

  const syncTriggerState = (text: string, caret: number) => {
    if (!text) {
      setActiveCaret(null);
      return;
    }
    setActiveCaret(caret);
  };

  const insertTextsAtTrigger = (texts: string[]) => {
    const el = textareaRef.current;
    if (!activeTrigger || texts.length === 0) return;
    const startIdx = activeTrigger.match.startIndex;
    const caret = el?.selectionStart ?? activeCaret ?? value.length;
    const joined = texts.join("");
    const next = value.slice(0, startIdx) + joined + value.slice(caret);
    onChange(next);
    setSelectedMentionMap(new Map());
    setActiveCaret(null);
    requestAnimationFrame(() => {
      if (!el) return;
      const pos = startIdx + joined.length;
      el.focus();
      el.setSelectionRange(pos, pos);
    });
  };

  const toggleSuggestionSelection = (cand: ComposerSuggestion) => {
    setSelectedMentionMap((prev) => {
      const next = new Map(prev);
      if (next.has(cand.id)) {
        next.delete(cand.id);
      } else {
        next.set(cand.id, cand);
      }
      return next;
    });
  };

  const applySuggestion = (cand: ComposerSuggestion, forceSingleInsert = false) => {
    if (!activeTrigger) return;
    // `@终端输出` / `@git diff` / `@历史消息` / `@网页 URL`: fetch real content and replace the trigger.
    if (cand.id.startsWith("ctx:")) {
      void pickContextReference(cand);
      return;
    }
    if (activeTrigger.plugin.multiSelect && !cand.disableMultiSelect && !forceSingleInsert) {
      toggleSuggestionSelection(cand);
      return;
    }
    insertTextsAtTrigger([cand.insertText]);
  };

  const confirmSelectedMentions = () => {
    if (selectedMentionMap.size === 0) return;
    const texts = Array.from(selectedMentionMap.values()).map((c) => c.insertText);
    insertTextsAtTrigger(texts);
  };

  /* ---------------- @ context references (terminal / git diff / history / url) ---------------- */

  const replaceRangeInComposer = (startIdx: number, endIdx: number, text: string) => {
    const cur = latestValueRef.current || "";
    const from = Math.max(0, Math.min(startIdx, cur.length));
    const to = Math.max(from, Math.min(endIdx, cur.length));
    const next = cur.slice(0, from) + text + cur.slice(to);
    onChange(next);
    setActiveCaret(null);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      const pos = from + text.length;
      try {
        el.setSelectionRange(pos, pos);
      } catch {
        // ignore
      }
    });
  };

  const pickContextReference = async (cand: ComposerSuggestion) => {
    const el = textareaRef.current;
    const startIdx =
      activeTrigger?.match.startIndex ?? Math.max(0, (el?.selectionStart ?? value.length) - cand.insertText.length);
    const endIdx = el?.selectionStart ?? latestValueRef.current.length;
    setActiveCaret(null);
    const kind = cand.id.slice("ctx:".length);
    if (kind === "history" || kind === "url") {
      setCtxPicker({ kind, startIdx, endIdx });
      setCtxPickerQuery("");
      setCtxPickerHits([]);
      setCtxPickerError(null);
      return;
    }
    try {
      if (kind === "terminal") {
        const res = await fetch("/api/terminal/recent?maxChars=6000");
        const data = await res.json();
        if (!data?.ok) throw new Error(data?.error || (isZh ? "读取终端输出失败" : "Failed to read terminal output"));
        if (data.empty) {
          onNotice?.(
            isZh
              ? "终端暂无输出：先打开右栏「终端」执行一条命令，再回来 @终端输出"
              : "Terminal has no output yet — run a command in the Terminal pane first",
          );
          return;
        }
        const snippet = `\n以下是我最近一次终端会话的输出${data.cwd ? `（工作目录 ${data.cwd}）` : ""}：\n\`\`\`\n${String(
          data.text || "",
        ).trim()}\n\`\`\`\n`;
        replaceRangeInComposer(startIdx, endIdx, snippet);
        onNotice?.(isZh ? "已插入终端最近输出" : "Inserted recent terminal output");
        return;
      }
      if (kind === "gitdiff") {
        const qs = new URLSearchParams({ maxChars: "30000" });
        if (currentRoomId) qs.set("roomId", currentRoomId);
        const res = await fetch(`/api/git/diff-all?${qs.toString()}`);
        const data = await res.json();
        if (!data?.ok) throw new Error(data?.error || (isZh ? "读取 git diff 失败" : "Failed to read git diff"));
        const parts: string[] = [
          `\n以下是当前工作区未提交的 git 变更（分支 ${data.branch || "?"}，${data.changedFiles ?? 0} 个文件）：\n`,
        ];
        if (data.diff && String(data.diff).trim()) {
          parts.push(`\`\`\`diff\n${String(data.diff).trim()}\n\`\`\`\n`);
        } else {
          parts.push(isZh ? "（已跟踪文件没有文本差异）\n" : "(no textual diff in tracked files)\n");
        }
        if (Array.isArray(data.untracked) && data.untracked.length > 0) {
          const list = data.untracked.slice(0, 20).join("、");
          parts.push(
            `${isZh ? "未跟踪的新文件" : "Untracked files"}：${list}${
              data.untracked.length > 20 ? ` ${isZh ? `等共 ${data.untracked.length} 个` : `(+${data.untracked.length - 20} more)`}` : ""
            }\n`,
          );
        }
        replaceRangeInComposer(startIdx, endIdx, parts.join(""));
        onNotice?.(isZh ? "已插入工作区 git diff" : "Inserted workspace git diff");
        return;
      }
    } catch (err) {
      onNotice?.(
        isZh
          ? `引用失败：${(err as Error)?.message || "未知错误"}`
          : `Reference failed: ${(err as Error)?.message || "unknown error"}`,
      );
    }
  };

  const runCtxHistorySearch = async () => {
    if (!currentRoomId) {
      setCtxPickerError(isZh ? "请先进入一个会话" : "Open a room first");
      return;
    }
    const q = ctxPickerQuery.trim();
    if (!q) {
      setCtxPickerError(isZh ? "请输入要搜索的关键词" : "Enter a keyword");
      return;
    }
    setCtxPickerLoading(true);
    setCtxPickerError(null);
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(currentRoomId)}/search?q=${encodeURIComponent(q)}`);
      const data = await res.json();
      const hits: Array<Record<string, unknown>> = Array.isArray(data?.hits) ? data.hits : [];
      setCtxPickerHits(
        hits.slice(0, 8).map((m) => ({
          id: String(m.id || ""),
          role: String(m.role || ""),
          personaName: typeof m.personaName === "string" ? m.personaName : undefined,
          content: String(m.content || ""),
          createdAt: String(m.createdAt || ""),
        })),
      );
      if (hits.length === 0) {
        setCtxPickerError(
          isZh ? `没有找到包含「${q}」的历史消息` : `No history matched "${q}"`,
        );
      }
    } catch (err) {
      setCtxPickerError((err as Error)?.message || (isZh ? "搜索失败" : "Search failed"));
    } finally {
      setCtxPickerLoading(false);
    }
  };

  const insertCtxHistoryHit = (hit: {
    role: string;
    personaName?: string;
    content: string;
    createdAt: string;
  }) => {
    if (!ctxPicker) return;
    const who =
      hit.role === "user" ? (isZh ? "我" : "User") : hit.personaName || (isZh ? "助手" : "Assistant");
    const when = hit.createdAt ? hit.createdAt.slice(0, 16).replace("T", " ") : "";
    const quoted = hit.content
      .split(/\r?\n/)
      .slice(0, 6)
      .map((l) => `> ${l}`)
      .join("\n");
    const snippet = `\n引用历史消息（${who}${when ? ` · ${when}` : ""}）：\n${quoted}\n\n`;
    replaceRangeInComposer(ctxPicker.startIdx, ctxPicker.endIdx, snippet);
    setCtxPicker(null);
    setCtxPickerHits([]);
    setCtxPickerQuery("");
  };

  const submitCtxUrl = async () => {
    if (!ctxPicker) return;
    let url = ctxPickerQuery.trim();
    if (!url) {
      setCtxPickerError(isZh ? "请输入网页链接" : "Enter a URL");
      return;
    }
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    setCtxPickerLoading(true);
    setCtxPickerError(null);
    try {
      const res = await fetch(`/api/fetch-url?url=${encodeURIComponent(url)}&maxChars=8000`);
      const data = await res.json();
      if (!data?.ok) throw new Error(data?.error || (isZh ? "抓取失败" : "Fetch failed"));
      const snippet = `\n以下是网页《${data.title || data.url}》的正文节选（来源：${data.url}${
        data.truncated ? (isZh ? "，已截断" : ", truncated") : ""
      }）：\n\`\`\`\n${String(data.text || "").trim()}\n\`\`\`\n`;
      replaceRangeInComposer(ctxPicker.startIdx, ctxPicker.endIdx, snippet);
      setCtxPicker(null);
      setCtxPickerQuery("");
      onNotice?.(isZh ? "已插入网页正文" : "Inserted page text");
    } catch (err) {
      setCtxPickerError((err as Error)?.message || (isZh ? "抓取失败" : "Fetch failed"));
    } finally {
      setCtxPickerLoading(false);
    }
  };

  const currentRoomIdRef = useRef(currentRoomId);
  currentRoomIdRef.current = currentRoomId;
  const onAttachmentsChangeRef = useRef(onAttachmentsChange);
  onAttachmentsChangeRef.current = onAttachmentsChange;

  const appendLocalPathItems = (items: NativePickedLocalPathItem[]) => {
    if (!items || items.length === 0) return;
    const uploadTargetKey = currentRoomIdRef.current || "__draft__";
    const incoming: ChatAttachment[] = items.slice(0, 12).map((item) => ({
      id: `path_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: item.name,
      mimeType: item.mimeType || (item.kind === "folder" ? "inode/directory" : "application/octet-stream"),
      size: typeof item.size === "number" ? item.size : 0,
      kind: item.kind,
      localPath: item.path,
      url:
        item.kind === "image"
          ? `/api/artifacts/raw?path=${encodeURIComponent(item.path)}`
          : item.kind === "file"
            ? item.path
            : undefined,
    }));
    onAttachmentsChangeRef.current((prev) => {
      const existingPaths = new Set(
        prev.map((a) => a.localPath).filter((p): p is string => Boolean(p)),
      );
      const unique = incoming.filter((a) => !a.localPath || !existingPaths.has(a.localPath));
      return unique.length > 0 ? [...prev, ...unique] : prev;
    }, uploadTargetKey);
  };

  useEffect(() => {
    const onNativeDragState = (ev: Event) => {
      const active = Boolean((ev as CustomEvent<{ active?: boolean }>).detail?.active);
      setDragActive(active);
    };
    const onNativeFileDrop = (ev: Event) => {
      setDragActive(false);
      const items = (ev as CustomEvent<{ items?: NativePickedLocalPathItem[] }>).detail?.items;
      if (Array.isArray(items) && items.length > 0) {
        appendLocalPathItems(items);
      }
    };
    window.addEventListener("tedcub:native-drag-state", onNativeDragState);
    window.addEventListener("tedcub:native-file-drop", onNativeFileDrop);
    return () => {
      window.removeEventListener("tedcub:native-drag-state", onNativeDragState);
      window.removeEventListener("tedcub:native-file-drop", onNativeFileDrop);
    };
  }, []);

  const handleUploadFiles = async (files: FileList | File[]): Promise<ChatAttachment[]> => {
    const list = Array.from(files);
    if (list.length === 0) return [];
    const uploadTargetKey = currentRoomId || "__draft__";
    setUploading(true);
    const uploaded: ChatAttachment[] = [];
    try {
      for (const file of list.slice(0, 6)) {
        if (file.size > 10 * 1024 * 1024) {
          onNotice?.(
            isZh
              ? `「${file.name}」超过 10MB 限制`
              : `"${file.name}" exceeds the 10 MB limit`,
          );
          continue;
        }
        const att = await api.uploadFile(file);
        uploaded.push(att);
      }
      if (uploaded.length > 0) {
        onAttachmentsChange((prev) => [...prev, ...uploaded], uploadTargetKey);
      }
    } catch (err) {
      onNotice?.(
        isZh
          ? `上传附件失败：${(err as Error).message}`
          : `Failed to upload attachment: ${(err as Error).message}`,
      );
    } finally {
      setUploading(false);
    }
    return uploaded;
  };

  const handlePaste = async (e: React.ClipboardEvent<HTMLElement>) => {
    const cd = e.clipboardData;
    if (!cd) return;
    const items = Array.from(cd.items || []);
    const files: File[] = [];
    for (const item of items) {
      if (item.kind === "file") {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length === 0) return;
    e.preventDefault();
    // Clipboard screenshots arrive as generic `image.png` blobs — rename them to a
    // readable, sortable name (截图-YYYYMMDD-HHmmss.png) before uploading.
    const now = new Date();
    const named = files.map((f, idx) => {
      const nextName = buildPastedFileName(f.name, f.type, idx, now);
      if (nextName === f.name) return f;
      try {
        return new File([f], nextName, { type: f.type || "image/png" });
      } catch {
        return f;
      }
    });
    const imageCount = named.filter((f) => (f.type || "").startsWith("image/")).length;
    const uploaded = await handleUploadFiles(named);
    if (uploaded.length > 0) {
      onNotice?.(
        imageCount > 0
          ? isZh
            ? `已粘贴 ${imageCount} 张图片并加入附件${uploaded.length > imageCount ? `（共 ${uploaded.length} 个文件）` : ""}`
            : `Pasted ${imageCount} image(s) as attachments`
          : isZh
            ? `已粘贴 ${uploaded.length} 个文件并加入附件`
            : `Pasted ${uploaded.length} file(s) as attachments`,
      );
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      await handleUploadFiles(e.dataTransfer.files);
    }
  };

  const handlePickModel = async (nextModel: string, nextMode: LlmProviderMode) => {
    setModelPickerOpen(false);
    if (!onSelectModel || (nextModel === activeModelId && nextMode === effectiveMode)) return;
    setSwitchingModel(true);
    try {
      await onSelectModel(nextModel, nextMode);
    } finally {
      setSwitchingModel(false);
    }
  };

  const defaultAuthPreset: PermissionProfilePreset =
    health?.auth?.defaultPreset || health?.auth?.preset || "readonly";
  const currentAuthPreset: PermissionProfilePreset = currentRoomId
    ? roomAuthState?.preset || defaultAuthPreset
    : draftAuthPreset || defaultAuthPreset;
  const currentAuthMeta =
    AUTH_PRESET_OPTIONS.find((item) => item.id === currentAuthPreset) || AUTH_PRESET_OPTIONS[0];
  const roomCustomRuleCount = currentRoomId
    ? Object.keys(roomAuthState?.capabilities || {}).length +
      (roomAuthState?.allowedDirectories?.length || 0) +
      (roomAuthState?.sessionGrants?.length || 0)
    : 0;

  const handlePickAuthPreset = async (nextPreset: PermissionProfilePreset) => {
    setAuthPickerOpen(false);
    if (!onSelectAuthPreset || nextPreset === currentAuthPreset) return;
    setSwitchingAuth(true);
    try {
      await onSelectAuthPreset(nextPreset);
    } finally {
      setSwitchingAuth(false);
    }
  };

  const handleStartOllamaPull = async (rawName: string) => {
    const modelName = rawName.trim();
    if (!modelName) return;
    ollamaPullAbortRef.current?.abort();
    const controller = new AbortController();
    ollamaPullAbortRef.current = controller;
    setOllamaPullState({
      model: modelName,
      status: isZh ? "正在连接 Ollama 仓库…" : "Connecting to Ollama registry…",
      percent: 1,
    });
    let finishedModel: string | null = null;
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
            finishedModel = ev.model;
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
      if (!controller.signal.aborted && finishedModel) {
        setOllamaPullState(null);
        setOllamaCustomModel("");
        await onSelectModel?.(finishedModel, "ollama");
        onNotice?.(
          isZh
            ? `本地模型 ${finishedModel} 下载完成，已自动切换并设为就绪。`
            : `Local model ${finishedModel} downloaded and selected.`,
        );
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

  const hasDraftInput = Boolean(value.trim()) || attachments.length > 0;
  const isMidFlightAppendReady = Boolean(streaming && allowSendWhileStreaming && hasDraftInput);
  const canSend =
    !uploading &&
    hasDraftInput &&
    (!disabled || (streaming && allowSendWhileStreaming));
  const hasTopAttachmentsZone = attachments.length > 0 || dragActive;

  const hasActiveTrigger = Boolean(activeTrigger);
  const activeTriggerPluginId = activeTrigger?.plugin.id ?? null;

  useLayoutEffect(() => {
    if (!hasActiveTrigger) return;
    const updateLayout = () => {
      const root = composerRootRef.current;
      if (!root || typeof window === "undefined") return;
      const rect = root.getBoundingClientRect();
      let scrollParent: HTMLElement | null = root.parentElement;
      while (scrollParent) {
        const overflowY = window.getComputedStyle(scrollParent).overflowY;
        if (overflowY === "auto" || overflowY === "scroll" || overflowY === "hidden" || overflowY === "clip") {
          break;
        }
        scrollParent = scrollParent.parentElement;
      }
      const parentRect = scrollParent?.getBoundingClientRect();
      const topBoundary = Math.max(56, (parentRect?.top ?? 52) + 8);
      const bottomBoundary = Math.min(
        window.innerHeight - 12,
        (parentRect?.bottom ?? window.innerHeight) - 8,
      );
      const spaceAbove = Math.floor(rect.top - topBoundary - 8);
      const spaceBelow = Math.floor(bottomBoundary - rect.bottom - 8);
      const cap = Math.min(352, Math.floor(window.innerHeight * 0.52));

      const nextPlacement: "above" | "below" =
        spaceAbove < 190 && spaceBelow > spaceAbove + 36 ? "below" : "above";
      const nextMaxHeightPx = Math.max(
        140,
        Math.min(cap, nextPlacement === "below" ? spaceBelow : spaceAbove),
      );
      setMentionPopoverLayout((prev) =>
        prev.placement === nextPlacement && prev.maxHeightPx === nextMaxHeightPx
          ? prev
          : { placement: nextPlacement, maxHeightPx: nextMaxHeightPx },
      );
    };
    updateLayout();
    window.addEventListener("resize", updateLayout);
    return () => window.removeEventListener("resize", updateLayout);
  }, [hasActiveTrigger, activeTriggerPluginId, value, attachments.length]);

  useEffect(() => {
    if (!activeTrigger || suggestions.length === 0) return;
    const container = mentionListRef.current;
    if (!container || container.clientHeight <= 0) return;
    const target = container.querySelector<HTMLElement>(
      `[data-suggestion-idx="${activeSuggestionIdx}"]`,
    );
    if (!target) return;
    const containerRect = container.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const nextTop = computeScrollIntoContainerTop({
      scrollTop: container.scrollTop,
      containerTop: containerRect.top,
      containerBottom: containerRect.bottom,
      itemTop: targetRect.top,
      itemBottom: targetRect.bottom,
    });
    if (nextTop !== null) {
      container.scrollTop = nextTop;
    }
  }, [activeTrigger, suggestions.length, activeSuggestionIdx]);

  return (
    <div
      ref={composerRootRef}
      onDragOver={(e) => {
        e.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDragActive(false);
        }
      }}
      onDrop={handleDrop}
      onPaste={(e) => {
        void handlePaste(e);
      }}
      className="relative w-full min-w-0"
    >
      {/* Modular Context Editor Trigger Popover (`@` Persona Mention with Default Multi-Select) */}
      {activeTrigger && (
        <div
          style={{ maxHeight: `${mentionPopoverLayout.maxHeightPx}px` }}
          className={`absolute left-0 right-0 z-30 flex flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xl ${
            mentionPopoverLayout.placement === "below" ? "top-full mt-2" : "bottom-full mb-2"
          }`}
        >
          <div className="flex items-center border-b border-slate-100 bg-slate-50/70 px-3 py-1.5">
            <span className="truncate text-[10.5px] font-medium text-slate-500">
              {!isZh && activeTrigger.plugin.headerTextEn
                ? activeTrigger.plugin.headerTextEn
                : activeTrigger.plugin.headerText}
            </span>
          </div>
          {suggestions.length > 0 ? (
            <div ref={mentionListRef} className="min-h-0 flex-1 overflow-y-auto p-1.5">
              {suggestions.map((cand, idx) => {
                const isMultiItem = Boolean(
                  activeTrigger.plugin.multiSelect && !cand.disableMultiSelect,
                );
                const isChecked = isMultiItem && selectedMentionMap.has(cand.id);
                return (
                  <button
                    key={cand.id}
                    type="button"
                    data-suggestion-idx={idx}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      applySuggestion(cand);
                    }}
                    onDoubleClick={(e) => {
                      e.preventDefault();
                      applySuggestion(cand, true);
                    }}
                    className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs transition ${
                      isChecked
                        ? "bg-blue-50/80 text-slate-900"
                        : idx === activeSuggestionIdx
                          ? "bg-slate-100 text-slate-900"
                          : "text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <PersonaAvatar
                      avatar={cand.avatar}
                      name={cand.label}
                      className="h-6 w-6 shrink-0 rounded-lg"
                      emojiClassName="text-sm"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-medium text-slate-900">
                          {cand.label}
                        </span>
                        {cand.badge && (
                          <span
                            className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                              cand.pinned
                                ? "bg-amber-50 text-amber-700 ring-1 ring-amber-200/70"
                                : "bg-slate-100 text-slate-500"
                            }`}
                          >
                            {cand.badge}
                          </span>
                        )}
                      </div>
                      <div className="truncate text-[11px] text-slate-400">{cand.sublabel}</div>
                    </div>
                    {isMultiItem ? (
                      <span
                        className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border transition ${
                          isChecked
                            ? "border-blue-600 bg-blue-600 text-white shadow-2xs"
                            : "border-slate-300 bg-white text-transparent"
                        }`}
                      >
                        <Check className="h-2.5 w-2.5" strokeWidth={3} />
                      </span>
                    ) : (
                      <span
                        className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                          cand.id.startsWith("ctx:")
                            ? "bg-blue-50 text-blue-600"
                            : cand.id.startsWith("file:")
                              ? "bg-slate-100 text-slate-500"
                              : "bg-indigo-50 text-indigo-600"
                        }`}
                      >
                        {cand.id.startsWith("ctx:")
                          ? isZh
                            ? "引用"
                            : "Ref"
                          : cand.id.startsWith("file:")
                            ? isZh
                              ? "插入"
                              : "Insert"
                            : isZh
                              ? "全员并行"
                              : "All"}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="flex items-center gap-2 px-3 py-2.5 text-xs text-slate-500">
              <AtSign className="h-3.5 w-3.5 text-slate-400" />
              <span>{activeTrigger.plugin.emptyText(activeTrigger.match.query)}</span>
            </div>
          )}
          {activeTrigger.plugin.multiSelect && suggestions.length > 0 && selectedMentionMap.size > 0 && (
            <div className="flex items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/75 px-3 py-1.5">
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate text-[11px] font-medium text-slate-700">
                  {isZh
                    ? `已选 ${selectedMentionMap.size} 位${
                        selectedMentionMap.size === 1 ? "（可继续多选）" : "（本轮一次性接入）"
                      }`
                    : `${selectedMentionMap.size} selected`}
                </span>
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setSelectedMentionMap(new Map());
                  }}
                  className="shrink-0 text-[11px] text-slate-400 transition hover:text-slate-700"
                >
                  {isZh ? "清空" : "Clear"}
                </button>
              </div>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  confirmSelectedMentions();
                }}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-[11px] font-medium text-white shadow-2xs transition hover:bg-blue-700"
              >
                <Check className="h-3 w-3" strokeWidth={2.5} />
                <span>
                  {selectedMentionMap.size === 1
                    ? isZh
                      ? `插入 ${Array.from(selectedMentionMap.values())[0].insertText.trim()}`
                      : `Insert ${Array.from(selectedMentionMap.values())[0].insertText.trim()}`
                    : isZh
                      ? `确认插入 (${selectedMentionMap.size})`
                      : `Insert (${selectedMentionMap.size})`}
                </span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* `@历史消息` / `@网页 URL` picker — small search/fetch panel anchored above the composer */}
      {ctxPicker && (
        <div className="absolute bottom-full left-0 right-0 z-40 mb-2 rounded-2xl border border-slate-200/90 bg-white p-3 shadow-xl">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-[11.5px] font-semibold text-slate-800">
              {ctxPicker.kind === "history"
                ? isZh
                  ? "引用历史消息 · 输入关键词搜索本会话"
                  : "Quote history · search this room"
                : isZh
                  ? "引用网页 · 输入链接抓取正文"
                  : "Quote web page · enter a URL"}
            </span>
            <button
              type="button"
              onClick={() => setCtxPicker(null)}
              className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <input
              autoFocus
              value={ctxPickerQuery}
              onChange={(e) => setCtxPickerQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setCtxPicker(null);
                  return;
                }
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (ctxPicker.kind === "history") void runCtxHistorySearch();
                  else void submitCtxUrl();
                }
              }}
              placeholder={
                ctxPicker.kind === "history"
                  ? isZh
                    ? "例如：max_tokens、报错关键词、部署步骤"
                    : "e.g. keywords…"
                  : "https://…"
              }
              className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-blue-400"
            />
            <button
              type="button"
              disabled={ctxPickerLoading}
              onClick={() =>
                ctxPicker.kind === "history" ? void runCtxHistorySearch() : void submitCtxUrl()
              }
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-[11.5px] font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {ctxPickerLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
              <span>
                {ctxPicker.kind === "history" ? (isZh ? "搜索" : "Search") : isZh ? "抓取" : "Fetch"}
              </span>
            </button>
          </div>
          {ctxPickerError && <div className="mt-2 text-[11px] text-rose-600">{ctxPickerError}</div>}
          {ctxPicker.kind === "history" && ctxPickerHits.length > 0 && (
            <div className="mt-2 max-h-52 space-y-1 overflow-y-auto">
              {ctxPickerHits.map((hit) => (
                <button
                  key={hit.id}
                  type="button"
                  onClick={() => insertCtxHistoryHit(hit)}
                  className="block w-full rounded-lg border border-slate-200/80 px-2.5 py-1.5 text-left text-[11.5px] transition hover:border-blue-300 hover:bg-blue-50/60"
                >
                  <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
                    <span className="font-medium text-slate-600">
                      {hit.role === "user" ? (isZh ? "我" : "User") : hit.personaName || (isZh ? "助手" : "Assistant")}
                    </span>
                    {hit.createdAt && <span>{hit.createdAt.slice(0, 16).replace("T", " ")}</span>}
                  </div>
                  <div className="mt-0.5 line-clamp-2 whitespace-pre-wrap break-words text-slate-700">
                    {hit.content.slice(0, 180)}
                  </div>
                </button>
              ))}
            </div>
          )}
          <div className="mt-2 text-[10px] leading-snug text-slate-400">
            {ctxPicker.kind === "history"
              ? isZh
                ? "点选一条即可转成引用块插入输入框（最多取前 6 行）。"
                : "Click a hit to insert it as a quoted block (first 6 lines)."
              : isZh
                ? "仅支持 http/https 文本或 HTML 页面，正文最多 8000 字。"
                : "http/https text or HTML pages only, up to 8000 chars."}
          </div>
        </div>
      )}

      {/* Hidden File Input (WebKit-safe sr-only) */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="sr-only"
        onChange={(e) => {
          if (e.target.files) {
            void handleUploadFiles(e.target.files);
          }
          e.target.value = "";
        }}
      />

      {/* Codex-style 3-Zone Vertical Composer Container */}
      <div
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            textareaRef.current?.focus();
          }
        }}
        className={`flex flex-col overflow-hidden rounded-[22px] border bg-white shadow-[0_6px_26px_rgba(15,23,42,0.055)] transition ${
          dragActive
            ? "border-blue-400 ring-2 ring-blue-100"
            : "border-slate-200/90 focus-within:border-slate-300/95 focus-within:shadow-[0_8px_30px_rgba(15,23,42,0.08)]"
        }`}
      >
        {/* ZONE 1 (Top): Attached / Dragged Files Tray */}
        {hasTopAttachmentsZone && (
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-100/90 bg-slate-50/55 px-3.5 py-2.5">
            {attachments.map((att) => {
              const targetPath = att.localPath || att.url;
              const isFolder = att.kind === "folder";
              const canOpen = Boolean(
                isFolder ? att.localPath : targetPath && onOpenArtifact,
              );
              const metaLabel = isFolder
                ? isZh
                  ? "文件夹 · 仅传路径"
                  : "Folder · Path"
                : att.localPath
                  ? att.size > 0
                    ? `${formatBytes(att.size)} · ${isZh ? "本地路径" : "Path"}`
                    : isZh
                      ? "本地路径"
                      : "Path"
                  : formatBytes(att.size);
              const handleActivate = () => {
                if (isFolder && att.localPath) {
                  void shellBridge.revealInFileManager(att.localPath);
                  return;
                }
                if (targetPath && onOpenArtifact) {
                  onOpenArtifact(targetPath, att.name);
                }
              };
              return (
                <div
                  key={att.id}
                  onClick={handleActivate}
                  role={canOpen ? "button" : undefined}
                  tabIndex={canOpen ? 0 : undefined}
                  onKeyDown={(e) => {
                    if (canOpen && (e.key === "Enter" || e.key === " ")) {
                      e.preventDefault();
                      handleActivate();
                    }
                  }}
                  title={att.localPath || att.name}
                  className={`group relative flex max-w-[240px] items-center gap-2 rounded-xl border border-slate-200/80 bg-white px-2 py-1.5 text-xs shadow-2xs transition ${
                    canOpen ? "cursor-pointer hover:border-slate-300 hover:bg-slate-50/70" : ""
                  }`}
                >
                  {att.kind === "image" && att.url ? (
                    <img
                      src={att.url}
                      alt={att.name}
                      className="h-8 w-8 shrink-0 rounded-lg object-cover ring-1 ring-slate-200"
                    />
                  ) : (
                    <span
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ring-1 ${
                        isFolder
                          ? "bg-amber-50 text-amber-600 ring-amber-200/80"
                          : "bg-slate-50 text-slate-500 ring-slate-200/70"
                      }`}
                    >
                      {isFolder ? (
                        <Folder className="h-4 w-4" />
                      ) : att.kind === "image" ? (
                        <ImageIcon className="h-4 w-4" />
                      ) : (
                        <FileText className="h-4 w-4" />
                      )}
                    </span>
                  )}
                  <div className="min-w-0 flex-1 pr-0.5">
                    <div className="truncate font-medium text-slate-700">{att.name}</div>
                    <div className="truncate text-[10.5px] text-slate-400">{metaLabel}</div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      const removeTargetKey = currentRoomId || "__draft__";
                      onAttachmentsChange(
                        (prev) => prev.filter((item) => item.id !== att.id),
                        removeTargetKey,
                      );
                    }}
                    title="Remove"
                    className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-200 hover:text-slate-700"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
            {dragActive && (
              <div className="flex items-center gap-1.5 rounded-xl border border-dashed border-blue-300 bg-blue-50/70 px-3 py-1.5 text-xs font-medium text-blue-600">
                <Upload className="h-3.5 w-3.5" />
                <span>{isZh ? "松开鼠标附加文件" : "Drop to attach files"}</span>
              </div>
            )}
          </div>
        )}

        {/* Undo Prompt Optimization Banner */}
        {originalBeforeOptimize !== null && (
          <div className="mx-3 mt-2 flex items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50/70 px-2.5 py-1 text-[11px] text-blue-900">
            <span>{isZh ? "已优化提示词，确认无误可直接发送（可一键还原原文）" : "Prompt optimized — review before sending"}</span>
            <button
              type="button"
              onClick={() => {
                onChange(originalBeforeOptimize);
                setOriginalBeforeOptimize(null);
              }}
              className="shrink-0 font-semibold text-blue-700 hover:underline"
            >
              {isZh ? "↶ 还原原文" : "↶ Restore Original"}
            </button>
          </div>
        )}

        {/* Real-Time Claude Safeguard Risk Progress Strip */}
        {(() => {
          if (!isClaudeTarget(effectiveMode, activeModelId) || !safeguardConfig.enabled || !value.trim()) {
            return null;
          }
          const liveScan = scanClaudeSafeguard({
            text: value,
            attachments: attachments.map((a) => ({ name: a.name, localPath: a.localPath })),
            config: safeguardConfig,
          });
          if (liveScan.score === 0) return null;
          return (
            <div className="mx-3 mt-2 flex items-center justify-between gap-2 rounded-lg border border-amber-200/90 bg-amber-50/75 px-2.5 py-1 text-[10.5px] text-amber-900">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <span className="shrink-0 font-semibold">
                  {liveScan.level === "block" ? "🛡 Claude 强拦截预警" : "🛡 Claude 风险提示"} ({liveScan.score}/100)
                </span>
                <div className="h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-amber-200">
                  <div
                    className={`h-full ${liveScan.level === "block" ? "bg-red-600" : "bg-amber-500"}`}
                    style={{ width: `${Math.max(10, liveScan.score)}%` }}
                  />
                </div>
                <span className="truncate text-amber-800/90">
                  {liveScan.hits.map((h) => h.label).slice(0, 2).join(" · ") || "存在高危附件"}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPendingSafeguardScan(liveScan)}
                className="shrink-0 font-semibold text-red-700 hover:underline"
              >
                {isZh ? "查看并净化" : "Inspect"}
              </button>
            </div>
          );
        })()}

        {/* Queued Follow-Ups Tray (multi-message queue, auto-sends in order after the current turn) */}
        {queuedFollowUps.length > 0 && (
          <div className="mx-3 mt-2 rounded-xl border border-sky-200 bg-sky-50/80 px-2.5 py-1.5 text-[11px] text-sky-900">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 font-semibold">
                <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-sky-500" />
                {isZh
                  ? `排队中 ${queuedFollowUps.length} 条 · 本轮结束后按顺序自动发送`
                  : `${queuedFollowUps.length} queued · auto-sent in order after this turn`}
              </span>
              <button
                type="button"
                onClick={() => setQueuedFollowUps([])}
                className="shrink-0 text-[10.5px] font-medium text-sky-600 hover:underline"
              >
                {isZh ? "全部清空" : "Clear all"}
              </button>
            </div>
            <div className="mt-1 space-y-1">
              {queuedFollowUps.map((item, idx) => (
                <div
                  key={item.id}
                  className="flex items-center gap-1.5 rounded-lg bg-white/70 px-2 py-1 ring-1 ring-sky-100"
                >
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-sky-100 text-[9.5px] font-semibold text-sky-700">
                    {idx + 1}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sky-900/90" title={item.text}>
                    {item.text}
                  </span>
                  {item.attachments.length > 0 && (
                    <span className="shrink-0 rounded bg-sky-100 px-1 text-[10px] font-medium text-sky-700">
                      📎 {item.attachments.length}
                    </span>
                  )}
                  <button
                    type="button"
                    title={isZh ? "撤回编辑" : "Edit"}
                    onClick={(e) => {
                      e.stopPropagation();
                      // Pull back into the composer: text + attachments, drop from queue.
                      onChange(item.text);
                      if (item.attachments.length > 0) {
                        onAttachmentsChange(
                          () => item.attachments,
                          currentRoomId || "__draft__",
                        );
                      }
                      setQueuedFollowUps((prev) => prev.filter((q) => q.id !== item.id));
                      textareaRef.current?.focus();
                    }}
                    className="shrink-0 font-medium text-sky-600 hover:underline"
                  >
                    {isZh ? "撤回" : "Edit"}
                  </button>
                  <button
                    type="button"
                    title={isZh ? "移除这条排队消息" : "Remove"}
                    onClick={(e) => {
                      e.stopPropagation();
                      setQueuedFollowUps((prev) => prev.filter((q) => q.id !== item.id));
                    }}
                    className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-sky-400 transition hover:bg-sky-100 hover:text-sky-700"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Live Voice Input Preview / Error Banner */}
        {(asrStatus !== "idle" || asrInterim || asrError) && (
          <div className="mx-3 mt-2 flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1 text-[11.5px]">
            {asrError ? (
              <span className="text-rose-600">{asrError}</span>
            ) : (
              <span className="flex min-w-0 items-center gap-1.5 text-slate-600">
                <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-rose-500" />
                <span className="truncate underline decoration-slate-300 decoration-dashed underline-offset-4">
                  {asrInterim ||
                    (asrStatus === "connecting"
                      ? isZh ? "正在连接实时语音识别…" : "Connecting ASR…"
                      : isZh ? "正在聆听，请说话…（再点麦克风或静音自动结束）" : "Listening…")}
                </span>
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                setAsrError(null);
                stopVoiceInput();
              }}
              className="shrink-0 text-[10.5px] text-slate-400 hover:text-slate-700"
            >
              {isZh ? "关闭" : "Close"}
            </button>
          </div>
        )}

        {/* ZONE 2 (Middle): Adaptive Text Input Area (Auto-grows up to 180px, then scrolls) */}
        <div className="px-4 pt-3 pb-1.5">
          <textarea
            ref={textareaRef}
            rows={minRows > 1 ? minRows : 1}
            value={value}
            onChange={(e) => {
              onChange(e.target.value);
              syncTriggerState(e.target.value, e.target.selectionStart ?? e.target.value.length);
            }}
            onClick={(e) => {
              const target = e.currentTarget;
              syncTriggerState(target.value, target.selectionStart ?? target.value.length);
            }}
            onBlur={() => {
              setActiveCaret(null);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (activeTrigger && e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setActiveCaret(null);
                return;
              }
              if (e.key === "Escape" && streaming && (onRequestStopByEsc || onStop)) {
                e.preventDefault();
                e.stopPropagation();
                (onRequestStopByEsc || onStop)!();
                return;
              }
              if (activeTrigger && suggestions.length > 0) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setActiveSuggestionIdx((i) => (i + 1) % suggestions.length);
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setActiveSuggestionIdx((i) => (i - 1 + suggestions.length) % suggestions.length);
                  return;
                }
                if (e.key === "Tab") {
                  e.preventDefault();
                  const cand = suggestions[activeSuggestionIdx];
                  if (cand) {
                    applySuggestion(cand);
                  }
                  return;
                }
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (activeTrigger.plugin.multiSelect && selectedMentionMap.size > 0) {
                    confirmSelectedMentions();
                  } else {
                    applySuggestion(suggestions[activeSuggestionIdx], true);
                  }
                  return;
                }
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (canSend) {
                  setActiveCaret(null);
                  void executeComposerSubmit();
                }
              }
            }}
            placeholder={resolvedPlaceholder}
            className="block w-full min-w-0 resize-none bg-transparent text-[14px] leading-[1.57] text-slate-900 outline-none placeholder:text-slate-400 placeholder:transition-opacity placeholder:duration-150 focus:placeholder:opacity-0"
            style={{
              minHeight: minRows > 1 ? "62px" : "42px",
              maxHeight: `${MAX_TEXTAREA_HEIGHT_PX}px`,
            }}
          />
        </div>

        {/* ZONE 3 (Bottom): Action Bar — Left: `+` & Inline Model Picker | Right: Send / Stop */}
        <div className="flex items-center justify-between gap-2 px-2.5 pb-2.5 pt-1">
          <div className="flex min-w-0 flex-1 items-center gap-1">
            {/* `+` Add File / Folder Path Button */}
            <button
              type="button"
              disabled={(disabled && !(streaming && allowSendWhileStreaming)) || uploading}
              onClick={async () => {
                if (window.TedcubNativeShell?.pickLocalPaths) {
                  const picked =
                    (await shellBridge.pickLocalPaths?.(
                      isZh
                        ? "选择文件、图片或文件夹（仅传本地路径，零上传）"
                        : "Select files, images, or folders (local path only)",
                    )) || [];
                  if (picked.length > 0) {
                    appendLocalPathItems(picked);
                  }
                  return;
                }
                fileInputRef.current?.click();
              }}
              title={
                isZh
                  ? "添加文件、图片或文件夹（支持拖入路径 / 粘贴截图）"
                  : "Attach files, images, or folders (drag & drop or paste)"
              }
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40"
            >
              {uploading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Plus className="h-4 w-4" />
              )}
            </button>

            {/* Inline Modular Model Picker (Top: Enabled Modules -> Bottom: Models) */}
            {health && (
              <Popover.Root open={modelPickerOpen} onOpenChange={setModelPickerOpen}>
                <Popover.Trigger asChild>
                  <button
                    type="button"
                    disabled={switchingModel}
                    title={
                      isZh
                        ? `当前模块：${providerShortLabel} · 模型：${activeModelId}${
                            reasoningCap.supported
                              ? ` · 思考：${reasoningLevelLabels[effectiveReasoning].zh}${isTempReasoningOverride ? "（本房临时）" : "（通道默认）"}`
                              : ""
                          } · 点击切换模型 / 思考强度`
                        : `Module: ${providerShortLabel} · Model: ${activeModelId}${
                            reasoningCap.supported
                              ? ` · Reasoning: ${reasoningLevelLabels[effectiveReasoning].en}`
                              : ""
                          } · Click to switch`
                    }
                    className="inline-flex h-8 min-w-0 max-w-[230px] items-center gap-1 rounded-full px-2.5 text-[12px] font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50"
                  >
                    {switchingModel ? (
                      <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                    ) : (
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          effectiveMode === "demo" || (effectiveModuleState && !effectiveModuleState.available)
                            ? "bg-amber-400"
                            : "bg-emerald-500"
                        }`}
                      />
                    )}
                    {hasMultipleModules && (
                      <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                        {providerShortLabel}
                      </span>
                    )}
                    <span className="truncate">{activeModelId}</span>
                    {reasoningCap.supported && (
                      <span
                        className={`inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-none ${
                          effectiveReasoning !== "off"
                            ? "bg-blue-50 text-blue-700"
                            : "bg-slate-100 text-slate-500"
                        }`}
                      >
                        <Brain className="h-2.5 w-2.5" />
                        {isZh
                          ? reasoningLevelLabels[effectiveReasoning].zh
                          : reasoningLevelLabels[effectiveReasoning].en}
                      </span>
                    )}
                    <ChevronDown className="h-3 w-3 shrink-0 opacity-65" />
                  </button>
                </Popover.Trigger>

                <Popover.Portal>
                  <Popover.Content
                    side="top"
                    align="start"
                    sideOffset={8}
                    className="z-50 w-72 rounded-2xl border border-slate-200/90 bg-white p-1.5 text-xs text-slate-700 shadow-2xl"
                  >
                    {/* Top: Enabled Module Switcher (shown cleanly when >= 2 modules enabled) */}
                    {hasMultipleModules ? (
                      <div className="mb-1.5 border-b border-slate-100 pb-1.5">
                        <div className="flex flex-wrap gap-1 px-1 pt-0.5">
                          {enabledModules.map((mod) => {
                            const modId = mod.id as LlmProviderMode;
                            const isViewing = modId === viewingModuleId;
                            const isCurrentActive = modId === effectiveMode;
                            const shortName = getProviderShortLabelForMode(modId, health, isZh);
                            const ch = health.llm.channelHealth?.[modId];
                            const healthDotClass =
                              ch?.circuitState === "cooling" || ch?.circuitState === "flaky"
                                ? "bg-amber-400"
                                : ch?.circuitState === "unavailable" || !mod.available
                                  ? "bg-rose-400"
                                  : isCurrentActive
                                    ? "bg-emerald-400"
                                    : isViewing
                                      ? "bg-white/60"
                                      : "bg-slate-400/70";
                            return (
                              <button
                                key={mod.id}
                                type="button"
                                title={ch ? (isZh ? ch.statusLabelZh : ch.statusLabelEn) : undefined}
                                onClick={() => setPickerModuleId(modId)}
                                className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                                  isViewing
                                    ? "bg-slate-900 text-white shadow-2xs"
                                    : "bg-slate-100/80 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
                                }`}
                              >
                                <span className={`h-1.5 w-1.5 rounded-full ${healthDotClass}`} />
                                <span>{shortName}</span>
                              </button>
                            );
                          })}
                        </div>
                        <div className="mt-1.5 flex items-center justify-between px-2 text-[10.5px] text-slate-400">
                          <span>
                            {viewingModuleId === "ninerouter" || viewingModuleId === "zengate"
                              ? isZh
                                ? "保底模型 · 免费即用"
                                : "Free fallback · Ready"
                              : viewingModuleId === "ollama"
                                ? isZh
                                  ? "离线模型 · 断网可用"
                                  : "Offline AI · Works offline"
                                : viewingModuleId === "openai-compatible"
                                  ? isZh
                                    ? `${viewingModuleShortLabel} · 独立 API`
                                    : `${viewingModuleShortLabel} · Custom API`
                                  : isZh
                                    ? `${viewingModuleShortLabel} · 外接 CLI`
                                    : `${viewingModuleShortLabel} · External CLI`}
                          </span>
                          <span>
                            {isZh
                              ? `${viewingModuleModels.length} 个可用`
                              : `${viewingModuleModels.length} available`}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="mb-1 flex items-center justify-between border-b border-slate-100 px-2.5 py-1.5">
                        <span className="font-medium text-slate-500">
                          {viewingModuleShortLabel}
                        </span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">
                          {isZh
                            ? `${viewingModuleModels.length} 个可用`
                            : `${viewingModuleModels.length} available`}
                        </span>
                      </div>
                    )}

                    {/* Bottom: Model List for Selected Module */}
                    {viewingModuleState && !viewingModuleState.available && (
                      <div className="mb-1.5 rounded-xl bg-amber-50 px-2.5 py-1.5 text-[10.5px] leading-snug text-amber-800">
                        {isZh
                          ? "该模块当前未就绪，发送消息时将自动切换保底通道代答。"
                          : "Module unavailable right now; sending will auto-route via fallback."}
                      </div>
                    )}
                    {/* Pinned Live Ollama Download Progress Card (always visible without scrolling) */}
                    {viewingModuleId === "ollama" && ollamaPullState && (
                      <div
                        className={`mb-1.5 rounded-xl border px-2.5 py-2 ${
                          ollamaPullState.error
                            ? "border-rose-200 bg-rose-50/80 text-rose-800"
                            : "border-sky-200 bg-sky-50/80 text-sky-900"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5 font-mono text-[11px] font-semibold">
                            {!ollamaPullState.error && (
                              <Loader2 className="h-3 w-3 shrink-0 animate-spin text-sky-600" />
                            )}
                            <span className="truncate">{ollamaPullState.model}</span>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {!ollamaPullState.error && (
                              <span className="font-mono text-[10.5px] font-semibold text-sky-700">
                                {ollamaPullState.percent}%
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={handleCancelOllamaPull}
                              className="rounded px-1.5 py-0.5 text-[10px] font-medium text-slate-500 hover:bg-white/80 hover:text-slate-900"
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
                                  {formatBytes(ollamaPullState.completedBytes || 0)} /{" "}
                                  {formatBytes(ollamaPullState.totalBytes)}
                                </span>
                              ) : null}
                            </div>
                          </>
                        ) : (
                          <div className="mt-1 text-[10.5px] leading-snug">
                            {ollamaPullState.error}
                          </div>
                        )}
                      </div>
                    )}
                    <div className="max-h-60 space-y-0.5 overflow-y-auto">
                      {viewingModuleId === "openai-compatible" && standalonePickerList.length > 0 ? (
                        standalonePickerList.map((sp) => {
                          const spModels = Array.from(
                            new Set([
                              ...(sp.defaultModel ? [sp.defaultModel] : []),
                              ...(Array.isArray(sp.models) ? sp.models : []),
                            ].filter(Boolean)),
                          );
                          return (
                            <div key={sp.id} className="mb-1.5 last:mb-0">
                              <div className="flex items-center justify-between px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                                <span className="truncate">{sp.name}</span>
                                <span className="ml-1 shrink-0">
                                  {sp.isActive
                                    ? isZh ? "主力" : "Active"
                                    : sp.isBackup
                                      ? isZh ? "备用" : "Backup"
                                      : ""}
                                </span>
                              </div>
                              {spModels.length === 0 ? (
                                <div className="px-2.5 py-1 text-[11px] text-slate-400">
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
                                      onClick={async () => {
                                        setModelPickerOpen(false);
                                        setSwitchingModel(true);
                                        try {
                                          await fetch(
                                            `/api/config/llm/standalone/${encodeURIComponent(sp.id)}/activate`,
                                            {
                                              method: "POST",
                                              headers: { "Content-Type": "application/json" },
                                              body: JSON.stringify({ model: m }),
                                            },
                                          );
                                          await onSelectModel?.(m, "openai-compatible");
                                        } finally {
                                          setSwitchingModel(false);
                                        }
                                      }}
                                      className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left transition ${
                                        selected
                                          ? "bg-slate-100 font-medium text-slate-900"
                                          : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                                      }`}
                                    >
                                      <span className="truncate font-mono text-[11.5px]">{m}</span>
                                      {selected && <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" />}
                                    </button>
                                  );
                                })
                              )}
                            </div>
                          );
                        })
                      ) : viewingModuleModels.map((m) => {
                        const selected = viewingModuleId === effectiveMode && m === activeModelId;
                        const isOllamaCloud =
                          viewingModuleId === "ollama" && m.toLowerCase().endsWith(":cloud");
                        return (
                          <button
                            key={`${viewingModuleId}:${m}`}
                            type="button"
                            onClick={() => void handlePickModel(m, viewingModuleId)}
                            className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left transition ${
                              selected
                                ? "bg-slate-100 font-medium text-slate-900"
                                : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                            }`}
                          >
                            <span className="min-w-0 flex-1 truncate font-mono text-[11.5px]">
                              {m}
                            </span>
                            <span className="flex shrink-0 items-center gap-1">
                              {viewingModuleId === "ollama" && (
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[9.5px] font-medium ${
                                    isOllamaCloud
                                      ? "bg-sky-50 text-sky-700"
                                      : "bg-emerald-50 text-emerald-700"
                                  }`}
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
                              {selected && <Check className="h-3.5 w-3.5 shrink-0 text-slate-900" />}
                            </span>
                          </button>
                        );
                      })}

                      {/* Ollama Thin Bridge: empty hint + single-row native `ollama pull` */}
                      {viewingModuleId === "ollama" && (
                        <>
                          {viewingModuleModels.length === 0 && (
                            <div className="px-2.5 py-2 text-[11px] text-slate-400">
                              {isZh
                                ? "本机 Ollama 暂无已拉取模型，可在下方直接拉取。"
                                : "No models in Ollama yet — pull a tag below."}
                            </div>
                          )}

                          <div className="mt-1.5 border-t border-slate-100 px-1 pt-1.5">
                            <div className="flex items-center gap-1">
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
                                  isZh ? "ollama pull 模型名，如 qwen3:8b" : "ollama pull tag, e.g. qwen3:8b"
                                }
                                className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50/70 px-2 py-1 font-mono text-[10.5px] text-slate-700 outline-none focus:border-sky-400 focus:bg-white"
                              />
                              <button
                                type="button"
                                disabled={
                                  !ollamaCustomModel.trim() ||
                                  Boolean(ollamaPullState && !ollamaPullState.error)
                                }
                                onClick={() => void handleStartOllamaPull(ollamaCustomModel)}
                                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-slate-900 px-2 py-1 text-[10.5px] font-medium text-white hover:bg-slate-800 disabled:opacity-40"
                              >
                                <Download className="h-3 w-3" />
                                <span>{isZh ? "拉取" : "Pull"}</span>
                              </button>
                            </div>
                          </div>
                        </>
                      )}
                    </div>

                    {/* 思考强度 · 并入「当前模块」弹层（本房临时，档位随模型能力） */}
                    <div className="mb-1 mt-1 border-t border-slate-100 pt-1.5">
                      <div className="flex items-center justify-between gap-2 px-2 pb-1">
                        <span className="flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wide text-slate-400">
                          <Brain className="h-3 w-3" />
                          {isZh ? "思考强度" : "Reasoning effort"}
                        </span>
                        {reasoningCap.supported && (
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              isTempReasoningOverride
                                ? "bg-blue-50 text-blue-700"
                                : "bg-slate-100 text-slate-500"
                            }`}
                          >
                            {isTempReasoningOverride
                              ? isZh ? "本房临时" : "Room only"
                              : isZh ? "跟随通道默认" : "Provider default"}
                          </span>
                        )}
                      </div>
                      {reasoningCap.supported ? (
                        <>
                          <div
                            role="radiogroup"
                            aria-label={isZh ? "思考强度" : "Reasoning effort"}
                            className="flex items-center gap-0.5 rounded-xl bg-slate-100/80 p-0.5"
                          >
                            {reasoningCap.levels.map((lvl) => {
                              const active = effectiveReasoning === lvl;
                              return (
                                <button
                                  key={lvl}
                                  type="button"
                                  role="radio"
                                  aria-checked={active}
                                  title={
                                    isZh
                                      ? `${reasoningLevelLabels[lvl].zh}（${lvl}）`
                                      : `${reasoningLevelLabels[lvl].en} (${lvl})`
                                  }
                                  onClick={() => handlePickReasoning(lvl)}
                                  className={`flex flex-1 items-center justify-center rounded-[10px] px-1 py-1 text-[11px] font-medium leading-none transition ${
                                    active
                                      ? "bg-white font-semibold text-blue-700 shadow-sm ring-1 ring-blue-200"
                                      : "text-slate-500 hover:bg-white/70 hover:text-slate-800"
                                  }`}
                                >
                                  {isZh ? reasoningLevelLabels[lvl].zh : reasoningLevelLabels[lvl].en}
                                </button>
                              );
                            })}
                          </div>
                          <div className="flex items-center justify-between gap-2 px-2 pt-1 text-[10px] leading-tight text-slate-400">
                            <span className="min-w-0 truncate">
                              {isZh
                                ? `支持 ${reasoningCap.levels.length} 档 · 通道默认：${reasoningLevelLabels[providerDefaultReasoning].zh}`
                                : `${reasoningCap.levels.length} tiers · default: ${reasoningLevelLabels[providerDefaultReasoning].en}`}
                            </span>
                            {isTempReasoningOverride && (
                              <button
                                type="button"
                                onClick={handleResetReasoningToProviderDefault}
                                className="shrink-0 font-medium text-blue-600 transition hover:text-blue-700 hover:underline"
                              >
                                {isZh ? "恢复默认" : "Reset"}
                              </button>
                            )}
                          </div>
                          {isTempReasoningOverride && (
                            <button
                              type="button"
                              disabled={syncingReasoningDefault}
                              onClick={() => void handleSyncReasoningToDefault()}
                              className="mt-1 flex w-full items-center justify-center gap-1 rounded-lg bg-slate-100 px-2 py-1 text-[10.5px] font-medium text-slate-600 transition hover:bg-slate-200 disabled:opacity-50"
                            >
                              {syncingReasoningDefault && <Loader2 className="h-2.5 w-2.5 animate-spin" />}
                              <span>{isZh ? "同步为通道默认" : "Sync as provider default"}</span>
                            </button>
                          )}
                        </>
                      ) : (
                        <div className="px-2 pb-0.5 text-[10.5px] leading-snug text-slate-400">
                          {isZh
                            ? reasoningCap.reasonZh || "当前模型不支持调节思考强度"
                            : reasoningCap.reasonEn || "Reasoning effort is not adjustable for this model"}
                        </div>
                      )}
                    </div>

                    {onOpenModelSettings && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setModelPickerOpen(false);
                            onOpenModelSettings();
                          }}
                          className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-[11.5px] text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
                        >
                          <Settings2 className="h-3.5 w-3.5" />
                          <span>
                            {isZh ? "管理模型模块与上下文…" : "Manage modules & context…"}
                          </span>
                        </button>
                      </>
                    )}
                  </Popover.Content>
                </Popover.Portal>
              </Popover.Root>
            )}

            {/* Context Usage Meter · 本段估算 / 软上限 / 模型窗口（点击展开 + 一键压缩） */}
            <ContextUsagePill
              usage={contextUsage}
              isZh={isZh}
              open={usageOpen}
              onOpenChange={setUsageOpen}
              onCompact={() => {
                void runCompactContext();
              }}
              compacting={compactingContext}
              compactDisabled={!currentRoomId || streaming}
              sending={streaming}
              onOpenDetail={() => setUsageDetailOpen(true)}
            />
            <ContextUsageDrawer
              open={usageDetailOpen}
              onClose={() => setUsageDetailOpen(false)}
              usage={contextUsage}
              isZh={isZh}
              sending={streaming}
            />

            {/* Inline 3-Level Permission Preset Switcher */}
            {health?.auth && onSelectAuthPreset && (
              <Popover.Root open={authPickerOpen} onOpenChange={setAuthPickerOpen}>
                <Popover.Trigger asChild>
                  <button
                    type="button"
                    disabled={switchingAuth}
                    title={
                      isZh
                        ? `当前权限：${currentAuthMeta.titleZh}（${currentAuthMeta.descZh}）· 点击切换`
                        : `Permission: ${currentAuthMeta.titleEn} (${currentAuthMeta.descEn}) · Click to switch`
                    }
                    className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2.5 text-[12px] font-medium transition disabled:opacity-50 ${
                      currentAuthPreset === "full-auto"
                        ? "bg-amber-50/90 text-amber-700 hover:bg-amber-100/80"
                        : "text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                    }`}
                  >
                    {switchingAuth ? (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                    ) : currentAuthPreset === "full-auto" ? (
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                    ) : currentAuthPreset === "workspace" ? (
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    ) : (
                      <Shield className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    )}
                    <span className="whitespace-nowrap">
                      {isZh ? currentAuthMeta.shortZh : currentAuthMeta.shortEn}
                    </span>
                    <ChevronDown className="h-3 w-3 shrink-0 opacity-65" />
                  </button>
                </Popover.Trigger>

                <Popover.Portal>
                  <Popover.Content
                    side="top"
                    align="start"
                    sideOffset={8}
                    className="z-50 w-72 rounded-2xl border border-slate-200/90 bg-white p-1.5 text-xs text-slate-700 shadow-2xl"
                  >
                    <div className="mb-1 flex items-center justify-between border-b border-slate-100 px-2.5 py-1.5">
                      <span className="font-medium text-slate-600">
                        {isZh ? "操作权限档位" : "Permission Level"}
                      </span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">
                        {currentRoomId
                          ? isZh
                            ? "仅本聊天生效"
                            : "This chat"
                          : isZh
                            ? "本聊天初始"
                            : "New chat"}
                      </span>
                    </div>

                    <div className="space-y-0.5">
                      {AUTH_PRESET_OPTIONS.map((opt) => {
                        const selected = opt.id === currentAuthPreset;
                        const isDefaultPreset = opt.id === defaultAuthPreset;
                        const badgeText = isDefaultPreset
                          ? isZh
                            ? "默认"
                            : "Default"
                          : isZh
                            ? opt.badgeZh === "默认"
                              ? undefined
                              : opt.badgeZh
                            : opt.badgeEn === "Default"
                              ? undefined
                              : opt.badgeEn;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => void handlePickAuthPreset(opt.id)}
                            className={`flex w-full items-start gap-2 rounded-xl px-2.5 py-2 text-left transition ${
                              selected
                                ? "bg-slate-100 text-slate-900"
                                : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                            }`}
                          >
                            <span className="mt-0.5 shrink-0">
                              {opt.id === "full-auto" ? (
                                <ShieldAlert className="h-3.5 w-3.5 text-amber-600" />
                              ) : opt.id === "workspace" ? (
                                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                              ) : (
                                <Shield className="h-3.5 w-3.5 text-slate-500" />
                              )}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="text-[11.5px] font-medium">
                                  {isZh ? opt.titleZh : opt.titleEn}
                                </span>
                                {badgeText && (
                                  <span className="rounded bg-slate-200/70 px-1.5 py-0.5 text-[9.5px] font-medium text-slate-600">
                                    {badgeText}
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 text-[10.5px] leading-snug text-slate-400">
                                {isZh ? opt.descZh : opt.descEn}
                              </div>
                            </div>
                            {selected && (
                              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-900" />
                            )}
                          </button>
                        );
                      })}
                    </div>

                    {currentRoomId && (
                      <div className="mx-1.5 mt-1 rounded-lg bg-slate-50 px-2 py-1 text-[10px] text-slate-500">
                        {roomCustomRuleCount > 0
                          ? isZh
                            ? `已记忆 ${roomCustomRuleCount} 项本聊天规则 · 状态联动${roomAuthState?.autoBindFocusDir === false ? "关闭" : "开启"}`
                            : `${roomCustomRuleCount} chat rule(s) saved · State link ${roomAuthState?.autoBindFocusDir === false ? "off" : "on"}`
                          : isZh
                            ? `状态联动${roomAuthState?.autoBindFocusDir === false ? "关闭" : "开启"}：自动跟随本聊天聚焦目录`
                            : `State-linked: auto-follows this chat's focused folder`}
                      </div>
                    )}

                    {onOpenAuthSettings && (
                      <>
                        <div className="my-1 border-t border-slate-100" />
                        <button
                          type="button"
                          onClick={() => {
                            setAuthPickerOpen(false);
                            onOpenAuthSettings();
                          }}
                          className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-[11.5px] text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
                        >
                          <Settings2 className="h-3.5 w-3.5" />
                          <span>
                            {currentRoomId
                              ? isZh
                                ? "本聊天权限细则与目录…"
                                : "Chat permissions & folders…"
                              : isZh
                                ? "修改新建对话默认权限…"
                                : "Change default for new chats…"}
                          </span>
                        </button>
                      </>
                    )}
                  </Popover.Content>
                </Popover.Portal>
              </Popover.Root>
            )}

            {/* Background Ollama download mini status pill when popover is closed */}
            {ollamaPullState && !ollamaPullState.error && !modelPickerOpen && (
              <button
                type="button"
                onClick={() => {
                  setPickerModuleId("ollama");
                  setModelPickerOpen(true);
                }}
                title={isZh ? "点击查看 Ollama 本地模型下载进度" : "View Ollama model download progress"}
                className="inline-flex max-w-[168px] items-center gap-1.5 rounded-full border border-sky-200 bg-sky-50 px-2 py-1 text-[11px] font-medium text-sky-700 transition hover:bg-sky-100"
              >
                <Loader2 className="h-3 w-3 shrink-0 animate-spin text-sky-600" />
                <span className="truncate font-mono">{ollamaPullState.model}</span>
                <span className="shrink-0 font-mono text-[10px]">{ollamaPullState.percent}%</span>
              </button>
            )}
          </div>

          {/* Right: Prompt Optimizer + Safeguard + Voice Mic + Steer Mode + Send / Stop Button */}
          <div className="flex shrink-0 items-center gap-1.5">
            <PromptOptimizerPopover
              rawInput={value}
              mode={effectiveMode}
              model={activeModelId}
              roomId={currentRoomId}
              isZh={isZh}
              presets={promptPresets}
              onPresetsChange={setPromptPresets}
              onApplyOptimized={(optimized) => {
                if (originalBeforeOptimize === null) setOriginalBeforeOptimize(value);
                onChange(optimized);
                textareaRef.current?.focus();
              }}
              onOpenConfigDrawer={() => setSafeguardDrawerOpen(true)}
            />
            <SafeguardStatusPill
              isClaude={isClaudeTarget(effectiveMode, activeModelId)}
              enabled={safeguardConfig.enabled}
              riskScore={
                isClaudeTarget(effectiveMode, activeModelId) && value.trim()
                  ? scanClaudeSafeguard({
                      text: value,
                      attachments: attachments.map((a) => ({ name: a.name, localPath: a.localPath })),
                      config: safeguardConfig,
                    }).score
                  : 0
              }
              onClick={() => setSafeguardDrawerOpen(true)}
            />
            <button
              type="button"
              onClick={() => void toggleVoiceInput()}
              title={
                asrStatus !== "idle"
                  ? isZh ? "点击停止语音输入 (Alt+V)" : "Stop voice input (Alt+V)"
                  : isZh ? "实时语音输入 (Alt+V)" : "Voice input (Alt+V)"
              }
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition ${
                asrStatus !== "idle"
                  ? "border-rose-300 bg-rose-50 text-rose-600 animate-pulse"
                  : "border-slate-200 bg-white text-slate-500 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-800"
              }`}
            >
              {asrStatus !== "idle" ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
            </button>

            {isMidFlightAppendReady && (
              <button
                type="button"
                onClick={toggleSteerMode}
                title={
                  steerMode === "steer_and_continue"
                    ? isZh
                      ? "插话并调整方案续跑（点击切换为：排队等待）"
                      : "Steer & auto-continue (click to switch to Queue)"
                    : steerMode === "queue"
                      ? isZh
                        ? "排队等待：不打断当前任务，完成后自动发送（点击切换为：仅暂停问答）"
                        : "Queue: wait for turn end (click to switch to Pause Only)"
                      : isZh
                        ? "仅暂停问答（点击切换为：调整续跑）"
                        : "Pause & answer only (click to switch to Steer & Go)"
                }
                className={`h-8 shrink-0 rounded-full border px-2.5 text-[11px] font-medium transition ${
                  steerMode === "steer_and_continue"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                    : steerMode === "queue"
                      ? "border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100"
                      : "border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100"
                }`}
              >
                {steerMode === "steer_and_continue"
                  ? isZh ? "调整续跑" : "Steer & Go"
                  : steerMode === "queue"
                    ? isZh ? "排队等待" : "Queue"
                    : isZh ? "仅暂停问答" : "Pause Only"}
              </button>
            )}

            {isMidFlightAppendReady ? (
              <button
                type="button"
                disabled={!canSend}
                onClick={() => {
                  setActiveCaret(null);
                  void executeComposerSubmit();
                }}
                title={
                  language === "en"
                    ? "Send follow-up into current task (Enter · Esc to stop)"
                    : isZh
                      ? "发送追问，合并到当前任务继续 (Enter · 按 Esc 停止)"
                      : "Send follow-up to steer current task (Enter · Esc to stop)"
                }
                className="flex h-8 shrink-0 items-center justify-center gap-1 rounded-full bg-blue-600 px-3 text-xs font-medium text-white shadow-xs transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <ArrowUp className="h-3.5 w-3.5" />
                <span>{language === "en" ? "Send" : "发送"}</span>
              </button>
            ) : streaming && onStop ? (
              <button
                type="button"
                disabled={stopping}
                onClick={onStop}
                title={
                  language === "en"
                    ? stopping
                      ? "Stopping…"
                      : "Stop generation (Esc)"
                    : stopping
                      ? isZh
                        ? "正在停止…"
                        : "Stopping…"
                      : isZh
                        ? "停止生成 (Esc)"
                        : "Stop (Esc)"
                }
                className="flex h-8 shrink-0 items-center justify-center gap-1 rounded-full bg-rose-600 px-3 text-xs font-medium text-white shadow-xs transition hover:bg-rose-700 disabled:cursor-wait disabled:opacity-70"
              >
                {stopping ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Square className="h-2.5 w-2.5 fill-current" />
                )}
                <span>
                  {language === "en"
                    ? stopping
                      ? "Stopping"
                      : "Stop"
                    : stopping
                      ? isZh
                        ? "停止中"
                        : "Stopping"
                      : isZh
                        ? "停止"
                        : "Stop"}
                </span>
              </button>
            ) : (
              <button
                type="button"
                disabled={!canSend}
                onClick={() => {
                  setActiveCaret(null);
                  void executeComposerSubmit();
                }}
                title={isZh ? "发送 (Enter)" : "Send (Enter)"}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-900 text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400"
              >
                <ArrowUp className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </div>

      <SafeguardInterceptModal
        scan={pendingSafeguardScan}
        isZh={isZh}
        onClose={() => setPendingSafeguardScan(null)}
        onApplySanitized={(cleanText, dropRiskyAtts) => {
          onChange(cleanText);
          if (dropRiskyAtts && pendingSafeguardScan?.riskyAttachments.length) {
            const riskyNames = new Set(pendingSafeguardScan.riskyAttachments.map((a) => a.name));
            onAttachmentsChange((prev) => prev.filter((a) => !riskyNames.has(a.name)));
          }
          appendSafeguardAudit({
            model: activeModelId || effectiveMode,
            score: pendingSafeguardScan?.score ?? 0,
            decision: "sanitized",
            hitCount: pendingSafeguardScan?.hits.length ?? 0,
            summary: "已一键净化脱敏并填入输入框",
          });
          setPendingSafeguardScan(null);
          onNotice?.(isZh ? "已完成脱敏净化与水印清除，核对后即可安全发送" : "Input sanitized — review before sending");
        }}
        onForceSend={() => {
          setPendingSafeguardScan(null);
          setOriginalBeforeOptimize(null);
          onSubmit();
        }}
        onRerouteNonClaude={
          onOpenModelSettings
            ? () => {
                appendSafeguardAudit({
                  model: activeModelId || effectiveMode,
                  score: pendingSafeguardScan?.score ?? 0,
                  decision: "rerouted",
                  hitCount: pendingSafeguardScan?.hits.length ?? 0,
                  summary: "打开通道设置切换非 Claude 模型",
                });
                setPendingSafeguardScan(null);
                setModelPickerOpen(true);
              }
            : undefined
        }
      />

      <SafeguardConfigDrawer
        open={safeguardDrawerOpen}
        onClose={() => setSafeguardDrawerOpen(false)}
        isZh={isZh}
        config={safeguardConfig}
        onConfigChange={setSafeguardConfig}
      />
    </div>
  );
}
