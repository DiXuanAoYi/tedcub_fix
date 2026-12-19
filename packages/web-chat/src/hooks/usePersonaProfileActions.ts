import { type Dispatch, type SetStateAction } from "react";
import { api, type Persona, type VirtualRoom } from "../api";
import { type AppLanguage } from "../i18n";

export interface UsePersonaProfileActionsOptions {
  handleOpenContactRoom: (room: VirtualRoom) => Promise<void>;
  handleOpenPersonaDirectMessage: (persona: Persona, options?: { observeOnly?: boolean; groupRoomId?: string; }) => Promise<void>;
  language: AppLanguage;
  personas: Persona[];
  rooms: VirtualRoom[];
  setPersonas: Dispatch<SetStateAction<Persona[]>>;
  setProfilePersona: Dispatch<SetStateAction<Persona | null>>;
  setRooms: Dispatch<SetStateAction<VirtualRoom[]>>;
}

/**
 * 人格档案 / 联系人开关 / 溯源房打开（自 App.tsx 整块外迁，P6-Q21）：
 * handleSavePersonaProfile（14 行）+ handleTogglePersonaContacts（14 行）+ handleOpenOriginRoom（16 行），普通箭头函数，逐字搬移。
 */
export function usePersonaProfileActions(options: UsePersonaProfileActionsOptions) {
  const { handleOpenContactRoom, handleOpenPersonaDirectMessage, language, personas, rooms, setPersonas, setProfilePersona, setRooms } = options;

  const handleSavePersonaProfile = async (
    personaId: string,
    payload: { name: string; avatar: string; bio: string; role?: string },
  ) => {
    try {
      const res = await api.updatePersona(personaId, payload);
      setRooms(res.rooms);
      const list = await api.listPersonas();
      setPersonas(list.personas);
      setProfilePersona((prev) => (prev && prev.id === res.persona.id ? res.persona : prev));
    } catch (err) {
      throw new Error(`保存失败：${(err as Error).message}`);
    }
  };

  const handleTogglePersonaContacts = async (persona: Persona, nextInContacts: boolean) => {
    try {
      const res = await api.setPersonaInContacts(persona.id, nextInContacts);
      setRooms(res.rooms);
      setPersonas(res.personas);
      setProfilePersona((prev) => (prev && prev.id === res.persona.id ? res.persona : prev));
    } catch (err) {
      throw new Error(
        language === "en"
          ? `Failed to update Contacts: ${(err as Error).message}`
          : `更新通讯录失败：${(err as Error).message}`,
      );
    }
  };

  const handleOpenOriginRoom = (sourceRoomId: string, leadPersonaId?: string) => {
    const existing = rooms.find((r) => r.id === sourceRoomId && !r.archived);
    if (existing) {
      void handleOpenContactRoom(existing);
      return;
    }
    const leadPersona = leadPersonaId ? personas.find((p) => p.id === leadPersonaId) : null;
    if (leadPersona) {
      void handleOpenPersonaDirectMessage(leadPersona);
      return;
    }
    const archivedRoom = rooms.find((r) => r.id === sourceRoomId);
    if (archivedRoom) {
      void handleOpenContactRoom(archivedRoom);
    }
  };

  return { handleSavePersonaProfile, handleTogglePersonaContacts, handleOpenOriginRoom };
}
