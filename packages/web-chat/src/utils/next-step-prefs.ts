/**
 * 「回复后推荐下一步」的本地偏好（localStorage）：
 * - enabled：是否显示推荐栏（默认开启；旧 key 沿用 tedcub_next_step_suggestions_enabled，兼容此前点过「不再提示」的用户）
 * - mode：auto = 智能生成（默认，调模型按本轮内容产 3 条）；template = 仅模板（零延迟，按本轮文件/主题具体化）
 * 设置面板与聊天气泡里的开关共用同一份存储，通过自定义事件实时同步。
 */

export const NEXT_STEP_ENABLED_KEY = "tedcub_next_step_suggestions_enabled";
export const NEXT_STEP_MODE_KEY = "tedcub_next_step_suggestions_mode";
export const NEXT_STEP_PREF_EVENT = "tedcub:next-step-prefs-changed";

export type NextStepMode = "auto" | "template";

function safeStorage(): Storage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function isNextStepEnabled(): boolean {
  const storage = safeStorage();
  if (!storage) return true;
  try {
    return storage.getItem(NEXT_STEP_ENABLED_KEY) !== "0";
  } catch {
    return true;
  }
}

export function getNextStepMode(): NextStepMode {
  const storage = safeStorage();
  if (!storage) return "auto";
  try {
    return storage.getItem(NEXT_STEP_MODE_KEY) === "template" ? "template" : "auto";
  } catch {
    return "auto";
  }
}

function emitPrefsChanged(): void {
  try {
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
      window.dispatchEvent(new Event(NEXT_STEP_PREF_EVENT));
    }
  } catch {
    // ignore
  }
}

export function setNextStepEnabled(enabled: boolean): void {
  const storage = safeStorage();
  if (!storage) return;
  try {
    storage.setItem(NEXT_STEP_ENABLED_KEY, enabled ? "1" : "0");
  } catch {
    // ignore
  }
  emitPrefsChanged();
}

export function setNextStepMode(mode: NextStepMode): void {
  const storage = safeStorage();
  if (!storage) return;
  try {
    storage.setItem(NEXT_STEP_MODE_KEY, mode === "template" ? "template" : "auto");
  } catch {
    // ignore
  }
  emitPrefsChanged();
}

export function subscribeNextStepPrefs(listener: () => void): () => void {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") {
    return () => {};
  }
  const onStorage = (event: StorageEvent) => {
    if (
      !event.key ||
      event.key === NEXT_STEP_ENABLED_KEY ||
      event.key === NEXT_STEP_MODE_KEY
    ) {
      listener();
    }
  };
  window.addEventListener(NEXT_STEP_PREF_EVENT, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(NEXT_STEP_PREF_EVENT, listener);
    window.removeEventListener("storage", onStorage);
  };
}
