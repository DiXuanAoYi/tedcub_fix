import {
  useCallback,
  useMemo,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  type ChatAttachment,
  type ChatMessage,
  type InteractivePromptPayload,
  type VirtualRoom,
} from "../api";
import type { SquadDispatchRunRecord, SquadLiveFlowSnapshot } from "../plugins/squad-board";
import type { AppLanguage } from "../i18n";
import { saveDismissedPromptIds } from "../utils/app-shell-storage";

export interface UseInteractivePromptOptions {
  activeSquadLiveFlow: SquadLiveFlowSnapshot | null;
  dismissedPromptIds: Record<string, boolean>;
  draftMode: boolean;
  handleAbandonSquadFlow: (groupRoomId: string) => void;
  handleResumeSquadFlow: (recordKey: string, mode: "with_latest" | "skip_current") => Promise<void>;
  handleSend: (overrideText?: string, overrideAttachments?: ChatAttachment[], overrideRoom?: VirtualRoom, options?: { forceNewDraft?: boolean }) => Promise<void>;
  language: AppLanguage;
  liveInteractivePrompt: { roomId: string; prompt: InteractivePromptPayload } | null;
  messages: ChatMessage[];
  nextSegId: string | null;
  pausedSquadRecord: SquadDispatchRunRecord | null;
  reviewRunning: boolean;
  selectedRoom: VirtualRoom | null;
  sending: boolean;
  setDismissedPromptIds: Dispatch<SetStateAction<Record<string, boolean>>>;
}

/**
 * 交互提示域（自 App.tsx 5141-5364 整块外迁，P6-P）：
 * activeInteractivePrompt（useMemo）+ handleSubmitInteractivePrompt / handleDismissInteractivePrompt（useCallback）。
 * 三段逐字搬移，依赖数组原样保留。
 */
