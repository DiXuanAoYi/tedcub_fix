import { RoomCliAccountSelect } from "./RoomCliAccountSelect";
const EXTERNAL_CLI_MODE_IDS = new Set<string>(["gemini-cli", "claude-cli", "codebuddy-cli", "codex-cli", "opencode-cli", "deepseek-harness"]);
import React, { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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
  Pause,
  Plus,
  Repeat,
  RotateCcw,
  Settings2,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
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
  type RoomGoalState,
  type RoomGoalStatus,
  type SopHubSnapshot,
  type VirtualRoom,
} from "../api";
import {
  defaultComposerPluginRegistry,
  parseGoalSlashArgs,
  type ActiveTriggerResolution,
  type ComposerPluginRegistry,
  type ComposerSuggestion,
} from "../composer";
import { useAppPreferences } from "../preferences";
import { ContextUsagePill } from "./ContextUsagePill";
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
  appendSafeguardAudit,
  detectSafeguardTargetFamily,
  formatSafeguardSummary,
  formatSafeguardTooltip,
  getSafeguardProviderLabel,
  groupSafeguardHits,
  isWorkspaceTainted,
  loadSafeguardConfig,
  saveSafeguardConfig,
  scanClaudeSafeguard,
  shouldRunSafeguard,
  type SafeguardConfig,
  type SafeguardScanResult,
} from "../utils/safeguard-engine";
import { SafeguardStatusPill } from "./SafeguardStatusPill";

