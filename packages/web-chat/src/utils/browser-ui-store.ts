import { useSyncExternalStore } from "react";

export type BrowserToolbarDensity = "compact" | "pro";

export interface BrowserUiSnapshot {
  toolbarDensity: BrowserToolbarDensity;
  hoverStatusUrl: string;
  loadingProgress: number;
  isRecordingWorkflow: boolean;
  recordedStepCount: number;
}

const STORAGE_KEY = "tedcub.browser.toolbarDensity.v1";

function loadInitialDensity(): BrowserToolbarDensity {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === "compact" || raw === "pro") return raw;
  } catch {
    // ignore storage errors
  }
  return "pro";
}

let state: BrowserUiSnapshot = {
  toolbarDensity: loadInitialDensity(),
  hoverStatusUrl: "",
  loadingProgress: 0,
  isRecordingWorkflow: false,
  recordedStepCount: 0,
};

const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

export const browserUiStore = {
  getSnapshot(): BrowserUiSnapshot {
    return state;
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  setToolbarDensity(density: BrowserToolbarDensity): void {
    if (state.toolbarDensity === density) return;
    state = { ...state, toolbarDensity: density };
    try {
      window.localStorage.setItem(STORAGE_KEY, density);
    } catch {
      // ignore
    }
    emit();
  },
  toggleToolbarDensity(): BrowserToolbarDensity {
    const next: BrowserToolbarDensity = state.toolbarDensity === "pro" ? "compact" : "pro";
    this.setToolbarDensity(next);
    return next;
  },
  setHoverStatusUrl(url: string): void {
    if (state.hoverStatusUrl === url) return;
    state = { ...state, hoverStatusUrl: url };
    emit();
  },
  setLoadingProgress(progress: number): void {
    const clamped = Math.max(0, Math.min(100, Math.round(progress)));
    if (state.loadingProgress === clamped) return;
    state = { ...state, loadingProgress: clamped };
    emit();
  },
  setRecordingState(isRecording: boolean, stepCount?: number): void {
    const nextCount = typeof stepCount === "number" ? stepCount : state.recordedStepCount;
    if (state.isRecordingWorkflow === isRecording && state.recordedStepCount === nextCount) return;
    state = { ...state, isRecordingWorkflow: isRecording, recordedStepCount: nextCount };
    emit();
  },
};

export function useBrowserUiSelector<T>(selector: (snap: BrowserUiSnapshot) => T): T {
  return useSyncExternalStore(
    browserUiStore.subscribe,
    () => selector(browserUiStore.getSnapshot()),
    () => selector(browserUiStore.getSnapshot()),
  );
}
