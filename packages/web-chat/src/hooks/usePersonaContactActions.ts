import { type Dispatch, type RefObject, type SetStateAction } from "react";
import { api, type Persona, type VirtualRoom } from "../api";
import { type AppLanguage } from "../i18n";
import { type RailSectionId, type SelectedContactRef } from "../workspace-state";

export interface UsePersonaContactActionsOptions {
  activeRailRef: RefObject<RailSectionId>;
  appendSystemNotice: (content: string, roomId?: string, dedupKey?: string) => void;
  composerRef: RefObject<HTMLTextAreaElement | null>;
  handleSelectRoom: (roomId: string) => void;
  language: AppLanguage;
  loadComposerDraftForKey: (draftKey: string) => void;
  profilePersona: Persona | null;
  roomsRef: RefObject<VirtualRoom[]>;
  selectedRoom: VirtualRoom | null;
  setActiveRail: Dispatch<SetStateAction<RailSectionId>>;
  setDraftMode: Dispatch<SetStateAction<boolean>>;
  setPersonas: Dispatch<SetStateAction<Persona[]>>;
  setPreferredSquadGroupId: Dispatch<SetStateAction<string | null>>;
  setRooms: Dispatch<SetStateAction<VirtualRoom[]>>;
  setSelectedContact: Dispatch<SetStateAction<SelectedContactRef | null>>;
}

/**
 * 联系人 / 私聊打开动作域（自 App.tsx 整块外迁，P6-Q13）：
 * handleOpenPersonaDirectMessage + handleOpenContactRoom + handleCreateContactPersona（普通箭头函数，逐字搬移）。
 */
export function usePersonaContactActions(options: UsePersonaContactActionsOptions) {
  const { activeRailRef, appendSystemNotice, composerRef, handleSelectRoom, language, loadComposerDraftForKey, profilePersona, roomsRef, selectedRoom, setActiveRail, setDraftMode, setPersonas, setPreferredSquadGroupId, setRooms, setSelectedContact } = options;

  const handleOpenPersonaDirectMessage = async (
    persona: Persona,
    options?: { observeOnly?: boolean; groupRoomId?: string },
  ) => {
    const contextGroupId =
      options?.groupRoomId ||
      (selectedRoom && (selectedRoom.kind === "group" || selectedRoom.personas.length > 1)
        ? selectedRoom.id
        : undefined);
    const isTempGroupPersona =
      persona.inContacts !== true &&
      (persona.id.startsWith("persona_host_") ||
        (persona.systemPrompt || "").includes("<!-- tedcub:squad-delegate -->"));
    const effectiveObserveOnly = Boolean(
      options?.observeOnly || (isTempGroupPersona && Boolean(contextGroupId)),
    );
    if (contextGroupId) {
      setPreferredSquadGroupId(contextGroupId);
    }

    // If already in this persona's direct chat (and not archived), simply focus composer
    if (
      selectedRoom &&
      !selectedRoom.archived &&
      selectedRoom.kind !== "group" &&
      (selectedRoom.primaryPersonaId === persona.id || selectedRoom.personas[0]?.id === persona.id)
    ) {
      setActiveRail("chats");
      setDraftMode(false);
      requestAnimationFrame(() => composerRef.current?.focus());
      return;
    }

    // Fast-path 0ms switch: if an unarchived direct room already exists locally, switch synchronously
    // instead of blocking the UI on a redundant openDirectChat round-trip.
    const existingDirect = roomsRef.current.find(
      (r) =>
        !r.archived &&
        r.kind !== "group" &&
        (r.primaryPersonaId === persona.id || r.personas[0]?.id === persona.id),
    );
    const matchesExistingCleanly = Boolean(
      existingDirect &&
        (effectiveObserveOnly
          ? !contextGroupId ||
            existingDirect.parentGroupId === contextGroupId ||
            existingDirect.userInitiatedDirect
          : existingDirect.userInitiatedDirect && !existingDirect.parentGroupId),
    );
    if (existingDirect && matchesExistingCleanly) {
      handleSelectRoom(existingDirect.id);
      if (!effectiveObserveOnly) {
        requestAnimationFrame(() => composerRef.current?.focus());
      }
      return;
    }

    try {
      const res = await api.openDirectChat(persona.id, {
        observeOnly: effectiveObserveOnly,
        groupRoomId: contextGroupId,
      });
      // If the persona's direct chat was hidden ("不显示"), automatically restore it when messaging!
      if (res.room.archived) {
        const unhidden = await api.updateRoom(res.room.id, { archived: false });
        setRooms(unhidden.rooms);
      } else {
        setRooms(res.rooms);
      }
      setPersonas(res.personas);
      handleSelectRoom(res.room.id);
      loadComposerDraftForKey(res.room.id);
      if (!effectiveObserveOnly) {
        requestAnimationFrame(() => composerRef.current?.focus());
      }
    } catch (err) {
      const msg =
        language === "en"
          ? `Failed to open direct chat: ${(err as Error).message}`
          : `打开私聊失败：${(err as Error).message}`;
      if (activeRailRef.current === "contacts" || Boolean(profilePersona)) {
        throw new Error(msg);
      }
      appendSystemNotice(msg);
    }
  };

  const handleOpenContactRoom = async (room: VirtualRoom) => {
    try {
      if (room.archived) {
        const res = await api.updateRoom(room.id, { archived: false });
        setRooms(res.rooms);
      }
      handleSelectRoom(room.id);
    } catch (err) {
      const msg =
        language === "en"
          ? `Failed to open chat: ${(err as Error).message}`
          : `打开会话失败：${(err as Error).message}`;
      if (activeRailRef.current === "contacts") {
        throw new Error(msg);
      }
      appendSystemNotice(msg);
    }
  };

  const handleCreateContactPersona = async (payload: {
    name: string;
    bio: string;
    avatar: string;
  }) => {
    try {
      const isEn = language === "en";
      const created = await api.createPersona({
        name: payload.name,
        avatar: payload.avatar,
        role: payload.bio ? payload.bio.slice(0, 24) : isEn ? "AI Partner" : "协作搭档",
        bio: payload.bio,
        systemPrompt: isEn
          ? payload.bio
            ? `You are ${payload.name}. ${payload.bio} Communicate directly, naturally, and concisely in English.`
            : `You are ${payload.name}. Communicate directly, naturally, and concisely in English.`
          : payload.bio
            ? `你是「${payload.name}」。${payload.bio}`
            : `你是「${payload.name}」，直接、清晰地参与对话协作。`,
        inContacts: true,
      });
      setPersonas((prev) => [...prev, created.persona]);
      setSelectedContact({ kind: "persona", id: created.persona.id });
    } catch (err) {
      const msg =
        language === "en"
          ? `Failed to create partner: ${(err as Error).message}`
          : `创建失败：${(err as Error).message}`;
      throw new Error(msg);
    }
  };

  return { handleOpenPersonaDirectMessage, handleOpenContactRoom, handleCreateContactPersona };
}
