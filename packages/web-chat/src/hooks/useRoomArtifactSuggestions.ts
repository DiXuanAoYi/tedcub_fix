import { useMemo } from "react";
import { type ChatMessage, type VirtualRoom } from "../api";
import { type SuggestedArtifactItem } from "../components/RightPaneHost";
import { extractArtifactsFromMessage } from "../plugins/artifact-extractor";

export interface UseRoomArtifactSuggestionsOptions {
  messages: ChatMessage[];
  rooms: VirtualRoom[];
  selectedRoom: VirtualRoom | null;
}

/**
 * 房间产物建议清单（roomArtifactSuggestions，useMemo，自 App.tsx 整块外迁，P6-Q9）：
 * 函数体与依赖数组逐字搬移。
 */
export function useRoomArtifactSuggestions(options: UseRoomArtifactSuggestionsOptions) {
  const { messages, rooms, selectedRoom } = options;

  const roomArtifactSuggestions = useMemo<SuggestedArtifactItem[]>(() => {
    const seen = new Set<string>();
    const list: SuggestedArtifactItem[] = [];
    for (let i = messages.length - 1; i >= 0; i--) {
      const arts = extractArtifactsFromMessage(messages[i]);
      for (const art of arts) {
        if (!seen.has(art.path)) {
          seen.add(art.path);
          list.push({ path: art.path, label: art.label });
          if (list.length >= 6) return list;
        }
      }
    }
    if (selectedRoom) {
      for (const asset of [...selectedRoom.assets].reverse()) {
        if (asset.kind === "file" && !seen.has(asset.location)) {
          seen.add(asset.location);
          list.push({ path: asset.location, label: asset.label });
          if (list.length >= 6) return list;
        }
      }
    }
    // Same-source cross-room recent file fallback from backend room.assets (newest first)
    const sortedRooms = [...rooms].sort(
      (a, b) => Date.parse(b.updatedAt || "") - Date.parse(a.updatedAt || ""),
    );
    for (const r of sortedRooms) {
      if (selectedRoom && r.id === selectedRoom.id) continue;
      for (const asset of [...(r.assets || [])].reverse()) {
        if (asset.kind === "file" && !seen.has(asset.location)) {
          seen.add(asset.location);
          list.push({ path: asset.location, label: asset.label });
          if (list.length >= 6) return list;
        }
      }
    }
    return list;
  }, [messages, selectedRoom, rooms]);

  return { roomArtifactSuggestions };
}
