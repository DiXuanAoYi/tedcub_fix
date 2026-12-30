import { useCallback, useEffect, useRef } from "react";
import { browserUiStore, useBrowserUiSelector } from "../utils/browser-ui-store";
import {
  sanitizeRecordedSteps,
  type RecordedBrowserActionKind,
  type RecordedBrowserStep,
} from "../utils/workflow-recorder";

const STORAGE_KEY = "tedcub.workflow.recordedSteps.v1";

function loadStoredSteps(): RecordedBrowserStep[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persistSteps(steps: RecordedBrowserStep[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(steps));
    window.dispatchEvent(new CustomEvent("tedcub:browser-workflow-recorded", { detail: { count: steps.length } }));
  } catch {
    // ignore storage quota errors
  }
}

export function useBrowserWorkflowRecorder(activeUrl: string, activeTitle: string) {
  const isRecording = useBrowserUiSelector((s) => s.isRecordingWorkflow);
  const recordedStepCount = useBrowserUiSelector((s) => s.recordedStepCount);
  const stepsRef = useRef<RecordedBrowserStep[]>([]);

  useEffect(() => {
    const existing = loadStoredSteps();
    stepsRef.current = existing;
    browserUiStore.setRecordingState(browserUiStore.getSnapshot().isRecordingWorkflow, existing.length);
  }, []);

  const recordStep = useCallback(
    (kind: RecordedBrowserActionKind, data: Omit<RecordedBrowserStep, "id" | "kind" | "timestamp">) => {
      if (!browserUiStore.getSnapshot().isRecordingWorkflow) return;
      const step: RecordedBrowserStep = {
        id: `rec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        kind,
        timestamp: Date.now(),
        ...data,
      };
      const sanitized = sanitizeRecordedSteps([...stepsRef.current, step]);
      stepsRef.current = sanitized;
      persistSteps(sanitized);
      browserUiStore.setRecordingState(true, sanitized.length);
    },
    [],
  );

  // Automatically capture navigations when recording is active
  useEffect(() => {
    if (!isRecording) return;
    if (!activeUrl || activeUrl === "about:blank" || activeUrl.startsWith("tedcub://")) return;
    recordStep("navigate", {
      url: activeUrl,
      label: activeTitle ? `打开 ${activeTitle.slice(0, 24)}` : undefined,
    });
  }, [isRecording, activeUrl, activeTitle, recordStep]);

  const toggleRecording = useCallback((): { started: boolean; stepCount: number } => {
    const currentlyRecording = browserUiStore.getSnapshot().isRecordingWorkflow;
    if (!currentlyRecording) {
      stepsRef.current = [];
      persistSteps([]);
      browserUiStore.setRecordingState(true, 0);
      if (activeUrl && activeUrl !== "about:blank" && !activeUrl.startsWith("tedcub://")) {
        const initStep: RecordedBrowserStep = {
          id: `rec-${Date.now()}-init`,
          kind: "navigate",
          timestamp: Date.now(),
          url: activeUrl,
          label: activeTitle ? `打开 ${activeTitle.slice(0, 24)}` : undefined,
        };
        stepsRef.current = [initStep];
        persistSteps(stepsRef.current);
        browserUiStore.setRecordingState(true, 1);
      }
      return { started: true, stepCount: stepsRef.current.length };
    } else {
      const finalSteps = sanitizeRecordedSteps(stepsRef.current);
      stepsRef.current = finalSteps;
      persistSteps(finalSteps);
      browserUiStore.setRecordingState(false, finalSteps.length);
      return { started: false, stepCount: finalSteps.length };
    }
  }, [activeUrl, activeTitle]);

  return {
    isRecording,
    recordedStepCount,
    recordStep,
    toggleRecording,
  };
}
