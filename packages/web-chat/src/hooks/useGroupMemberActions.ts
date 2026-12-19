import { type Dispatch, type SetStateAction } from "react";
import { api, type Persona, type VirtualRoom } from "../api";

export interface UseGroupMemberActionsOptions {
  appendSystemNotice: (content: string, roomId?: string, dedupKey?: string) => void;
  handleAddPersonaToChat: (targetRoom: VirtualRoom, personaId: string) => Promise<void>;
  setPersonas: Dispatch<SetStateAction<Persona[]>>;
  setRooms: Dispatch<SetStateAction<VirtualRoom[]>>;
}

/**
 * 群成员管理动作域（自 App.tsx 整块外迁，P6-Q12）：
 * handleCreateAndAddPersona + handleRemoveGroupMember + handleUpdateGroupMeta（普通箭头函数，逐字搬移）。
 */
export function useGroupMemberActions(options: UseGroupMemberActionsOptions) {
  const { appendSystemNotice, handleAddPersonaToChat, setPersonas, setRooms } = options;

  const handleCreateAndAddPersona = async (
    targetRoom: VirtualRoom,
    payload: { name: string; bio: string; avatar: string },
  ) => {
    try {
      const created = await api.createPersona({
        name: payload.name,
        avatar: payload.avatar,
        role: payload.bio ? payload.bio.slice(0, 18) : "协作搭档",
        bio: payload.bio,
        systemPrompt: payload.bio
          ? `你是「${payload.name}」。${payload.bio}`
          : `你是「${payload.name}」，直接、清晰地参与对话协作。`,
        inContacts: false,
      });
      setPersonas((prev) => [...prev, created.persona]);
      await handleAddPersonaToChat(targetRoom, created.persona.id);
    } catch (err) {
      appendSystemNotice(`创建失败：${(err as Error).message}`);
    }
  };

  const handleRemoveGroupMember = async (roomId: string, personaId: string) => {
    try {
      const res = await api.removeGroupMember(roomId, personaId);
      setRooms(res.rooms);
    } catch (err) {
      appendSystemNotice((err as Error).message, roomId);
    }
  };

  const handleUpdateGroupMeta = async (
    roomId: string,
    payload: { name?: string; sharedBrief?: string },
  ) => {
    try {
      const res = await api.updateRoom(roomId, payload);
      setRooms(res.rooms);
      if (payload.name !== undefined) {
        const updatedRoom = res.rooms.find((r) => r.id === roomId);
        if (updatedRoom && (updatedRoom.kind || "direct") === "direct") {
          const primaryId = updatedRoom.primaryPersonaId || updatedRoom.personas[0]?.id;
          const nextName = payload.name.trim();
          if (primaryId && nextName) {
            setPersonas((prev) =>
              prev.map((p) =>
                p.id === primaryId ? { ...p, name: nextName, profileInitialized: true } : p,
              ),
            );
          }
        }
      }
    } catch (err) {
      appendSystemNotice(`更新失败：${(err as Error).message}`, roomId);
    }
  };

  return { handleCreateAndAddPersona, handleRemoveGroupMember, handleUpdateGroupMeta };
}
