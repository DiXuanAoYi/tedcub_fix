import React, { useEffect, useMemo, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  Command,
  Globe,
  Keyboard,
  Layers,
  MessageSquare,
  Search,
  Settings,
  Shield,
  X,
} from "lucide-react";
import type { VirtualRoom } from "../api";
import type { SettingsTabId } from "./SettingsWindow";
import { useAppPreferences } from "../preferences";

export interface UniversalSearchResult {
  id: string;
  kind: "room" | "setting" | "action";
  title: string;
  subtitle?: string;
  onSelect: () => void;
}

export interface UniversalSearchModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  rooms: VirtualRoom[];
  onSelectRoom: (roomId: string) => void;
  onOpenSettingsTab: (tab: SettingsTabId) => void;
  onOpenShortcuts: () => void;
  onOpenWorkspaceSnapshots: () => void;
  onOpenBrowserTab?: () => void;
}

export function UniversalSearchModal({
  open,
  onOpenChange,
  rooms,
  onSelectRoom,
  onOpenSettingsTab,
  onOpenShortcuts,
  onOpenWorkspaceSnapshots,
  onOpenBrowserTab,
}: UniversalSearchModalProps) {
  const { language } = useAppPreferences();
  const isZh = language === "zh-CN";
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setSelectedIdx(0);
    const id = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, [open]);

  const items = useMemo<UniversalSearchResult[]>(() => {
    const q = query.trim().toLowerCase();
    const out: UniversalSearchResult[] = [];

    const actions: UniversalSearchResult[] = [
      {
        id: "act-workspace-snapshots",
        kind: "action",
        title: isZh ? "工作区现场快照（保存 / 秒切）" : "Workspace Session Snapshots",
        subtitle: "Ctrl+Alt+W",
        onSelect: onOpenWorkspaceSnapshots,
      },
      {
        id: "act-shortcuts",
        kind: "action",
        title: isZh ? "快捷键速查与冲突检测" : "Keyboard Shortcuts & Conflicts",
        subtitle: "Ctrl+/",
        onSelect: onOpenShortcuts,
      },
      ...(onOpenBrowserTab
        ? [
            {
              id: "act-open-browser",
              kind: "action" as const,
              title: isZh ? "切换到内置浏览器" : "Switch to Built-in Browser",
              subtitle: isZh ? "内置浏览器工作台" : "Built-in Browser Workspace",
              onSelect: onOpenBrowserTab,
            },
          ]
        : []),
    ];

    const settingsList: Array<{ id: SettingsTabId; zh: string; en: string; kw: string }> = [
      { id: "general", zh: "通用与外观皮肤 / 加密备份", en: "General & Themes / Encrypted Backup", kw: "theme skin backup" },
      { id: "browser", zh: "内置浏览器设置", en: "Built-in Browser Settings", kw: "browser zoom tab" },
      { id: "model", zh: "模型、通道与多账号防封", en: "Models, Providers & Multi-Account", kw: "llm api account proxy" },
      { id: "capabilities", zh: "插件、MCP 与能力中心", en: "Capabilities, Plugins & MCP", kw: "plugin mcp skill" },
      { id: "permissions", zh: "安全审批与权限策略", en: "Permissions & Security Policy", kw: "auth permission" },
      { id: "dashboard", zh: "监控、SOP 神经拓扑与诊断", en: "Dashboard, SOP Topology & Diagnostics", kw: "sop trace token" },
    ];

    for (const r of rooms) {
      const title = r.name || r.id;
      if (q && !title.toLowerCase().includes(q) && !r.id.toLowerCase().includes(q)) continue;
      out.push({
        id: `room-${r.id}`,
        kind: "room",
        title,
        subtitle: isZh ? `对话房间 · ${r.id.slice(0, 8)}` : `Chat Room · ${r.id.slice(0, 8)}`,
        onSelect: () => onSelectRoom(r.id),
      });
    }

    for (const act of actions) {
      if (q && !act.title.toLowerCase().includes(q) && !(act.subtitle || "").toLowerCase().includes(q)) continue;
      out.push(act);
    }

    for (const s of settingsList) {
      const label = isZh ? s.zh : s.en;
      if (q && !label.toLowerCase().includes(q) && !s.kw.includes(q)) continue;
      out.push({
        id: `setting-${s.id}`,
        kind: "setting",
        title: label,
        subtitle: isZh ? "设置中心" : "Settings",
        onSelect: () => onOpenSettingsTab(s.id),
      });
    }

    return out.slice(0, 32);
  }, [
    query,
    rooms,
    isZh,
    onSelectRoom,
    onOpenSettingsTab,
    onOpenShortcuts,
    onOpenWorkspaceSnapshots,
    onOpenBrowserTab,
  ]);

  const runItem = (item?: UniversalSearchResult) => {
    if (!item) return;
    onOpenChange(false);
    item.onSelect();
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[115] bg-black/45 backdrop-blur-[2px]" />
        <Dialog.Content
          data-tedcub-cutout="true"
          className="fixed left-1/2 top-[12vh] z-[116] flex w-[92vw] max-w-[640px] -translate-x-1/2 flex-col overflow-hidden rounded-2xl border shadow-2xl outline-none"
          style={{
            background: "var(--tc-surface-elevated, var(--tc-surface, #ffffff))",
            borderColor: "var(--tc-border, #e2e8f0)",
            color: "var(--tc-ink, #0f172a)",
          }}
        >
          <div
            className="flex items-center gap-2.5 border-b px-4 py-3"
            style={{ borderColor: "var(--tc-border, #e2e8f0)" }}
          >
            <Search className="h-4 w-4 shrink-0 opacity-60" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setSelectedIdx(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setSelectedIdx((i) => (items.length ? (i + 1) % items.length : 0));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setSelectedIdx((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  runItem(items[selectedIdx] ?? items[0]);
                }
              }}
              placeholder={
                isZh
                  ? "全局统一搜索：对话房间、设置、工作区快照、快捷键… (Ctrl+Shift+P)"
                  : "Universal Search: rooms, settings, workspaces, shortcuts… (Ctrl+Shift+P)"
              }
              className="w-full bg-transparent text-[13px] outline-none"
            />
            <Dialog.Close asChild>
              <button type="button" className="rounded-lg p-1 opacity-60 hover:opacity-100">
                <X className="h-4 w-4" />
              </button>
            </Dialog.Close>
          </div>

          <div className="max-h-[54vh] overflow-y-auto p-1.5">
            {items.length === 0 ? (
              <div className="py-8 text-center text-[12px] opacity-55">
                {isZh ? "未找到匹配结果" : "No matching results"}
              </div>
            ) : (
              items.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => runItem(item)}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left transition"
                  style={{
                    background:
                      idx === selectedIdx
                        ? "var(--tc-hover, rgba(148,163,184,0.14))"
                        : "transparent",
                  }}
                >
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-current/15 opacity-80">
                    {item.kind === "room" ? (
                      <MessageSquare className="h-3.5 w-3.5" />
                    ) : item.kind === "setting" ? (
                      <Settings className="h-3.5 w-3.5" />
                    ) : item.id === "act-shortcuts" ? (
                      <Keyboard className="h-3.5 w-3.5" />
                    ) : item.id === "act-open-browser" ? (
                      <Globe className="h-3.5 w-3.5" />
                    ) : item.id === "act-workspace-snapshots" ? (
                      <Layers className="h-3.5 w-3.5" />
                    ) : (
                      <Shield className="h-3.5 w-3.5" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12.5px] font-medium">{item.title}</div>
                    {item.subtitle && (
                      <div className="truncate text-[10.5px] opacity-60">{item.subtitle}</div>
                    )}
                  </div>
                </button>
              ))
            )}
          </div>

          <div
            className="flex items-center justify-between border-t px-4 py-1.5 text-[10.5px] opacity-60"
            style={{ borderColor: "var(--tc-border, #e2e8f0)" }}
          >
            <span className="inline-flex items-center gap-1">
              <Command className="h-3 w-3" />
              {isZh ? "↑↓ 导航 · Enter 跳转 · Esc 关闭" : "↑↓ Navigate · Enter Open · Esc Close"}
            </span>
            <span>Ctrl+Shift+P</span>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
