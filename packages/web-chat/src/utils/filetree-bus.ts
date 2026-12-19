/**
 * Lightweight cross-component bus for the right-pane「文件树」tab.
 *
 * Chat bubbles (and other surfaces) can jump straight into the file tree without
 * threading new props through every ChatStage layer:
 *   requestFileTreeFocus({ filter: "round", roundPaths })
 *     1) dispatch `tedcub:open-filetree`  → App opens / reveals the singleton file-tree tab
 *     2) dispatch `tedcub:filetree-focus` → FileTreePanel applies filter + highlight
 * The latest request is cached so a freshly-mounted panel picks it up immediately.
 */

export type FileTreeFilter = "all" | "round" | "changed";

export interface FileTreeFocusRequest {
  filter: FileTreeFilter;
  path?: string;
  /** Optional per-message override for the「本轮」file set (absolute paths) */
  roundPaths?: string[];
  seq: number;
}

export const OPEN_FILETREE_EVENT = "tedcub:open-filetree";
export const FILETREE_FOCUS_EVENT = "tedcub:filetree-focus";

let current: FileTreeFocusRequest = { filter: "all", seq: 0 };

export function getFileTreeFocus(): FileTreeFocusRequest {
  return current;
}

export function requestFileTreeFocus(req: {
  filter?: FileTreeFilter;
  path?: string;
  roundPaths?: string[];
}): FileTreeFocusRequest {
  current = {
    filter: req.filter || "round",
    path: req.path,
    roundPaths: req.roundPaths && req.roundPaths.length > 0 ? req.roundPaths : undefined,
    seq: current.seq + 1,
  };
  try {
    window.dispatchEvent(new CustomEvent(OPEN_FILETREE_EVENT, { detail: current }));
    window.dispatchEvent(new CustomEvent(FILETREE_FOCUS_EVENT, { detail: current }));
  } catch {
    // non-browser environment (tests) — state is still cached
  }
  return current;
}
