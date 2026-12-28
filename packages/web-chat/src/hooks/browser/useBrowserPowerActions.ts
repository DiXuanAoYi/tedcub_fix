import { useCallback, useEffect, useState } from "react";
import { shellBridge, type NativeBrowserDownloadAction, type NativeBrowserSyncStatePayload } from "../../shell-bridge";
import { browserExpansionApi } from "../../api/browser-expansion-api";
import { loadBrowserSettings } from "../../utils/browser-settings";
import {
  buildInjectTranslationsScript,
  COLLECT_TRANSLATE_SEGMENTS_SCRIPT,
  PAGE_EXPORT_MARKDOWN_SCRIPT,
  VIDEO_PIP_AND_SUBTITLES_SCRIPT,
} from "../../utils/browser-page-scripts";
import type { PowerStudioTabId } from "../../components/browser/BrowserPowerStudioModal";
import type { BrowserTabRecord } from "../../utils/browser-tabs";

export interface ExtendedNativeBrowserBridge {
  browserSyncState?: (payload: NativeBrowserSyncStatePayload) => Promise<boolean>;
  browserSetTabMuted?: (payload: { tabId: string; muted: boolean }) => Promise<boolean>;
  browserSetTabZoom?: (payload: { tabId: string; zoomFactor: number }) => Promise<boolean>;
  browserControlDownload?: (payload: {
    id: string;
    action: NativeBrowserDownloadAction | "keep" | "discard";
  }) => Promise<boolean>;
}

export function withBridgeTimeout<T>(promise: Promise<T> | undefined, ms: number): Promise<T | null> {
  if (!promise) return Promise.resolve(null);
  return new Promise<T | null>((resolve) => {
    const timer = window.setTimeout(() => resolve(null), ms);
    promise
      .then((res) => {
        window.clearTimeout(timer);
        resolve(res);
      })
      .catch(() => {
        window.clearTimeout(timer);
        resolve(null);
      });
  });
}

export function getExtendedNativeBridge(): ExtendedNativeBrowserBridge {
  const sb = shellBridge as unknown as ExtendedNativeBrowserBridge;
  const raw =
    typeof window !== "undefined"
      ? (window as unknown as { TedcubNativeShell?: ExtendedNativeBrowserBridge }).TedcubNativeShell
      : undefined;
  return {
    browserSyncState: sb.browserSyncState?.bind(shellBridge) ?? raw?.browserSyncState?.bind(raw),
    browserSetTabMuted: sb.browserSetTabMuted ?? raw?.browserSetTabMuted,
    browserSetTabZoom: sb.browserSetTabZoom ?? raw?.browserSetTabZoom,
    browserControlDownload: sb.browserControlDownload?.bind(shellBridge),
  };
}

export interface UseBrowserPowerActionsParams {
  isEn: boolean;
  isNativeEngine: boolean;
  tabs: BrowserTabRecord[];
  activeTab: BrowserTabRecord;
  onSelectTab: (tabId: string) => void;
  onToast: (msg: string) => void;
}

