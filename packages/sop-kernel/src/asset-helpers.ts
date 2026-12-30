import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { LogicalAsset, VirtualRoom } from "./types.js";

export const MAX_ROOM_ASSETS_LRU = 12;

export const PLACEHOLDER_GOALS = new Set([
  "等待明确本轮协作主题",
  "Awaiting collaboration topic",
]);

export const PLACEHOLDER_STEPS = new Set([
  "等待破冰",
  "Awaiting topic",
]);

export const ACCENT_PALETTE = [
  "#2563EB",
  "#7C3AED",
  "#059669",
  "#D97706",
  "#DC2626",
  "#0891B2",
  "#4F46E5",
  "#DB2777",
];

export function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(4).toString("hex")}`;
}

export function expandUserDirPath(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.resolve(os.homedir(), trimmed.slice(2));
  }
  return path.resolve(trimmed);
}

export function isNoisyAssetPath(rawPath: string, allowedMountRoots: string[] = []): boolean {
  const norm = (rawPath || "").replace(/\\/g, "/").trim();
  if (!norm) return true;
  if (/[*?<>|;`${}()[\]"'\r\n]|%0?\d+[dsx]|\\$/.test(rawPath.trim())) return true;
  const trimmedNoTrail = norm.length > 1 ? norm.replace(/\/+$/, "") : norm;
  const homeNorm = path.resolve(os.homedir()).replace(/\\/g, "/").replace(/\/+$/, "");
  const normCmp = process.platform === "win32" ? norm.toLowerCase() : norm;
  const inAllowedMount = allowedMountRoots.some((m) => {
    const mNorm = path.resolve(m).replace(/\\/g, "/").replace(/\/+$/, "");
    const mCmp = process.platform === "win32" ? mNorm.toLowerCase() : mNorm;
    return normCmp === mCmp || normCmp.startsWith(mCmp + "/");
  });
  if (
    trimmedNoTrail === "/" ||
    trimmedNoTrail === "/Users" ||
    trimmedNoTrail === "/home" ||
    trimmedNoTrail === homeNorm ||
    /^\/(?:api|v[12]|oauth|graphql|dev|etc|proc|sys)(?:\/|$)/i.test(trimmedNoTrail) ||
    trimmedNoTrail === "/System" ||
    norm.startsWith("/System/") ||
    trimmedNoTrail === "/Library" ||
    norm.startsWith("/Library/") ||
    trimmedNoTrail === `${homeNorm}/Library` ||
    norm.startsWith(`${homeNorm}/Library/`) ||
    trimmedNoTrail === "/opt/homebrew" ||
    norm.startsWith("/opt/homebrew/") ||
    trimmedNoTrail === "/Applications" ||
    norm.startsWith("/Applications/") ||
    norm.startsWith("/usr/") ||
    norm.startsWith("/bin/") ||
    norm.startsWith("/sbin/") ||
    (!inAllowedMount && norm.startsWith("/private/tmp/")) ||
    trimmedNoTrail === `${homeNorm}/.tedcub` ||
    trimmedNoTrail === `${homeNorm}/.gemini` ||
    trimmedNoTrail === `${homeNorm}/.antigravity` ||
    norm.includes("/.gemini/") ||
    norm.includes("/.antigravity/") ||
    norm.includes("/.config/") ||
    norm.includes("/.local/") ||
    norm.includes("/.cache/") ||
    norm.includes("/.npm/") ||
    norm.includes("/.cargo/")
  ) {
    return true;
  }
  return (
    norm.includes("/.gemini/antigravity/brain/") ||
    norm.includes("/scratch/") ||
    norm.includes("/.tedcub/") ||
    norm.includes("/node_modules/") ||
    norm.includes("/.git/") ||
    (!inAllowedMount && (
      norm.includes("/_tmp") ||
      norm.includes("/tmp/") ||
      norm.startsWith("/tmp/") ||
      /\/(?:_?tmp|temp|cache|frames?)[-_/.]/i.test(norm)
    )) ||
    /\.(?:tmp|part|crdownload|lock|log|pyc)$/i.test(norm) ||
    /(?:^|\/)(?:frame|chunk|seg|L\d+)[_-]\d+\.(?:png|jpg|jpeg|webp|mp3|wav|pcm|mp4)$/i.test(norm)
  );
}

