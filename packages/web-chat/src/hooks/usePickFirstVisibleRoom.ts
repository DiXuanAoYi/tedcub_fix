import { useCallback } from "react";
import { type VirtualRoom } from "../api";

export interface UsePickFirstVisibleRoomOptions {
}

/**
 * 兜底可见房间挑选（pickFirstVisibleRoom，useCallback，自 App.tsx 整块外迁，P6-Q23）：
 * 函数体与依赖数组逐字搬移。
 */
export function usePickFirstVisibleRoom(options: UsePickFirstVisibleRoomOptions) {
  const {  } = options;

  const pickFirstVisibleRoom = useCallback((allRooms: VirtualRoom[], excludeId?: string) => {
    const activeGroups = allRooms.filter((r) => r.kind === "group" && !r.archived);
    const groupIds = new Set(activeGroups.map((r) => r.id));
    const activeGroupMemberIds = new Set<string>();
    for (const g of activeGroups) {
      for (const p of g.personas) activeGroupMemberIds.add(p.id);
    }
    return (
      allRooms.find((r) => {
        if (r.id === excludeId || r.archived) return false;
        if (r.kind === "direct" && r.parentGroupId && groupIds.has(r.parentGroupId)) return false;
        if (r.kind === "direct") {
          const primary = r.personas.find((p) => p.id === r.primaryPersonaId) || r.personas[0];
          const isBackgroundGroupRole =
            Boolean(primary) &&
            (primary!.id.startsWith("persona_host_") ||
              (primary!.systemPrompt || "").includes("<!-- tedcub:squad-delegate -->"));
          if (isBackgroundGroupRole && primary!.inContacts !== true) {
            if (activeGroupMemberIds.has(primary!.id) || !r.userInitiatedDirect) {
              return false;
            }
          }
        }
        return true;
      }) || null
    );
  }, []);

  return { pickFirstVisibleRoom };
}
