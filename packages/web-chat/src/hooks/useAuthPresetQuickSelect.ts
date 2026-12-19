import { useCallback, type Dispatch, type SetStateAction } from "react";
import { api, type PermissionProfilePreset, type VirtualRoom } from "../api";

export interface UseAuthPresetQuickSelectOptions {
  activeRoomId: string;
  appendSystemNotice: (content: string, roomId?: string, dedupKey?: string) => void;
  draftMode: boolean;
  setDraftAuthPreset: Dispatch<SetStateAction<PermissionProfilePreset | null>>;
  upsertFreshRoom: (incoming: VirtualRoom) => void;
}

/**
 * 快捷切换本聊天权限预设（handleQuickSelectAuthPreset，useCallback，自 App.tsx 整块外迁，P6-Q24）：
 * 函数体与依赖数组逐字搬移。
 */
export function useAuthPresetQuickSelect(options: UseAuthPresetQuickSelectOptions) {
  const { activeRoomId, appendSystemNotice, draftMode, setDraftAuthPreset, upsertFreshRoom } = options;

  const handleQuickSelectAuthPreset = useCallback(
    async (preset: PermissionProfilePreset) => {
      if (draftMode || !activeRoomId) {
        setDraftAuthPreset(preset);
        return;
      }
      try {
        const res = await api.updateRoomAuth(activeRoomId, { preset });
        if (res.room) {
          upsertFreshRoom(res.room);
        }
      } catch (err) {
        appendSystemNotice(`切换本聊天权限失败：${(err as Error).message}`, activeRoomId);
      }
    },
    [draftMode, activeRoomId, appendSystemNotice],
  );

  return { handleQuickSelectAuthPreset };
}
