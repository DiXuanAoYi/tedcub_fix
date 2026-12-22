import { useCallback, type RefObject, type Dispatch, type SetStateAction } from "react";
import { api, type ChatMessage, type Persona, type VirtualRoom } from "../api";
import type { AppLanguage } from "../i18n";
import { mergeFreshRoomSnapshot } from "../utils/room-status";
import type { RailSectionId, SelectedContactRef } from "../workspace-state";

export interface UseRoomAdminActionsOptions {
  activeRailRef: React.RefObject<RailSectionId>;
  activeRoomId: string;
  activeRoomIdRef: React.RefObject<string>;
  activeTurnRoomIdRef: React.RefObject<string>;
  appendSystemNotice: (content: string, roomId?: string, dedupKey?: string) => void;
  batchCleaningContacts: boolean;
  batchCreatingGroup: boolean;
  batchDeletingRooms: boolean;
  batchGroupNameDraft: string;
  clearComposerDraftForKey: (draftKey: string) => void;
  clearForegroundTurnState: () => void;
  clearLastRewindForRoom: (roomId?: string | null) => void;
  clearLiveRoomTurnStatus: (roomId: string) => void;
  clearUnreadRoomStatus: (roomId: string) => void;
  confirmBatchCleanContacts: { rooms: VirtualRoom[]; personas: Persona[]; onDone?: () => void; } | null;
  confirmBatchCreateGroup: { rooms: VirtualRoom[]; personas: Persona[]; onDone?: () => void; } | null;
  confirmBatchDeleteRooms: { rooms: VirtualRoom[]; onDone?: () => void; } | null;
  confirmDeleteRoom: VirtualRoom | null;
  deletingRoom: boolean;
  detachForegroundTurnToBackground: () => void;
  draftModeRef: React.RefObject<boolean>;
  handleStartDraft: (prefillText?: string, options?: { skipDetach?: boolean; }) => void;
  invalidateRoomMessagesCache: (roomId?: string | null) => void;
  language: AppLanguage;
  liveRoomRunIdsRef: React.RefObject<Record<string, string>>;
  loadComposerDraftForKey: (draftKey: string) => void;
  pendingPinByRoomRef: React.RefObject<Record<string, { pinned: boolean; token: number; }>>;
  pendingRoomNoticesRef: React.RefObject<Record<string, ChatMessage[]>>;
  personas: Persona[];
  pickFirstVisibleRoom: (allRooms: VirtualRoom[], excludeId?: string) => VirtualRoom | null;
  reviewRunning: boolean;
  rooms: VirtualRoom[];
  roomsRef: React.RefObject<VirtualRoom[]>;
  selectedContact: SelectedContactRef | null;
  sending: boolean;
  setActiveRoomId: React.Dispatch<React.SetStateAction<string>>;
  setBatchCleaningContacts: React.Dispatch<React.SetStateAction<boolean>>;
  setBatchCreatingGroup: React.Dispatch<React.SetStateAction<boolean>>;
  setBatchDeletingRooms: React.Dispatch<React.SetStateAction<boolean>>;
  setBatchGroupNameDraft: React.Dispatch<React.SetStateAction<string>>;
  setConfirmBatchCleanContacts: React.Dispatch<React.SetStateAction<{ rooms: VirtualRoom[]; personas: Persona[]; onDone?: () => void; } | null>>;
  setConfirmBatchCreateGroup: React.Dispatch<React.SetStateAction<{ rooms: VirtualRoom[]; personas: Persona[]; onDone?: () => void; } | null>>;
  setConfirmBatchDeleteRooms: React.Dispatch<React.SetStateAction<{ rooms: VirtualRoom[]; onDone?: () => void; } | null>>;
  setConfirmDeleteRoom: React.Dispatch<React.SetStateAction<VirtualRoom | null>>;
  setDeleteRoomError: React.Dispatch<React.SetStateAction<string | null>>;
  setDeletingRoom: React.Dispatch<React.SetStateAction<boolean>>;
  setDraftMode: React.Dispatch<React.SetStateAction<boolean>>;
  setDraftNotices: React.Dispatch<React.SetStateAction<string[]>>;
  setMobileSidebarOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setPersonas: React.Dispatch<React.SetStateAction<Persona[]>>;
  setRooms: React.Dispatch<React.SetStateAction<VirtualRoom[]>>;
  setSelectedContact: React.Dispatch<React.SetStateAction<SelectedContactRef | null>>;
  upsertFreshRoom: (incoming: VirtualRoom) => void;
  onRoomDeletedUndoable?: (room: VirtualRoom) => void;
}

