import { useCallback, type Dispatch, type RefObject, type SetStateAction } from "react";
import { api, type ChatMessage, type HealthInfo, type LlmProviderMode, type LlmSwitchedEvent, type VirtualRoom } from "../api";
import { type LlmHealthMutationPatch } from "../components/llm-settings-form";

export interface UseModelSwitchFeedbackOptions {
  activeRoomId: string;
  activeRoomIdRef: RefObject<string>;
  applyHealthMutationPatch: (patch: LlmHealthMutationPatch) => void;
  draftMode: boolean;
  draftModeRef: RefObject<boolean>;
  health: HealthInfo | null;
  healthGenerationRef: RefObject<number>;
  notifiedNoticeKeysRef: RefObject<Set<string>>;
  pendingRoomNoticesRef: RefObject<Record<string, ChatMessage[]>>;
  rooms: VirtualRoom[];
  setDraftNotices: Dispatch<SetStateAction<string[]>>;
  setHealth: Dispatch<SetStateAction<HealthInfo | null>>;
  setMessages: Dispatch<SetStateAction<ChatMessage[]>>;
  setRooms: Dispatch<SetStateAction<VirtualRoom[]>>;
  upsertFreshRoom: (incoming: VirtualRoom) => void;
}

/**
 * LLM 模型切换反馈域（自 App.tsx 934-1075 整块外迁，P6-Q2）：
 * appendSystemNotice + applyLlmSwitchedEvent + handleQuickSelectModel（均为 useCallback，逐字搬移，依赖数组原样保留）。
 */
