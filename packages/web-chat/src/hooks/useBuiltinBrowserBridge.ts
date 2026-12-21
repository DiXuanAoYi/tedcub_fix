import { useEffect, useRef } from "react";
import { shellBridge } from "../shell-bridge";
import type { BrowserTabRecord } from "../utils/browser-tabs";

import type { BuiltinBrowserSettings } from "../utils/browser-settings";

interface BridgeCommand {
  id: string;
  method: string;
  params?: Record<string, unknown>;
}

interface UseBuiltinBrowserBridgeOptions {
  enabled: boolean;
  isNativeEngine: boolean;
  tabs: BrowserTabRecord[];
  activeTabId: string;
  ensuredNativeTabsRef: React.MutableRefObject<Set<string>>;
  onOpenOrNavigateTab: (opts: {
    tabId?: string;
    url: string;
    incognito?: boolean;
    createNew?: boolean;
    background?: boolean;
  }) => string;
  onCloseTab?: (tabId: string) => void;
  onSleepTab?: (tabId: string, level?: "light" | "deep") => Promise<boolean>;
  onWakeTab?: (tabId: string) => Promise<boolean>;
  onFindInPage?: (query: string, forward?: boolean) => Promise<boolean>;
  onTouchAiLease?: (tabId: string, ttlMs?: number) => void;
  getSettings?: () => BuiltinBrowserSettings;
}

/**
 * Maintains a lightweight local long-poll bridge so server-side Agents
 * (`tedcub_builtin_browser`) can inspect and control the embedded WebView2/WKWebView.
 */
