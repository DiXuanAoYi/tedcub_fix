import { useCallback, useMemo, useState } from "react";
import { api, type IosSimulatorPluginStatus, type VirtualRoom } from "../api";
import {
  BUILTIN_BROWSER_TAB_ID,
  BUILTIN_FILETREE_TAB_ID,
  BUILTIN_GIT_TAB_ID,
  BUILTIN_MEMORY_TAB_ID,
  BUILTIN_TERMINAL_TAB_ID,
  CHAT_INFO_TAB_ID,
  createArtifactTab,
  createBrowserTab,
  createChatInfoTab,
  createFileTreeTab,
  createGitTab,
  createMemoryTab,
  createTerminalTab,
  loadRightPaneRecent,
  recordRightPaneRecent,
  removeRightPaneRecent,
  type RightPaneRecentItem,
  type RightPaneTab,
} from "../plugins/right-pane-tabs";
import { createSquadBoardTab, SQUAD_BOARD_TAB_ID } from "../plugins/squad-board";
import { createSchedulerTab, SCHEDULER_TAB_ID } from "../plugins/scheduler";
import { createIosSimulatorTab, IOS_SIMULATOR_TAB_ID } from "../plugins/ios-simulator";
import type { PersistedWorkspaceState, RailSectionId } from "../workspace-state";

export interface UseRightPaneTabsOptions {
  initialWorkspace: PersistedWorkspaceState | null | undefined;
  legacyInfoOpen: boolean;
  rightPaneOpen: boolean;
  language: "en" | "zh-CN";
  activeRail: RailSectionId;
  setActiveRail: (rail: RailSectionId) => void;
  setRightPaneOpen: (open: boolean) => void;
  setIosSimStatus: (status: IosSimulatorPluginStatus | null) => void;
}

/**
 * P6-F 状态容器化 · 第二域：右栏 Tab 管理（tabs / activeTabId / recent / revealSeq）
 * 以及围绕 Tab 的打开、替换、关闭、插件开关清理、内置面板入口与 iOS 模拟器 Tab 生命周期。
 * 从 App() 中整块原样搬出，语义与副作用依赖未做任何改动。
 */