export function useModelSwitchFeedback(options: UseModelSwitchFeedbackOptions) {
  const { activeRoomId, activeRoomIdRef, applyHealthMutationPatch, draftMode, draftModeRef, health, healthGenerationRef, notifiedNoticeKeysRef, pendingRoomNoticesRef, rooms, setDraftNotices, setHealth, setMessages, setRooms, upsertFreshRoom } = options;

  const appendSystemNotice = useCallback(
    (content: string, roomId?: string, dedupKey?: string) => {
      const clean = content.trim();
      if (!clean) return;
      if (dedupKey) {
        if (notifiedNoticeKeysRef.current.has(dedupKey)) return;
        notifiedNoticeKeysRef.current.add(dedupKey);
        if (notifiedNoticeKeysRef.current.size > 120) {
          const oldest = notifiedNoticeKeysRef.current.values().next().value;
          if (oldest) notifiedNoticeKeysRef.current.delete(oldest);
        }
      }
      const targetRoomId = roomId ?? (draftModeRef.current ? "" : activeRoomIdRef.current);
      if (!targetRoomId) {
        setDraftNotices((prev) =>
          prev[prev.length - 1] === clean ? prev : [...prev.slice(-2), clean],
        );
        return;
      }
      const existing = pendingRoomNoticesRef.current[targetRoomId] || [];
      const lastPending = existing[existing.length - 1];
      if (
        lastPending &&
        lastPending.content === clean &&
        Date.now() - Date.parse(lastPending.createdAt) < 3_000
      ) {
        return;
      }
      const noticeMsg: ChatMessage = {
        id: `notice_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        segmentId: "seg_notice",
        role: "system",
        content: clean,
        createdAt: new Date().toISOString(),
        estimatedTokens: 0,
        meta: { kind: "client_notice" },
      };
      pendingRoomNoticesRef.current[targetRoomId] = [...existing.slice(-2), noticeMsg];
      if (!draftModeRef.current && activeRoomIdRef.current === targetRoomId) {
        setMessages((prev) => [...prev, noticeMsg]);
      }
    },
    [],
  );

  const applyLlmSwitchedEvent = useCallback((ev: LlmSwitchedEvent) => {
    if (!ev.temporary) {
      if (ev.room) {
        upsertFreshRoom(ev.room);
      } else if (ev.roomId) {
        setRooms((prev) =>
          prev.map((r) =>
            r.id === ev.roomId
              ? {
                  ...r,
                  preferredLlm: {
                    mode: ev.mode,
                    model: ev.model,
                    ...(r.preferredLlm?.mode === ev.mode && r.preferredLlm?.accountId
                      ? { accountId: r.preferredLlm.accountId }
                      : {}),
                    ...(r.preferredLlm?.reasoningEffort
                      ? { reasoningEffort: r.preferredLlm.reasoningEffort }
                      : {}),
                    ...(r.preferredLlm?.mode === ev.mode && typeof r.preferredLlm?.fastMode === "boolean"
                      ? { fastMode: r.preferredLlm.fastMode }
                      : {}),
                  },
                }
              : r,
          ),
        );
      }
    }
    // Server-pushed switch state is newer than any in-flight health poll.
    if (ev.llm || ev.modules || !ev.temporary) {
      healthGenerationRef.current += 1;
    }
    setHealth((prev) => {
      if (!prev) return prev;
      if (ev.temporary) {
        // Temporary single-turn failover: refresh channelHealth & modules WITHOUT overwriting primary mode/model
        if (!ev.llm && !ev.modules) return prev;
        return {
          ...prev,
          llm: ev.llm
            ? {
                ...ev.llm,
                mode: prev.llm.mode,
                model: prev.llm.model,
              }
            : prev.llm,
          modules: ev.modules ?? prev.modules,
        };
      }
      if (ev.llm || ev.modules) {
        return {
          ...prev,
          llm: ev.llm ?? prev.llm,
          modules: ev.modules ?? prev.modules,
        };
      }
      if (
        prev.llm.mode === ev.previousMode &&
        (!ev.previousModel || prev.llm.model === ev.previousModel)
      ) {
        return {
          ...prev,
          llm: {
            ...prev.llm,
            mode: ev.mode,
            model: ev.model,
          },
        };
      }
      return prev;
    });
  }, [upsertFreshRoom]);

  const handleQuickSelectModel = useCallback(
    async (
      modelId: string,
      mode?: LlmProviderMode,
      reasoningEffort?: import("../api").ReasoningEffort,
      fastMode?: boolean,
    ) => {
      if (!health) return;
      const targetRoomId = !draftMode && activeRoomId ? activeRoomId : undefined;
      const activeRoom = targetRoomId ? rooms.find((r) => r.id === targetRoomId) : undefined;
      const targetMode: LlmProviderMode =
        mode ||
        (activeRoom?.preferredLlm?.mode as LlmProviderMode | undefined) ||
        health.llm.mode;
      try {
        const res = await api.updateLlmConfig({
          mode: targetMode,
          model: modelId,
          roomId: targetRoomId,
          ...(reasoningEffort ? { reasoningEffort } : {}),
          ...(typeof fastMode === "boolean" ? { fastMode } : {}),
        });
        if (res.warning) {
          appendSystemNotice(`切换模型提示：${res.warning}`);
        }
        const healthPatch: LlmHealthMutationPatch = { llm: res.llm };
        if (res.modules) {
          healthPatch.modules = res.modules;
          // Only the selected module is affected by a model switch: don't clobber other modules.
          healthPatch.moduleIds = [targetMode];
        }
        if (res.providers) healthPatch.providers = res.providers;
        // Fresh runtime token rule for the newly selected model (auto-matched limit etc.).
        if (res.kernelConfig) healthPatch.kernelConfig = res.kernelConfig;
        if (res.tokenOptimization) healthPatch.tokenOptimization = res.tokenOptimization;
        applyHealthMutationPatch(healthPatch);
        if (res.room) {
          upsertFreshRoom(res.room);
        }
      } catch (err) {
        appendSystemNotice(`切换模型失败：${(err as Error).message}`);
      }
    },
    [health, draftMode, activeRoomId, rooms, appendSystemNotice, applyHealthMutationPatch],
  );

  return { appendSystemNotice, applyLlmSwitchedEvent, handleQuickSelectModel };
}