export function useBuiltinBrowserBridge({
  enabled,
  isNativeEngine,
  tabs,
  activeTabId,
  ensuredNativeTabsRef,
  onOpenOrNavigateTab,
  onCloseTab,
  onSleepTab,
  onWakeTab,
  onFindInPage,
  onTouchAiLease,
  getSettings,
}: UseBuiltinBrowserBridgeOptions): void {
  const tabsRef = useRef(tabs);
  const activeTabIdRef = useRef(activeTabId);
  const openTabRef = useRef(onOpenOrNavigateTab);
  const closeTabRef = useRef(onCloseTab);
  const sleepTabRef = useRef(onSleepTab);
  const wakeTabRef = useRef(onWakeTab);
  const findInPageRef = useRef(onFindInPage);
  const touchLeaseRef = useRef(onTouchAiLease);
  const getSettingsRef = useRef(getSettings);

  tabsRef.current = tabs;
  activeTabIdRef.current = activeTabId;
  openTabRef.current = onOpenOrNavigateTab;
  closeTabRef.current = onCloseTab;
  sleepTabRef.current = onSleepTab;
  wakeTabRef.current = onWakeTab;
  findInPageRef.current = onFindInPage;
  touchLeaseRef.current = onTouchAiLease;
  getSettingsRef.current = getSettings;

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let abortCtrl: AbortController | null = null;

    const postResult = async (id: string, ok: boolean, data?: unknown, error?: string) => {
      try {
        await fetch("/api/builtin-browser/result", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, ok, data, error }),
        });
      } catch {
        // Ignore transient network hiccups during shutdown/reload
      }
    };

    const ensureAwakeAndLease = async (tabId: string) => {
      if (!tabId) return;
      touchLeaseRef.current?.(tabId, 60_000);
      const tab = tabsRef.current.find((t) => t.id === tabId);
      if (tab && (tab.sleepLevel || "awake") !== "awake" && wakeTabRef.current) {
        await wakeTabRef.current(tabId);
      }
    };

    const handleCommand = async (cmd: BridgeCommand) => {
      const params = cmd.params || {};
      const requestedTabId =
        typeof params.tabId === "string" && params.tabId.trim()
          ? params.tabId.trim()
          : activeTabIdRef.current;

      try {
        switch (cmd.method) {
          case "listTabs": {
            const nativeTabs = isNativeEngine ? (await shellBridge.browserListTabs?.()) || [] : [];
            const nativeMap = new Map(nativeTabs.map((t) => [t.tabId, t]));
            const merged = tabsRef.current.map((t) => {
              const nt = nativeMap.get(t.id);
              return {
                tabId: t.id,
                url: nt?.url || t.url,
                title: nt?.title || t.title,
                incognito: Boolean(t.incognito),
                isActive: t.id === activeTabIdRef.current,
                canGoBack: Boolean(t.canGoBack),
                canGoForward: Boolean(t.canGoForward),
                isLoading: nt?.isLoading ?? Boolean(t.isLoading),
                sleepLevel: t.sleepLevel || nt?.sleepLevel || "awake",
                scrollY: typeof t.scrollY === "number" ? t.scrollY : nt?.scrollY,
                lastActiveAt: t.lastActiveAt,
              };
            });
            await postResult(cmd.id, true, merged);
            return;
          }

          case "ensureTab": {
            const url = typeof params.url === "string" ? params.url.trim() : "";
            const incognito = Boolean(params.incognito);
            const createNew = Boolean(params.createNew);
            const background =
              typeof params.background === "boolean"
                ? params.background
                : Boolean(getSettingsRef.current?.().aiOpenInBackground);
            if (!url) {
              await postResult(cmd.id, false, undefined, "Missing url");
              return;
            }
            const targetId = openTabRef.current({
              tabId: createNew ? undefined : requestedTabId,
              url,
              incognito,
              createNew,
              background,
            });
            touchLeaseRef.current?.(targetId, 60_000);
            ensuredNativeTabsRef.current.add(targetId);
            if (isNativeEngine) {
              await shellBridge.browserEnsureTab?.({ tabId: targetId, url, incognito });
              await shellBridge.browserNavigate?.({ tabId: targetId, url });
            }
            await postResult(cmd.id, true, { tabId: targetId, url });
            return;
          }

          case "navigate": {
            const url = typeof params.url === "string" ? params.url.trim() : "";
            if (!url) {
              await postResult(cmd.id, false, undefined, "Missing url");
              return;
            }
            await ensureAwakeAndLease(requestedTabId);
            const targetId = openTabRef.current({ tabId: requestedTabId, url });
            touchLeaseRef.current?.(targetId, 60_000);
            if (isNativeEngine) {
              await shellBridge.browserNavigate?.({ tabId: targetId, url });
            }
            await postResult(cmd.id, true, { tabId: targetId, url });
            return;
          }

          case "closeTab": {
            if (!requestedTabId) {
              await postResult(cmd.id, false, undefined, "Missing tabId");
              return;
            }
            if (!closeTabRef.current) {
              await postResult(cmd.id, false, undefined, "closeTab handler unavailable");
              return;
            }
            closeTabRef.current(requestedTabId);
            await postResult(cmd.id, true, { tabId: requestedTabId });
            return;
          }

          case "sleepTab": {
            if (!requestedTabId || !sleepTabRef.current) {
              await postResult(cmd.id, false, undefined, "sleepTab handler unavailable");
              return;
            }
            const level = params.level === "deep" ? "deep" : "light";
            const ok = await sleepTabRef.current(requestedTabId, level);
            await postResult(cmd.id, ok, { tabId: requestedTabId, level }, ok ? undefined : "Tab cannot be slept (active or new tab)");
            return;
          }

          case "wakeTab": {
            if (!requestedTabId || !wakeTabRef.current) {
              await postResult(cmd.id, false, undefined, "wakeTab handler unavailable");
              return;
            }
            touchLeaseRef.current?.(requestedTabId, 60_000);
            const ok = await wakeTabRef.current(requestedTabId);
            await postResult(cmd.id, ok, { tabId: requestedTabId });
            return;
          }

          case "findInPage": {
            const query = typeof params.query === "string" ? params.query : "";
            const forward = params.forward !== false;
            if (!findInPageRef.current) {
              await postResult(cmd.id, false, undefined, "findInPage handler unavailable");
              return;
            }
            await ensureAwakeAndLease(requestedTabId);
            const found = await findInPageRef.current(query, forward);
            await postResult(cmd.id, true, { tabId: requestedTabId, query, found });
            return;
          }

          case "action": {
            const action = String(params.action || "") as
              | "back"
              | "forward"
              | "reload"
              | "stop"
              | "devtools";
            if (!isNativeEngine) {
              await postResult(cmd.id, false, undefined, "Native WebView required");
              return;
            }
            await ensureAwakeAndLease(requestedTabId);
            const ok = Boolean(
              await shellBridge.browserAction?.({ tabId: requestedTabId, action }),
            );
            await postResult(cmd.id, ok, { tabId: requestedTabId, action });
            return;
          }

          case "execScript": {
            const script = typeof params.script === "string" ? params.script : "";
            if (!isNativeEngine || !shellBridge.browserExecScript) {
              await postResult(cmd.id, false, undefined, "Native browserExecScript unavailable");
              return;
            }
            await ensureAwakeAndLease(requestedTabId);
            const res = await shellBridge.browserExecScript({ tabId: requestedTabId, script });
            if (!res) {
              await postResult(cmd.id, false, undefined, "execScript returned empty response");
              return;
            }
            await postResult(cmd.id, true, res);
            return;
          }

          case "captureScreenshot": {
            if (!isNativeEngine || !shellBridge.browserCaptureScreenshot) {
              await postResult(
                cmd.id,
                false,
                undefined,
                "Native browserCaptureScreenshot unavailable",
              );
              return;
            }
            await ensureAwakeAndLease(requestedTabId);
            const res = await shellBridge.browserCaptureScreenshot({ tabId: requestedTabId });
            if (!res?.dataUrl) {
              await postResult(cmd.id, false, undefined, "No screenshot data captured");
              return;
            }
            await postResult(cmd.id, true, res);
            return;
          }

          case "getLogs": {
            if (!isNativeEngine || !shellBridge.browserGetLogs) {
              await postResult(cmd.id, false, undefined, "Native browserGetLogs unavailable");
              return;
            }
            await ensureAwakeAndLease(requestedTabId);
            const res = await shellBridge.browserGetLogs({
              tabId: requestedTabId,
              clear: Boolean(params.clear),
            });
            await postResult(cmd.id, true, res || { console: [], network: [] });
            return;
          }

          case "listCookieDomains": {
            if (!isNativeEngine || !shellBridge.browserListCookieDomains) {
              await postResult(cmd.id, true, []);
              return;
            }
            const items = await shellBridge.browserListCookieDomains({
              incognito: Boolean(params.incognito),
            });
            await postResult(cmd.id, true, items);
            return;
          }

          default:
            await postResult(cmd.id, false, undefined, `Unknown command method: ${cmd.method}`);
        }
      } catch (err) {
        await postResult(
          cmd.id,
          false,
          undefined,
          err instanceof Error ? err.message : String(err),
        );
      }
    };

    const loop = async () => {
      while (!cancelled) {
        abortCtrl = new AbortController();
        try {
          const qs = new URLSearchParams({
            native: isNativeEngine ? "1" : "0",
            activeTabId: activeTabIdRef.current || "",
            tabCount: String(tabsRef.current.length),
            timeoutMs: "18000",
          });
          const res = await fetch(`/api/builtin-browser/poll?${qs.toString()}`, {
            signal: abortCtrl.signal,
            cache: "no-store",
          });
          if (!res.ok) {
            await new Promise((r) => setTimeout(r, 2500));
            continue;
          }
          const data = (await res.json()) as { ok?: boolean; command?: BridgeCommand | null };
          if (data.command && !cancelled) {
            void handleCommand(data.command);
          }
        } catch {
          if (cancelled) break;
          await new Promise((r) => setTimeout(r, 2000));
        }
      }
    };

    void loop();
    return () => {
      cancelled = true;
      abortCtrl?.abort();
    };
  }, [enabled, isNativeEngine, ensuredNativeTabsRef]);
}
