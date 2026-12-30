import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Check,
  Hand,
  Pause,
  Play,
  ShieldAlert,
  Unlock,
  X,
} from "lucide-react";
import type {
  BrowserApprovalRequest,
  BrowserControlSnapshot,
} from "../../hooks/useBuiltinBrowserBridge";

interface BrowserAiControlBannerProps {
  activeTabId: string;
  control: BrowserControlSnapshot;
  isEn: boolean;
  agentWorkspaceCount?: number;
  onCleanupAgentWorkspace?: () => void;
  onSelectTab: (tabId: string) => void;
  onTabControl: (
    tabId: string,
    action: "pause" | "resume" | "cancel_handoff" | "release_owner",
  ) => void;
  onResolveApproval: (id: string, decision: "allow" | "deny") => void;
}

function getReasonLabel(
  reason: "login" | "captcha" | "2fa" | "payment" | "draft" | "manual" | "custom",
  isEn: boolean,
): string {
  if (reason === "login") return isEn ? "Sign-in required" : "需要人工登录";
  if (reason === "captcha") return isEn ? "CAPTCHA check" : "需要人工验证";
  if (reason === "2fa") return isEn ? "2FA verification" : "需要二次验证";
  if (reason === "payment") return isEn ? "Payment confirmation" : "涉及支付/结算，请人工操作";
  if (reason === "draft") return isEn ? "Draft ready — human trigger" : "AI 草稿已就绪 · 请人工确认提交";
  if (reason === "manual") return isEn ? "Manual step" : "等待人工操作";
  return isEn ? "Action needed" : "需要你协助";
}

function formatRemainingSec(expiresAt: number, now: number): number {
  return Math.max(0, Math.ceil((expiresAt - now) / 1000));
}

