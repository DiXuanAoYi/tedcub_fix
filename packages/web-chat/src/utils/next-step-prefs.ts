/**
 * 「回复后推荐下一步」的本地偏好（localStorage）：
 * - enabled：是否显示推荐栏（默认开启；旧 key 沿用 tedcub_next_step_suggestions_enabled，兼容此前点过「不再提示」的用户）
 * - mode：template = 仅模板（默认，零延迟零额度消耗，按本轮文件/主题具体化）；auto = 智能生成（调模型按本轮内容产 3 条）
 * 设置面板与聊天气泡里的开关共用同一份存储，通过自定义事件实时同步。
 */

export const NEXT_STEP_ENABLED_KEY = "tedcub_next_step_suggestions_enabled";
export const NEXT_STEP_MODE_KEY = "tedcub_next_step_suggestions_mode";
export const NEXT_STEP_MODEL_KEY = "tedcub_next_step_suggestions_model";
export const NEXT_STEP_PREF_EVENT = "tedcub:next-step-prefs-changed";

export type NextStepMode = "auto" | "template";

export interface NextStepModelOverride {
  mode: string;
  model: string;
}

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
  if (!storage) return "template";
  try {
    return storage.getItem(NEXT_STEP_MODE_KEY) === "auto" ? "auto" : "template";
  } catch {
    return "template";
  }
}

export function getNextStepModelOverride(): NextStepModelOverride | null {
  const storage = safeStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(NEXT_STEP_MODEL_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<NextStepModelOverride> | null;
    if (!parsed || typeof parsed !== "object") return null;
    const mode = typeof parsed.mode === "string" ? parsed.mode.trim() : "";
    const model = typeof parsed.model === "string" ? parsed.model.trim() : "";
    if (!mode) return null;
    return { mode, model };
  } catch {
    return null;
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
    storage.setItem(NEXT_STEP_MODE_KEY, mode === "auto" ? "auto" : "template");
  } catch {
    // ignore
  }
  emitPrefsChanged();
}

export function setNextStepModelOverride(override: NextStepModelOverride | null): void {
  const storage = safeStorage();
  if (!storage) return;
  try {
    if (!override || !override.mode.trim()) {
      storage.removeItem(NEXT_STEP_MODEL_KEY);
    } else {
      storage.setItem(
        NEXT_STEP_MODEL_KEY,
        JSON.stringify({
          mode: override.mode.trim(),
          model: (override.model || "").trim(),
        }),
      );
    }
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
      event.key === NEXT_STEP_MODE_KEY ||
      event.key === NEXT_STEP_MODEL_KEY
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
