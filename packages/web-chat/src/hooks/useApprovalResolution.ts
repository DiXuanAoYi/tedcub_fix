import { useCallback, type Dispatch, type SetStateAction } from "react";
import { api, type ApprovalDecision, type PendingApprovalRequest, type VirtualRoom } from "../api";
import { type SquadLiveFlowSnapshot } from "../plugins/squad-board";

export interface UseApprovalResolutionOptions {
  appendSystemNotice: (content: string, roomId?: string, dedupKey?: string) => void;
  refreshSopStatus: () => Promise<void>;
  setGlobalPendingApprovals: Dispatch<SetStateAction<PendingApprovalRequest[]>>;
  setLiveSquadFlowsByGroup: Dispatch<SetStateAction<Record<string, SquadLiveFlowSnapshot>>>;
  setPendingApprovals: Dispatch<SetStateAction<PendingApprovalRequest[]>>;
  upsertFreshRoom: (incoming: VirtualRoom) => void;
}

/**
 * 待审批请求处置（handleResolveApproval，useCallback，自 App.tsx 整块外迁，P6-Q18）：
 * 函数体与依赖数组逐字搬移。
 */
export function useApprovalResolution(options: UseApprovalResolutionOptions) {
  const { appendSystemNotice, refreshSopStatus, setGlobalPendingApprovals, setLiveSquadFlowsByGroup, setPendingApprovals, upsertFreshRoom } = options;

  const handleResolveApproval = useCallback(
    async (requestId: string, decision: ApprovalDecision) => {
      try {
        const res = await api.resolvePendingApproval(requestId, decision);
        if (res.room) {
          upsertFreshRoom(res.room);
        }
        setPendingApprovals((prev) => prev.filter((p) => p.requestId !== requestId));
        setGlobalPendingApprovals((prev) => prev.filter((p) => p.requestId !== requestId));
        setLiveSquadFlowsByGroup((prev) => {
          let changed = false;
          const next: Record<string, SquadLiveFlowSnapshot> = {};
          for (const [gid, snap] of Object.entries(prev)) {
            if (snap.pendingApprovals?.some((a) => a.requestId === requestId)) {
              changed = true;
              const remaining = snap.pendingApprovals.filter((a) => a.requestId !== requestId);
              next[gid] = {
                ...snap,
                pendingApprovals: remaining.length > 0 ? remaining : undefined,
              };
            } else {
              next[gid] = snap;
            }
          }
          return changed ? next : prev;
        });
        void refreshSopStatus();
      } catch (err) {
        appendSystemNotice(`处理授权失败：${(err as Error).message}`);
      }
    },
    [refreshSopStatus, appendSystemNotice],
  );

  return { handleResolveApproval };
}