const ContextUsageDrawer = lazy(() =>
  import("./ContextUsageDrawer").then((m) => ({ default: m.ContextUsageDrawer })),
);
const PromptOptimizerPopover = lazy(() =>
  import("./PromptPresetsSafeguard").then((m) => ({ default: m.PromptOptimizerPopover })),
);
const SafeguardConfigDrawer = lazy(() =>
  import("./PromptPresetsSafeguard").then((m) => ({ default: m.SafeguardConfigDrawer })),
);
const SafeguardInterceptModal = lazy(() =>
  import("./PromptPresetsSafeguard").then((m) => ({ default: m.SafeguardInterceptModal })),
);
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
  roomGoalState = null,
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
  onUpdateGoalState,
  onOpenArtifact,
  onNotice,
  onRoomUpdated,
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
  roomPreferredLlm?: { mode: string; model: string; accountId?: string } | null;
  roomAuthState?: RoomAuthState | null;
  roomGoalState?: RoomGoalState | null;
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
  onUpdateGoalState?: (patch: {
    autoContinue?: boolean;
    maxHops?: number;
    status?: RoomGoalStatus;
    pauseReason?: string;
    reset?: boolean;
  }) => Promise<void> | void;
  onOpenArtifact?: (path: string, label?: string) => void;
  onNotice?: (message: string) => void;
  onRoomUpdated?: (room: VirtualRoom) => void;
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
  const [switchingModel, setSwitchingModel] = useState(false);
  const [authPickerOpen, setAuthPickerOpen] = useState(false);
  const [switchingAuth, setSwitchingAuth] = useState(false);
  const [goalPickerOpen, setGoalPickerOpen] = useState(false);
  const [updatingGoal, setUpdatingGoal] = useState(false);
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
  const [holdVoiceActive, setHoldVoiceActive] = useState(false);
  const [asrVolume, setAsrVolume] = useState(0);
  const asrRecorderRef = useRef<RealtimeAsrRecorder | null>(null);
  const asrStatusRef = useRef<"idle" | "connecting" | "recording">("idle");
  asrStatusRef.current = asrStatus;
  const holdVoiceActiveRef = useRef(false);
  const holdPressTimerRef = useRef<number | null>(null);
  const holdStartPosRef = useRef<{ x: number; y: number } | null>(null);
  const holdCancelledRef = useRef(false);
  const asrInterimRef = useRef("");
  const gotFinalSinceStartRef = useRef(false);
  const interimFlushTimerRef = useRef<number | null>(null);
  const asrSessionIdRef = useRef(0);
  const latestValueRef = useRef(value);
  latestValueRef.current = value;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onSubmitRef = useRef(onSubmit);
  onSubmitRef.current = onSubmit;
  const startVoiceInputRef = useRef<(source?: "toggle" | "hold") => Promise<void>>(async () => {});
  const stopVoiceInputRef = useRef<(opts?: { flushInterim?: boolean }) => void>(() => {});
  const toggleVoiceInputRef = useRef<() => Promise<void>>(async () => {});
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
  const [optimizerMounted, setOptimizerMounted] = useState(false);
  const [safeguardConfig, setSafeguardConfig] = useState<SafeguardConfig>(() => loadSafeguardConfig());
  const [workspaceRoot, setWorkspaceRoot] = useState<{ name: string; path: string } | null>(null);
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
      setWorkspaceRoot(null);
      return;
    }
    let cancelled = false;
    const load = () => {
      fetch(`/api/workspace/files?roomId=${encodeURIComponent(currentRoomId)}&limit=3000`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (cancelled || !data || !data.ok) return;
          if (Array.isArray(data.files)) {
            setWorkspaceFiles(data.files as string[]);
          }
          if (data.root && typeof data.root.path === "string") {
            setWorkspaceRoot({
              name: typeof data.root.name === "string" ? data.root.name : data.root.path,
              path: data.root.path,
            });
          }
        })
        .catch(() => {
          // endpoint unavailable (older server build) — silently skip file completion
        });
    };
    load();
    const timer = window.setInterval(() => {
      if (!document.hidden) load();
    }, 60000);
    const onVisible = () => {
      if (!document.hidden) load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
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
          if (arg && !["dark", "obsidian", "light", "system"].includes(arg)) {
            onNotice?.(
              isZh
                ? "用法：/theme dark | obsidian | light | system（不带参数则浅/深互换）"
                : "Usage: /theme dark|obsidian|light|system",
            );
            return;
          }
          const nextTheme = (arg || (resolvedTheme === "dark" ? "light" : "dark")) as
            | "light"
            | "dark"
            | "obsidian"
            | "system";
          setTheme(nextTheme);
          onChange("");
          onNotice?.(
            isZh
              ? `主题已切换为：${
                  nextTheme === "dark"
                    ? "苹果暗黑"
                    : nextTheme === "obsidian"
                      ? "钛金极客"
                      : nextTheme === "light"
                        ? "苹果浅色"
                        : "跟随系统"
                }`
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
          const clearedAttCount = attachments.length;
          onChange("");
          onAttachmentsChange(
            (prev) => (prev.length > 0 ? [] : prev),
            currentRoomId || "__draft__",
          );
          setOriginalBeforeOptimize(null);
          if (clearedAttCount > 0) {
            onNotice?.(
              isZh
                ? `已清空输入框并移除 ${clearedAttCount} 个附件`
                : `Cleared input and removed ${clearedAttCount} attachment(s)`,
            );
          }
          return;
        }
        case "goal": {
          if (!currentRoomId) {
            onNotice?.(isZh ? "请先进入一个会话再执行 /goal" : "Open a room before running /goal");
            return;
          }
          const dispatchGoalUpdated = (
            roomId: string,
            data: { room?: VirtualRoom | null; rooms?: VirtualRoom[]; goalState?: RoomGoalState },
          ) => {
            try {
              window.dispatchEvent(
                new CustomEvent("tedcub:goal-updated", {
                  detail: {
                    roomId,
                    room: data.room ?? null,
                    rooms: data.rooms ?? null,
                    goalState: data.goalState ?? null,
                  },
                }),
              );
            } catch {
              // ignore
            }
          };
          const action = parseGoalSlashArgs(slash.rawArgs);
          if (action.kind === "status") {
            onChange("");
            setGoalPickerOpen(true);
            const g = roomGoalState;
            const enabledLabel = g?.autoContinue
              ? isZh
                ? "已开启"
                : "Enabled"
              : isZh
                ? "未开启"
                : "Off";
            const statusText = g?.status || "idle";
            const hopsText = `${g?.hopsUsed ?? 0}/${g?.maxHops ?? 6}`;
            const objText = g?.objective
              ? ` · ${isZh ? "目标" : "Objective"}：${g.objective}`
              : "";
            const pauseText = g?.pauseReason ? ` (${g.pauseReason})` : "";
            onNotice?.(
              isZh
                ? `长程目标状态：${enabledLabel} · ${statusText} · 跳数 ${hopsText}${objText}${pauseText}`
                : `Goal status: ${enabledLabel} · ${statusText} · hops ${hopsText}${objText}${pauseText}`,
            );
            return;
          }
          if (action.kind === "invalidMaxHops") {
            onNotice?.(
              isZh
                ? `用法：/goal <1..20> 设置最大续跑轮数（当前 ${action.value} 超出范围）`
                : `Usage: /goal <1..20> for max hops (${action.value} is out of range)`,
            );
            return;
          }
          setUpdatingGoal(true);
          try {
            if (action.kind === "off") {
              onChange("");
              const res = await api.updateRoomGoal(currentRoomId, {
                autoContinue: false,
                status: "stopped",
              });
              dispatchGoalUpdated(currentRoomId, res);
              onNotice?.(isZh ? "已停止长程目标自动续跑" : "Stopped long-horizon auto-continue");
              return;
            }
            if (action.kind === "pause") {
              onChange("");
              const res = await api.updateRoomGoal(currentRoomId, {
                autoContinue: false,
                status: "paused",
                pauseReason: "user_command",
              });
              dispatchGoalUpdated(currentRoomId, res);
              onNotice?.(isZh ? "已暂停长程目标自动续跑" : "Paused long-horizon auto-continue");
              return;
            }
            if (action.kind === "on") {
              onChange("");
              const res = await api.updateRoomGoal(currentRoomId, {
                autoContinue: true,
                status: "active",
              });
              dispatchGoalUpdated(currentRoomId, res);
              onNotice?.(isZh ? "已开启并激活长程目标自动续跑" : "Enabled and activated auto-continue");
              return;
            }
            if (action.kind === "reset") {
              onChange("");
              const res = await api.updateRoomGoal(currentRoomId, { reset: true });
              dispatchGoalUpdated(currentRoomId, res);
              onNotice?.(isZh ? "已重置长程目标计数与状态" : "Reset long-horizon goal state");
              return;
            }
            if (action.kind === "maxHops") {
              onChange("");
              const res = await api.updateRoomGoal(currentRoomId, {
                autoContinue: true,
                maxHops: action.maxHops,
              });
              dispatchGoalUpdated(currentRoomId, res);
              onNotice?.(
                isZh
                  ? `已开启自动续跑，最大跳数设为 ${action.maxHops} 轮`
                  : `Auto-continue enabled with max ${action.maxHops} hops`,
              );
              return;
            }
            const objectiveText = action.objective;
            const res = await api.updateRoomGoal(currentRoomId, {
              autoContinue: true,
              status: "active",
              objective: objectiveText,
              reset: false,
            });
            dispatchGoalUpdated(currentRoomId, res);
            onChange(objectiveText);
            latestValueRef.current = objectiveText;
            window.setTimeout(() => onSubmitRef.current(), 60);
            return;
          } catch (err) {
            onNotice?.(
              isZh
                ? `/goal 更新失败：${(err as Error).message}`
                : `/goal failed: ${(err as Error).message}`,
            );
            return;
          } finally {
            setUpdatingGoal(false);
          }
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
    if (shouldRunSafeguard(safeguardConfig, effectiveMode, activeModelId) && trimmed) {
      const scan = scanClaudeSafeguard({
        text: latestValueRef.current,
        attachments: attachments.map((a) => ({ name: a.name, localPath: a.localPath })),
        config: safeguardConfig,
        workspaceRoot,
        targetFamily: detectSafeguardTargetFamily(effectiveMode, activeModelId),
      });
      if (scan.level === "block" || scan.level === "warn") {
        appendSafeguardAudit({
          model: activeModelId || effectiveMode,
          score: scan.score,
          decision: scan.level,
          hitCount: scan.hits.length + scan.riskyAttachments.length,
          summary: formatSafeguardSummary(scan, 2),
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

  const clearHoldPressTimer = () => {
    if (holdPressTimerRef.current !== null) {
      window.clearTimeout(holdPressTimerRef.current);
      holdPressTimerRef.current = null;
    }
    holdStartPosRef.current = null;
  };

  const stopVoiceInput = (opts?: { flushInterim?: boolean }) => {
    const pendingInterim = asrInterimRef.current.trim();
    const hadFinal = gotFinalSinceStartRef.current;
    asrSessionIdRef.current += 1;
    asrRecorderRef.current?.stop();
    asrRecorderRef.current = null;
    asrStatusRef.current = "idle";
    holdVoiceActiveRef.current = false;
    setHoldVoiceActive(false);
    setAsrStatus("idle");
    setAsrVolume(0);
    setAsrInterim("");
    asrInterimRef.current = "";

    if (interimFlushTimerRef.current !== null) {
      window.clearTimeout(interimFlushTimerRef.current);
      interimFlushTimerRef.current = null;
    }
    if (opts?.flushInterim && pendingInterim && !hadFinal) {
      interimFlushTimerRef.current = window.setTimeout(() => {
        interimFlushTimerRef.current = null;
        if (!gotFinalSinceStartRef.current && pendingInterim) {
          gotFinalSinceStartRef.current = true;
          const cur = latestValueRef.current;
          onChangeRef.current(`${cur}${pendingInterim}`);
        }
      }, 550);
    }
  };

  const startVoiceInput = async (source: "toggle" | "hold" = "toggle") => {
    if (asrStatusRef.current !== "idle") return;
    const sessionId = ++asrSessionIdRef.current;
    setAsrError(null);
    setAsrVolume(0);
    setAsrInterim("");
    asrInterimRef.current = "";
    gotFinalSinceStartRef.current = false;
    if (interimFlushTimerRef.current !== null) {
      window.clearTimeout(interimFlushTimerRef.current);
      interimFlushTimerRef.current = null;
    }
    if (source === "hold") {
      holdCancelledRef.current = false;
    }

    asrStatusRef.current = "connecting";
    setAsrStatus("connecting");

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

    if (
      sessionId !== asrSessionIdRef.current ||
      (source === "hold" && (holdCancelledRef.current || !holdVoiceActiveRef.current))
    ) {
      if (sessionId === asrSessionIdRef.current) {
        asrStatusRef.current = "idle";
        setAsrStatus("idle");
        holdVoiceActiveRef.current = false;
        setHoldVoiceActive(false);
      }
      return;
    }

    const recorder = new RealtimeAsrRecorder(
      { provider, autoStopSilenceSec, language: isZh ? "zh-CN" : "en-US" },
      {
        onStatus: (st) => {
          if (st === "stopped") {
            if (sessionId === asrSessionIdRef.current) {
              asrStatusRef.current = "idle";
              holdVoiceActiveRef.current = false;
              setHoldVoiceActive(false);
              setAsrStatus("idle");
              setAsrVolume(0);
              setAsrInterim("");
              asrInterimRef.current = "";
              asrRecorderRef.current = null;
              if (autoSendOnFinish && source === "toggle" && latestValueRef.current.trim()) {
                onSubmitRef.current();
              }
            }
          } else if (sessionId === asrSessionIdRef.current) {
            asrStatusRef.current = st;
            setAsrStatus(st);
          }
        },
        onInterim: (text) => {
          if (sessionId !== asrSessionIdRef.current) return;
          asrInterimRef.current = text;
          setAsrInterim(text);
        },
        onFinal: (text) => {
          let clean = text.trim();
          if (!clean) return;
          gotFinalSinceStartRef.current = true;
          asrInterimRef.current = "";
          if (interimFlushTimerRef.current !== null) {
            window.clearTimeout(interimFlushTimerRef.current);
            interimFlushTimerRef.current = null;
          }
          for (const hw of hotwords) {
            if (hw.length >= 3) {
              const escaped = hw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
              clean = clean.replace(new RegExp(escaped, "gi"), hw);
            }
          }
          const cur = latestValueRef.current;
          onChangeRef.current(`${cur}${clean}`);
        },
        onVolume: (rms) => {
          if (sessionId !== asrSessionIdRef.current) return;
          setAsrVolume(Math.min(1, rms * 10));
        },
        onError: (msg) => {
          if (sessionId === asrSessionIdRef.current) {
            setAsrError(msg);
          }
        },
      },
    );
    asrRecorderRef.current = recorder;
    await recorder.start();
  };

  const toggleVoiceInput = async () => {
    if (asrStatusRef.current !== "idle") {
      stopVoiceInput();
      return;
    }
    await startVoiceInput("toggle");
  };
  startVoiceInputRef.current = startVoiceInput;
  stopVoiceInputRef.current = stopVoiceInput;
  toggleVoiceInputRef.current = toggleVoiceInput;

  const handleInputHoldMouseDown = (e: React.MouseEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    if (disabled && !(streaming && allowSendWhileStreaming)) return;
    if (asrStatusRef.current !== "idle" || holdVoiceActiveRef.current) return;
    const targetEl = textareaRef.current;
    if (targetEl && targetEl.scrollHeight > targetEl.clientHeight) {
      const rect = targetEl.getBoundingClientRect();
      if (e.clientX > rect.right - 14) return;
    }
    clearHoldPressTimer();
    holdStartPosRef.current = { x: e.clientX, y: e.clientY };
    holdPressTimerRef.current = window.setTimeout(() => {
      holdPressTimerRef.current = null;
      holdStartPosRef.current = null;
      if (asrStatusRef.current !== "idle" || holdVoiceActiveRef.current) return;
      holdCancelledRef.current = false;
      holdVoiceActiveRef.current = true;
      setHoldVoiceActive(true);
      textareaRef.current?.focus();
      void startVoiceInputRef.current("hold");
    }, 350);
  };

  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      if (holdPressTimerRef.current === null || !holdStartPosRef.current) return;
      const dx = e.clientX - holdStartPosRef.current.x;
      const dy = e.clientY - holdStartPosRef.current.y;
      if (Math.hypot(dx, dy) > 6) {
        clearHoldPressTimer();
      }
    };
    const endHold = () => {
      clearHoldPressTimer();
      if (!holdVoiceActiveRef.current) return;
      holdCancelledRef.current = true;
      holdVoiceActiveRef.current = false;
      setHoldVoiceActive(false);
      stopVoiceInputRef.current({ flushInterim: true });
      textareaRef.current?.focus();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && (holdVoiceActiveRef.current || holdPressTimerRef.current !== null)) {
        endHold();
        return;
      }
      if (e.altKey && (e.key === "v" || e.key === "V") && !e.repeat) {
        e.preventDefault();
        const mode = window.localStorage.getItem("tedcub_asr_trigger_mode") || "toggle";
        if (mode === "hold") {
          if (asrStatusRef.current === "idle") void startVoiceInputRef.current("toggle");
        } else {
          void toggleVoiceInputRef.current();
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if ((e.key === "v" || e.key === "V" || e.key === "Alt") && asrStatusRef.current !== "idle") {
        const mode = window.localStorage.getItem("tedcub_asr_trigger_mode") || "toggle";
        if (mode === "hold") {
          stopVoiceInputRef.current({ flushInterim: true });
        }
      }
    };
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", endHold);
    window.addEventListener("blur", endHold);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", endHold);
      window.removeEventListener("blur", endHold);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, []);

  useEffect(() => {
    return () => {
      clearHoldPressTimer();
      if (interimFlushTimerRef.current !== null) {
        window.clearTimeout(interimFlushTimerRef.current);
        interimFlushTimerRef.current = null;
      }
      asrRecorderRef.current?.stop();
    };
  }, []);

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

  const extractUploadStorageName = (att: ChatAttachment): string | null => {
    if (att.localPath) return null;
    if (att.storageName) return att.storageName;
    if (att.url) {
      const m = att.url.match(/^\/api\/uploads\/([^/?#]+)$/);
      if (m?.[1]) {
        try {
          return decodeURIComponent(m[1]);
        } catch {
          return m[1];
        }
      }
    }
    return null;
  };

  const handleUploadFiles = async (
    files: FileList | File[],
    options?: { showNotice?: boolean },
  ): Promise<ChatAttachment[]> => {
    const list = Array.from(files);
    if (list.length === 0) return [];
    const showNotice = options?.showNotice !== false;
    const uploadTargetKey = currentRoomId || "__draft__";
    setUploading(true);
    const uploaded: ChatAttachment[] = [];
    const failedNames: string[] = [];
    try {
      for (const file of list.slice(0, 6)) {
        if (file.size > 10 * 1024 * 1024) {
          failedNames.push(file.name);
          onNotice?.(
            isZh
              ? `「${file.name}」超过 10MB 限制`
              : `"${file.name}" exceeds the 10 MB limit`,
          );
          continue;
        }
        try {
          const att = await api.uploadFile(file);
          uploaded.push(att);
        } catch (err) {
          failedNames.push(file.name);
          onNotice?.(
            isZh
              ? `上传「${file.name}」失败：${(err as Error).message}`
              : `Failed to upload "${file.name}": ${(err as Error).message}`,
          );
        }
      }
      if (uploaded.length > 0) {
        onAttachmentsChange((prev) => [...prev, ...uploaded], uploadTargetKey);
        if (showNotice) {
          const label =
            uploaded.length === 1
              ? isZh
                ? `已添加附件「${uploaded[0].name}」`
                : `Attached "${uploaded[0].name}"`
              : isZh
                ? `已添加 ${uploaded.length} 个附件`
                : `Attached ${uploaded.length} file(s)`;
          onNotice?.(
            failedNames.length > 0
              ? isZh
                ? `${label}（${failedNames.length} 个失败）`
                : `${label} (${failedNames.length} failed)`
              : label,
          );
        }
      }
    } finally {
      setUploading(false);
    }
    return uploaded;
  };

  const handleRemoveAttachment = (att: ChatAttachment) => {
    const removeTargetKey = currentRoomId || "__draft__";
    onAttachmentsChange(
      (prev) => prev.filter((item) => item.id !== att.id),
      removeTargetKey,
    );
    if (att.localPath) {
      onNotice?.(
        isZh
          ? `已移除「${att.name}」（仅移除引用，原文件未删除）`
          : `Removed "${att.name}" (reference only; original file untouched)`,
      );
      return;
    }
    const storageName = extractUploadStorageName(att);
    if (!storageName) {
      onNotice?.(isZh ? `已移除「${att.name}」` : `Removed "${att.name}"`);
      return;
    }
    const usedInQueue = queuedFollowUps.some((item) =>
      item.attachments.some((qAtt) => extractUploadStorageName(qAtt) === storageName),
    );
    if (usedInQueue) {
      onNotice?.(
        isZh
          ? `已从输入框移除「${att.name}」（排队消息仍在使用该文件）`
          : `Removed "${att.name}" from input (still used by a queued message)`,
      );
      return;
    }
    void api
      .deleteUpload(storageName)
      .then((res) => {
        if (res.deleted) {
          onNotice?.(
            isZh
              ? `已移除「${att.name}」并清理缓存文件`
              : `Removed "${att.name}" and deleted uploaded file`,
          );
        } else if (res.reason === "referenced") {
          onNotice?.(
            isZh
              ? `已从输入框移除「${att.name}」（历史消息或运行中回合仍引用该文件，已保留）`
              : `Removed "${att.name}" from input (file kept because it is still referenced)`,
          );
        } else if (res.reason === "not_found") {
          onNotice?.(
            isZh
              ? `已移除「${att.name}」（缓存文件已不存在）`
              : `Removed "${att.name}" (cached file no longer exists)`,
          );
        } else {
          onNotice?.(
            isZh
              ? `已从输入框移除「${att.name}」`
              : `Removed "${att.name}" from input`,
          );
        }
      })
      .catch((err) => {
        onNotice?.(
          isZh
            ? `已从输入框移除「${att.name}」，缓存清理失败：${(err as Error).message}`
            : `Removed "${att.name}" from input, but cleanup failed: ${(err as Error).message}`,
        );
      });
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
    const uploaded = await handleUploadFiles(named, { showNotice: false });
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
          holdVoiceActive
            ? "border-emerald-400 ring-2 ring-emerald-100"
            : dragActive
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
                      handleRemoveAttachment(att);
                    }}
                    title={isZh ? "移除附件" : "Remove attachment"}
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

        {/* Real-Time Multi-Model Safeguard Risk Progress Strip */}
        {(() => {
          if (!shouldRunSafeguard(safeguardConfig, effectiveMode, activeModelId)) {
            return null;
          }
          const taintedNow = isWorkspaceTainted(safeguardConfig, workspaceRoot);
          if (!value.trim() && !taintedNow) return null;
          const activeTargetFamily = detectSafeguardTargetFamily(effectiveMode, activeModelId);
          const liveScan = scanClaudeSafeguard({
            text: value,
            attachments: attachments.map((a) => ({ name: a.name, localPath: a.localPath })),
            config: safeguardConfig,
            workspaceRoot,
            targetFamily: activeTargetFamily,
          });
          if (liveScan.score === 0) return null;
          const activeFamilyLabel = getSafeguardProviderLabel(activeTargetFamily, isZh);
          const hitGroups = groupSafeguardHits(liveScan);
          const totalItems = liveScan.hits.length + liveScan.riskyAttachments.length;
          const isBlockLevel = liveScan.level === "block";
          const tooltipText = formatSafeguardTooltip(liveScan);
          return (
            <div
              className={`mx-3 mt-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-lg border px-2.5 py-1.5 text-[10.5px] ${
                isBlockLevel
                  ? "border-red-300 bg-red-50/85 text-red-900"
                  : "border-amber-200/90 bg-amber-50/75 text-amber-900"
              }`}
            >
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1" title={tooltipText}>
                <span className="shrink-0 font-semibold">
                  {isBlockLevel
                    ? `🛡 ${activeFamilyLabel} 强拦截预警`
                    : `🛡 ${activeFamilyLabel} 风险提示`}{" "}
                  ({liveScan.score}/100 · {totalItems}项)
                </span>
                <div className={`h-1.5 w-16 shrink-0 overflow-hidden rounded-full ${isBlockLevel ? "bg-red-200" : "bg-amber-200"}`}>
                  <div
                    className={`h-full ${isBlockLevel ? "bg-red-600" : "bg-amber-500"}`}
                    style={{ width: `${Math.max(10, liveScan.score)}%` }}
                  />
                </div>
                <div className="flex min-w-0 flex-wrap items-center gap-1">
                  {hitGroups.map((g) => {
                    const chipCls =
                      g.severity === "block"
                        ? "border-red-200 bg-red-100 text-red-800"
                        : g.severity === "warn"
                          ? "border-amber-300 bg-amber-100 text-amber-900"
                          : "border-sky-200 bg-sky-100 text-sky-800";
                    const previewTokens = g.tokens.slice(0, 2).join("、");
                    const moreSuffix = g.count > 2 ? `等${g.count}项` : "";
                    return (
                      <span
                        key={g.dimId}
                        className={`inline-flex max-w-[260px] items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] leading-tight ${chipCls}`}
                      >
                        <strong className="shrink-0 font-mono">{g.shortCode}</strong>
                        <span className="truncate">
                          {previewTokens}
                          {moreSuffix}
                        </span>
                      </span>
                    );
                  })}
                  {liveScan.riskyAttachments.length > 0 && (
                    <span className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-100 px-1.5 py-0.5 text-[10px] leading-tight text-red-800">
                      <strong className="shrink-0">附件</strong>
                      <span className="truncate">
                        {liveScan.riskyAttachments.map((a) => a.name).slice(0, 2).join("、")}
                      </span>
                    </span>
                  )}
                </div>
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
        {(asrStatus !== "idle" || holdVoiceActive || asrInterim || asrError) && (
          <div
            className={`mx-3 mt-2 flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[11.5px] ${
              holdVoiceActive && !asrError
                ? "bg-emerald-50/90 text-emerald-800 ring-1 ring-emerald-200/80"
                : "bg-slate-50"
            }`}
          >
            {asrError ? (
              <span className="text-rose-600">{asrError}</span>
            ) : (
              <span
                className={`flex min-w-0 items-center gap-2 ${
                  holdVoiceActive ? "text-emerald-800" : "text-slate-600"
                }`}
              >
                {holdVoiceActive ? (
                  <span className="flex h-3.5 shrink-0 items-end gap-[2px]" aria-hidden="true">
                    {[0.45, 0.8, 1, 0.7, 0.5].map((scale, idx) => {
                      const heightPx = Math.round(
                        Math.max(4, Math.min(14, 4 + (asrVolume > 0.02 ? asrVolume : 0.35) * 10 * scale)),
                      );
                      return (
                        <span
                          key={idx}
                          style={{ height: `${heightPx}px`, animationDelay: `${idx * 90}ms` }}
                          className={`w-[2.5px] rounded-full bg-emerald-500 transition-[height] duration-75 ${
                            asrVolume <= 0.02 ? "animate-pulse" : ""
                          }`}
                        />
                      );
                    })}
                  </span>
                ) : (
                  <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-rose-500" />
                )}
                <span className="truncate font-medium">
                  {asrInterim ||
                    (asrStatus === "connecting"
                      ? isZh
                        ? "正在连接实时语音识别…"
                        : "Connecting ASR…"
                      : holdVoiceActive
                        ? isZh
                          ? "正在说话… 松开鼠标结束识别"
                          : "Listening… Release mouse to stop"
                        : isZh
                          ? "正在聆听，请说话…（再点麦克风或静音自动结束）"
                          : "Listening…")}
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
        <div
          className="px-4 pt-3 pb-1.5"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              handleInputHoldMouseDown(e);
            }
          }}
        >
          <textarea
            ref={textareaRef}
            rows={minRows > 1 ? minRows : 1}
            value={value}
            onMouseDown={handleInputHoldMouseDown}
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
                        ? `当前模块：${providerShortLabel} · 模型：${activeModelId} · 点击切换模型`
                        : `Module: ${providerShortLabel} · Model: ${activeModelId} · Click to switch`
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

                    {viewingModuleId && EXTERNAL_CLI_MODE_IDS.has(viewingModuleId) && (
                      <RoomCliAccountSelect provider={viewingModuleId} roomId={currentRoomId} roomPreferredLlm={roomPreferredLlm} isZh={isZh} onRoomUpdated={onRoomUpdated} />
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
            {usageDetailOpen && (
              <Suspense fallback={null}>
                <ContextUsageDrawer
                  open={usageDetailOpen}
                  onClose={() => setUsageDetailOpen(false)}
                  usage={contextUsage}
                  isZh={isZh}
                  sending={streaming}
                />
              </Suspense>
            )}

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

            {/* Inline Long-Horizon Auto-Continue Toggle & Budget Popover */}
            {currentRoomId && onUpdateGoalState && (() => {
              const goalEnabled = Boolean(roomGoalState?.autoContinue);
              const goalStatus = roomGoalState?.status || "idle";
              const goalHopsUsed = roomGoalState?.hopsUsed ?? 0;
              const goalMaxHops = roomGoalState?.maxHops ?? 6;
              const goalPaused = goalEnabled && (goalStatus === "paused" || goalStatus === "stopped");
              const goalRunning = goalEnabled && goalStatus === "active";
              const runGoalPatch = async (patch: {
                autoContinue?: boolean;
                maxHops?: number;
                status?: RoomGoalStatus;
                pauseReason?: string;
                reset?: boolean;
              }) => {
                setUpdatingGoal(true);
                try {
                  await onUpdateGoalState(patch);
                } finally {
                  setUpdatingGoal(false);
                }
              };
              const pillLabel = !goalEnabled
                ? isZh
                  ? "自主续跑"
                  : "Auto"
                : goalPaused
                  ? isZh
                    ? `续跑已停 ${goalHopsUsed}/${goalMaxHops}`
                    : `Paused ${goalHopsUsed}/${goalMaxHops}`
                  : goalRunning || goalHopsUsed > 0
                    ? isZh
                      ? `续跑 ${goalHopsUsed}/${goalMaxHops}`
                      : `Auto ${goalHopsUsed}/${goalMaxHops}`
                    : isZh
                      ? `自主 ≤${goalMaxHops}`
                      : `Auto ≤${goalMaxHops}`;
              return (
                <Popover.Root open={goalPickerOpen} onOpenChange={setGoalPickerOpen}>
                  <Popover.Trigger asChild>
                    <button
                      type="button"
                      disabled={updatingGoal}
                      title={
                        isZh
                          ? "长程目标自动续跑：开启后检测到未完成的计划步骤会自动推进下一轮，只在关键决策、高风险操作或无进展时暂停"
                          : "Long-horizon auto-continue: automatically runs next hops while plan steps remain unfinished; pauses on real decisions, high-risk actions, or stagnation"
                      }
                      className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2.5 text-[12px] font-medium transition disabled:opacity-50 ${
                        goalPaused
                          ? "bg-amber-50/90 text-amber-700 hover:bg-amber-100/80"
                          : goalEnabled
                            ? "bg-sky-50 text-sky-700 hover:bg-sky-100/80"
                            : "text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                      }`}
                    >
                      {updatingGoal ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                      ) : goalPaused ? (
                        <Pause className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                      ) : (
                        <Repeat className={`h-3.5 w-3.5 shrink-0 ${goalEnabled ? "text-sky-600" : "text-slate-400"}`} />
                      )}
                      <span className="whitespace-nowrap">{pillLabel}</span>
                    </button>
                  </Popover.Trigger>
                  <Popover.Portal>
                    <Popover.Content
                      side="top"
                      align="start"
                      sideOffset={8}
                      className="z-50 w-72 rounded-2xl border border-slate-200/90 bg-white p-2.5 text-xs text-slate-700 shadow-2xl"
                    >
                      <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                        <div>
                          <div className="font-semibold text-slate-800">
                            {isZh ? "长程自主续跑" : "Long-Horizon Auto-Continue"}
                          </div>
                          <div className="mt-0.5 text-[10.5px] text-slate-400">
                            {isZh
                              ? "有未完成计划步骤时自动推进，遇决策/高风险停下"
                              : "Auto-runs remaining plan steps; pauses on key decisions"}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            void runGoalPatch({
                              autoContinue: !goalEnabled,
                              status: !goalEnabled ? "idle" : "idle",
                              reset: !goalEnabled ? true : undefined,
                            })
                          }
                          className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                            goalEnabled
                              ? "bg-sky-600 text-white hover:bg-sky-700"
                              : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                          }`}
                        >
                          {goalEnabled ? (isZh ? "已开启" : "On") : isZh ? "开启" : "Off"}
                        </button>
                      </div>

                      <div className="mt-2.5">
                        <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-500">
                          <span>{isZh ? "单次最大续跑轮数" : "Max auto-continue hops"}</span>
                          <span className="font-mono font-medium text-slate-700">
                            {goalHopsUsed}/{goalMaxHops}
                          </span>
                        </div>
                        <div className="grid grid-cols-4 gap-1">
                          {[3, 6, 10, 15].map((n) => (
                            <button
                              key={n}
                              type="button"
                              onClick={() => void runGoalPatch({ maxHops: n })}
                              className={`rounded-lg py-1 text-[11px] font-medium transition ${
                                goalMaxHops === n
                                  ? "bg-slate-900 text-white"
                                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                              }`}
                            >
                              {n}{isZh ? " 轮" : ""}
                            </button>
                          ))}
                        </div>
                      </div>

                      {roomGoalState?.objective && (
                        <div className="mt-2 rounded-lg bg-sky-50 px-2 py-1.5 text-[10.5px] leading-snug text-sky-800">
                          <span className="font-medium">{isZh ? "当前目标：" : "Objective: "}</span>
                          <span className="break-words">{roomGoalState.objective}</span>
                        </div>
                      )}

                      {roomGoalState?.pauseReason && (
                        <div className="mt-2 rounded-lg bg-amber-50 px-2 py-1.5 text-[10.5px] leading-snug text-amber-800">
                          {roomGoalState.pauseReason}
                        </div>
                      )}

                      {goalEnabled && (goalPaused || goalRunning || goalHopsUsed > 0) && (
                        <div className="mt-2 flex items-center gap-1.5 border-t border-slate-100 pt-2">
                          {goalRunning ? (
                            <button
                              type="button"
                              onClick={() => void runGoalPatch({ status: "paused", pauseReason: isZh ? "已手动暂停" : "Paused by user" })}
                              className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-amber-50 py-1.5 text-[11px] font-medium text-amber-700 hover:bg-amber-100"
                            >
                              <Pause className="h-3 w-3" />
                              {isZh ? "暂停续跑" : "Pause"}
                            </button>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => void runGoalPatch({ status: "idle", reset: true })}
                            className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-slate-100 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-slate-200"
                          >
                            <RotateCcw className="h-3 w-3" />
                            {isZh ? "重置计数" : "Reset"}
                          </button>
                        </div>
                      )}
                    </Popover.Content>
                  </Popover.Portal>
                </Popover.Root>
              );
            })()}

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
            {optimizerMounted ? (
              <Suspense
                fallback={
                  <button
                    type="button"
                    disabled
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 text-[11.5px] font-medium text-slate-600 opacity-70"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-blue-500" />
                    <span>{isZh ? "优化" : "Optimize"}</span>
                  </button>
                }
              >
                <PromptOptimizerPopover
                  rawInput={value}
                  mode={effectiveMode}
                  model={activeModelId}
                  roomId={currentRoomId}
                  isZh={isZh}
                  defaultOpen
                  onApplyOptimized={(optimized) => {
                    if (originalBeforeOptimize === null) setOriginalBeforeOptimize(value);
                    onChange(optimized);
                    textareaRef.current?.focus();
                  }}
                  onSendOptimized={(optimized) => {
                    if (originalBeforeOptimize === null) setOriginalBeforeOptimize(value);
                    onChange(optimized);
                    latestValueRef.current = optimized;
                    window.setTimeout(() => {
                      void executeComposerSubmitRef.current();
                    }, 30);
                  }}
                  onOpenConfigDrawer={() => setSafeguardDrawerOpen(true)}
                />
              </Suspense>
            ) : (
              <button
                type="button"
                onClick={() => setOptimizerMounted(true)}
                title={
                  isZh
                    ? "提示词优化（调用当前通道模型真实改写，可一键还原原文）"
                    : "Prompt optimizer (rewrites with your current channel model)"
                }
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 text-[11.5px] font-medium text-slate-600 transition hover:border-blue-300 hover:bg-blue-50/70 hover:text-blue-700"
              >
                <Sparkles className="h-3.5 w-3.5 text-blue-500" />
                <span>{isZh ? "优化" : "Optimize"}</span>
              </button>
            )}
            <SafeguardStatusPill
              activeFamilyLabel={getSafeguardProviderLabel(
                detectSafeguardTargetFamily(effectiveMode, activeModelId),
                isZh,
              )}
              isScopedActive={shouldRunSafeguard(safeguardConfig, effectiveMode, activeModelId)}
              enabled={safeguardConfig.enabled}
              riskScore={
                shouldRunSafeguard(safeguardConfig, effectiveMode, activeModelId) &&
                (value.trim() || isWorkspaceTainted(safeguardConfig, workspaceRoot))
                  ? scanClaudeSafeguard({
                      text: value,
                      attachments: attachments.map((a) => ({ name: a.name, localPath: a.localPath })),
                      config: safeguardConfig,
                      workspaceRoot,
                      targetFamily: detectSafeguardTargetFamily(effectiveMode, activeModelId),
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
                  ? isZh
                    ? "点击停止语音输入 (Alt+V)"
                    : "Stop voice input (Alt+V)"
                  : isZh
                    ? "实时语音输入（Alt+V，或左键长按输入框说话）"
                    : "Voice input (Alt+V, or press & hold input)"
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

      {pendingSafeguardScan && (
        <Suspense fallback={null}>
          <SafeguardInterceptModal
            scan={pendingSafeguardScan}
            isZh={isZh}
            targetFamilyLabel={getSafeguardProviderLabel(
              detectSafeguardTargetFamily(effectiveMode, activeModelId),
              isZh,
            )}
            onClose={() => setPendingSafeguardScan(null)}
            onApplySanitized={(cleanText, dropRiskyAtts) => {
              onChange(cleanText);
              if (dropRiskyAtts && pendingSafeguardScan?.riskyAttachments.length) {
                const riskyNames = new Set(pendingSafeguardScan.riskyAttachments.map((a) => a.name));
                const droppedUploads = attachments
                  .filter((a) => riskyNames.has(a.name))
                  .map(extractUploadStorageName)
                  .filter((n): n is string => Boolean(n));
                onAttachmentsChange((prev) => prev.filter((a) => !riskyNames.has(a.name)));
                for (const storageName of droppedUploads) {
                  const usedInQueue = queuedFollowUps.some((item) =>
                    item.attachments.some((qAtt) => extractUploadStorageName(qAtt) === storageName),
                  );
                  if (!usedInQueue) {
                    void api.deleteUpload(storageName).catch(() => {});
                  }
                }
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
                      summary: "打开通道设置切换其他模型",
                    });
                    setPendingSafeguardScan(null);
                    setModelPickerOpen(true);
                  }
                : undefined
            }
            onAddWhitelist={(word) => {
              const clean = word.trim();
              if (!clean) return;
              const next: SafeguardConfig = {
                ...safeguardConfig,
                whitelistWords: Array.from(new Set([...safeguardConfig.whitelistWords, clean])),
              };
              setSafeguardConfig(next);
              saveSafeguardConfig(next);
              const rescanned = scanClaudeSafeguard({
                text: latestValueRef.current,
                attachments: attachments.map((a) => ({ name: a.name, localPath: a.localPath })),
                config: next,
                workspaceRoot,
              });
              setPendingSafeguardScan(
                rescanned.hits.length > 0 || rescanned.riskyAttachments.length > 0 ? rescanned : null,
              );
              onNotice?.(isZh ? `已将「${clean}」加入技术白名单（核心红线维度仍保持锁死）` : `Whitelisted "${clean}"`);
            }}
            onAddWhitelistBatch={(words) => {
              const cleaned = Array.from(new Set(words.map((w) => w.trim()).filter(Boolean)));
              if (cleaned.length === 0) return;
              const next: SafeguardConfig = {
                ...safeguardConfig,
                whitelistWords: Array.from(new Set([...safeguardConfig.whitelistWords, ...cleaned])),
              };
              setSafeguardConfig(next);
              saveSafeguardConfig(next);
              const rescanned = scanClaudeSafeguard({
                text: latestValueRef.current,
                attachments: attachments.map((a) => ({ name: a.name, localPath: a.localPath })),
                config: next,
                workspaceRoot,
              });
              setPendingSafeguardScan(
                rescanned.hits.length > 0 || rescanned.riskyAttachments.length > 0 ? rescanned : null,
              );
              onNotice?.(
                isZh
                  ? cleaned.length === 1
                    ? `已将「${cleaned[0]}」加入合法技术白名单（核心红线维度仍保持锁死）`
                    : `已将 ${cleaned.length} 项加入合法技术白名单（核心红线维度仍保持锁死）`
                  : `Whitelisted ${cleaned.length} term(s)`,
              );
            }}
          />
        </Suspense>
      )}

      {safeguardDrawerOpen && (
        <Suspense fallback={null}>
          <SafeguardConfigDrawer
            open={safeguardDrawerOpen}
            onClose={() => setSafeguardDrawerOpen(false)}
            isZh={isZh}
            config={safeguardConfig}
            onConfigChange={setSafeguardConfig}
            workspaceRoot={workspaceRoot}
          />
        </Suspense>
      )}
    </div>
  );
}
