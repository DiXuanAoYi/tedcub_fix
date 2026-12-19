import { api, type ChatAttachment, type ChatMessage, type VirtualRoom } from "../api";
import { type AppLanguage } from "../i18n";
import { resolveGroupLeadPersonaClient, type SquadLiveFlowSnapshot } from "../plugins/squad-board";
import { shellBridge } from "../shell-bridge";

export interface UseRewindFileAndContinueOptions {
  activeSquadLiveFlow: SquadLiveFlowSnapshot | null;
  handleSend: (overrideText?: string, overrideAttachments?: ChatAttachment[], overrideRoom?: VirtualRoom, options?: { forceNewDraft?: boolean; }) => Promise<void>;
  language: AppLanguage;
  reviewRunning: boolean;
  selectedRoom: VirtualRoom | null;
  sending: boolean;
}

/**
 * 回退文件定位 + 断点续说（自 App.tsx 整块外迁，P6-Q28）：
 * handleRevealRewindFile（9 行 async 箭头函数）+ handleContinueAborted（20 行 async 箭头函数），逐字搬移。
 * 入参含 handleSend（由 useTurnSend 提供，声明在本段之后），故调用点顺延到 useTurnSend(...) 调用之后。
 */
export function useRewindFileAndContinue(options: UseRewindFileAndContinueOptions) {
  const { activeSquadLiveFlow, handleSend, language, reviewRunning, selectedRoom, sending } = options;

  const handleRevealRewindFile = async (filePath: string) => {
    try {
      const okNative = await shellBridge.revealInFileManager(filePath).catch(() => false);
      if (!okNative) {
        await api.revealArtifact(filePath);
      }
    } catch {
      // ignore if path no longer exists
    }
  };

  const handleContinueAborted = async (msg: ChatMessage) => {
    if (!selectedRoom || sending || reviewRunning || Boolean(activeSquadLiveFlow)) return;
    const isGroupRoom = selectedRoom.kind === "group" || selectedRoom.personas.length > 1;
    const continueBase =
      language === "en"
        ? "Please continue directly from where you stopped without repeating what was already output."
        : "请接着你刚才停止的位置继续说完，不要重复已经输出过的内容。";
    if (isGroupRoom && msg.personaName) {
      const lead = resolveGroupLeadPersonaClient(selectedRoom);
      const isSpecificNonLead =
        msg.personaId &&
        (!lead || lead.id !== msg.personaId) &&
        !msg.personaId.startsWith("persona_host_");
      if (isSpecificNonLead) {
        await handleSend(`@${msg.personaName} ${continueBase}`);
        return;
      }
    }
    await handleSend(continueBase);
  };

  return { handleRevealRewindFile, handleContinueAborted };
}
