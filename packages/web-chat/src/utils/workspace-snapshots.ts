export interface WorkspaceSnapshotTab {
  url: string;
  title: string;
  pinned?: boolean;
  groupId?: string | null;
  profileId?: string | null;
}

export interface WorkspaceSessionSnapshot {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  activeRoomId: string | null;
  activeRoomTitle?: string;
  activeWorkflowId?: string | null;
  browserTabs: WorkspaceSnapshotTab[];
  activeBrowserUrl?: string;
  splitEnabled?: boolean;
  accountProfileId?: string | null;
  tags?: string[];
}

const STORAGE_KEY = "tedcub.workspaceSnapshots.v1";
const MAX_SNAPSHOTS = 30;

export function loadWorkspaceSnapshots(): WorkspaceSessionSnapshot[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is WorkspaceSessionSnapshot =>
        Boolean(item && typeof item.id === "string" && typeof item.name === "string"),
    );
  } catch {
    return [];
  }
}

export function saveWorkspaceSnapshots(list: WorkspaceSessionSnapshot[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, MAX_SNAPSHOTS)));
  } catch {
    // ignore storage quota errors
  }
}

export function upsertWorkspaceSnapshot(
  list: WorkspaceSessionSnapshot[],
  snapshot: Omit<WorkspaceSessionSnapshot, "id" | "createdAt" | "updatedAt"> & { id?: string },
): WorkspaceSessionSnapshot[] {
  const now = Date.now();
  const id = snapshot.id || `ws-${now}-${Math.random().toString(36).slice(2, 7)}`;
  const existing = list.find((s) => s.id === id);
  const nextItem: WorkspaceSessionSnapshot = {
    ...snapshot,
    id,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  const nextList = [nextItem, ...list.filter((s) => s.id !== id)].slice(0, MAX_SNAPSHOTS);
  saveWorkspaceSnapshots(nextList);
  return nextList;
}

export function deleteWorkspaceSnapshot(
  list: WorkspaceSessionSnapshot[],
  id: string,
): WorkspaceSessionSnapshot[] {
  const nextList = list.filter((s) => s.id !== id);
  saveWorkspaceSnapshots(nextList);
  return nextList;
}