export function useRightPaneTabs({
  initialWorkspace,
  legacyInfoOpen,
  rightPaneOpen,
  language,
  activeRail,
  setActiveRail,
  setRightPaneOpen,
  setIosSimStatus,
}: UseRightPaneTabsOptions) {
  const [rightPaneTabs, setRightPaneTabs] = useState<RightPaneTab[]>(() => {
    const base = initialWorkspace?.rightPane.tabs ?? [];
    if (legacyInfoOpen && !base.some((t) => t.id === CHAT_INFO_TAB_ID)) {
      return [...base, createChatInfoTab()];
    }
    return base;
  });
  const [activeRightTabId, setActiveRightTabId] = useState<string | null>(() => {
    if (legacyInfoOpen) return CHAT_INFO_TAB_ID;
    return initialWorkspace?.rightPane.activeTabId ?? null;
  });
  const [rightPaneRecent, setRightPaneRecent] = useState<RightPaneRecentItem[]>(() =>
    loadRightPaneRecent(),
  );
  const [rightPaneRevealSeq, setRightPaneRevealSeq] = useState(0);

  const isPreviewOpen = Boolean(rightPaneOpen);
  const hasSystemRightTab = useMemo(
    () => rightPaneTabs.some((t) => t.id === CHAT_INFO_TAB_ID),
    [rightPaneTabs],
  );
  const isChatInfoOpen = Boolean(
    isPreviewOpen && hasSystemRightTab && activeRightTabId === CHAT_INFO_TAB_ID,
  );
  const isSquadBoardOpen = Boolean(
    isPreviewOpen &&
      rightPaneTabs.some((t) => t.id === SQUAD_BOARD_TAB_ID) &&
      activeRightTabId === SQUAD_BOARD_TAB_ID,
  );
  const isSchedulerOpen = Boolean(
    isPreviewOpen &&
      rightPaneTabs.some((t) => t.id === SCHEDULER_TAB_ID) &&
      activeRightTabId === SCHEDULER_TAB_ID,
  );

  // Upsert a singleton plugin/system tab (refresh title + subtitle in place, else append),
  // then activate it, optionally bump the reveal seq and force the right pane open.
  const openTab = useCallback(
    (tab: RightPaneTab, reveal = true) => {
      setRightPaneTabs((prev) => {
        const idx = prev.findIndex((t) => t.id === tab.id);
        if (idx >= 0) {
          const copy = [...prev];
          copy[idx] = { ...copy[idx], title: tab.title, subtitle: tab.subtitle };
          return copy;
        }
        return [...prev, tab];
      });
      setActiveRightTabId(tab.id);
      if (reveal) setRightPaneRevealSeq((n) => n + 1);
      setRightPaneOpen(true);
    },
    [setRightPaneOpen],
  );

  const closeTabsByPlugin = useCallback((pluginId: string) => {
    setRightPaneTabs((prevTabs) => {
      const remaining = prevTabs.filter((t) => t.pluginId !== pluginId);
      if (remaining.length === 0) {
        setActiveRightTabId(null);
      } else {
        setActiveRightTabId((curr) =>
          remaining.some((t) => t.id === curr) ? curr : remaining[0].id,
        );
      }
      return remaining;
    });
  }, []);

  const handleOpenArtifact = useCallback(
    (filePath: string, label?: string) => {
      const clean = filePath.trim();
      if (!clean) return;
      if (activeRail !== "chats") setActiveRail("chats");
      const now = Date.now();
      const nextTab = { ...createArtifactTab(clean, label), openedAt: now };
      setRightPaneTabs((prev) => {
        const existing = prev.find((t) => t.id === nextTab.id);
        if (existing) {
          return prev.map((t) => (t.id === nextTab.id ? { ...t, openedAt: now } : t));
        }
        return [...prev, nextTab];
      });
      setActiveRightTabId(nextTab.id);
      setRightPaneRecent((prev) => recordRightPaneRecent(prev, nextTab));
      setRightPaneRevealSeq((n) => n + 1);
      setRightPaneOpen(true);
    },
    [activeRail, setActiveRail, setRightPaneOpen],
  );

  const handleReplaceArtifactTab = useCallback((tabId: string, filePath: string, label?: string) => {
    const clean = filePath.trim();
    if (!clean) return;
    const nextTab = createArtifactTab(clean, label);
    setRightPaneTabs((prev) => {
      const alreadyOpen = prev.some((t) => t.id === nextTab.id);
      if (alreadyOpen) return prev;
      const idx = prev.findIndex((t) => t.id === tabId);
      if (idx === -1) return [...prev, nextTab];
      const next = prev.slice();
      next[idx] = nextTab;
      return next;
    });
    setActiveRightTabId(nextTab.id);
    setRightPaneRecent((prev) => recordRightPaneRecent(prev, nextTab));
  }, []);

  const handleCloseRightTab = useCallback(
    (tabId: string) => {
      const idx = rightPaneTabs.findIndex((t) => t.id === tabId);
      if (idx === -1) return;
      if (tabId === IOS_SIMULATOR_TAB_ID) {
        void api
          .notifyIosSimulatorTabClosed()
          .then((res) => {
            if (res.status) setIosSimStatus(res.status);
          })
          .catch(() => {});
      }
      const next = rightPaneTabs.filter((t) => t.id !== tabId);
      setRightPaneTabs(next);
      if (next.length === 0) {
        // Fall back to the default Workspace ("工作台") tab while keeping the right pane open
        setActiveRightTabId(null);
      } else if (activeRightTabId === tabId) {
        const fallback = next[Math.min(idx, next.length - 1)] || next[0];
        setActiveRightTabId(fallback ? fallback.id : null);
      }
    },
    [rightPaneTabs, activeRightTabId, setIosSimStatus],
  );

  const handleRemoveRightRecent = useCallback((id: string) => {
    setRightPaneRecent((prev) => removeRightPaneRecent(prev, id));
  }, []);

  const handleSelectRightTabStable = useCallback((tabId: string) => {
    setActiveRightTabId(tabId);
    setRightPaneRevealSeq((n) => n + 1);
  }, []);

  const openChatInfoTab = useCallback(
    (room: VirtualRoom | null) => {
      openTab(createChatInfoTab(room, language));
    },
    [openTab, language],
  );

  const openSquadBoardTab = useCallback(
    (room: VirtualRoom | null) => {
      openTab(createSquadBoardTab(room, language));
    },
    [openTab, language],
  );

  const openSchedulerTab = useCallback(
    (room: VirtualRoom | null) => {
      openTab(createSchedulerTab(room, language));
    },
    [openTab, language],
  );

  const handleOpenIosSimulator = useCallback(() => {
    openTab(createIosSimulatorTab(language));
  }, [openTab, language]);

  const handleIosSimulatorStatusChange = useCallback(
    (next: IosSimulatorPluginStatus) => {
      setIosSimStatus(next);
      if (!next.enabled) {
        setRightPaneTabs((prevTabs) => {
          if (!prevTabs.some((t) => t.id === IOS_SIMULATOR_TAB_ID)) return prevTabs;
          const remaining = prevTabs.filter((t) => t.id !== IOS_SIMULATOR_TAB_ID);
          if (remaining.length === 0) {
            setActiveRightTabId(null);
          } else {
            setActiveRightTabId((curr) =>
              remaining.some((t) => t.id === curr) ? curr : remaining[0].id,
            );
          }
          return remaining;
        });
      }
    },
    [setIosSimStatus],
  );

  const handleOpenBuiltinBrowser = useCallback(
    (url?: string) => {
      if (activeRail !== "chats") setActiveRail("chats");
      const nextTab = createBrowserTab(url, language);
      setRightPaneTabs((prev) => {
        const idx = prev.findIndex((t) => t.id === BUILTIN_BROWSER_TAB_ID);
        if (idx >= 0) {
          const copy = [...prev];
          // Keep the single right-pane tab title stable ("Browser" / "内置浏览器");
          // BrowserPaneTab handles opening/focusing URLs inside its secondary tab bar.
          copy[idx] = {
            ...copy[idx],
            title: language === "en" ? "Browser" : "内置浏览器",
            subtitle: url || copy[idx].subtitle,
            targetPath: url || copy[idx].targetPath,
            openedAt: Date.now(),
          };
          return copy;
        }
        return [
          ...prev,
          {
            ...nextTab,
            title: language === "en" ? "Browser" : "内置浏览器",
          },
        ];
      });
      setActiveRightTabId(BUILTIN_BROWSER_TAB_ID);
      setRightPaneRevealSeq((n) => n + 1);
      setRightPaneOpen(true);
    },
    [activeRail, setActiveRail, language, setRightPaneOpen],
  );

  const handleOpenBuiltinTerminal = useCallback(
    (cwd?: string) => {
      if (activeRail !== "chats") setActiveRail("chats");
      const nextTab = createTerminalTab(cwd, language);
      setRightPaneTabs((prev) => {
        const idx = prev.findIndex((t) => t.id === BUILTIN_TERMINAL_TAB_ID);
        if (idx >= 0) {
          const copy = [...prev];
          if (cwd) copy[idx] = { ...copy[idx], targetPath: cwd, subtitle: cwd };
          return copy;
        }
        return [...prev, nextTab];
      });
      setActiveRightTabId(BUILTIN_TERMINAL_TAB_ID);
      setRightPaneRevealSeq((n) => n + 1);
      setRightPaneOpen(true);
    },
    [activeRail, setActiveRail, language, setRightPaneOpen],
  );

  const handleOpenBuiltinGit = useCallback(
    (dir?: string) => {
      if (activeRail !== "chats") setActiveRail("chats");
      const nextTab = createGitTab(dir, language);
      setRightPaneTabs((prev) => {
        const idx = prev.findIndex((t) => t.id === BUILTIN_GIT_TAB_ID);
        if (idx >= 0) {
          const copy = [...prev];
          if (dir) copy[idx] = { ...copy[idx], targetPath: dir, subtitle: dir };
          return copy;
        }
        return [...prev, nextTab];
      });
      setActiveRightTabId(BUILTIN_GIT_TAB_ID);
      setRightPaneRevealSeq((n) => n + 1);
      setRightPaneOpen(true);
    },
    [activeRail, setActiveRail, language, setRightPaneOpen],
  );

  const handleOpenBuiltinFileTree = useCallback(
    (dir?: string) => {
      if (activeRail !== "chats") setActiveRail("chats");
      const nextTab = createFileTreeTab(dir, language);
      setRightPaneTabs((prev) => {
        const idx = prev.findIndex((t) => t.id === BUILTIN_FILETREE_TAB_ID);
        if (idx >= 0) {
          const copy = [...prev];
          if (dir) copy[idx] = { ...copy[idx], targetPath: dir, subtitle: nextTab.subtitle };
          return copy;
        }
        return [...prev, nextTab];
      });
      setActiveRightTabId(BUILTIN_FILETREE_TAB_ID);
      setRightPaneRevealSeq((n) => n + 1);
      setRightPaneOpen(true);
    },
    [activeRail, setActiveRail, language, setRightPaneOpen],
  );

  const handleOpenBuiltinMemory = useCallback(() => {
    if (activeRail !== "chats") setActiveRail("chats");
    const nextTab = createMemoryTab(language);
    setRightPaneTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === BUILTIN_MEMORY_TAB_ID);
      if (idx >= 0) return prev;
      return [...prev, nextTab];
    });
    setActiveRightTabId(BUILTIN_MEMORY_TAB_ID);
    setRightPaneRevealSeq((n) => n + 1);
    setRightPaneOpen(true);
  }, [activeRail, setActiveRail, language, setRightPaneOpen]);

  return {
    rightPaneTabs,
    setRightPaneTabs,
    activeRightTabId,
    setActiveRightTabId,
    rightPaneRecent,
    rightPaneRevealSeq,
    hasSystemRightTab,
    isChatInfoOpen,
    isSquadBoardOpen,
    isSchedulerOpen,
    openTab,
    closeTabsByPlugin,
    handleOpenArtifact,
    handleReplaceArtifactTab,
    handleCloseRightTab,
    handleRemoveRightRecent,
    handleSelectRightTabStable,
    openChatInfoTab,
    openSquadBoardTab,
    openSchedulerTab,
    handleOpenIosSimulator,
    handleIosSimulatorStatusChange,
    handleOpenBuiltinBrowser,
    handleOpenBuiltinTerminal,
    handleOpenBuiltinGit,
    handleOpenBuiltinFileTree,
    handleOpenBuiltinMemory,
  };
}