/**
 * Room admin / batch-confirm action domain（自 App.tsx 4584-4978 整块外迁，P6-K）。
 * 语义、依赖顺序与回调引用逐字保持，不改变行为。
 */
export function useRoomAdminActions(options: UseRoomAdminActionsOptions) {
  const {
activeRailRef, activeRoomId, activeRoomIdRef, activeTurnRoomIdRef, appendSystemNotice, batchCleaningContacts, batchCreatingGroup, batchDeletingRooms, batchGroupNameDraft, clearComposerDraftForKey, clearForegroundTurnState, clearLastRewindForRoom, clearLiveRoomTurnStatus, clearUnreadRoomStatus, confirmBatchCleanContacts, confirmBatchCreateGroup, confirmBatchDeleteRooms, confirmDeleteRoom, deletingRoom, detachForegroundTurnToBackground, draftModeRef, handleStartDraft, invalidateRoomMessagesCache, language, liveRoomRunIdsRef, loadComposerDraftForKey, pendingPinByRoomRef, pendingRoomNoticesRef, personas, pickFirstVisibleRoom, reviewRunning, rooms, roomsRef, selectedContact, sending, setActiveRoomId, setBatchCleaningContacts, setBatchCreatingGroup, setBatchDeletingRooms, setBatchGroupNameDraft, setConfirmBatchCleanContacts, setConfirmBatchCreateGroup, setConfirmBatchDeleteRooms, setConfirmDeleteRoom, setDeleteRoomError, setDeletingRoom, setDraftMode, setDraftNotices, setMobileSidebarOpen, setPersonas, setRooms, setSelectedContact, upsertFreshRoom, onRoomDeletedUndoable
  } = options;

  const cleanupRemovedRoomState = useCallback(
    (roomId: string) => {
      invalidateRoomMessagesCache(roomId);
      clearLastRewindForRoom(roomId);
      clearUnreadRoomStatus(roomId);
      clearLiveRoomTurnStatus(roomId);
      delete liveRoomRunIdsRef.current[roomId];
      delete pendingRoomNoticesRef.current[roomId];
      clearComposerDraftForKey(roomId);
    },
    [
      invalidateRoomMessagesCache,
      clearLastRewindForRoom,
      clearUnreadRoomStatus,
      clearLiveRoomTurnStatus,
      clearComposerDraftForKey,
    ],
  );

  const evacuateRemovedRoomsIfActive = useCallback(
    (removedIds: Set<string>, remainingRooms: VirtualRoom[]) => {
      const currentActiveRoomId = activeRoomIdRef.current;
      if (removedIds.has(currentActiveRoomId) || removedIds.has(activeTurnRoomIdRef.current)) {
        clearForegroundTurnState();
      }
      if (removedIds.has(currentActiveRoomId) && !draftModeRef.current) {
        const next = pickFirstVisibleRoom(remainingRooms, currentActiveRoomId);
        if (next) {
          clearUnreadRoomStatus(next.id);
          setActiveRoomId(next.id);
          setDraftMode(false);
          setDraftNotices([]);
          loadComposerDraftForKey(next.id);
        } else {
          handleStartDraft("", { skipDetach: true });
        }
      }
    },
    [
      clearForegroundTurnState,
      pickFirstVisibleRoom,
      clearUnreadRoomStatus,
      loadComposerDraftForKey,
      handleStartDraft,
    ],
  );

  const applyExternalRoomUpdated = useCallback(
    (updatedRoom: VirtualRoom) => {
      const prevRooms = roomsRef.current;
      const prevRoom = prevRooms.find((r) => r.id === updatedRoom.id) || undefined;
      const pendingPin = pendingPinByRoomRef.current[updatedRoom.id]?.pinned;
      const merged = mergeFreshRoomSnapshot(
        prevRoom,
        updatedRoom,
        pendingPin !== undefined ? { pendingPin } : undefined,
      );
      const nextRooms = prevRoom
        ? prevRooms.map((r) => (r.id === updatedRoom.id ? merged : r))
        : [merged, ...prevRooms];
      upsertFreshRoom(updatedRoom);
      if (merged.personas.length > 0) {
        setPersonas((prev) => {
          const byId = new Map(prev.map((p) => [p.id, p]));
          for (const p of merged.personas) byId.set(p.id, p);
          return Array.from(byId.values());
        });
      }
      if (merged.clearedTs && merged.clearedTs !== prevRoom?.clearedTs) {
        invalidateRoomMessagesCache(merged.id);
      }
      if (merged.archived && !prevRoom?.archived) {
        cleanupRemovedRoomState(merged.id);
        evacuateRemovedRoomsIfActive(new Set([merged.id]), nextRooms);
      }
    },
    [upsertFreshRoom, invalidateRoomMessagesCache, cleanupRemovedRoomState, evacuateRemovedRoomsIfActive],
  );

  const applyExternalRoomDeleted = useCallback(
    (roomId: string) => {
      const prevRooms = roomsRef.current;
      const deletedRoom = prevRooms.find((r) => r.id === roomId) || null;
      const nextRooms = prevRooms.filter((r) => r.id !== roomId);
      setRooms((prev) => (prev.some((r) => r.id === roomId) ? prev.filter((r) => r.id !== roomId) : prev));
      if (deletedRoom) {
        const deletedPersonaIds = new Set<string>();
        if (deletedRoom.primaryPersonaId) deletedPersonaIds.add(deletedRoom.primaryPersonaId);
        for (const p of deletedRoom.personas) deletedPersonaIds.add(p.id);
        if (deletedPersonaIds.size > 0) {
          const stillReferenced = new Set<string>();
          for (const r of nextRooms) {
            if (r.primaryPersonaId) stillReferenced.add(r.primaryPersonaId);
            for (const p of r.personas) stillReferenced.add(p.id);
          }
          setPersonas((prev) => {
            const filtered = prev.filter(
              (p) => !deletedPersonaIds.has(p.id) || p.inContacts === true || stillReferenced.has(p.id),
            );
            return filtered.length === prev.length ? prev : filtered;
          });
        }
      }
      cleanupRemovedRoomState(roomId);
      evacuateRemovedRoomsIfActive(new Set([roomId]), nextRooms);
    },
    [cleanupRemovedRoomState, evacuateRemovedRoomsIfActive],
  );

  const handleConfirmDeleteRoom = async () => {
    if (!confirmDeleteRoom || deletingRoom) return;
    const target = confirmDeleteRoom;
    setDeletingRoom(true);
    setDeleteRoomError(null);
    try {
      const res = await api.clearRoomChat(target.id);
      setConfirmDeleteRoom(null);
      setDeleteRoomError(null);
      setRooms(res.rooms);
      setPersonas(res.personas);
      cleanupRemovedRoomState(target.id);
      evacuateRemovedRoomsIfActive(new Set([target.id]), res.rooms);
      onRoomDeletedUndoable?.(target);
    } catch (err) {
      setDeleteRoomError(
        language === "en"
          ? `Failed to delete chat: ${(err as Error).message}`
          : `删除失败：${(err as Error).message}`,
      );
    } finally {
      setDeletingRoom(false);
    }
  };

  const handleConfirmBatchDeleteRooms = async () => {
    if (!confirmBatchDeleteRooms || batchDeletingRooms) return;
    const { rooms: targets, onDone } = confirmBatchDeleteRooms;
    if (targets.length === 0) {
      setConfirmBatchDeleteRooms(null);
      return;
    }
    setBatchDeletingRooms(true);
    try {
      let latestRooms: VirtualRoom[] = rooms;
      const deletedIds = new Set<string>();
      for (const target of targets) {
        try {
          const res = await api.deleteRoom(target.id);
          latestRooms = res.rooms;
          deletedIds.add(target.id);
        } catch {
          // continue deleting remaining selected items cleanly
        }
      }
      setRooms(latestRooms);
      for (const rid of deletedIds) {
        cleanupRemovedRoomState(rid);
      }
      evacuateRemovedRoomsIfActive(deletedIds, latestRooms);
      setConfirmBatchDeleteRooms(null);
      onDone?.();
    } finally {
      setBatchDeletingRooms(false);
    }
  };

  const handleConfirmBatchCreateGroup = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!confirmBatchCreateGroup || batchCreatingGroup) return;
    const { personas: targetPersonas, onDone } = confirmBatchCreateGroup;
    const personaIds = Array.from(new Set(targetPersonas.map((p) => p.id).filter(Boolean)));
    if (personaIds.length === 0) {
      setConfirmBatchCreateGroup(null);
      return;
    }
    setBatchCreatingGroup(true);
    try {
      const created = await api.createGroup({
        name: batchGroupNameDraft.trim() || undefined,
        personaIds,
      });
      setRooms(created.rooms);
      if ((sending || reviewRunning) && created.room.id !== activeRoomId) {
        detachForegroundTurnToBackground();
      }
      clearUnreadRoomStatus(created.room.id);
      setDraftMode(false);
      setDraftNotices([]);
      setActiveRoomId(created.room.id);
      loadComposerDraftForKey(created.room.id);
      setMobileSidebarOpen(false);
      setConfirmBatchCreateGroup(null);
      setBatchGroupNameDraft("");
      onDone?.();
    } catch (err) {
      appendSystemNotice(
        language === "en"
          ? `Failed to create group: ${(err as Error).message}`
          : `建群失败：${(err as Error).message}`,
      );
    } finally {
      setBatchCreatingGroup(false);
    }
  };

  const handleConfirmBatchCleanContacts = async () => {
    if (!confirmBatchCleanContacts || batchCleaningContacts) return;
    const { rooms: targetRooms, personas: targetPersonas, onDone } = confirmBatchCleanContacts;
    if (targetRooms.length === 0 && targetPersonas.length === 0) {
      setConfirmBatchCleanContacts(null);
      return;
    }
    setBatchCleaningContacts(true);
    try {
      let latestRooms: VirtualRoom[] = rooms;
      let latestPersonas: Persona[] = personas;
      const removedRoomIds = new Set<string>();
      const removedPersonaIds = new Set<string>();

      for (const persona of targetPersonas) {
        try {
          const res = await api.unfollowPersona(persona.id);
          const remainingIds = new Set(res.rooms.map((r) => r.id));
          for (const r of latestRooms) {
            if (
              !remainingIds.has(r.id) ||
              (r.kind !== "group" &&
                (r.primaryPersonaId === persona.id || r.personas[0]?.id === persona.id))
            ) {
              removedRoomIds.add(r.id);
            }
          }
          latestRooms = res.rooms;
          latestPersonas = res.personas;
          removedPersonaIds.add(persona.id);
        } catch {
          // continue cleaning remaining items
        }
      }

      for (const group of targetRooms) {
        try {
          const res = await api.deleteRoom(group.id);
          latestRooms = res.rooms;
          removedRoomIds.add(group.id);
        } catch {
          // continue cleaning remaining items
        }
      }

      setRooms(latestRooms);
      setPersonas(latestPersonas);
      if (
        (selectedContact?.kind === "persona" && removedPersonaIds.has(selectedContact.id)) ||
        (selectedContact?.kind === "room" && removedRoomIds.has(selectedContact.id))
      ) {
        setSelectedContact(null);
      }
      for (const rid of removedRoomIds) {
        invalidateRoomMessagesCache(rid);
        clearLastRewindForRoom(rid);
        clearUnreadRoomStatus(rid);
        clearLiveRoomTurnStatus(rid);
        delete liveRoomRunIdsRef.current[rid];
        delete pendingRoomNoticesRef.current[rid];
        clearComposerDraftForKey(rid);
      }
      const currentActiveRoomId = activeRoomIdRef.current;
      if (
        removedRoomIds.has(currentActiveRoomId) ||
        removedRoomIds.has(activeTurnRoomIdRef.current)
      ) {
        clearForegroundTurnState();
      }
      if (removedRoomIds.has(currentActiveRoomId)) {
        const next = pickFirstVisibleRoom(latestRooms, currentActiveRoomId);
        if (next) {
          clearUnreadRoomStatus(next.id);
          setActiveRoomId(next.id);
          setDraftMode(false);
          setDraftNotices([]);
          loadComposerDraftForKey(next.id);
        } else {
          handleStartDraft("", { skipDetach: true });
        }
      }
      setConfirmBatchCleanContacts(null);
      onDone?.();
    } finally {
      setBatchCleaningContacts(false);
    }
  };

  const handleUnfollowPersona = async (persona: Persona) => {
    try {
      const res = await api.unfollowPersona(persona.id);
      const remainingIds = new Set(res.rooms.map((r) => r.id));
      const removedRoomIds = new Set<string>();
      for (const r of rooms) {
        if (
          !remainingIds.has(r.id) ||
          (r.kind !== "group" &&
            (r.primaryPersonaId === persona.id || r.personas[0]?.id === persona.id))
        ) {
          removedRoomIds.add(r.id);
        }
      }

      setRooms(res.rooms);
      setPersonas(res.personas);
      if (selectedContact?.kind === "persona" && selectedContact.id === persona.id) {
        setSelectedContact(null);
      }
      for (const rid of removedRoomIds) {
        invalidateRoomMessagesCache(rid);
        clearLastRewindForRoom(rid);
        clearUnreadRoomStatus(rid);
        clearLiveRoomTurnStatus(rid);
        delete liveRoomRunIdsRef.current[rid];
        delete pendingRoomNoticesRef.current[rid];
        clearComposerDraftForKey(rid);
      }
      const currentActiveRoomId = activeRoomIdRef.current;
      if (
        removedRoomIds.has(currentActiveRoomId) ||
        removedRoomIds.has(activeTurnRoomIdRef.current)
      ) {
        clearForegroundTurnState();
      }
      if (removedRoomIds.has(currentActiveRoomId)) {
        const next = pickFirstVisibleRoom(res.rooms, currentActiveRoomId);
        if (next) {
          clearUnreadRoomStatus(next.id);
          setActiveRoomId(next.id);
          setDraftMode(false);
          setDraftNotices([]);
          loadComposerDraftForKey(next.id);
        } else {
          handleStartDraft("", { skipDetach: true });
        }
      }
    } catch (err) {
      const msg =
        language === "en"
          ? `Failed to unfollow: ${(err as Error).message}`
          : `取消关注失败：${(err as Error).message}`;
      if (activeRailRef.current === "contacts") {
        throw new Error(msg);
      }
      appendSystemNotice(msg);
    }
  };

  const handleDissolveGroup = async (group: VirtualRoom) => {
    try {
      const res = await api.dissolveGroup(group.id);
      setRooms(res.rooms);
      setPersonas(res.personas);
      invalidateRoomMessagesCache(group.id);
      for (const rid of res.releasedRoomIds || []) {
        invalidateRoomMessagesCache(rid);
      }
      for (const m of group.personas) {
        const direct = res.rooms.find(
          (r) =>
            r.kind === "direct" &&
            (r.primaryPersonaId === m.id || r.personas[0]?.id === m.id),
        );
        if (direct) invalidateRoomMessagesCache(direct.id);
      }
      clearLastRewindForRoom(group.id);
      clearUnreadRoomStatus(group.id);
      clearLiveRoomTurnStatus(group.id);
      delete liveRoomRunIdsRef.current[group.id];
      delete pendingRoomNoticesRef.current[group.id];
      clearComposerDraftForKey(group.id);
      const currentActiveRoomId = activeRoomIdRef.current;
      if (currentActiveRoomId === group.id || activeTurnRoomIdRef.current === group.id) {
        clearForegroundTurnState();
      }
      if (currentActiveRoomId === group.id) {
        const next = pickFirstVisibleRoom(res.rooms);
        if (next) {
          clearUnreadRoomStatus(next.id);
          setActiveRoomId(next.id);
          setDraftMode(false);
          setDraftNotices([]);
          loadComposerDraftForKey(next.id);
        } else {
          handleStartDraft("", { skipDetach: true });
        }
      }
    } catch (err) {
      appendSystemNotice(`解散失败：${(err as Error).message}`);
    }
  };

  return {
    cleanupRemovedRoomState,
    evacuateRemovedRoomsIfActive,
    applyExternalRoomUpdated,
    applyExternalRoomDeleted,
    handleConfirmDeleteRoom,
    handleConfirmBatchDeleteRooms,
    handleConfirmBatchCreateGroup,
    handleConfirmBatchCleanContacts,
    handleUnfollowPersona,
    handleDissolveGroup,
  };
}
