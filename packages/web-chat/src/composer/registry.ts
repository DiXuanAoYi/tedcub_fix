import type {
  ComposerHighlightSpan,
  ComposerPluginContext,
  ComposerPluginMenuItem,
  ComposerSuggestion,
  ComposerTriggerMatch,
  ComposerTriggerPlugin,
} from "./types";
import { personaMentionPlugin } from "./plugins/persona-mention-plugin";
import { slashCommandPlugin } from "./plugins/slash-command-plugin";

export interface ActiveTriggerResolution {
  plugin: ComposerTriggerPlugin;
  match: ComposerTriggerMatch;
  suggestions: ComposerSuggestion[];
}

export interface RegisteredComposerMenuItem {
  pluginId: string;
  menuItem: ComposerPluginMenuItem;
}

/**
 * Pure helper for inserting a plugin token (`@`, `/goal `, etc.) from the `+` menu.
 * - Start of input or already preceded by whitespace/newline: NO leading space.
 * - Immediately after non-whitespace text: prepend a single space.
 */
export function computeComposerTokenInsertion(
  text: string,
  caretIndex: number,
  rawToken: string,
): { nextText: string; nextCaret: number; inserted: string } {
  const safeCaret = Math.max(0, Math.min(text.length, caretIndex));
  const before = text.slice(0, safeCaret);
  const after = text.slice(safeCaret);
  const needsLeadingSpace = before.length > 0 && !/\s$/.test(before);
  const inserted = `${needsLeadingSpace ? " " : ""}${rawToken}`;
  const nextText = `${before}${inserted}${after}`;
  return {
    nextText,
    nextCaret: before.length + inserted.length,
    inserted,
  };
}

export class ComposerPluginRegistry {
  private readonly plugins = new Map<string, ComposerTriggerPlugin>();

  constructor(initial: ComposerTriggerPlugin[] = []) {
    for (const plugin of initial) {
      this.register(plugin);
    }
  }

  register(plugin: ComposerTriggerPlugin): void {
    this.plugins.set(plugin.id, plugin);
  }

  unregister(pluginId: string): boolean {
    return this.plugins.delete(pluginId);
  }

  list(): ComposerTriggerPlugin[] {
    return Array.from(this.plugins.values());
  }

  listMenuItems(disabledPluginIds?: ReadonlySet<string>): RegisteredComposerMenuItem[] {
    const items: RegisteredComposerMenuItem[] = [];
    for (const plugin of this.plugins.values()) {
      if (disabledPluginIds?.has(plugin.id)) continue;
      if (!plugin.menuItem) continue;
      items.push({ pluginId: plugin.id, menuItem: plugin.menuItem });
    }
    items.sort((a, b) => (a.menuItem.order ?? 100) - (b.menuItem.order ?? 100));
    return items;
  }

  findHighlights(
    text: string,
    ctx: ComposerPluginContext,
    disabledPluginIds?: ReadonlySet<string>,
  ): ComposerHighlightSpan[] {
    if (!text) return [];
    const spans: ComposerHighlightSpan[] = [];
    for (const plugin of this.plugins.values()) {
      if (disabledPluginIds?.has(plugin.id)) continue;
      if (!plugin.findActiveHighlights) continue;
      for (const span of plugin.findActiveHighlights(text, ctx)) {
        if (span.end > span.start && span.start >= 0 && span.end <= text.length) {
          spans.push(span);
        }
      }
    }
    if (spans.length <= 1) return spans;
    spans.sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start));
    const nonOverlapping: ComposerHighlightSpan[] = [];
    let cursor = 0;
    for (const span of spans) {
      if (span.start < cursor) continue;
      nonOverlapping.push(span);
      cursor = span.end;
    }
    return nonOverlapping;
  }

  resolveAtCaret(
    text: string,
    caretIndex: number,
    ctx: ComposerPluginContext,
    disabledPluginIds?: ReadonlySet<string>,
  ): ActiveTriggerResolution | null {
    const beforeCaret = text.slice(0, caretIndex);
    for (const plugin of this.plugins.values()) {
      if (disabledPluginIds?.has(plugin.id)) continue;
      const match = plugin.match(beforeCaret, caretIndex);
      if (match) {
        return {
          plugin,
          match,
          suggestions: plugin.getSuggestions(match.query, ctx),
        };
      }
    }
    return null;
  }
}

export const defaultComposerPluginRegistry = new ComposerPluginRegistry([
  personaMentionPlugin,
  slashCommandPlugin,
]);
