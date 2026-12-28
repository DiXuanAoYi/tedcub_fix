/**
 * Generic bounded immutable Undo/Redo history stack (QW-2).
 */
export interface UndoStackState<T> {
  past: T[];
  present: T;
  future: T[];
  maxDepth: number;
}

export function createUndoStack<T>(initial: T, maxDepth: number = 50): UndoStackState<T> {
  return {
    past: [],
    present: initial,
    future: [],
    maxDepth: Math.max(1, Math.floor(maxDepth)),
  };
}

export function pushUndoSnapshot<T>(state: UndoStackState<T>, next: T): UndoStackState<T> {
  const past = [...state.past, state.present];
  if (past.length > state.maxDepth) {
    past.splice(0, past.length - state.maxDepth);
  }
  return {
    past,
    present: next,
    future: [],
    maxDepth: state.maxDepth,
  };
}

export function undoStackStep<T>(state: UndoStackState<T>): UndoStackState<T> {
  if (state.past.length === 0) return state;
  const previous = state.past[state.past.length - 1];
  const past = state.past.slice(0, -1);
  return {
    past,
    present: previous,
    future: [state.present, ...state.future].slice(0, state.maxDepth),
    maxDepth: state.maxDepth,
  };
}

export function redoStackStep<T>(state: UndoStackState<T>): UndoStackState<T> {
  if (state.future.length === 0) return state;
  const next = state.future[0];
  const future = state.future.slice(1);
  return {
    past: [...state.past, state.present].slice(-state.maxDepth),
    present: next,
    future,
    maxDepth: state.maxDepth,
  };
}

export function canUndo<T>(state: UndoStackState<T>): boolean {
  return state.past.length > 0;
}

export function canRedo<T>(state: UndoStackState<T>): boolean {
  return state.future.length > 0;
}
