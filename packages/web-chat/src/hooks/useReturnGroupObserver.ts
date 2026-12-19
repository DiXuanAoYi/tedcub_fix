import { useMemo } from "react";
import { type VirtualRoom } from "../api";
import { findLatestSquadRecordForRoom, isAutoConjuredHostPersona, isEphemeralSquadPersona } from "../plugins/squad-board";

export interface UseReturnGroupObserverOptions {
  draftMode: boolean;
  preferredSquadGroupId: string | null;
  rooms: VirtualRoom[];
  selectedRoom: VirtualRoom | null;
}

/**
 * 返回群归属观察（observeReturnGroup，useMemo，自 App.tsx 整块外迁，P6-Q7）：
 * 函数体与依赖数组逐字搬移。
 */
export function useReturnGroupObserver(options: UseReturnGroupObserverOptions) {
  const { draftMode, preferredSquadGroupId, rooms, selectedRoom } = options;

  const observeReturnGroup = useMemo<{ id: string; name: string } | null>(() => {
    if (draftMode || !selectedRoom || selectedRoom.kind === "group" || selectedRoom.personas.length > 1) {
      return null;
    }
    const activeGroups = rooms.filter(
      (r) => !r.archived && (r.kind === "group" || r.personas.length > 1),
    );
    if (activeGroups.length === 0) return null;
    const primary =
      selectedRoom.personas.find((p) => p.id === selectedRoom.primaryPersonaId) ||
      selectedRoom.personas[0];
    if (!primary) return null;

    const isHiddenChild =
      Boolean(selectedRoom.parentGroupId) &&
      activeGroups.some((g) => g.id === selectedRoom.parentGroupId);
    const isHiddenTempSpoke =
      primary.inContacts !== true &&
      (isEphemeralSquadPersona(primary) || isAutoConjuredHostPersona(primary)) &&
      (activeGroups.some((g) => g.personas.some((p) => p.id === primary.id)) ||
        !selectedRoom.userInitiatedDirect);

    if (!isHiddenChild && !isHiddenTempSpoke) {
      return null;
    }
    const containsPrimary = (g: VirtualRoom) => g.personas.some((p) => p.id === primary.id);
    if (preferredSquadGroupId) {
      const preferred = activeGroups.find(
        (g) => g.id === preferredSquadGroupId && containsPrimary(g),
      );
      if (preferred) return { id: preferred.id, name: preferred.name };
    }
    const latestRec = findLatestSquadRecordForRoom(selectedRoom.id);
    if (latestRec?.groupRoomId) {
      const recGroup = activeGroups.find((g) => g.id === latestRec.groupRoomId);
      if (recGroup) return { id: recGroup.id, name: recGroup.name };
    }
    const matching = activeGroups
      .filter(containsPrimary)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    if (matching.length > 0) {
      return { id: matching[0].id, name: matching[0].name };
    }
    if (selectedRoom.parentGroupId) {
      const parent = activeGroups.find((g) => g.id === selectedRoom.parentGroupId);
      if (parent) return { id: parent.id, name: parent.name };
    }
    return null;
  }, [draftMode, selectedRoom, rooms, preferredSquadGroupId]);

  return { observeReturnGroup };
}
