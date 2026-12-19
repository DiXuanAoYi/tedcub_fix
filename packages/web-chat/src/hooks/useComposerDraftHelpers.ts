import { useCallback, type Dispatch, type RefObject, type SetStateAction } from "react";
import { type ChatAttachment } from "../api";
import { clearDraftForKey, getComposerDraftKey, isSystemSquadDispatchText, readDraftAttachments, readDraftText, writeDraftAttachments, writeDraftText } from "../utils/composer-drafts";

export interface UseComposerDraftHelpersOptions {
  activeRoomIdRef: RefObject<string>;
  draftAttachmentsMemoryRef: RefObject<Record<string, ChatAttachment[]>>;
  draftModeRef: RefObject<boolean>;
  draftTextMemoryRef: RefObject<Record<string, string>>;
  setAttachments: Dispatch<SetStateAction<ChatAttachment[]>>;
  setInputText: Dispatch<SetStateAction<string>>;
}

/**
 * 按房间 / 角色持久化未发送草稿（文本 + 附件）的读写域（自 App.tsx 整块外迁，P6-Q26）：
 * getCurrentActiveDraftKey + loadComposerDraftForKey + setDraftTextForKey + setDraftAttachmentsForKey + clearComposerDraftForKey（均为 useCallback，逐字搬移，依赖数组原样保留）。
 */
export function useComposerDraftHelpers(options: UseComposerDraftHelpersOptions) {
  const { activeRoomIdRef, draftAttachmentsMemoryRef, draftModeRef, draftTextMemoryRef, setAttachments, setInputText } = options;

  const getCurrentActiveDraftKey = useCallback(
    () => getComposerDraftKey(activeRoomIdRef.current, draftModeRef.current),
    [],
  );
  const loadComposerDraftForKey = useCallback((draftKey: string) => {
    setInputText(readDraftText(draftKey, draftTextMemoryRef.current));
    setAttachments(readDraftAttachments(draftKey, draftAttachmentsMemoryRef.current));
  }, []);
  const setDraftTextForKey = useCallback(
    (draftKey: string, val: string) => {
      writeDraftText(draftKey, val, draftTextMemoryRef.current);
      if (getCurrentActiveDraftKey() === draftKey) {
        setInputText(isSystemSquadDispatchText(val) ? "" : val);
      }
    },
    [getCurrentActiveDraftKey],
  );
  const setDraftAttachmentsForKey = useCallback(
    (
      draftKey: string,
      nextOrUpdater: ChatAttachment[] | ((prev: ChatAttachment[]) => ChatAttachment[]),
    ) => {
      const prev = readDraftAttachments(draftKey, draftAttachmentsMemoryRef.current);
      const next = typeof nextOrUpdater === "function" ? nextOrUpdater(prev) : nextOrUpdater;
      writeDraftAttachments(draftKey, next, draftAttachmentsMemoryRef.current);
      if (getCurrentActiveDraftKey() === draftKey) {
        setAttachments(readDraftAttachments(draftKey, draftAttachmentsMemoryRef.current));
      }
    },
    [getCurrentActiveDraftKey],
  );
  const clearComposerDraftForKey = useCallback(
    (draftKey: string) => {
      clearDraftForKey(
        draftKey,
        draftTextMemoryRef.current,
        draftAttachmentsMemoryRef.current,
      );
      if (getCurrentActiveDraftKey() === draftKey) {
        setInputText("");
        setAttachments([]);
      }
    },
    [getCurrentActiveDraftKey],
  );

  return { getCurrentActiveDraftKey, loadComposerDraftForKey, setDraftTextForKey, setDraftAttachmentsForKey, clearComposerDraftForKey };
}
