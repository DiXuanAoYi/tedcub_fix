import type { SopTopologyReport } from "../api";

export interface SopHubFileData {
  path: string;
  content: string;
  sizeBytes: number;
  mtimeIso: string;
}

export type SopBackpropOutcome = "success" | "partial" | "failed" | "lesson";

async function sopFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const sopHubOpsApi = {
  readFile(relPath: string): Promise<{ ok: boolean; file: SopHubFileData }> {
    return sopFetch(`/api/sop/file?path=${encodeURIComponent(relPath)}`);
  },
  saveFile(
    relPath: string,
    content: string,
  ): Promise<{ ok: boolean; file: { path: string; sizeBytes: number; mtimeIso: string }; report: SopTopologyReport }> {
    return sopFetch("/api/sop/file", {
      method: "POST",
      body: JSON.stringify({ path: relPath, content }),
    });
  },
  appendFieldNote(input: {
    path: string;
    note: string;
    author?: string;
    outcome?: SopBackpropOutcome;
    target?: string;
  }): Promise<{ ok: boolean; path: string; appendedLine: string; trailAppended: boolean; report: SopTopologyReport }> {
    return sopFetch("/api/sop/backprop", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
  resetFieldNotes(relPath: string): Promise<{
    ok: boolean;
    path: string;
    removedEntries: number;
    sizeBytes: number;
    mtimeIso: string;
    report: SopTopologyReport;
  }> {
    return sopFetch("/api/sop/field-notes/reset", {
      method: "POST",
      body: JSON.stringify({ path: relPath }),
    });
  },
  createNode(input: {
    kind: "master" | "shared";
    slug: string;
    title: string;
    summary?: string;
    sharedDeps?: string[];
  }): Promise<{
    ok: boolean;
    kind: "master" | "shared";
    slug: string;
    relativePath: string;
    created: boolean;
    report: SopTopologyReport;
  }> {
    return sopFetch("/api/sop/node", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
};
