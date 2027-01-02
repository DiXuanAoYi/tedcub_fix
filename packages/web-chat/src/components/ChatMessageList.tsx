import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Check,
  ChevronDown,
  ChevronUp,
  Columns2,
  Copy,
  FileText,
  Folder,
  GitBranch,
  History,
  Play,
  RotateCcw,
  Square,
  ZoomIn,
} from "lucide-react";
import type {
  ChatAttachment,
  ChatMessage,
  GroupOriginContext,
  Persona,
  VirtualRoom,
} from "../api";
import { ExecutionTimeline } from "./ExecutionTimeline";
import { MarkdownRenderer } from "./MarkdownRenderer";
import { PersonaAvatar } from "./PersonaAvatar";
import {
  inferCodeBlockFilename,
  registerVirtualCodeArtifact,
} from "../utils/code-artifact-store";
import {
  extractArtifactsFromMessage,
  isLikelyLocalFilePath,
  normalizeArtifactPath,
} from "../plugins/artifact-extractor";
import {
  FileFormatIcon,
  getCleanFileName,
  InlineFileLink,
  resolveInlineImageUrl,
} from "../utils/file-link";
import {
  extractGroupReviewFromMessage,
  extractSquadPlanFromMessage,
  SquadDispatchCard,
  type SquadDelegateSpec,
  type SquadDispatchRunRecord,
  type SquadPlanSpec,
  type SquadRemoveSpec,
} from "../plugins/squad-board";
import { useAppPreferences } from "../preferences";
import type { AppLanguage } from "../i18n";
import { shellBridge } from "../shell-bridge";
import { requestOpenRoom } from "../utils/manager-registry";
import { requestFileTreeFocus } from "../utils/filetree-bus";
import {
  formatBubbleTimestamp,
  formatClockTime,
  formatDayDividerLabel,
  formatFullTimestampTooltip,
  shouldShowDayDivider,
  shouldShowWithinDayTimePill,
} from "../utils/chat-time";
import {
  computeTopSpacerScrollDelta,
  useVirtualMessageList,
} from "../hooks/useVirtualMessageList";

// Single shared ResizeObserver pool across all virtual message slots (avoids 1 observer per DOM node).
const sharedSlotCallbacks = new WeakMap<Element, (height: number) => void>();
let sharedSlotResizeObserver: ResizeObserver | null = null;

function getSharedSlotResizeObserver(): ResizeObserver | null {
  if (typeof ResizeObserver === "undefined") return null;
  if (!sharedSlotResizeObserver) {
    sharedSlotResizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const cb = sharedSlotCallbacks.get(entry.target);
        if (!cb) continue;
        const h = entry.contentRect?.height || entry.target.getBoundingClientRect().height;
        if (h > 0) cb(h);
      }
    });
  }
  return sharedSlotResizeObserver;
}

const VirtualMessageSlot = React.memo(function VirtualMessageSlot({
  messageId,
  onMeasure,
  children,
}: {
  messageId: string;
  onMeasure: (id: string, height: number) => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const h0 = el.getBoundingClientRect().height;
    if (h0 > 0) onMeasure(messageId, h0);
    const ro = getSharedSlotResizeObserver();
    if (!ro) return;
    sharedSlotCallbacks.set(el, (h) => onMeasure(messageId, h));
    ro.observe(el);
    return () => {
      sharedSlotCallbacks.delete(el);
      ro.unobserve(el);
    };
  }, [messageId, onMeasure]);
  return (
    <div ref={ref} data-virtual-slot={messageId} className="flex flex-col gap-4">
      {children}
    </div>
  );
});

/**
 * Files touched by a single AI reply: `meta.fileMutations` + tool-step artifacts.
 * Cached per message object (WeakMap) so the array identity stays stable across re-renders —
 * MarkdownRenderer is memoized and uses it to turn `path:line` mentions into clickable chips.
 */
const NO_FILE_REFS: string[] = [];
const roundPathsByMessage = new WeakMap<object, string[]>();

function collectRoundPathsForMessage(msg: ChatMessage): string[] {
  const cached = roundPathsByMessage.get(msg);
  if (cached) return cached;
  const paths = Array.from(
    new Set(
      [
        ...(msg.meta?.fileMutations ?? []).map((m) => m?.path || ""),
        ...extractArtifactsFromMessage(msg).map((a) => a.path),
      ].filter((p) => Boolean(p) && !/^(data:|diff-preview:|code-preview:|https?:)/i.test(p)),
    ),
  );
  roundPathsByMessage.set(msg, paths);
  return paths;
}


function ChatDayDivider({ label }: { label: string }) {
  if (!label) return null;
  return (
    <div
      role="separator"
      aria-label={label}
      className="my-1.5 flex items-center gap-3 select-none"
    >
      <div className="h-px flex-1 bg-gradient-to-r from-transparent via-slate-200/90 to-slate-200/90" />
      <span className="shrink-0 rounded-full border border-slate-200/80 bg-white/90 px-3 py-0.5 text-[11px] font-medium tracking-tight text-slate-500 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        {label}
      </span>
      <div className="h-px flex-1 bg-gradient-to-l from-transparent via-slate-200/90 to-slate-200/90" />
    </div>
  );
}

function ChatTimeClusterPill({ label }: { label: string }) {
  if (!label) return null;
  return (
    <div className="flex justify-center py-0.5 select-none">
      <span className="rounded-full bg-slate-200/65 px-2.5 py-0.5 font-mono text-[10.5px] text-slate-500">
        {label}
      </span>
    </div>
  );
}

function formatBytes(size: number): string {
  if (size < 1024) return `${size}B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)}KB`;
  return `${(size / (1024 * 1024)).toFixed(1)}MB`;
}

/**
 * Mainstream AI-tool style collapsible user bubble body:
 * - Keeps long user prompts compact while always showing an explicit Expand/Collapse pill
 *   so users NEVER mistake a collapsed long message for truncated/missing content.
 */
const USER_BUBBLE_COLLAPSED_PX = 216;
const USER_BUBBLE_TRIGGER_PX = 260;

