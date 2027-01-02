import type { Persona, VirtualRoom } from "../api";

export interface ComposerPluginContext {
  isGroup: boolean;
  currentRoomId?: string;
  groupMembers: Persona[];
  rooms: VirtualRoom[];
  runningRoomIds?: string[];
  /** Workspace-relative POSIX paths (from /api/workspace/files) for `@` file completion. */
  workspaceFiles?: string[];
  /** Active LLM / external CLI mode (e.g. `claude-cli`, `codex-cli`, `opencode-cli`) for native `/` commands. */
  llmMode?: string;
}

export interface ComposerTriggerMatch {
  pluginId: string;
  trigger: string;
  startIndex: number;
  query: string;
}

export interface ComposerSuggestion {
  id: string;
  label: string;
  insertText: string;
  sublabel: string;
  avatar: string;
  badge?: string;
  pinned?: boolean;
  /** Optional extra keywords used when filtering by `@query` (e.g. role, bio, full name). */
  searchText?: string;
  /** When true, clicking this item immediately inserts & closes instead of toggling multi-select (e.g. `@所有人`). */
  disableMultiSelect?: boolean;
  /** Optional right-side pill label for non-multi-select rows (e.g. `全员并行` / `填入`). */
  actionLabel?: string;
  actionLabelEn?: string;
}

export interface ComposerPluginMenuItem {
  /** Short menu title (Chinese / primary). */
  label: string;
  labelEn?: string;
  /** Concise explanation shown beneath the menu title. */
  description: string;
  descriptionEn?: string;
  /** Short trigger hint badge shown on the right (e.g. `@` or `/goal`). */
  shortcutHint?: string;
  /** Token inserted into the composer when chosen from the `+` menu (e.g. `@` or `/goal `). */
  insertToken: string;
  /** Declarative icon key rendered by ChatComposer. */
  icon?: "at" | "target" | "sparkles" | "slash";
  /** When true, open the trigger's suggestion popover immediately after inserting `insertToken`. */
  openSuggestionsAfterInsert?: boolean;
  /** Sort order inside the `+` menu (smaller appears higher). */
  order?: number;
}

export interface ComposerHighlightSpan {
  pluginId: string;
  start: number;
  end: number;
  text: string;
}

/**
 * Modular Context Editor Trigger Plugin (Layer 1 · Composer).
 * Each trigger (`@`, `/`, `#`, etc.) lives in its own isolated plugin file.
 * Removing a plugin from the registry cleanly removes its trigger autocomplete,
 * its `+` menu entry, and its inline pill highlight without touching ChatComposer trunk.
 */
export interface ComposerTriggerPlugin {
  readonly id: string;
  readonly trigger: string;
  readonly headerText: string;
  readonly headerTextEn?: string;
  readonly multiSelect?: boolean;
  /** Optional entry surfaced inside the composer's `+` action menu. */
  readonly menuItem?: ComposerPluginMenuItem;
  readonly emptyText: (query: string) => string;
  match(beforeCaret: string, caretIndex: number): ComposerTriggerMatch | null;
  getSuggestions(query: string, ctx: ComposerPluginContext): ComposerSuggestion[];
  /**
   * Optional scanner returning exact `[start, end)` ranges in `text` that genuinely
   * activate this plugin (never unactivated plain text like emails, paths, or code spans).
   */
  findActiveHighlights?(text: string, ctx: ComposerPluginContext): ComposerHighlightSpan[];
}
