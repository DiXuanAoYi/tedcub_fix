import { useSyncExternalStore } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { ExecutionStep, Persona } from "../api";
import type { LiveTaskPlanState } from "../components/TaskPlanTray";

export interface TurnStreamSnapshot {
  streamingText: string;
  streamingSteps: ExecutionStep[];
  streamingPersona: Persona | null;
  streamingStartedAt: number | null;
  liveTaskPlan: LiveTaskPlanState | null;
}

const EMPTY_STEPS: ExecutionStep[] = [];

type Listener = () => void;

export interface TurnStreamStore {
  getSnapshot: () => TurnStreamSnapshot;
  getText: () => string;
  getHasText: () => boolean;
  getSteps: () => ExecutionStep[];
  getPersona: () => Persona | null;
  getStartedAt: () => number | null;
  getTaskPlan: () => LiveTaskPlanState | null;

  setStreamingText: Dispatch<SetStateAction<string>>;
  setStreamingSteps: Dispatch<SetStateAction<ExecutionStep[]>>;
  setStreamingPersona: Dispatch<SetStateAction<Persona | null>>;
  setStreamingStartedAt: Dispatch<SetStateAction<number | null>>;
  setLiveTaskPlan: Dispatch<SetStateAction<LiveTaskPlanState | null>>;
  reset: () => void;

  subscribeText: (listener: Listener) => () => void;
  subscribeHasText: (listener: Listener) => () => void;
  subscribeSteps: (listener: Listener) => () => void;
  subscribePersona: (listener: Listener) => () => void;
  subscribeStartedAt: (listener: Listener) => () => void;
  subscribeTaskPlan: (listener: Listener) => () => void;
  /** Fires on text or step updates without requiring React state in parent shells (e.g. scroll chase). */
  subscribeStreamActivity: (listener: Listener) => () => void;
}

function notifyAll(listeners: Set<Listener>): void {
  if (listeners.size === 0) return;
  for (const fn of listeners) {
    fn();
  }
}

export function createTurnStreamStore(): TurnStreamStore {
  let state: TurnStreamSnapshot = {
    streamingText: "",
    streamingSteps: EMPTY_STEPS,
    streamingPersona: null,
    streamingStartedAt: null,
    liveTaskPlan: null,
  };

  const textListeners = new Set<Listener>();
  const hasTextListeners = new Set<Listener>();
  const stepsListeners = new Set<Listener>();
  const personaListeners = new Set<Listener>();
  const startedAtListeners = new Set<Listener>();
  const planListeners = new Set<Listener>();
  const activityListeners = new Set<Listener>();

  const setStreamingText: Dispatch<SetStateAction<string>> = (nextOrUpdater) => {
    const prev = state.streamingText;
    const next =
      typeof nextOrUpdater === "function" ? nextOrUpdater(prev) : nextOrUpdater;
    if (Object.is(prev, next)) return;
    const hadText = prev.length > 0;
    const hasText = next.length > 0;
    state = { ...state, streamingText: next };
    notifyAll(textListeners);
    if (hadText !== hasText) {
      notifyAll(hasTextListeners);
    }
    notifyAll(activityListeners);
  };

  const setStreamingSteps: Dispatch<SetStateAction<ExecutionStep[]>> = (
    nextOrUpdater,
  ) => {
    const prev = state.streamingSteps;
    const next =
      typeof nextOrUpdater === "function" ? nextOrUpdater(prev) : nextOrUpdater;
    if (Object.is(prev, next)) return;
    if (prev.length === 0 && next.length === 0) return;
    state = { ...state, streamingSteps: next };
    notifyAll(stepsListeners);
    notifyAll(activityListeners);
  };

  const setStreamingPersona: Dispatch<SetStateAction<Persona | null>> = (
    nextOrUpdater,
  ) => {
    const prev = state.streamingPersona;
    const next =
      typeof nextOrUpdater === "function" ? nextOrUpdater(prev) : nextOrUpdater;
    if (Object.is(prev, next)) return;
    state = { ...state, streamingPersona: next };
    notifyAll(personaListeners);
  };

  const setStreamingStartedAt: Dispatch<SetStateAction<number | null>> = (
    nextOrUpdater,
  ) => {
    const prev = state.streamingStartedAt;
    const next =
      typeof nextOrUpdater === "function" ? nextOrUpdater(prev) : nextOrUpdater;
    if (Object.is(prev, next)) return;
    state = { ...state, streamingStartedAt: next };
    notifyAll(startedAtListeners);
  };

  const setLiveTaskPlan: Dispatch<SetStateAction<LiveTaskPlanState | null>> = (
    nextOrUpdater,
  ) => {
    const prev = state.liveTaskPlan;
    const next =
      typeof nextOrUpdater === "function" ? nextOrUpdater(prev) : nextOrUpdater;
    if (Object.is(prev, next)) return;
    state = { ...state, liveTaskPlan: next };
    notifyAll(planListeners);
  };

  const reset = () => {
    setStreamingText("");
    setStreamingSteps(EMPTY_STEPS);
    setStreamingPersona(null);
    setStreamingStartedAt(null);
    setLiveTaskPlan(null);
  };

  const makeSubscribe = (set: Set<Listener>) => (listener: Listener) => {
    set.add(listener);
    return () => {
      set.delete(listener);
    };
  };

  return {
    getSnapshot: () => state,
    getText: () => state.streamingText,
    getHasText: () => state.streamingText.length > 0,
    getSteps: () => state.streamingSteps,
    getPersona: () => state.streamingPersona,
    getStartedAt: () => state.streamingStartedAt,
    getTaskPlan: () => state.liveTaskPlan,

    setStreamingText,
    setStreamingSteps,
    setStreamingPersona,
    setStreamingStartedAt,
    setLiveTaskPlan,
    reset,

    subscribeText: makeSubscribe(textListeners),
    subscribeHasText: makeSubscribe(hasTextListeners),
    subscribeSteps: makeSubscribe(stepsListeners),
    subscribePersona: makeSubscribe(personaListeners),
    subscribeStartedAt: makeSubscribe(startedAtListeners),
    subscribeTaskPlan: makeSubscribe(planListeners),
    subscribeStreamActivity: makeSubscribe(activityListeners),
  };
}

export const turnStreamStore = createTurnStreamStore();

export function useTurnStreamText(store: TurnStreamStore = turnStreamStore): string {
  return useSyncExternalStore(store.subscribeText, store.getText, store.getText);
}

export function useTurnStreamHasText(store: TurnStreamStore = turnStreamStore): boolean {
  return useSyncExternalStore(store.subscribeHasText, store.getHasText, store.getHasText);
}

export function useTurnStreamSteps(store: TurnStreamStore = turnStreamStore): ExecutionStep[] {
  return useSyncExternalStore(store.subscribeSteps, store.getSteps, store.getSteps);
}

export function useTurnStreamPersona(store: TurnStreamStore = turnStreamStore): Persona | null {
  return useSyncExternalStore(store.subscribePersona, store.getPersona, store.getPersona);
}

export function useTurnStreamStartedAt(store: TurnStreamStore = turnStreamStore): number | null {
  return useSyncExternalStore(store.subscribeStartedAt, store.getStartedAt, store.getStartedAt);
}

export function useTurnStreamTaskPlan(
  store: TurnStreamStore = turnStreamStore,
): LiveTaskPlanState | null {
  return useSyncExternalStore(store.subscribeTaskPlan, store.getTaskPlan, store.getTaskPlan);
}
