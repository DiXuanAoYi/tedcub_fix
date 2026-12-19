import { useCallback, type Dispatch, type RefObject, type SetStateAction } from "react";
import { type TrafficLightSnapshot } from "../../../harness-pi/src/resource-gate";
import { api, type HealthInfo, type Persona, type SopHubSnapshot, type TrailEntry, type TurnTrace, type VirtualRoom } from "../api";
import { applyHealthMutationPatch as applyHealthMutationPatchToHealth, type LlmHealthMutationPatch } from "../components/llm-settings-form";

export interface UseHealthRefreshActionsOptions {
  healthGenerationRef: RefObject<number>;
  reconcileFreshRoomList: (incomingList: VirtualRoom[]) => void;
  setHealth: Dispatch<SetStateAction<HealthInfo | null>>;
  setHub: Dispatch<SetStateAction<SopHubSnapshot | null>>;
  setLiveTrafficLight: Dispatch<SetStateAction<TrafficLightSnapshot | undefined>>;
  setPersonas: Dispatch<SetStateAction<Persona[]>>;
  setTraces: Dispatch<SetStateAction<TurnTrace[]>>;
  setTrails: Dispatch<SetStateAction<TrailEntry[]>>;
}

/**
 * 健康态刷新与变更合入域（自 App.tsx 整块外迁，P6-Q22）：
 * applyHealthMutation + refreshHealthOnly + applyHealthMutationPatch + refreshSettingsHealth + refreshAll + refreshSopStatus（均为 useCallback，逐字搬移，依赖数组原样保留，含原注释）。
 */
export function useHealthRefreshActions(options: UseHealthRefreshActionsOptions) {
  const { healthGenerationRef, reconcileFreshRoomList, setHealth, setHub, setLiveTrafficLight, setPersonas, setTraces, setTrails } = options;

  const applyHealthMutation = useCallback((patch: Partial<HealthInfo>) => {
    healthGenerationRef.current += 1;
    setHealth((prev) => (prev ? { ...prev, ...patch } : prev));
    if (patch.trafficLight) setLiveTrafficLight(patch.trafficLight);
  }, []);

  /** Health-only refresh (no rooms/trails/traces); stale responses are dropped by generation. */
  const refreshHealthOnly = useCallback(async () => {
    const generation = ++healthGenerationRef.current;
    const h = await api.health();
    if (generation !== healthGenerationRef.current) return;
    setHealth(h);
    setLiveTrafficLight(h.trafficLight);
  }, []);

  /**
   * Applies a mutation response patch: `llm` / `providers` / fresh `tokenOptimization` +
   * `kernelConfig`, and a concurrent-safe module merge (only `moduleIds` entries from the
   * response snapshot replace local state unless the caller explicitly passes a full snapshot).
   */
  const applyHealthMutationPatch = useCallback((patch: LlmHealthMutationPatch) => {
    healthGenerationRef.current += 1;
    setHealth((prev) => (prev ? applyHealthMutationPatchToHealth(prev, patch) : prev));
  }, []);

  /**
   * `onRefreshHealth` used by the settings window: use the mutation response directly when
   * available, otherwise do a health-only fetch (never a full refreshAll whose unrelated
   * room/trace failures could clobber a successful mutation).
   */
  const refreshSettingsHealth = useCallback(
    async (patch?: LlmHealthMutationPatch) => {
      if (!patch) {
        await refreshHealthOnly();
        return;
      }
      applyHealthMutationPatch(patch);
    },
    [applyHealthMutationPatch, refreshHealthOnly],
  );

  const refreshAll = useCallback(async () => {
    const healthGeneration = ++healthGenerationRef.current;
    const [h, r, t, hubRes, trRes] = await Promise.all([
      api.health(),
      api.listRooms(),
      api.listTrails(),
      api.getHub(),
      api.listTraces(),
    ]);
    if (healthGeneration === healthGenerationRef.current) {
      setHealth(h);
      setLiveTrafficLight(h.trafficLight);
    }
    setHub(hubRes.hub);
    reconcileFreshRoomList(r.rooms);
    setPersonas(r.personas);
    setTrails(t.trails);
    setTraces(trRes.traces);
    return { rooms: r.rooms, personas: r.personas };
  }, []);

  const refreshSopStatus = useCallback(async () => {
    try {
      const healthGeneration = ++healthGenerationRef.current;
      const [h, hubRes] = await Promise.all([api.health(), api.getHub()]);
      if (healthGeneration === healthGenerationRef.current) {
        setHealth(h);
        setLiveTrafficLight(h.trafficLight);
      }
      setHub(hubRes.hub);
    } catch {
      // ignore transient refresh failure
    }
  }, []);

  return { applyHealthMutation, refreshHealthOnly, applyHealthMutationPatch, refreshSettingsHealth, refreshAll, refreshSopStatus };
}