export function upsertRoomAssetLru(room: VirtualRoom, filePath: string, now: string): void {
  if (isNoisyAssetPath(filePath)) return;
  const existingIdx = room.assets.findIndex((a) => a.location === filePath);
  if (existingIdx >= 0) {
    const [existing] = room.assets.splice(existingIdx, 1);
    existing.addedAt = now;
    room.assets.push(existing);
    return;
  }
  const kind: LogicalAsset["kind"] =
    fs.existsSync(filePath) && fs.statSync(filePath).isDirectory() ? "folder" : "file";
  room.assets.push({
    id: makeId("asset"),
    label: path.basename(filePath) || filePath,
    location: filePath,
    kind,
    addedAt: now,
  });
  while (room.assets.length > MAX_ROOM_ASSETS_LRU) {
    // Prefer evicting the oldest non-folder file first so project root folders stay anchored
    const evictIdx = room.assets.findIndex((a) => a.kind !== "folder");
    room.assets.splice(evictIdx >= 0 ? evictIdx : 0, 1);
  }
}

/**
 * Extracts a structured decision from either interactive choice drawer submissions
 * (`已确认以下选择：` / `Confirmed my choices:`) or explicit decision cues (`决定：`, `拍板：`, etc.).
 */
export function extractDecisionFromUserMessage(userText: string): string | null {
  const text = (userText || "").trim();
  if (!text) return null;

  // 1. Structured interactive choice drawer submissions (both multi-line and single-line inline)
  const headerMatch = text.match(/^(?:已确认以下选择|Confirmed my choices)\s*[：:]\s*(.*)$/im);
  if (headerMatch && /^(?:已确认以下选择|Confirmed my choices)\s*[：:]/i.test(text)) {
    const firstLineRemainder = (headerMatch[1] || "").trim();
    const lines = [
      ...(firstLineRemainder ? [firstLineRemainder] : []),
      ...text
        .split(/\r?\n/)
        .slice(1)
        .map((l) => l.trim())
        .filter(Boolean),
    ];
    const items: string[] = [];
    for (const line of lines) {
      // Match `1. **Question**：Answer`, `1) Question: Answer`, `- **Question**: Answer`, or `• Question: Answer`
      const m = line.match(/^(?:(?:\d+[.)]|[-*•])\s*)?(?:\*\*(.+?)\*\*|([^：:•\-*]+?))\s*[：:]\s*(.+)$/);
      if (m) {
        const q = (m[1] || m[2] || "").replace(/[？?（(].*$/, "").trim().slice(0, 18);
        const ans = (m[3] || "").trim();
        if (ans) {
          items.push(q ? `${q}→${ans}` : ans);
        }
      } else {
        const cleaned = line.replace(/^(?:\d+[.)]|[-*•])+\s*/, "").trim();
        if (cleaned) items.push(cleaned);
      }
    }
    if (items.length > 0) {
      return items.join("；").slice(0, 180);
    }
  }

  // 2. Explicit decision / preference declarations
  const cnMatch = text.match(/(?:决定|记住|约定|偏好|拍板|定案|确认采用)[：:]\s*(.+)/);
  if (cnMatch?.[1]) {
    return cnMatch[1].trim().slice(0, 160);
  }
  const enMatch = text.match(/(?:^|\n)\s*(?:decision|decided|confirmed|preference)[：:]\s*(.+)/i);
  if (enMatch?.[1]) {
    return enMatch[1].trim().slice(0, 160);
  }
  return null;
}
