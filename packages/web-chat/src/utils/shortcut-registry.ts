export type ShortcutScope = "global" | "chat" | "browser" | "workflow";

export interface ShortcutEntry {
  id: string;
  scope: ShortcutScope;
  combo: string;
  labelZh: string;
  labelEn: string;
  categoryZh: string;
  categoryEn: string;
}

export interface ShortcutConflict {
  combo: string;
  scope: ShortcutScope;
  entries: ShortcutEntry[];
}

const BUILTIN_SHORTCUTS: ShortcutEntry[] = [
  {
    id: "global.universal-search",
    scope: "global",
    combo: "Ctrl+Shift+P",
    labelZh: "全局统一搜索（对话 / 网页 / 剧本 / 产物 / 设置）",
    labelEn: "Global Universal Search (Chats / Browser / Workflows / Artifacts / Settings)",
    categoryZh: "全局导航",
    categoryEn: "Global Navigation",
  },
  {
    id: "global.shortcut-cheatsheet",
    scope: "global",
    combo: "Ctrl+/",
    labelZh: "打开快捷键速查与冲突检测面板",
    labelEn: "Open Keyboard Shortcuts & Conflict Inspector",
    categoryZh: "全局导航",
    categoryEn: "Global Navigation",
  },
  {
    id: "global.workspace-snapshots",
    scope: "global",
    combo: "Ctrl+Alt+W",
    labelZh: "工作区现场快照（保存 / 秒切完整上下文）",
    labelEn: "Workspace Session Snapshots",
    categoryZh: "全局导航",
    categoryEn: "Global Navigation",
  },
  {
    id: "browser.command-palette",
    scope: "browser",
    combo: "Ctrl+K",
    labelZh: "内置浏览器超级命令面板（标签 / 收藏 / 历史 / 扩展 / 命令）",
    labelEn: "Browser Unified Command Palette",
    categoryZh: "内置浏览器",
    categoryEn: "Built-in Browser",
  },
  {
    id: "browser.tab-search",
    scope: "browser",
    combo: "Ctrl+Shift+A",
    labelZh: "直达标签页搜索模式",
    labelEn: "Jump to Tab Search Mode",
    categoryZh: "内置浏览器",
    categoryEn: "Built-in Browser",
  },
  {
    id: "browser.reopen-closed",
    scope: "browser",
    combo: "Ctrl+Shift+T",
    labelZh: "恢复上一个关闭的标签页",
    labelEn: "Reopen Last Closed Tab",
    categoryZh: "内置浏览器",
    categoryEn: "Built-in Browser",
  },
  {
    id: "browser.find-in-page",
    scope: "browser",
    combo: "Ctrl+F",
    labelZh: "页内查找（高亮匹配）",
    labelEn: "Find in Page",
    categoryZh: "内置浏览器",
    categoryEn: "Built-in Browser",
  },
  {
    id: "browser.zoom",
    scope: "browser",
    combo: "Ctrl+= / Ctrl+- / Ctrl+0",
    labelZh: "按域名记忆缩放（放大 / 缩小 / 重置）",
    labelEn: "Per-Domain Zoom (In / Out / Reset)",
    categoryZh: "内置浏览器",
    categoryEn: "Built-in Browser",
  },
  {
    id: "browser.multi-select-tabs",
    scope: "browser",
    combo: "Ctrl+Click / Shift+Click",
    labelZh: "标签栏多选（批量外部打开 / 打包发给 AI）",
    labelEn: "Multi-Select Tabs (Batch External Open / Pack to AI)",
    categoryZh: "内置浏览器",
    categoryEn: "Built-in Browser",
  },
  {
    id: "workflow.undo-redo",
    scope: "workflow",
    combo: "Ctrl+Z / Ctrl+Y",
    labelZh: "可视化剧本撤销 / 重做",
    labelEn: "Workflow Canvas Undo / Redo",
    categoryZh: "可视化剧本",
    categoryEn: "Workflow Studio",
  },
  {
    id: "workflow.select-all",
    scope: "workflow",
    combo: "Ctrl+A",
    labelZh: "全选画布节点",
    labelEn: "Select All Canvas Nodes",
    categoryZh: "可视化剧本",
    categoryEn: "Workflow Studio",
  },
  {
    id: "workflow.delete-node",
    scope: "workflow",
    combo: "Delete / Backspace",
    labelZh: "删除选中节点或连线",
    labelEn: "Delete Selected Nodes or Edge",
    categoryZh: "可视化剧本",
    categoryEn: "Workflow Studio",
  },
];

const dynamicShortcuts = new Map<string, ShortcutEntry>();

export function registerShortcut(entry: ShortcutEntry): () => void {
  dynamicShortcuts.set(entry.id, entry);
  return () => {
    dynamicShortcuts.delete(entry.id);
  };
}

export function listShortcuts(): ShortcutEntry[] {
  const merged = new Map<string, ShortcutEntry>();
  for (const s of BUILTIN_SHORTCUTS) merged.set(s.id, s);
  for (const [k, v] of dynamicShortcuts.entries()) merged.set(k, v);
  return Array.from(merged.values());
}

export function normalizeCombo(combo: string): string {
  return combo
    .toLowerCase()
    .replace(/cmd|meta|command/g, "ctrl")
    .replace(/\s+/g, "");
}

export function detectShortcutConflicts(entries: ShortcutEntry[] = listShortcuts()): ShortcutConflict[] {
  const bucket = new Map<string, ShortcutEntry[]>();
  for (const e of entries) {
    if (e.combo.includes("/")) continue;
    const key = `${e.scope}::${normalizeCombo(e.combo)}`;
    const arr = bucket.get(key) || [];
    arr.push(e);
    bucket.set(key, arr);
  }
  const conflicts: ShortcutConflict[] = [];
  for (const arr of bucket.values()) {
    if (arr.length > 1) {
      conflicts.push({ combo: arr[0].combo, scope: arr[0].scope, entries: arr });
    }
  }
  return conflicts;
}