function CollapsibleUserMessage({
  content,
  onOpenArtifact,
}: {
  content: string;
  onOpenArtifact?: (path: string, label?: string) => void;
  activeArtifactPath?: string | null;
}) {
  const { language, fontScale } = useAppPreferences();
  const isEn = language === "en";
  const [expanded, setExpanded] = useState(false);
  const [isCollapsible, setIsCollapsible] = useState(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const collapsedMaxPx = Math.round(USER_BUBBLE_COLLAPSED_PX * fontScale);
  const triggerMaxPx = Math.round(USER_BUBBLE_TRIGGER_PX * fontScale);

  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const measure = () => {
      setIsCollapsible(el.scrollHeight > triggerMaxPx);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(el);
    return () => ro.disconnect();
  }, [content, triggerMaxPx]);

  const collapsed = isCollapsible && !expanded;

  const handleToggle = () => {
    if (!isCollapsible) return;
    const sel = typeof window !== "undefined" ? window.getSelection()?.toString() : "";
    if (sel && sel.length > 0) return;
    setExpanded((prev) => !prev);
  };

  return (
    <div className="min-w-0">
      <div
        ref={bodyRef}
        onClick={handleToggle}
        style={
          collapsed
            ? {
                maxHeight: `${collapsedMaxPx}px`,
              }
            : undefined
        }
        className={`relative break-words [overflow-wrap:anywhere] text-[14px] leading-relaxed ${
          isCollapsible ? "cursor-pointer" : ""
        } ${collapsed ? "overflow-hidden tedcub-user-bubble-collapsed-body" : ""}`}
      >
        <MarkdownRenderer
          text={content}
          onDark
          preserveLineBreaks
          onOpenArtifact={onOpenArtifact}
        />
      </div>
      {isCollapsible && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setExpanded((prev) => !prev);
          }}
          className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-white/15 px-2 py-0.5 text-[11px] font-medium text-white/95 transition hover:bg-white/25 hover:text-white"
        >
          {expanded ? (
            <>
              <ChevronUp className="h-3 w-3" />
              <span>{isEn ? "Collapse" : "收起"}</span>
            </>
          ) : (
            <>
              <ChevronDown className="h-3 w-3" />
              <span>
                {isEn
                  ? `Show full message (${content.length} chars)`
                  : `展开全文（共 ${content.length} 字）`}
              </span>
            </>
          )}
        </button>
      )}
    </div>
  );
}

function MessageAttachments({
  attachments,
  isUser,
  onPreviewImage,
  onOpenArtifact,
}: {
  attachments?: ChatAttachment[];
  isUser: boolean;
  onPreviewImage: (url: string, name: string) => void;
  onOpenArtifact?: (path: string, label?: string) => void;
  activeArtifactPath?: string | null;
}) {
  if (!attachments || attachments.length === 0) return null;
  return (
    <div className={`mb-2 flex flex-wrap gap-2 ${isUser ? "justify-end" : "justify-start"}`}>
      {attachments.map((att) => {
        const targetPath = att.localPath || att.url;
        const cleanName = getCleanFileName(targetPath || att.name, att.name);
        if (att.kind === "folder") {
          return (
            <button
              key={att.id}
              type="button"
              onClick={() => {
                if (att.localPath) {
                  void shellBridge.revealInFileManager(att.localPath);
                }
              }}
              title={att.localPath || cleanName}
              className={`inline-flex max-w-[260px] cursor-pointer items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-left text-xs transition ${
                isUser
                  ? "border-amber-200/85 bg-amber-50/90 text-amber-800 hover:border-amber-300 hover:bg-amber-100/80"
                  : "border-slate-200 bg-white text-amber-700 hover:border-amber-300 hover:bg-amber-50/50"
              }`}
            >
              <Folder className="h-3.5 w-3.5 shrink-0 text-amber-500" />
              <span className="truncate font-medium">{cleanName}</span>
            </button>
          );
        }
        const imageSrc =
          att.kind === "image"
            ? att.url || (att.localPath ? resolveInlineImageUrl(att.localPath) : "")
            : "";
        return att.kind === "image" && imageSrc ? (
          <div
            key={att.id}
            className="flex h-20 min-w-[80px] max-w-[140px] items-center justify-center overflow-hidden rounded-lg border border-slate-200/85 bg-slate-100/70 shadow-2xs transition hover:border-blue-300/90 hover:shadow-xs"
          >
            <button
              type="button"
              onClick={() => {
                const openTarget = att.localPath || imageSrc;
                if (onOpenArtifact) onOpenArtifact(openTarget, cleanName);
                else onPreviewImage(imageSrc, cleanName);
              }}
              title={att.localPath || cleanName}
              className="flex h-full w-full cursor-pointer items-center justify-center transition hover:opacity-90"
            >
              <img
                src={imageSrc}
                alt={cleanName}
                loading="lazy"
                decoding="async"
                className="block h-full w-auto max-w-full object-contain"
              />
            </button>
          </div>
        ) : onOpenArtifact && targetPath ? (
          <button
            key={att.id}
            type="button"
            onClick={() => onOpenArtifact(targetPath, cleanName)}
            title={att.localPath || cleanName}
            className={`inline-flex max-w-[260px] cursor-pointer items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-left text-xs transition ${
              isUser
                ? "border-blue-200/85 bg-blue-50/90 text-blue-700 hover:border-blue-300 hover:bg-blue-100/80"
                : "border-slate-200 bg-white text-blue-600 hover:border-blue-300 hover:bg-blue-50/50"
            }`}
          >
            <FileFormatIcon pathOrName={targetPath || cleanName} onDark={false} className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate font-medium">{cleanName}</span>
          </button>
        ) : (
          <a
            key={att.id}
            href={att.url || "#"}
            target="_blank"
            rel="noreferrer"
            className={`inline-flex max-w-[260px] items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs transition ${
              isUser
                ? "border-blue-200/85 bg-blue-50/90 text-blue-700 hover:border-blue-300 hover:bg-blue-100/80"
                : "border-slate-200 bg-white text-blue-600 hover:bg-slate-50"
            }`}
          >
            <FileFormatIcon pathOrName={cleanName} onDark={false} className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate font-medium">{cleanName}</span>
          </a>
        );
      })}
    </div>
  );
}

