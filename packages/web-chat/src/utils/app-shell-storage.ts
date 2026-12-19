/**
 * P6-D: persisted shell layout / storage helpers extracted verbatim from App.tsx.
 * Kept free of React so the clamping / migration rules can be unit tested directly.
 */

export const LAYOUT_STORAGE_KEY = "tedcub_layout_v2";
export const DISMISSED_PROMPTS_STORAGE_KEY = "tedcub_dismissed_prompts_v1";

export const PANE_ANIMATION_MS = 260;
export const RIGHT_PANE_HIBERNATE_MS = 60_000;

export type PaneMode = "left" | "right" | "expanded";

export const LAYOUT_LIMITS = {
  RAIL_WIDTH: 76,
  LEFT_MIN: 216,
  LEFT_MAX: 420,
  LEFT_DEFAULT: 320,
  RIGHT_MIN: 280,
  RIGHT_MAX: 960,
  RIGHT_DEFAULT: 320,
  CENTER_MIN: 340,
} as const;

export interface PersistedLayout {
  leftCollapsed: boolean;
  leftWidth: number;
  rightWidth: number;
}

export function loadDismissedPromptIds(): Record<string, boolean> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(DISMISSED_PROMPTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return {};
    const out: Record<string, boolean> = {};
    for (const id of parsed) {
      if (typeof id === "string" && id.trim()) out[id] = true;
    }
    return out;
  } catch {
    return {};
  }
}

export function saveDismissedPromptIds(map: Record<string, boolean>): void {
  if (typeof window === "undefined") return;
  try {
    const ids = Object.keys(map).filter((k) => map[k]).slice(-60);
    if (ids.length === 0) {
      window.localStorage.removeItem(DISMISSED_PROMPTS_STORAGE_KEY);
    } else {
      window.localStorage.setItem(DISMISSED_PROMPTS_STORAGE_KEY, JSON.stringify(ids));
    }
  } catch {
    // ignore storage errors
  }
}

export function loadPersistedLayout(): PersistedLayout {
  try {
    const raw = window.localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedLayout>;
      const leftWidth =
        typeof parsed.leftWidth === "number" && Number.isFinite(parsed.leftWidth)
          ? Math.max(LAYOUT_LIMITS.LEFT_MIN, Math.min(LAYOUT_LIMITS.LEFT_MAX, Math.round(parsed.leftWidth)))
          : LAYOUT_LIMITS.LEFT_DEFAULT;
      const rightWidth =
        typeof parsed.rightWidth === "number" && Number.isFinite(parsed.rightWidth)
          ? Math.max(LAYOUT_LIMITS.RIGHT_MIN, Math.min(LAYOUT_LIMITS.RIGHT_MAX, Math.round(parsed.rightWidth)))
          : LAYOUT_LIMITS.RIGHT_DEFAULT;
      return {
        leftCollapsed: Boolean(parsed.leftCollapsed),
        leftWidth,
        rightWidth,
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    leftCollapsed: false,
    leftWidth: LAYOUT_LIMITS.LEFT_DEFAULT,
    rightWidth: LAYOUT_LIMITS.RIGHT_DEFAULT,
  };
}

export function readStorage(key: string): string {
  try {
    return window.localStorage.getItem(key) || "";
  } catch {
    return "";
  }
}

export function writeStorage(key: string, val: string): void {
  try {
    if (val) window.localStorage.setItem(key, val);
    else window.localStorage.removeItem(key);
  } catch {
    // ignore storage quota / privacy mode errors
  }
}
