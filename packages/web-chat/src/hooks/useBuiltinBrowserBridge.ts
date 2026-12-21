import { useEffect, useRef } from "react";
import { shellBridge } from "../shell-bridge";
import type { BrowserTabRecord } from "../utils/browser-tabs";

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
}: UseBuiltinBrowserBridgeOptions): void {
  const tabsRef = useRef(tabs);
  const activeTabIdRef = useRef(activeTabId);
  const openTabRef = useRef(onOpenOrNavigateTab);

  tabsRef.current = tabs;
  activeTabIdRef.current = activeTabId;
  openTabRef.current = onOpenOrNavigateTab;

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
              };
            });
            await postResult(cmd.id, true, merged);
            return;
          }

          case "ensureTab": {
            const url = typeof params.url === "string" ? params.url.trim() : "";
            const incognito = Boolean(params.incognito);
            const createNew = Boolean(params.createNew);
            const background = Boolean(params.background);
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
            const targetId = openTabRef.current({ tabId: requestedTabId, url });
            if (isNativeEngine) {
              await shellBridge.browserNavigate?.({ tabId: targetId, url });
            }
            await postResult(cmd.id, true, { tabId: targetId, url });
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