function ApprovalRow({
  approval,
  isEn,
  now,
  onSelectTab,
  onResolve,
}: {
  approval: BrowserApprovalRequest;
  isEn: boolean;
  now: number;
  onSelectTab: (tabId: string) => void;
  onResolve: (id: string, decision: "allow" | "deny") => void;
}) {
  const remainSec = formatRemainingSec(approval.expiresAt, now);
  const who = approval.roomName || approval.roomId || "AI";
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-amber-300/80 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-950">
      <div className="flex min-w-0 flex-1 items-start gap-1.5">
        <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5 font-medium">
            <span>
              {isEn
                ? `${who} requests approval (${approval.tier})`
                : `「${who}」请求执行敏感操作（${approval.tier === "script" ? "脚本" : "提交/交互"}）`}
            </span>
            <span className="rounded bg-amber-200/80 px-1 py-0.5 font-mono text-[10px] text-amber-900">
              {remainSec}s
            </span>
          </div>
          <div className="truncate font-mono text-[10.5px] text-amber-800" title={approval.summary}>
            {approval.summary}
          </div>
          {approval.url && (
            <div className="truncate font-mono text-[10px] text-amber-700/80" title={approval.url}>
              {approval.url}
            </div>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {approval.tabId && (
          <button
            type="button"
            onClick={() => onSelectTab(approval.tabId!)}
            className="rounded border border-amber-300 bg-white/80 px-1.5 py-0.5 text-[10.5px] text-amber-900 hover:bg-white"
          >
            {isEn ? "View tab" : "看标签"}
          </button>
        )}
        <button
          type="button"
          onClick={() => onResolve(approval.id, "allow")}
          className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-0.5 text-[10.5px] font-medium text-white hover:bg-emerald-700"
        >
          <Check className="h-3 w-3" />
          {isEn ? "Allow" : "允许本次"}
        </button>
        <button
          type="button"
          onClick={() => onResolve(approval.id, "deny")}
          className="inline-flex items-center gap-1 rounded border border-rose-200 bg-white px-2 py-0.5 text-[10.5px] font-medium text-rose-700 hover:bg-rose-50"
        >
          <X className="h-3 w-3" />
          {isEn ? "Deny" : "拒绝"}
        </button>
      </div>
    </div>
  );
}

/**
 * Normal-flow AI collaboration banner rendered strictly ABOVE the native WebView viewport
 * so WebView2 bounds automatically shrink below it (zero z-order occlusion).
 */
export function BrowserAiControlBanner({
  activeTabId,
  control,
  isEn,
  agentWorkspaceCount = 0,
  onCleanupAgentWorkspace,
  onSelectTab,
  onTabControl,
  onResolveApproval,
}: BrowserAiControlBannerProps) {
  const [now, setNow] = useState(() => Date.now());
  const hasApprovals = control.approvals.length > 0;

  useEffect(() => {
    if (!hasApprovals) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasApprovals]);

  const activeLock = control.activeLocks.find((l) => l.tabId === activeTabId) || null;
  const activeHandoff = control.handoffs.find((h) => h.tabId === activeTabId) || null;
  const activePaused = control.pausedTabIds.includes(activeTabId);
  const activeOwner = control.tabOwners[activeTabId] || null;
  const bgHandoff = control.handoffs.find((h) => h.tabId !== activeTabId) || null;

  const hasAny =
    hasApprovals ||
    Boolean(activeLock) ||
    Boolean(activeHandoff) ||
    activePaused ||
    Boolean(activeOwner) ||
    Boolean(bgHandoff);

  if (!hasAny) return null;

  return (
    <div className="relative z-20 flex shrink-0 flex-col">
      {/* Pending approval banners (always visible regardless of which tab is focused) */}
      {control.approvals.map((ap) => (
        <ApprovalRow
          key={ap.id}
          approval={ap}
          isEn={isEn}
          now={now}
          onSelectTab={onSelectTab}
          onResolve={onResolveApproval}
        />
      ))}

      {/* Active tab handoff request (login / captcha / 2FA / payment / draft confirmation) */}
      {activeHandoff && (
        <div
          className={
            activeHandoff.reason === "draft"
              ? "flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-amber-300/80 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-950"
              : "flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-violet-300/80 bg-violet-50 px-2.5 py-1.5 text-[11px] text-violet-950"
          }
        >
          <div className="flex min-w-0 flex-1 items-start gap-1.5">
            <Hand
              className={
                activeHandoff.reason === "draft"
                  ? "mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600"
                  : "mt-0.5 h-3.5 w-3.5 shrink-0 text-violet-600"
              }
            />
            <div className="min-w-0 flex-1">
              <div className="font-medium">
                {getReasonLabel(activeHandoff.reason, isEn)}
                {activeHandoff.roomName ? ` · ${activeHandoff.roomName}` : ""}
              </div>
              <div
                className={
                  activeHandoff.reason === "draft"
                    ? "text-[10.5px] text-amber-800"
                    : "text-[10.5px] text-violet-800"
                }
              >
                {activeHandoff.message}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => onTabControl(activeTabId, "resume")}
              className={
                activeHandoff.reason === "draft"
                  ? "inline-flex items-center gap-1 rounded bg-amber-600 px-2 py-0.5 text-[10.5px] font-medium text-white hover:bg-amber-700"
                  : "inline-flex items-center gap-1 rounded bg-violet-600 px-2 py-0.5 text-[10.5px] font-medium text-white hover:bg-violet-700"
              }
            >
              <Play className="h-3 w-3" />
              {activeHandoff.reason === "draft"
                ? isEn
                  ? "Confirmed, resume AI"
                  : "已核对提交，交还给 AI"
                : isEn
                  ? "Done, resume AI"
                  : "已完成，继续交给 AI"}
            </button>
            {activeHandoff.waiting && (
              <button
                type="button"
                onClick={() => onTabControl(activeTabId, "cancel_handoff")}
                className="rounded border border-violet-200 bg-white px-2 py-0.5 text-[10.5px] text-violet-800 hover:bg-violet-100"
              >
                {isEn ? "Keep manual" : "我自行接管"}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Active tab live AI lock status bar */}
      {!activeHandoff && activeLock && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-emerald-300/70 bg-emerald-50/95 px-2.5 py-1 text-[11px] text-emerald-950">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-500" />
            <Bot className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
            <span className="shrink-0 font-medium">
              {isEn
                ? `${activeLock.roomName || "AI"} is operating`
                : `${activeLock.roomName || "AI 搭档"} 正在操作`}
            </span>
            <span className="min-w-0 truncate font-mono text-[10.5px] text-emerald-800">
              {activeLock.summary}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onTabControl(activeTabId, "pause")}
            className="inline-flex shrink-0 items-center gap-1 rounded border border-emerald-300 bg-white px-2 py-0.5 text-[10.5px] font-medium text-emerald-900 hover:bg-emerald-100"
          >
            <Pause className="h-3 w-3" />
            {isEn ? "Pause / Take over" : "暂停 / 接管"}
          </button>
        </div>
      )}

      {/* Active tab user-paused state */}
      {!activeHandoff && !activeLock && activePaused && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-sky-200 bg-sky-50 px-2.5 py-1 text-[11px] text-sky-900">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <Hand className="h-3.5 w-3.5 shrink-0 text-sky-600" />
            <span className="truncate">
              {isEn
                ? "You have taken over this tab (AI write actions paused)."
                : "你已接管此标签页（AI 写入操作已暂停，读取不受影响）。"}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onTabControl(activeTabId, "resume")}
            className="inline-flex shrink-0 items-center gap-1 rounded bg-sky-600 px-2 py-0.5 text-[10.5px] font-medium text-white hover:bg-sky-700"
          >
            <Play className="h-3 w-3" />
            {isEn ? "Hand back to AI" : "交还给 AI"}
          </button>
        </div>
      )}

      {/* Quiet room ownership strip when tab is bound to a partner and idle */}
      {!activeHandoff && !activeLock && !activePaused && activeOwner && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50/90 px-2.5 py-0.5 text-[10.5px] text-slate-600">
          <div className="flex min-w-0 items-center gap-1.5">
            <Bot className="h-3 w-3 shrink-0 text-slate-400" />
            <span className="truncate">
              {isEn
                ? `Dedicated to room: ${activeOwner.roomName || activeOwner.roomId}`
                : `专属绑定搭档：${activeOwner.roomName || activeOwner.roomId}（防多房间互踩）`}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => onTabControl(activeTabId, "pause")}
              className="rounded px-1.5 py-0.5 text-[10px] text-slate-600 hover:bg-slate-200/70"
            >
              {isEn ? "Take over" : "接管"}
            </button>
            <button
              type="button"
              onClick={() => onTabControl(activeTabId, "release_owner")}
              className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] text-slate-500 hover:bg-slate-200/70 hover:text-slate-800"
              title={isEn ? "Unbind room ownership" : "解除房间归属绑定"}
            >
              <Unlock className="h-2.5 w-2.5" />
              {isEn ? "Unbind" : "解绑"}
            </button>
          </div>
        </div>
      )}

      {/* External MCP client live activity & Amber Agent Workspace strip */}
      {(control.externalClients && control.externalClients.length > 0) && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[10.5px] text-amber-800 dark:text-amber-200">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-amber-500" />
            <span className="truncate font-medium">
              {isEn
                ? `External MCP (${control.externalClients[0].clientName}): ${control.externalClients[0].lastAction}`
                : `外部 CLI MCP (${control.externalClients[0].clientName}) 正在执行：${control.externalClients[0].lastAction}`}
              {control.externalClients[0].profileId ? ` · Profile: ${control.externalClients[0].profileId}` : ""}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {control.externalClients[0].tabId && (
              <button
                type="button"
                onClick={() => onSelectTab(control.externalClients![0].tabId!)}
                className="rounded border border-amber-500/40 px-1.5 py-0.5 text-[10px] hover:bg-amber-500/20"
              >
                {isEn ? "View" : "查看"}
              </button>
            )}
            {agentWorkspaceCount > 0 && onCleanupAgentWorkspace && (
              <button
                type="button"
                onClick={onCleanupAgentWorkspace}
                className="rounded border border-amber-500/40 px-1.5 py-0.5 text-[10px] hover:bg-amber-500/20"
              >
                {isEn ? `Clear AI (${agentWorkspaceCount})` : `清理 AI 标签 (${agentWorkspaceCount})`}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Compact alert if another background tab needs human handoff */}
      {bgHandoff && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-violet-200 bg-violet-50/70 px-2.5 py-1 text-[10.5px] text-violet-900">
          <div className="flex min-w-0 items-center gap-1.5">
            <AlertTriangle className="h-3 w-3 shrink-0 text-violet-600" />
            <span className="truncate">
              {isEn
                ? `Background tab needs attention: ${getReasonLabel(bgHandoff.reason, true)}`
                : `后台标签页等待处理：${getReasonLabel(bgHandoff.reason, false)}`}
              {bgHandoff.roomName ? ` · ${bgHandoff.roomName}` : ""}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onSelectTab(bgHandoff.tabId)}
            className="shrink-0 font-medium text-violet-700 underline underline-offset-2 hover:text-violet-950"
          >
            {isEn ? "Switch" : "切过去"}
          </button>
        </div>
      )}
    </div>
  );
}
