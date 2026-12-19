/**
 * Lightweight cross-component bus for the right-pane「文件树」tab.
 *
 * Chat bubbles (and other surfaces) can jump straight into the file tree without
 * threading new props through every ChatStage layer:
 *   requestFileTreeFocus({ filter: "round", roundPaths })
 *     1) dispatch `tedcub:open-filetree`  → App opens / reveals the singleton file-tree tab
 *     2) dispatch `tedcub:filetree-focus` → FileTreePanel applies filter + highlight
 *   requestFileTreeFocus({ filter: "round", path, line, roundPaths })
 *     → chip click: highlights the file node AND asks the panel to peek at `line`
 *   clearFileTreeFocus()
 *     → ✕ / Esc / second click on the same chip: drops the active file + line (keeps filter)
 * The latest request is cached so a freshly-mounted panel picks it up immediately.
 */

export type FileTreeFilter = "all" | "round" | "changed";

export interface FileTreeFocusRequest {
  filter: FileTreeFilter;
  path?: string;
  /** 1-based line number to peek / highlight inside the focused file */
  line?: number;
  /** Optional per-message override for the「本轮」file set (absolute paths) */
  roundPaths?: string[];
  seq: number;
}

export const OPEN_FILETREE_EVENT = "tedcub:open-filetree";
export const FILETREE_FOCUS_EVENT = "tedcub:filetree-focus";

let current: FileTreeFocusRequest = { filter: "all", seq: 0 };
const listeners = new Set<() => void>();

function emit() {
  for (const cb of Array.from(listeners)) {
    try {
      cb();
    } catch {
      // ignore listener failures
    }
  }
}

function dispatchFocus() {
  try {
    window.dispatchEvent(new CustomEvent(FILETREE_FOCUS_EVENT, { detail: current }));
  } catch {
    // non-browser environment (tests) — state is still cached
  }
}

export function getFileTreeFocus(): FileTreeFocusRequest {
  return current;
}

/** Subscribe for React useSyncExternalStore (chips reflect the active file/line). */
export function subscribeFileTreeFocus(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function requestFileTreeFocus(req: {
  filter?: FileTreeFilter;
  path?: string;
  line?: number;
  roundPaths?: string[];
}): FileTreeFocusRequest {
  const line =
    typeof req.line === "number" && Number.isFinite(req.line) && req.line > 0
      ? Math.floor(req.line)
      : undefined;
  current = {
    filter: req.filter || "round",
    path: req.path,
    line,
    roundPaths: req.roundPaths && req.roundPaths.length > 0 ? req.roundPaths : undefined,
    seq: current.seq + 1,
  };
  try {
    window.dispatchEvent(new CustomEvent(OPEN_FILETREE_EVENT, { detail: current }));
  } catch {
    // non-browser environment (tests) — state is still cached
  }
  dispatchFocus();
  emit();
  return current;
}

/** Drop the focused file/line but keep the current filter + round set (✕ / Esc / toggle-off). */
export function clearFileTreeFocus(): FileTreeFocusRequest {
  current = {
    filter: current.filter,
    path: undefined,
    line: undefined,
    roundPaths: current.roundPaths,
    seq: current.seq + 1,
  };
  dispatchFocus();
  emit();
  return current;
}
