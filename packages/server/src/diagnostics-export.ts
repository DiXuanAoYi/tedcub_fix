import os from "node:os";

export interface DiffLineItem {
  type: "context" | "added" | "removed";
  oldLine?: number;
  newLine?: number;
  text: string;
}

/**
 * Computes a clean LCS-based line diff (bounded for very large files so it stays fast).
 */
export function computeLineDiff(beforeText: string, afterText: string): {
  lines: DiffLineItem[];
  added: number;
  removed: number;
} {
  const a = beforeText ? beforeText.split(/\r?\n/) : [];
  const b = afterText ? afterText.split(/\r?\n/) : [];

  // Fallback for huge files (>1500 lines): simple prefix/suffix diff to prevent O(N*M) memory spike
  if (a.length * b.length > 1_200_000) {
    let prefix = 0;
    while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
    let suffix = 0;
    while (
      suffix < a.length - prefix &&
      suffix < b.length - prefix &&
      a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
    ) {
      suffix++;
    }
    const lines: DiffLineItem[] = [];
    for (let i = Math.max(0, prefix - 3); i < prefix; i++) {
      lines.push({ type: "context", oldLine: i + 1, newLine: i + 1, text: a[i] });
    }
    const remEnd = a.length - suffix;
    for (let i = prefix; i < remEnd; i++) {
      lines.push({ type: "removed", oldLine: i + 1, text: a[i] });
    }
    const addEnd = b.length - suffix;
    for (let j = prefix; j < addEnd; j++) {
      lines.push({ type: "added", newLine: j + 1, text: b[j] });
    }
    for (let k = 0; k < Math.min(3, suffix); k++) {
      const oi = remEnd + k;
      const ni = addEnd + k;
      lines.push({ type: "context", oldLine: oi + 1, newLine: ni + 1, text: a[oi] });
    }
    return { lines, added: addEnd - prefix, removed: remEnd - prefix };
  }

  const m = a.length;
  const n = b.length;
  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const lines: DiffLineItem[] = [];
  let i = 0;
  let j = 0;
  let added = 0;
  let removed = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      lines.push({ type: "context", oldLine: i + 1, newLine: j + 1, text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({ type: "removed", oldLine: i + 1, text: a[i] });
      removed++;
      i++;
    } else {
      lines.push({ type: "added", newLine: j + 1, text: b[j] });
      added++;
      j++;
    }
  }
  while (i < m) {
    lines.push({ type: "removed", oldLine: i + 1, text: a[i] });
    removed++;
    i++;
  }
  while (j < n) {
    lines.push({ type: "added", newLine: j + 1, text: b[j] });
    added++;
    j++;
  }
  return { lines, added, removed };
}

export function buildHostTelemetrySummary() {
  return {
    exportedAt: new Date().toISOString(),
    platform: process.platform,
    arch: process.arch,
    nodeVersion: process.version,
    uptimeSec: Math.round(process.uptime()),
    memoryMb: {
      rss: Math.round(process.memoryUsage().rss / (1024 * 1024)),
      heapUsed: Math.round(process.memoryUsage().heapUsed / (1024 * 1024)),
      totalSys: Math.round(os.totalmem() / (1024 * 1024)),
      freeSys: Math.round(os.freemem() / (1024 * 1024)),
    },
  };
}