export function useBrowserPowerActions({
  isEn,
  isNativeEngine,
  tabs,
  activeTab,
  onSelectTab,
  onToast,
}: UseBrowserPowerActionsParams) {
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [powerStudioOpen, setPowerStudioOpen] = useState(false);
  const [powerStudioTab, setPowerStudioTab] = useState<PowerStudioTabId>("adblock");
  const [adblockBlockedCount, setAdblockBlockedCount] = useState(0);

  // Sync adblock rules + site policies to native WebView2 on startup
  useEffect(() => {
    if (!isNativeEngine) return;
    let cancelled = false;
    void browserExpansionApi.getAdblock().then((res) => {
      if (cancelled || !res.ok) return;
      setAdblockBlockedCount(res.stats?.totalBlocked ?? 0);
      if (res.nativePayload) {
        void shellBridge.browserSetAdblockRules?.({
          enabled: res.nativePayload.enabled,
          blockDomains: res.nativePayload.blockDomains,
          allowSites: res.nativePayload.allowSites,
        });
      }
    });
    const settings = loadBrowserSettings();
    if (settings.sitePolicies && Object.keys(settings.sitePolicies).length > 0) {
      void shellBridge.browserSetSitePolicies?.({
        policies: settings.sitePolicies as unknown as Record<string, Record<string, unknown>>,
      });
    }
    return () => {
      cancelled = true;
    };
  }, [isNativeEngine]);

  // Global browser shortcuts: Ctrl/Cmd+K (Command Palette) & Ctrl/Cmd+1..9 (Tab switching)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === "k" && e.shiftKey) {
        // Ctrl+Shift+K opens Browser Command Palette without colliding with global app Ctrl+K
        e.preventDefault();
        setCommandPaletteOpen((v) => !v);
        return;
      }
      if (!e.shiftKey && key >= "1" && key <= "9") {
        const target = e.target as HTMLElement | null;
        if (target && /INPUT|TEXTAREA|SELECT/.test(target.tagName)) return;
        const idx = key === "9" ? tabs.length - 1 : Number(key) - 1;
        const tab = tabs[idx];
        if (tab) {
          e.preventDefault();
          onSelectTab(tab.id);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [tabs, onSelectTab]);

  const execInTab = useCallback(async (tabId: string, script: string): Promise<unknown> => {
    if (!shellBridge.browserExecScript) return null;
    try {
      const res = await shellBridge.browserExecScript({ tabId, script });
      if (res && typeof res === "object" && "result" in res) {
        return (res as { result?: unknown }).result;
      }
      return res;
    } catch {
      return null;
    }
  }, []);

  const openPowerStudio = useCallback((initialTab: PowerStudioTabId = "adblock") => {
    setPowerStudioTab(initialTab);
    setPowerStudioOpen(true);
  }, []);

  const handleExportMarkdown = useCallback(async () => {
    if (!activeTab?.id || !/^https?:\/\//i.test(activeTab.url)) {
      onToast(isEn ? "Open an HTTP(S) page first" : "请先打开一个网页");
      return;
    }
    const res = (await execInTab(activeTab.id, PAGE_EXPORT_MARKDOWN_SCRIPT)) as {
      ok?: boolean;
      title?: string;
      markdown?: string;
    } | null;
    const md = res?.markdown || `# ${activeTab.title || activeTab.url}\n\n${activeTab.url}\n`;
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const safeName = (res?.title || activeTab.title || "page").replace(/[\\/:*?"<>|]+/g, "_").slice(0, 60);
    a.href = url;
    a.download = `${safeName}.md`;
    a.click();
    URL.revokeObjectURL(url);
    onToast(isEn ? "Exported page to Markdown" : "已导出当前网页为 Markdown");
  }, [activeTab, execInTab, isEn, onToast]);

  const handleExportPdf = useCallback(async () => {
    if (!activeTab?.id || !/^https?:\/\//i.test(activeTab.url)) {
      onToast(isEn ? "Open an HTTP(S) page first" : "请先打开一个网页");
      return;
    }
    const res = await shellBridge.browserPrintToPdf?.({ tabId: activeTab.id });
    if (res?.ok) {
      onToast(isEn ? `Saved PDF: ${res.filePath}` : `已导出 PDF：${res.filePath}`);
    } else {
      onToast(res?.error || (isEn ? "PDF export requires desktop WebView2" : "PDF 导出需在桌面端原生内核下使用"));
    }
  }, [activeTab, isEn, onToast]);

  const handleToggleBilingualTranslate = useCallback(async () => {
    if (!activeTab?.id || !/^https?:\/\//i.test(activeTab.url)) return;
    const collected = (await execInTab(activeTab.id, COLLECT_TRANSLATE_SEGMENTS_SCRIPT)) as {
      ok?: boolean;
      cleared?: boolean;
      segments?: Array<{ id: string; text: string }>;
    } | null;
    if (!collected?.ok) {
      onToast(isEn ? "Could not access page paragraphs" : "无法读取当前页面段落");
      return;
    }
    if (collected.cleared) {
      onToast(isEn ? "Bilingual translation cleared" : "已关闭双语对照翻译");
      return;
    }
    const segs = collected.segments ?? [];
    if (segs.length === 0) {
      onToast(isEn ? "No translatable paragraphs found" : "当前页未发现可翻译正文段落");
      return;
    }
    onToast(isEn ? `Translating ${segs.length} paragraphs...` : `正在并行翻译 ${segs.length} 个段落...`);
    const targetLang = loadBrowserSettings().bilingualTranslateTargetLang || "zh-CN";
    const tr = await browserExpansionApi.translateSegments(
      segs.map((s) => s.text),
      targetLang,
    );
    if (tr.ok && Array.isArray(tr.translations)) {
      const pairs = segs.map((s, idx) => ({ id: s.id, text: tr.translations[idx] || "" }));
      await execInTab(activeTab.id, buildInjectTranslationsScript(pairs));
      onToast(isEn ? "Bilingual translation injected" : "沉浸式双语对照已就绪");
    }
  }, [activeTab, execInTab, isEn, onToast]);

  const handleTriggerVideoPip = useCallback(async () => {
    if (!activeTab?.id || !/^https?:\/\//i.test(activeTab.url)) return;
    const res = (await execInTab(activeTab.id, VIDEO_PIP_AND_SUBTITLES_SCRIPT)) as {
      ok?: boolean;
      pipTriggered?: boolean;
      cues?: Array<{ start: number; text: string }>;
      error?: string;
    } | null;
    if (!res?.ok) {
      onToast(res?.error || (isEn ? "No HTML5 video found on page" : "当前页未检测到视频"));
      return;
    }
    const cueCount = res.cues?.length ?? 0;
    onToast(
      isEn
        ? `PiP toggled${cueCount ? ` · ${cueCount} subtitle cues found` : ""}`
        : `已切换视频画中画${cueCount ? ` · 提取到 ${cueCount} 条字幕时间轴` : ""}`,
    );
  }, [activeTab, execInTab, isEn, onToast]);

  const handleSaveReadLater = useCallback(async () => {
    if (!activeTab?.id || !/^https?:\/\//i.test(activeTab.url)) return;
    const extracted = (await execInTab(activeTab.id, PAGE_EXPORT_MARKDOWN_SCRIPT)) as {
      ok?: boolean;
      title?: string;
      markdown?: string;
    } | null;
    const res = await browserExpansionApi.saveArchiveSnapshot({
      url: activeTab.url,
      title: extracted?.title || activeTab.title,
      markdown: extracted?.markdown || `# ${activeTab.title}\n\n${activeTab.url}`,
    });
    if (res.ok) {
      onToast(isEn ? "Saved to offline Read-Later Archive (FTS5)" : "已永久保存到离线稍后读知识库");
    }
  }, [activeTab, execInTab, isEn, onToast]);

  return {
    commandPaletteOpen,
    setCommandPaletteOpen,
    powerStudioOpen,
    setPowerStudioOpen,
    powerStudioTab,
    openPowerStudio,
    adblockBlockedCount,
    setAdblockBlockedCount,
    execInTab,
    handleExportMarkdown,
    handleExportPdf,
    handleToggleBilingualTranslate,
    handleTriggerVideoPip,
    handleSaveReadLater,
  };
}