export function useInteractivePrompt(options: UseInteractivePromptOptions) {
  const { activeSquadLiveFlow, dismissedPromptIds, draftMode, handleAbandonSquadFlow, handleResumeSquadFlow, handleSend, language, liveInteractivePrompt, messages, nextSegId, pausedSquadRecord, reviewRunning, selectedRoom, sending, setDismissedPromptIds } = options;

  const activeInteractivePrompt = useMemo(() => {
    if (draftMode || !selectedRoom || nextSegId || reviewRunning) {
      return null;
    }
    if (sending || activeSquadLiveFlow) {
      if (
        activeSquadLiveFlow?.interactivePrompt &&
        !dismissedPromptIds[activeSquadLiveFlow.interactivePrompt.id]
      ) {
        return activeSquadLiveFlow.interactivePrompt;
      }
      if (
        liveInteractivePrompt &&
        liveInteractivePrompt.roomId === selectedRoom.id &&
        !dismissedPromptIds[liveInteractivePrompt.prompt.id]
      ) {
        return liveInteractivePrompt.prompt;
      }
      return null;
    }
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (m.role === "system") continue;
      if (m.role === "assistant" && m.meta?.interactivePrompt) {
        const prompt = m.meta.interactivePrompt;
        if (!dismissedPromptIds[prompt.id]) {
          return prompt;
        }
        break;
      }
      // Latest non-system message has no LLM-emitted prompt -> fall through to squad breakpoint check
      break;
    }
    if (
      liveInteractivePrompt &&
      liveInteractivePrompt.roomId === selectedRoom.id &&
      !dismissedPromptIds[liveInteractivePrompt.prompt.id]
    ) {
      return liveInteractivePrompt.prompt;
    }

    // Chat-native squad breakpoint confirmation: reuse Tedcub's existing bottom InteractivePromptTray
    // instead of adding redundant top or sidebar banners!
    if (pausedSquadRecord && (pausedSquadRecord.phase === "paused" || pausedSquadRecord.phase === "error")) {
      const bpId = `squad_bp:${pausedSquadRecord.key}:${pausedSquadRecord.updatedAt}`;
      if (dismissedPromptIds[bpId]) return null;
      const isEn = language === "en";
      const isErrorHalt = pausedSquadRecord.phase === "error";
      const pausedIdx = pausedSquadRecord.pausedAtIndex ?? 0;
      const pausedMember = pausedIdx >= 0 ? pausedSquadRecord.members[pausedIdx] : undefined;
      const isGroupRoom = selectedRoom.kind === "group" || selectedRoom.personas.length > 1;
      const isInMemberChat =
        !isGroupRoom &&
        Boolean(pausedMember?.subRoomId && pausedMember.subRoomId === selectedRoom.id);
      const canSkip = pausedIdx >= 0 && pausedIdx < pausedSquadRecord.members.length;
      const doneCount = pausedSquadRecord.members.filter((m) => m.status === "done").length;
      const totalCount = pausedSquadRecord.members.length;
      const memberLabel = pausedMember?.personaName || (isEn ? "next member" : "下一位成员");
      const errDetail = pausedMember?.error || pausedMember?.statusReason;

      const questionText = isInMemberChat
        ? isEn
          ? `Team flow paused at ${memberLabel}. Sync your latest result here and continue the rest of the team?`
          : `群协作已在「${memberLabel}」处暂停，是否带当前最新结果继续推进后续成员？`
        : pausedIdx === -1
          ? isEn
            ? `All members finished (${doneCount}/${totalCount}). Let the Lead wrap up and summarize now?`
            : `全部成员已完成（${doneCount}/${totalCount}），是否立即由主控汇总收尾？`
          : isErrorHalt
            ? isEn
              ? `${memberLabel} halted${errDetail ? ` (${errDetail})` : ""}. How would you like to proceed?`
              : `「${memberLabel}」执行中断${errDetail ? `（${errDetail}）` : ""}，接下来怎么处理？`
            : isEn
              ? `${doneCount}/${totalCount} done. Continue automatically with ${memberLabel}?`
              : `已完成 ${doneCount}/${totalCount}，是否继续由「${memberLabel}」接棒推进？`;

      const options: InteractivePromptPayload["questions"][number]["options"] = [
        {
          id: "resume",
          label: isErrorHalt
            ? isEn
              ? `Retry ${memberLabel} & continue`
              : `重试「${memberLabel}」并继续`
            : isInMemberChat
              ? isEn
                ? "Sync latest & continue flow"
                : "带新结果继续后续流程"
              : pausedIdx === -1
                ? isEn
                  ? "Yes, run Lead wrap-up"
                  : "是，由主控汇总收尾"
                : isEn
                  ? `Yes, continue with ${memberLabel}`
                  : `是，继续由「${memberLabel}」接棒`,
          description: isEn
            ? "Resumes from exact breakpoint without re-running completed steps"
            : "从当前断点无损续跑，不重跑已完成成员",
          recommended: true,
        },
      ];

      if (canSkip) {
        options.push({
          id: "skip",
          label: isEn ? `Skip ${memberLabel}` : `跳过「${memberLabel}」直接下一棒`,
          description: isEn
            ? "Mark this step skipped and hand off to the next member"
            : "跳过当前节点，交给后续成员继续",
        });
      }

      options.push({
        id: "abandon",
        label: isEn ? "No, stay in normal chat" : "先到这里，转回普通聊天",
        description: isEn
          ? "End this auto-pipeline cleanly; you can chat normally anytime"
          : "结束本轮自动流水线，直接在下方正常对话即可",
      });

      const promptPayload: InteractivePromptPayload = {
        id: bpId,
        source: "harness-pi",
        title: isErrorHalt
          ? isEn
            ? "Pipeline Halted"
            : "流程异常停机"
          : isEn
            ? `Progress ${doneCount}/${totalCount}`
            : `进度 ${doneCount}/${totalCount} · 断点确认`,
        questions: [
          {
            id: "squad_bp_action",
            kind: options.length === 2 ? "confirm" : "single",
            question: questionText,
            options,
            allowCustom: false,
          },
        ],
      };
      return promptPayload;
    }
    return null;
  }, [
    draftMode,
    selectedRoom,
    nextSegId,
    sending,
    activeSquadLiveFlow,
    reviewRunning,
    messages,
    dismissedPromptIds,
    liveInteractivePrompt,
    pausedSquadRecord,
    language,
  ]);

  const handleSubmitInteractivePrompt = useCallback(
    async (
      formattedReply: string,
      detail?: { promptId: string; selectedOptionIds: string[]; customText?: string },
    ) => {
      if (detail?.promptId?.startsWith("inflight_resume:")) {
        const picked = detail.selectedOptionIds[0];
        const custom = (detail.customText || "").trim();
        if (picked === "dismiss" && !custom) {
          if (activeInteractivePrompt) {
            const promptId = activeInteractivePrompt.id;
            setDismissedPromptIds((prev) => {
              if (prev[promptId]) return prev;
              const next = { ...prev, [promptId]: true };
              saveDismissedPromptIds(next);
              return next;
            });
          }
          return;
        }
        if (picked === "continue" && !custom) {
          const resumeMsg =
            language === "en"
              ? "Please continue from the interrupted checkpoint above and complete the remaining work without repeating what was already done."
              : "请从上面的中断断点继续完成剩余部分，无需重复已完成的内容。";
          await handleSend(resumeMsg, []);
          return;
        }
        if (custom) {
          await handleSend(custom, []);
          return;
        }
      }
      if (detail?.promptId?.startsWith("squad_bp:") && pausedSquadRecord) {
        const picked = detail.selectedOptionIds[0];
        if (picked === "resume") {
          await handleResumeSquadFlow(pausedSquadRecord.key, "with_latest");
          return;
        }
        if (picked === "skip") {
          await handleResumeSquadFlow(pausedSquadRecord.key, "skip_current");
          return;
        }
        if (picked === "abandon" && pausedSquadRecord.groupRoomId) {
          await handleAbandonSquadFlow(pausedSquadRecord.groupRoomId);
          return;
        }
      }
      if (!formattedReply.trim()) return;
      // Do NOT add prompt.id to dismissedPromptIds here: handleSend synchronously sets
      // sending=true (hiding the tray immediately), and once sent the new user message
      // supersedes the prompt naturally. If sending fails/aborts or the user later rewinds
      // back to this message, the drawer cleanly reappears instead of being permanently suppressed.
      await handleSend(formattedReply, []);
    },
    [handleSend, pausedSquadRecord, handleResumeSquadFlow, handleAbandonSquadFlow],
  );

  const handleDismissInteractivePrompt = useCallback(() => {
    if (!activeInteractivePrompt) return;
    const promptId = activeInteractivePrompt.id;
    setDismissedPromptIds((prev) => {
      if (prev[promptId]) return prev;
      const next = { ...prev, [promptId]: true };
      saveDismissedPromptIds(next);
      return next;
    });
  }, [activeInteractivePrompt]);

  return { activeInteractivePrompt, handleSubmitInteractivePrompt, handleDismissInteractivePrompt };
}