function CopyBubbleButton({
  text,
  alignRight = false,
}: {
  text: string;
  alignRight?: boolean;
}) {
  const { t } = useAppPreferences();
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard write unavailable; ignore silently without intrusive popup
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      title={t("common.copy")}
      className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-slate-400 transition hover:bg-slate-200/60 hover:text-slate-700 ${
        alignRight ? "flex-row-reverse" : ""
      }`}
    >
      {copied ? (
        <Check className="h-3 w-3 text-emerald-600" />
      ) : (
        <Copy className="h-3 w-3" />
      )}
      <span>{copied ? t("common.copied") : t("common.copy")}</span>
    </button>
  );
}

function GroupOriginContextCard({
  origin,
  onOpenOriginRoom,
  onOpenArtifact,
}: {
  origin: GroupOriginContext;
  onOpenOriginRoom?: (roomId: string, leadPersonaId?: string) => void;
  onOpenArtifact?: (path: string, label?: string) => void;
  activeArtifactPath?: string | null;
}) {
  const { language } = useAppPreferences();
  const isEn = language === "en";
  const [expanded, setExpanded] = useState(false);

  const firstUser =
    origin.excerpts.find((e) => e.role === "user") || origin.excerpts[0] || null;
  const firstPreview = firstUser
    ? firstUser.content.replace(/\s+/g, " ").trim().slice(0, 72)
    : "";

  return (
    <div className="mx-auto w-full max-w-4xl rounded-2xl border border-slate-200/80 bg-slate-50/75 text-left shadow-2xs">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between gap-2.5 px-3.5 py-2.5 text-left transition hover:bg-slate-100/70 rounded-2xl"
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-slate-700">
            <History className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span className="truncate">
              {isEn
                ? `Earlier 1-on-1 with ${origin.leadPersonaName} (${origin.totalTurns} messages)`
                : `前期与「${origin.leadPersonaName}」的单聊脉络（共 ${origin.totalTurns} 条）`}
            </span>
          </div>
          {!expanded && firstPreview && (
            <p className="mt-0.5 truncate pl-5 text-[11px] text-slate-500">
              {isEn ? `Earliest prompt: ${firstPreview}` : `最早提问：${firstPreview}`}
              {firstUser && firstUser.content.length > 72 ? "…" : ""}
            </p>
          )}
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-slate-500">
          <span>{expanded ? (isEn ? "Collapse" : "收起") : isEn ? "View" : "展开前情"}</span>
          {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </span>
      </button>

      {expanded && (
        <div className="border-t border-slate-200/70 px-3.5 py-3">
          <div className="max-h-72 space-y-2.5 overflow-y-auto pr-1">
            {origin.excerpts.map((item, idx) => (
              <div
                key={`${item.role}_${idx}`}
                className="rounded-xl border border-slate-200/70 bg-white px-3 py-2 text-xs leading-relaxed"
              >
                <div className="mb-1 flex items-center justify-between gap-2 text-[10.5px]">
                  <span
                    className={`font-semibold ${
                      item.role === "user" ? "text-blue-600" : "text-slate-700"
                    }`}
                  >
                    {item.role === "user" ? (isEn ? "Me" : "我") : item.speakerName}
                  </span>
                  {item.createdAt && (
                    <span className="text-slate-400">{formatClockTime(item.createdAt)}</span>
                  )}
                </div>
                <div className="text-slate-700">
                  <MarkdownRenderer
                    text={item.content}
                    preserveLineBreaks
                    onOpenArtifact={onOpenArtifact}
                  />
                </div>
              </div>
            ))}
          </div>
          {origin.sourceRoomId && onOpenOriginRoom && (
            <div className="mt-2.5 flex justify-end border-t border-slate-200/60 pt-2">
              <button
                type="button"
                onClick={() => onOpenOriginRoom(origin.sourceRoomId!, origin.leadPersonaId)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 transition hover:text-blue-700"
              >
                <span>
                  {isEn
                    ? `Open full 1-on-1 chat with ${origin.leadPersonaName}`
                    : `回到「${origin.leadPersonaName}」单聊查看完整上下文`}
                </span>
                <ArrowRight className="h-3 w-3" />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}


const LEGACY_INFLIGHT_TRAILER_RE =
  /\n*---\n⏸️\s*(?:App restarted mid-response\. Use the option below to resume from this checkpoint\.|应用重启，本轮输出在此中断。可通过下方卡片从断点继续完成。)\s*$/;
const INFLIGHT_PRETEXT_ONLY_RE =
  /^(?:⏸️\s*)?(?:App restarted (?:while processing(?:\s*\(\d+ step\(s\) completed\))?\. Use the option below to resume\.|\(\d+ step\(s\) completed\)\.|while processing\.)|应用重启，本轮在前置步骤中中断（已完成 \d+ 步）。可通过下方卡片从断点继续。|任务因软件重启中断（已完成 \d+ 步）。|任务因软件重启中断。)\s*$/;

function formatRestartRecoveredMarkdown(
  rawText: string,
  hasSteps: boolean,
  language: AppLanguage,
): string {
  const strippedTrailer = rawText.replace(LEGACY_INFLIGHT_TRAILER_RE, "").trimEnd();
  if (INFLIGHT_PRETEXT_ONLY_RE.test(strippedTrailer.trim())) {
    if (hasSteps) return "";
    return language === "en" ? "Task interrupted by restart." : "任务因软件重启中断。";
  }
  return strippedTrailer;
}

export const ChatMessageList = React.memo(function ChatMessageList({
  messages,
  room,
  isGroup,
  activePersona,
  personaMap,
  isViewingHistoricalSegment,
  sending,
  reviewRunning,
  enableArtifactPreview,
  enableSquadPlugin,
  highlightedMessageId,
  scrollContainerRef,
  onOpenPersonaProfile,
  onOpenOriginRoom,
  onPreviewImage,
  onOpenArtifact,
  activeArtifactPath,
  onOpenSquadBoard,
  onExecuteSquadPlan,
  onRewindToMessage,
  onForkAtMessage,
  onCompareAtMessage,
  onContinueAborted,
}: {
  messages: ChatMessage[];
  room: VirtualRoom;
  isGroup: boolean;
  activePersona: Persona | null;
  personaMap: Map<string, Persona>;
  isViewingHistoricalSegment: boolean;
  sending: boolean;
  reviewRunning: boolean;
  enableArtifactPreview: boolean;
  enableSquadPlugin?: boolean;
  highlightedMessageId?: string | null;
  scrollContainerRef?: React.RefObject<HTMLElement | null>;
  onOpenPersonaProfile: (persona: Persona) => void;
  onOpenOriginRoom?: (roomId: string, leadPersonaId?: string) => void;
  onPreviewImage: (url: string, name: string) => void;
  onOpenArtifact?: (path: string, label?: string) => void;
  activeArtifactPath?: string | null;
  onOpenSquadBoard?: (groupRoomId?: string) => void;
  onExecuteSquadPlan?: (
    plan: SquadPlanSpec,
    selectedDelegates: SquadDelegateSpec[],
    recordKey: string,
    selectedRemovals?: SquadRemoveSpec[],
  ) => Promise<void>;
  onRewindToMessage: (msg: ChatMessage, mode: "after" | "before") => void;
  onForkAtMessage?: (msg: ChatMessage, mode: "after" | "before") => void;
  onCompareAtMessage?: (msg: ChatMessage) => void;
  onContinueAborted: (msg: ChatMessage) => void;
}) {
  const { language, t } = useAppPreferences();
  const virtual = useVirtualMessageList({
    messages,
    scrollContainerRef,
    highlightedMessageId,
    enabled: Boolean(scrollContainerRef),
  });

  // Compensate scrollTop when above-viewport measured heights adjust topSpacerHeight
  // while the window startIndex is unchanged (prevents jump under overflow-anchor: none).
  const prevTopSpacerStateRef = useRef<{
    roomId: string;
    isVirtualized: boolean;
    topSpacerHeight: number;
    startIndex: number;
  } | null>(null);

  useLayoutEffect(() => {
    const prev = prevTopSpacerStateRef.current;
    const el = scrollContainerRef?.current;
    if (prev && el) {
      const delta = computeTopSpacerScrollDelta({
        prevVirtualized: prev.isVirtualized,
        nextVirtualized: virtual.isVirtualized,
        prevTopSpacerHeight: prev.topSpacerHeight,
        nextTopSpacerHeight: virtual.topSpacerHeight,
        prevStartIndex: prev.startIndex,
        nextStartIndex: virtual.startIndex,
        currentScrollTop: el.scrollTop,
        sameRoom: prev.roomId === room.id,
      });
      if (delta !== 0) {
        el.scrollTop = Math.max(0, el.scrollTop + delta);
      }
    }
    prevTopSpacerStateRef.current = {
      roomId: room.id,
      isVirtualized: virtual.isVirtualized,
      topSpacerHeight: virtual.topSpacerHeight,
      startIndex: virtual.startIndex,
    };
  }, [
    room.id,
    scrollContainerRef,
    virtual.isVirtualized,
    virtual.topSpacerHeight,
    virtual.startIndex,
  ]);

  // When a jump/search highlights a message outside the mounted virtual window, scroll it into view.
  useEffect(() => {
    if (!virtual.isVirtualized || !highlightedMessageId || !scrollContainerRef?.current) return;
    const idx = messages.findIndex((m) => m.id === highlightedMessageId);
    if (idx < 0) return;
    const inMainWindow = idx >= virtual.startIndex && idx <= virtual.endIndex;
    const inTail = idx >= virtual.tailStartIndex;
    if (!inMainWindow && !inTail) {
      const targetOffset = virtual.offsets[idx] ?? 0;
      scrollContainerRef.current.scrollTop = Math.max(0, targetOffset - 80);
    }
  }, [highlightedMessageId, messages, scrollContainerRef, virtual.endIndex, virtual.isVirtualized, virtual.offsets, virtual.startIndex, virtual.tailStartIndex]);

  const resolvePersonaForMessage = (msg: ChatMessage): Persona | null => {
    if (msg.personaId && personaMap.has(msg.personaId)) {
      return personaMap.get(msg.personaId) || null;
    }
    if (!isGroup) return room.personas[0] || null;
    if (msg.personaName) {
      return {
        id: msg.personaId || `inline_${msg.id}`,
        name: msg.personaName,
        avatar: msg.personaAvatar || "🤖",
        role: msg.meta?.personaRole || "群成员",
        bio: msg.meta?.personaRole || "群内协作搭档",
        systemPrompt: "",
        accentColor: "#2563EB",
        profileInitialized: true,
      };
    }
    return activePersona;
  };

  const renderMessageAtIndex = (idx: number) => {
    const msg = messages[idx];
    if (!msg) return null;
    {
        const prevMsg = idx > 0 ? messages[idx - 1] : undefined;
        const showDayDivider = shouldShowDayDivider(prevMsg?.createdAt, msg.createdAt);
        const showTimeCluster =
          !showDayDivider && shouldShowWithinDayTimePill(prevMsg?.createdAt, msg.createdAt);

        if (msg.role === "system") {
          const originContext =
            msg.meta?.kind === "group_origin_context" ? msg.meta.originContext : undefined;
          return (
            <React.Fragment key={msg.id}>
              {showDayDivider && (
                <ChatDayDivider label={formatDayDividerLabel(msg.createdAt, language)} />
              )}
              {showTimeCluster && (
                <ChatTimeClusterPill label={formatClockTime(msg.createdAt)} />
              )}
              {originContext && originContext.excerpts?.length > 0 ? (
                <div data-message-id={msg.id}>
                  <GroupOriginContextCard
                    origin={originContext}
                    onOpenOriginRoom={onOpenOriginRoom}
                    onOpenArtifact={onOpenArtifact}
                  />
                </div>
              ) : (
                <div data-message-id={msg.id} className="flex justify-center">
                  <div className="max-w-3xl rounded-2xl bg-slate-200/60 px-3.5 py-1.5 text-center text-[11.5px] leading-relaxed text-slate-500 break-words">
                    {msg.content}
                  </div>
                </div>
              )}
            </React.Fragment>
          );
        }

        const isUser = msg.role === "user";
        const isReviewTopic = msg.meta?.kind === "group_review_topic";
        const isReviewOpinion = msg.meta?.kind === "group_review_opinion";
        const isRestartRecovered =
          !isUser && Boolean(msg.meta?.interactivePrompt?.id?.startsWith("inflight_resume:"));
        const isAbortedReply = !isUser && Boolean(msg.meta?.aborted) && !isRestartRecovered;
        const isTempMsg =
          msg.id.startsWith("temp_") || msg.id.startsWith("reattach_temp_");
        const bubbleRoundPaths =
          !isUser && !isTempMsg ? collectRoundPathsForMessage(msg) : NO_FILE_REFS;
        const isLatestMessage = idx === messages.length - 1 && !isViewingHistoricalSegment;
        const msgPersona = !isUser ? resolvePersonaForMessage(msg) : null;
        const isUnknownMsgPersona = !isGroup && msgPersona?.profileInitialized === false;
        const msgAvatar = msgPersona?.avatar || msg.personaAvatar;

        return (
          <React.Fragment key={msg.id}>
            {showDayDivider && (
              <ChatDayDivider label={formatDayDividerLabel(msg.createdAt, language)} />
            )}
            {showTimeCluster && (
              <ChatTimeClusterPill label={formatClockTime(msg.createdAt)} />
            )}

            <div
              data-message-id={msg.id}
              className={`group/msg flex w-full min-w-0 gap-2.5 rounded-2xl transition-colors duration-300 ${
                isUser ? "flex-row-reverse" : "flex-row"
              } ${
                highlightedMessageId === msg.id
                  ? "bg-blue-50/80 p-2 -mx-2 ring-1 ring-blue-300/80"
                  : ""
              }`}
            >
              {/* Avatar (Click to view WeChat-style Persona Profile) */}
              {isUser ? (
                <div className="tedcub-user-avatar flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-xs font-medium">
                  {t("common.me")}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    if (msgPersona) onOpenPersonaProfile(msgPersona);
                  }}
                  title={`查看 ${msg.personaName || msgPersona?.name || "搭档"} 的资料`}
                  className="h-8 w-8 shrink-0 rounded-xl shadow-2xs transition hover:scale-[1.04]"
                >
                  <PersonaAvatar
                    avatar={msgAvatar}
                    name={msg.personaName || msgPersona?.name}
                    unknown={isUnknownMsgPersona}
                    className="h-8 w-8 rounded-xl"
                    emojiClassName="text-base"
                  />
                </button>
              )}

              {/* Bubble / Article Column (Strict min-w-0 to prevent horizontal overflow) */}
              <div
                className={`flex min-w-0 flex-col ${
                  isUser
                    ? "max-w-[88%] items-end sm:max-w-[84%]"
                    : "flex-1 items-start"
                }`}
              >
                {/* 派单胶囊 / 派单·回执跳转 */}
                {(msg.meta?.source === "dispatch" && msg.meta.fromRoomId) ||
                (msg.meta?.workspaceEvent && msg.meta.targetRoomId) ? (
                  <button
                    type="button"
                    onClick={() =>
                      requestOpenRoom(
                        (msg.meta?.source === "dispatch" ? msg.meta.fromRoomId : msg.meta?.targetRoomId) || "",
                      )
                    }
                    title="点击跳转到对应聊天"
                    className="mb-1 inline-flex max-w-full items-center gap-1 self-start rounded-full border border-rose-200/80 bg-rose-50/80 px-2 py-0.5 text-[10.5px] font-medium text-rose-700 transition hover:bg-rose-100/80"
                    style={isUser ? { alignSelf: "flex-end" } : undefined}
                  >
                    <span className="truncate">
                      {msg.meta?.source === "dispatch"
                        ? `📨 ${msg.meta.fromPersonaName || "主管"} 派单`
                        : msg.meta?.workspaceEvent === "dispatch_out"
                          ? `📨 派单 · ${msg.meta.targetName || ""}`
                          : msg.meta?.workspaceEvent === "dispatch_receipt"
                            ? `📬 回执 · ${msg.meta.targetName || ""}`
                            : `🗂 ${msg.meta?.targetName || "工作区操作"}`}
                    </span>
                    <span>↗</span>
                  </button>
                ) : null}

                {/* Name Row (only show in group or for review cards) */}
                {!isUser && (isGroup || isReviewOpinion) && (
                  <div className="mb-1 flex max-w-full items-center gap-1.5 px-0.5 text-[11px] text-slate-400">
                    <span className="truncate font-medium text-slate-500">
                      {msg.personaName || msgPersona?.name || "搭档"}
                    </span>
                    {isReviewOpinion && (
                      <span className="shrink-0 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-600">
                        {t("chat.crossReviewBadge")}
                      </span>
                    )}
                  </div>
                )}

                {/* Calm single-line collapsible thinking record */}
                {!isUser && msg.meta?.steps && msg.meta.steps.length > 0 && (
                  <ExecutionTimeline
                    steps={msg.meta.steps}
                    sopActivation={msg.meta.sopActivation}
                    totalDurationMs={msg.meta.durationMs}
                  />
                )}

                {/* Attachments above text */}
                <MessageAttachments
                  attachments={msg.attachments}
                  isUser={isUser}
                  onPreviewImage={onPreviewImage}
                  onOpenArtifact={onOpenArtifact}
                />

                {/* Message Body: User right-aligned bubble; AI left-aligned article-style prose */}
                {(() => {
                  if (isUser) {
                    return (
                      <div className="tedcub-user-bubble min-w-0 max-w-full overflow-hidden rounded-2xl px-3.5 py-2.5">
                        {isReviewTopic && (
                          <div className="mb-1 inline-flex items-center gap-1 rounded-full bg-white/18 px-2 py-0.5 text-[10.5px] font-medium text-white/95">
                            <span>📢 @所有人 {t("chat.crossReviewBadge")}</span>
                          </div>
                        )}
                        <CollapsibleUserMessage
                          content={msg.content}
                          onOpenArtifact={onOpenArtifact}
                        />
                      </div>
                    );
                  }

                  const squadParsed = enableSquadPlugin
                    ? extractSquadPlanFromMessage(msg.content, language)
                    : { displayMarkdown: msg.content, plan: null, streamingDraftPending: false };
                  const reviewParsed = enableSquadPlugin
                    ? extractGroupReviewFromMessage(squadParsed.displayMarkdown, language)
                    : {
                        displayMarkdown: squadParsed.displayMarkdown,
                        reviewPlan: null,
                        streamingDraftPending: false,
                      };
                  const displayMarkdown = isRestartRecovered
                    ? formatRestartRecoveredMarkdown(
                        reviewParsed.displayMarkdown,
                        Boolean(msg.meta?.steps && msg.meta.steps.length > 0),
                        language,
                      )
                    : reviewParsed.displayMarkdown;
                  const hasBodyMarkdown = displayMarkdown.trim().length > 0;
                  // Only surface tool-step artifacts that weren't already rendered inline in the message text
                  const stepOnlyArtifacts = onOpenArtifact
                    ? extractArtifactsFromMessage(msg).filter((a) => a.source === "tool-step")
                    : [];
                  const hasSquadCard = Boolean(enableSquadPlugin && squadParsed.plan);

                  if (
                    !isReviewOpinion &&
                    !isReviewTopic &&
                    !hasBodyMarkdown &&
                    !hasSquadCard &&
                    stepOnlyArtifacts.length === 0 &&
                    !isAbortedReply
                  ) {
                    return null;
                  }

                  const recordKey = `${room.id}:${msg.id}`;
                  return (
                    <div
                      className={`min-w-0 ${
                        isReviewOpinion
                          ? "w-full overflow-hidden rounded-2xl border border-indigo-200/80 bg-[#f8fafc] px-4 py-3 text-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
                          : "w-full py-0.5 text-slate-800"
                      }`}
                    >
                      {isReviewTopic && (
                        <div className="mb-1 inline-flex items-center gap-1 rounded-full bg-white/18 px-2 py-0.5 text-[10.5px] font-medium text-white/95">
                          <span>📢 @所有人 {t("chat.crossReviewBadge")}</span>
                        </div>
                      )}
                      {hasBodyMarkdown && (
                        <MarkdownRenderer
                          text={displayMarkdown}
                          onOpenArtifact={onOpenArtifact}
                          fileRefPaths={bubbleRoundPaths}
                        />
                      )}
                      {hasSquadCard && squadParsed.plan && (
                        <SquadDispatchCard
                          recordKey={recordKey}
                          plan={squadParsed.plan}
                          disabled={sending || reviewRunning}
                          onExecute={
                            onExecuteSquadPlan
                              ? (p, sel, rem) => onExecuteSquadPlan(p, sel, recordKey, rem)
                              : undefined
                          }
                          onOpenBoard={onOpenSquadBoard}
                        />
                      )}
                      {onOpenArtifact && stepOnlyArtifacts.length > 0 && (
                        <div
                          className={`flex flex-wrap gap-2 text-[12.5px] ${
                            hasBodyMarkdown
                              ? "mt-2.5 border-t border-slate-200/70 pt-2"
                              : "mt-1"
                          }`}
                        >
                          {stepOnlyArtifacts.slice(0, 6).map((art) => {
                            const cleanName = getCleanFileName(art.path, art.label);
                            return (
                              <InlineFileLink
                                key={art.path}
                                targetPath={art.path}
                                label={cleanName}
                                onOpenArtifact={onOpenArtifact}
                              />
                            );
                          })}
                        </div>
                      )}
                      {isAbortedReply && (
                        <div className="mt-2 inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10.5px] font-medium text-amber-700 ring-1 ring-amber-200/80">
                          <Square className="h-2.5 w-2.5 fill-current" />
                          <span>{t("chat.stoppedBadge")}</span>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Unified Deliverables Strip at Bottom of AI Message (Filename + Preview Thumb + Right-Pane Highlight Sync) */}
                {!isUser && !isTempMsg && onOpenArtifact && (() => {
                  type DeliverableEntry = {
                    key: string;
                    targetPath: string;
                    name: string;
                    kind: "svg" | "html" | "image" | "video" | "model3d" | "code";
                    thumbUri?: string;
                    subtitle: string;
                  };
                  const items: DeliverableEntry[] = [];
                  const seen = new Set<string>();
                  const pushDeliverable = (rawPath: string, actionLabel?: string) => {
                    const cleanPath = String(rawPath || "").trim();
                    if (!cleanPath || /^(data:|diff-preview:|code-preview:|https?:)/i.test(cleanPath)) return;
                    const dedupeKey = cleanPath.replace(/\\/g, "/").toLowerCase();
                    if (seen.has(dedupeKey)) return;
                    const base = cleanPath.replace(/\\/g, "/").split("/").pop() || cleanPath;
                    const ext = base.includes(".") ? base.slice(base.lastIndexOf(".")).toLowerCase() : "";
                    const kind: DeliverableEntry["kind"] =
                      ext === ".svg"
                        ? "svg"
                        : ext === ".html" || ext === ".htm"
                          ? "html"
                          : [".mp4", ".mov", ".webm", ".m4v", ".mkv", ".avi", ".ogv"].includes(ext)
                            ? "video"
                            : [".glb", ".gltf", ".obj", ".stl", ".ply", ".off"].includes(ext)
                              ? "model3d"
                              : [".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif"].includes(ext)
                                ? "image"
                                : "code";
                    // Output dedupe: code files (.ts/.tsx/.js/.mjs/.css/…) never become deliverable
                    // cards — they are surfaced by the right-pane File Tree + Diff instead. Only real
                    // visual/media/3D artifacts (svg / html / image / video / model3d) keep a card here.
                    if (kind === "code") return;
                    seen.add(dedupeKey);
                    items.push({
                      key: cleanPath,
                      targetPath: cleanPath,
                      name: base,
                      kind,
                      thumbUri:
                        kind === "image" || kind === "svg" || kind === "video"
                          ? `/api/artifacts/raw?path=${encodeURIComponent(cleanPath)}`
                          : undefined,
                      subtitle:
                        kind === "svg"
                          ? language === "en" ? "SVG Illustration · Preview & Source" : "矢量图 · 适应窗口 + 源码"
                          : kind === "html"
                            ? language === "en" ? "HTML Visual · Preview & Source" : "交互页面 · 预览 + 源码"
                            : kind === "video"
                              ? language === "en" ? "Video Deliverable · Click to play" : "视频成果 · 点击右侧栏播放"
                              : kind === "model3d"
                                ? language === "en" ? "3D Model · Click for Showroom" : "3D 模型 · 点击右侧栏展厅预览"
                                : kind === "image"
                                  ? language === "en" ? "Image · Click to inspect" : "图片成果 · 点击右侧栏查看"
                                  : language === "en" ? `${actionLabel || "edit"} file` : "代码文件 · 点击查看",
                    });
                  };

                  // 1. Direct file mutations (write_file / edit_file)
                  for (const mut of msg.meta?.fileMutations ?? []) {
                    if (mut?.path) pushDeliverable(mut.path, mut.action);
                  }
                  // 2. Explicit deliverables mentioned in the assistant's reply (attachments, markdown links, text paths).
                  //    Only fall back to tool-step scanning when the reply itself did NOT already list visual/3D outputs,
                  //    preventing read_file / ls / reference-crop logs from polluting the Deliverables card.
                  const explicitExtracted = extractArtifactsFromMessage(msg, { includeToolSteps: false });
                  const priorityOrder = { attachment: 0, "markdown-link": 1, "text-path": 2, "tool-step": 3 };
                  const sortArtifacts = (arr: typeof explicitExtracted) =>
                    [...arr].sort((a, b) => {
                      const rank = (ext: string) =>
                        [".mp4", ".mov", ".webm", ".m4v", ".mkv", ".avi", ".ogv"].includes(ext)
                          ? 0
                          : [".glb", ".gltf", ".obj", ".stl", ".ply", ".off"].includes(ext)
                            ? 1
                            : 2;
                      const ra = rank(a.ext);
                      const rb = rank(b.ext);
                      if (ra !== rb) return ra - rb;
                      return (priorityOrder[a.source] ?? 9) - (priorityOrder[b.source] ?? 9);
                    });
                  for (const art of sortArtifacts(explicitExtracted)) {
                    pushDeliverable(art.path);
                  }

                  const fenceRe = /```(svg|html|htm)\s*\n([\s\S]*?)```/gi;
                  let fm: RegExpExecArray | null;
                  while ((fm = fenceRe.exec(msg.content || "")) !== null) {
                    const lang = fm[1].toLowerCase();
                    const body = fm[2].trim();
                    if (body.length < 24) continue;
                    const isSvg = lang === "svg";
                    const fname = inferCodeBlockFilename(body, isSvg ? "svg" : "html");
                    const finalName = isSvg
                      ? fname.endsWith(".svg") ? fname : "illustration.svg"
                      : fname.endsWith(".html") || fname.endsWith(".htm") ? fname : "preview.html";
                    const vEntry = registerVirtualCodeArtifact(body, isSvg ? "svg" : "html", finalName);
                    if (seen.has(vEntry.virtualPath)) continue;
                    seen.add(vEntry.virtualPath);
                    items.push({
                      key: vEntry.virtualPath,
                      targetPath: vEntry.virtualPath,
                      name: vEntry.filename,
                      kind: isSvg ? "svg" : "html",
                      thumbUri: isSvg
                        ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(body)}`
                        : undefined,
                      subtitle: isSvg
                        ? language === "en" ? "Inline SVG · Click for Right Pane" : "SVG 成果 · 右侧栏预览/源码"
                        : language === "en" ? "Inline HTML · Click for Right Pane" : "HTML 成果 · 右侧栏预览/源码",
                    });
                  }

                  // 3. Fallback: if neither fileMutations nor reply text produced any deliverable, scan safe tool steps
                  if (items.length === 0) {
                    const stepExtracted = extractArtifactsFromMessage(msg, { includeToolSteps: true });
                    for (const art of sortArtifacts(stepExtracted)) {
                      pushDeliverable(art.path);
                    }
                  }

                  if (items.length === 0) return null;
                  const normalizedActive = (activeArtifactPath || "").trim();

                  return (
                    <div className="mt-2 rounded-xl border border-blue-100 bg-blue-50/40 p-2.5">
                      <div className="mb-1.5 flex items-center justify-between text-[10.5px] font-semibold text-blue-900">
                        <span>{language === "en" ? "Deliverables (Click to inspect & highlight)" : "交付成果（点击文件名或预览图 → 右侧栏高亮展示）"}</span>
                        <span className="font-normal text-slate-400">{items.length}</span>
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {items.slice(0, 6).map((item) => {
                          const isHighlighted =
                            Boolean(normalizedActive) &&
                            (normalizedActive === item.targetPath ||
                              normalizedActive.endsWith(`/${encodeURIComponent(item.name)}`) ||
                              normalizedActive.endsWith(`/${item.name}`));
                          return (
                            <button
                              key={item.key}
                              type="button"
                              onClick={() => onOpenArtifact(item.targetPath, item.name)}
                              className={`flex items-center gap-2.5 rounded-xl border p-2 text-left transition ${
                                isHighlighted
                                  ? "border-blue-500 bg-blue-50 ring-2 ring-blue-500/20 shadow-xs"
                                  : "border-slate-200/90 bg-white hover:border-blue-300 hover:bg-blue-50/30"
                              }`}
                            >
                              <div className="relative flex h-10 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200/80 bg-slate-900/95">
                                {item.kind === "video" && item.thumbUri ? (
                                  <>
                                    <video
                                      src={item.thumbUri}
                                      preload="metadata"
                                      muted
                                      playsInline
                                      className="h-full w-full object-cover"
                                    />
                                    <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25 text-[10px] text-white">
                                      ▶
                                    </span>
                                  </>
                                ) : item.thumbUri ? (
                                  <img
                                    src={item.thumbUri}
                                    alt={item.name}
                                    className="h-full w-full bg-white object-contain"
                                  />
                                ) : (
                                  <span className="font-mono text-[9.5px] font-bold uppercase text-sky-300">
                                    {item.kind === "model3d" ? "3D" : item.kind}
                                  </span>
                                )}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={`truncate font-mono text-[11px] font-semibold ${
                                      isHighlighted ? "text-blue-700" : "text-slate-900"
                                    }`}
                                  >
                                    {item.name}
                                  </span>
                                  {isHighlighted && (
                                    <span className="shrink-0 rounded bg-blue-600 px-1 py-0.5 text-[9px] font-semibold text-white">
                                      {language === "en" ? "Active" : "预览中"}
                                    </span>
                                  )}
                                </div>
                                <div className="mt-0.5 truncate text-[10px] text-slate-500">
                                  {item.subtitle}
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}

                {/* Subtle Footer under EVERY bubble: Timestamp + AI Control Actions */}
                <div
                  className={`mt-1 flex flex-wrap items-center gap-1.5 px-0.5 text-[10.5px] text-slate-400 ${
                    isUser ? "flex-row-reverse" : "flex-row"
                  }`}
                >
                  <span
                    className="font-mono"
                    title={formatFullTimestampTooltip(msg.createdAt)}
                  >
                    {formatBubbleTimestamp(msg.createdAt, language)}
                    {msg.meta?.model ? ` · ${msg.meta.model}` : ""}
                  </span>
                  <CopyBubbleButton text={msg.content} alignRight={isUser} />

                  {/* File Mutations Summary: View Diff in Right Pane + One-Click File Rewind */}
                  {!isUser && Array.isArray(msg.meta?.fileMutations) && msg.meta!.fileMutations!.length > 0 && !isTempMsg && (
                    <>
                      {onOpenArtifact && (
                        <button
                          type="button"
                          onClick={() => {
                            const first = msg.meta!.fileMutations![0];
                            if (!first?.path) return;
                            const sp = new URLSearchParams({ path: first.path });
                            if (first.backupPath) sp.set("backupPath", first.backupPath);
                            const base = first.path.replace(/\\/g, "/").split("/").pop() || first.path;
                            onOpenArtifact(`diff-preview://${sp.toString()}`, base);
                          }}
                          title={
                            language === "en"
                              ? "Inspect line-by-line diff in right pane"
                              : "在右侧栏查看红绿 Diff 变更对比"
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-blue-200/80 bg-blue-50/70 px-1.5 py-0.5 text-[10.5px] font-medium text-blue-700 transition hover:bg-blue-100"
                        >
                          <span>{language === "en" ? "View Diff" : "查看 Diff"}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={sending || reviewRunning}
                        onClick={() => onRewindToMessage(msg, "before")}
                      title={
                        language === "en"
                          ? `Modified files:
${msg.meta!.fileMutations!.map((f) => `${f.action}: ${f.path}`).join("\n")}
Click to inspect & rewind`
                          : `本步变更文件：
${msg.meta!.fileMutations!.map((f) => `${f.action}: ${f.path}`).join("\n")}
点击查看并一键回退`
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-amber-200/80 bg-amber-50/70 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-800 transition hover:bg-amber-100 disabled:opacity-50"
                    >
                      <RotateCcw className="h-2.5 w-2.5" />
                      <span>
                        {language === "en"
                          ? `${msg.meta!.fileMutations!.length} file(s) changed · Rewind`
                          : `变更 ${msg.meta!.fileMutations!.length} 个文件 · 回退`}
                      </span>
                    </button>
                    </>
                  )}

                  {/* Jump into the right-pane File Tree filtered to this reply's files (dedupes the old「相关文件」list) */}
                  {!isUser && !isTempMsg && (() => {
                    const roundPaths = bubbleRoundPaths;
                    if (roundPaths.length === 0) return null;
                    return (
                      <button
                        type="button"
                        onClick={() => requestFileTreeFocus({ filter: "round", roundPaths })}
                        title={
                          language === "en"
                            ? "Reveal this reply's files in the right-pane File Tree (This turn)"
                            : "在右栏「文件树 › 本轮」里定位这条回复涉及的文件"
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[10.5px] font-medium text-slate-600 transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
                      >
                        <Folder className="h-2.5 w-2.5" />
                        <span>
                          {language === "en"
                            ? `${roundPaths.length} file(s) · File Tree`
                            : `在文件树查看 ${roundPaths.length} 个文件`}
                        </span>
                      </button>
                    );
                  })()}

                  {/* Unified Rewind / Fork / A/B Compare buttons on messages */}
                  {!isTempMsg && !sending && !reviewRunning && (
                    <>
                      {onForkAtMessage && (
                        <button
                          type="button"
                          onClick={() => onForkAtMessage(msg, "after")}
                          title={
                            language === "en"
                              ? "Fork conversation from this message into a new room"
                              : "从此消息无损分叉出新会话（原会话不受影响）"
                          }
                          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-slate-400 opacity-0 transition hover:bg-violet-50 hover:text-violet-700 group-hover/msg:opacity-100"
                        >
                          <GitBranch className="h-3 w-3" />
                          <span>{language === "en" ? "Fork" : "分叉"}</span>
                        </button>
                      )}
                      {onCompareAtMessage && (
                        <button
                          type="button"
                          onClick={() => onCompareAtMessage(msg)}
                          title={
                            language === "en"
                              ? "Compare two models side by side on this message"
                              : "用两个模型并行 A/B 对比评测此消息"
                          }
                          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-slate-400 opacity-0 transition hover:bg-indigo-50 hover:text-indigo-700 group-hover/msg:opacity-100"
                        >
                          <Columns2 className="h-3 w-3" />
                          <span>{language === "en" ? "A/B" : "对比"}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onRewindToMessage(msg, "before")}
                        title={t("chat.rewindTitle")}
                        className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-slate-400 opacity-0 transition hover:bg-slate-200/60 hover:text-slate-700 group-hover/msg:opacity-100"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>{t("chat.rewind")}</span>
                      </button>
                    </>
                  )}

                  {/* Aborted AI reply shortcut: Continue generation right away */}
                  {isAbortedReply && isLatestMessage && !sending && !reviewRunning && (
                    <button
                      type="button"
                      onClick={() => onContinueAborted(msg)}
                      title={t("chat.continueGenTitle")}
                      className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-white transition hover:bg-slate-800"
                    >
                      <Play className="h-2.5 w-2.5 fill-current" />
                      <span>{t("chat.continueGen")}</span>
                    </button>
                  )}
                </div>
              </div>
              {/* Symmetric right spacer matching the left w-8 avatar + gap-2.5 so AI prose has equal left/right margins */}
              {!isUser && <div className="w-8 shrink-0" aria-hidden="true" />}
            </div>
          </React.Fragment>
        );
    }
  };

  if (!virtual.isVirtualized) {
    return (
      <>
        {messages.map((_, idx) => renderMessageAtIndex(idx))}
      </>
    );
  }

  const windowIndices: number[] = [];
  for (let i = virtual.startIndex; i <= virtual.endIndex; i++) {
    windowIndices.push(i);
  }
  const tailIndices: number[] = [];
  for (let i = virtual.tailStartIndex; i < messages.length; i++) {
    tailIndices.push(i);
  }

  return (
    <>
      {virtual.topSpacerHeight > 0 && (
        <div
          aria-hidden="true"
          data-virtual-spacer="top"
          style={{ height: virtual.topSpacerHeight, flexShrink: 0 }}
        />
      )}
      {windowIndices.map((idx) => {
        const msg = messages[idx];
        if (!msg) return null;
        return (
          <VirtualMessageSlot
            key={msg.id}
            messageId={msg.id}
            onMeasure={virtual.reportHeight}
          >
            {renderMessageAtIndex(idx)}
          </VirtualMessageSlot>
        );
      })}
      {virtual.bottomSpacerHeight > 0 && (
        <div
          aria-hidden="true"
          data-virtual-spacer="bottom"
          style={{ height: virtual.bottomSpacerHeight, flexShrink: 0 }}
        />
      )}
      {tailIndices.map((idx) => {
        const msg = messages[idx];
        if (!msg) return null;
        return (
          <VirtualMessageSlot
            key={msg.id}
            messageId={msg.id}
            onMeasure={virtual.reportHeight}
          >
            {renderMessageAtIndex(idx)}
          </VirtualMessageSlot>
        );
      })}
    </>
  );
});
