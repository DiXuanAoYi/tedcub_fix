import React, { useCallback, useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  ArrowRight,
  Download,
  ExternalLink,
  FolderOpen,
  Globe,
  Loader2,
  Monitor,
  Puzzle,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  api,
  type CoreCapabilitiesStatusSnapshot,
  type IosSimulatorPluginStatus,
} from "../api";
import { useAppPreferences } from "../preferences";
import {
  BUILTIN_UI_PLUGINS,
  type UiPluginId,
  type UiPluginStateMap,
} from "../plugins";
import { shellBridge, type OsPermissionCheckItem } from "../shell-bridge";

export function PluginsDialog({
  open,
  onOpenChange,
  pluginStates,
  onTogglePlugin,
  embedded = false,
  onIosSimulatorStatusChange,
  onOpenIosSimulatorTab,
  onOpenKernelDashboard,
  onOpenPermissionsTab,
  onStartAiGuide,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pluginStates: UiPluginStateMap;
  onTogglePlugin: (id: UiPluginId) => void;
  embedded?: boolean;
  activeTab?: "ui" | "pi";
  onTabChange?: (tab: "ui" | "pi") => void;
  onIosSimulatorStatusChange?: (status: IosSimulatorPluginStatus) => void;
  onOpenIosSimulatorTab?: () => void;
  onOpenKernelDashboard?: () => void;
  onOpenPermissionsTab?: () => void;
  onStartAiGuide?: (prompt: string, title?: string) => void;
}) {
  const { language } = useAppPreferences();
  const isZh = language !== "en";

  const [coreStatus, setCoreStatus] = useState<CoreCapabilitiesStatusSnapshot | null>(null);
  const [coreBusy, setCoreBusy] = useState<Record<string, boolean>>({});
  const [coreError, setCoreError] = useState<string | null>(null);
  const [coreNotice, setCoreNotice] = useState<string | null>(null);
  const [osPermItems, setOsPermItems] = useState<OsPermissionCheckItem[]>([]);

  const [iosSimStatus, setIosSimStatus] = useState<IosSimulatorPluginStatus | null>(null);
  const [iosSimBusy, setIosSimBusy] = useState(false);
  const [iosSimError, setIosSimError] = useState<string | null>(null);

  const loadCoreStatus = useCallback(async (probe = true) => {
    try {
      const res = await api.getCoreCapabilitiesStatus(probe);
      setCoreStatus(res.status);
    } catch {
      // ignore if backend not updated yet
    }
    try {
      const perms = await shellBridge.checkOsPermissions();
      if (Array.isArray(perms)) setOsPermItems(perms);
    } catch {
      // ignore non-macOS shell
    }
  }, []);

  const loadIosSim = useCallback(async () => {
    try {
      const res = await api.getIosSimulatorStatus(true);
      setIosSimStatus(res.status);
      onIosSimulatorStatusChange?.(res.status);
    } catch {
      // ignore if backend not updated yet
    }
  }, [onIosSimulatorStatusChange]);

  useEffect(() => {
    if (!open) return;
    setCoreError(null);
    setCoreNotice(null);
    void loadCoreStatus(true);
    void loadIosSim();

    const handleFocusRefresh = () => {
      void loadCoreStatus(true);
    };
    window.addEventListener("focus", handleFocusRefresh);
    window.addEventListener("tedcub:window-focus", handleFocusRefresh);
    return () => {
      window.removeEventListener("focus", handleFocusRefresh);
      window.removeEventListener("tedcub:window-focus", handleFocusRefresh);
    };
  }, [open, loadCoreStatus, loadIosSim]);

  const handleToggleCore = async (id: "desktop-control" | "browser-control", enabled: boolean) => {
    setCoreBusy((prev) => ({ ...prev, [id]: true }));
    setCoreError(null);
    setCoreNotice(null);
    try {
      const res = await api.toggleCoreCapability(id, enabled);
      setCoreStatus(res.status);
    } catch (err) {
      setCoreError((err as Error).message || (isZh ? "切换失败" : "Toggle failed"));
    } finally {
      setCoreBusy((prev) => ({ ...prev, [id]: false }));
    }
  };

  const handleRevealExtensionFolder = async () => {
    setCoreBusy((prev) => ({ ...prev, revealExt: true }));
    setCoreError(null);
    setCoreNotice(null);
    try {
      const res = await api.prepareAgentLimbExtension(true);
      setCoreStatus(res.status);
      if (res.ok) {
        setCoreNotice(
          isZh
            ? `已打开扩展目录：${res.extensionDir}`
            : `Opened extension folder: ${res.extensionDir}`,
        );
      } else {
        setCoreError(res.message);
      }
    } catch (err) {
      setCoreError((err as Error).message || (isZh ? "准备扩展目录失败" : "Failed to prepare extension"));
    } finally {
      setCoreBusy((prev) => ({ ...prev, revealExt: false }));
    }
  };

  const buildChromeGuidePrompt = (extensionDir?: string) => {
    const isMac =
      typeof navigator !== "undefined" &&
      /mac/i.test(navigator.platform || navigator.userAgent || "");
    const normalizedPath = extensionDir ? extensionDir.replace(/\\/g, "/") : "";
    const fileUrl = normalizedPath
      ? `file://${normalizedPath.startsWith("/") ? "" : "/"}${encodeURI(normalizedPath)}`
      : "";
    const dirLine = extensionDir
      ? `\n扩展文件夹：[agentlimb-chrome](${fileUrl})\n纯路径：\`${extensionDir}\``
      : "";
    const dirLineEn = extensionDir
      ? `\nExtension folder: [agentlimb-chrome](${fileUrl})\nRaw path: \`${extensionDir}\``
      : "";
    const shortcutZh = isMac
      ? "按 Cmd+Shift+G 粘贴上面的纯路径回车"
      : "在文件选择框顶部路径栏粘贴上面的纯路径回车";
    const shortcutEn = isMac
      ? "press Cmd+Shift+G, paste the raw path above, and hit Enter"
      : "paste the raw path above into the file picker address bar and hit Enter";

    return isZh
      ? `帮我把 Chrome 浏览器扩展装好并连上 Tedcub。${dirLine}

请用最简短的 3 步大白话一步步带我操作（不需要帮我自动弹窗口）：
1. 打开 chrome://extensions 并开启右上角「开发者模式」；
2. 把上面的扩展文件夹做成可点击链接发给我，告诉我**点击链接即可在右侧/访达打开**，然后给我两条路防踩坑：① 能同屏就直接把**整个**扩展文件夹拖进 Chrome（提醒我别点进去拖单个文件）；② 如果 Chrome 是全屏或拖不进去，点左上角「加载已解压的扩展程序」，${shortcutZh}（把纯路径单独放一行代码块方便我复制）；
3. 最后给我「我已装好，帮我测一下」和「拖不进去 / 找不到文件夹」两个选项。我选测一下后你实测验证有没有连上；如果第一次没通，教我刷新扩展卡片或排查。`
      : `Help me install and connect the Chrome extension to Tedcub.${dirLineEn}

Walk me through in 3 short, plain steps (no need to pop up a folder window automatically):
1. Open chrome://extensions and turn on "Developer mode" at the top right;
2. Include the clickable extension folder link above and tell me I can **click it to open the folder on the right / in Finder**, then give two foolproof ways: (a) drag the **entire** extension folder straight into Chrome (remind me not to drag individual files inside it); (b) if Chrome is fullscreen or drag-and-drop doesn't work, click "Load unpacked", ${shortcutEn} (put the raw path on its own code line for one-click copy);
3. End with two quick options: "I've loaded it, test now" and "Can't drag / can't find the folder". Once I click test, verify the live connection; if the first check fails, guide me to refresh the extension card or troubleshoot.`;
  };

  const handleStartChromeAiGuide = async () => {
    setCoreBusy((prev) => ({ ...prev, aiGuide: true }));
    setCoreError(null);
    let extensionDir = coreStatus?.browser.extensionDir;
    try {
      const prep = await api.prepareAgentLimbExtension(false);
      setCoreStatus(prep.status);
      if (prep.extensionDir) extensionDir = prep.extensionDir;
    } catch {
      // still proceed with AI guide even if prepare fails
    } finally {
      setCoreBusy((prev) => ({ ...prev, aiGuide: false }));
    }

    const prompt = buildChromeGuidePrompt(extensionDir);
    if (onStartAiGuide) {
      onStartAiGuide(prompt, isZh ? "Chrome 扩展安装引导" : "Chrome Extension Setup");
    } else {
      setCoreError(isZh ? "请新建对话并让 AI 带你安装 Chrome 扩展。" : "Open a new chat and ask AI to help install the Chrome extension.");
    }
  };

  const handleInstallIosSim = async (updateIfExists = true) => {
    setIosSimBusy(true);
    setIosSimError(null);
    try {
      const res = await api.installIosSimulatorPlugin({ enableAfter: true, updateIfExists });
      setIosSimStatus(res.status);
      onIosSimulatorStatusChange?.(res.status);
    } catch (err) {
      setIosSimError((err as Error).message || (isZh ? "安装失败" : "Install failed"));
    } finally {
      setIosSimBusy(false);
    }
  };

  const handleToggleIosSim = async (patch: {
    enabled?: boolean;
    autoShutdownOnTabClose?: boolean;
  }) => {
    setIosSimBusy(true);
    setIosSimError(null);
    try {
      const res = await api.toggleIosSimulatorPlugin(patch);
      setIosSimStatus(res.status);
      onIosSimulatorStatusChange?.(res.status);
    } catch (err) {
      setIosSimError((err as Error).message || (isZh ? "更新失败" : "Update failed"));
    } finally {
      setIosSimBusy(false);
    }
  };

  const handleUninstallIosSim = async () => {
    setIosSimBusy(true);
    setIosSimError(null);
    try {
      const res = await api.uninstallIosSimulatorPlugin();
      setIosSimStatus(res.status);
      onIosSimulatorStatusChange?.(res.status);
    } catch (err) {
      setIosSimError((err as Error).message || (isZh ? "卸载失败" : "Uninstall failed"));
    } finally {
      setIosSimBusy(false);
    }
  };

  const desktopEnabled = coreStatus?.desktop.enabled ?? true;
  const browserEnabled = coreStatus?.browser.enabled ?? true;

  const missingMacDesktopPerms = osPermItems.some(
    (item) =>
      (item.id === "accessibility" || item.id === "screen_recording") &&
      item.status === "denied",
  );

  // Exclude self-referential "pi-capabilities" toggle; kernel inspection now lives in System Dashboard
  const actionableUiPlugins = BUILTIN_UI_PLUGINS.filter((p) => p.id !== "pi-capabilities");

  const innerContent = (
    <div className="flex-1 space-y-6 overflow-y-auto p-6 text-xs">
      {/* 1. Core Built-in Control Capabilities */}
      <section className="space-y-2.5">
        <div>
          <h3 className="text-[13.5px] font-semibold text-slate-900">
            {isZh ? "核心操控能力（开箱内置）" : "Core Control Capabilities (Built-in)"}
          </h3>
          <p className="mt-0.5 text-[12px] text-slate-500">
            {isZh
              ? "由 Tedcub 内核原生内置，无需额外部署客户端即可让搭档操控本机桌面与 Chrome 浏览器。"
              : "Built directly into Tedcub so partners can control your desktop and Chrome out of the box."}
          </p>
        </div>

        {coreError && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11.5px] text-rose-700">
            {coreError}
          </div>
        )}
        {coreNotice && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11.5px] text-emerald-800">
            {coreNotice}
          </div>
        )}

        <div className="space-y-2.5">
          {/* Desktop Control (cua-driver) */}
          <div className="rounded-xl border border-slate-200/90 bg-white p-4">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-slate-900">
                    <Monitor className="h-4 w-4 text-indigo-600" />
                    <span>{isZh ? "电脑桌面控制" : "Desktop Control"}</span>
                  </span>
                  {!desktopEnabled ? (
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-medium text-slate-500">
                      {isZh ? "已关闭" : "Off"}
                    </span>
                  ) : missingMacDesktopPerms ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10.5px] font-medium text-amber-700">
                      <ShieldAlert className="h-3 w-3" />
                      <span>{isZh ? "需开启辅助功能 / 屏幕录制" : "Needs macOS Permissions"}</span>
                    </span>
                  ) : coreStatus?.desktop.ready ? (
                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] font-medium text-emerald-700">
                      {isZh ? "已就绪" : "Ready"}
                    </span>
                  ) : (
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-medium text-slate-500">
                      {isZh ? "驱动未就绪" : "Driver Missing"}
                    </span>
                  )}
                  {coreStatus?.desktop.externalConfigured && desktopEnabled && (
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-500">
                      {isZh ? "复用外部配置 · 无冲突" : "External config reused"}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[11.5px] leading-snug text-slate-500">
                  {isZh
                    ? "基于内置 cua-driver 操控本机应用窗口、读取界面元素与执行鼠键交互。"
                    : "Control native app windows, inspect UI trees, and perform mouse/keyboard actions via built-in cua-driver."}
                </p>
              </div>

              <button
                type="button"
                role="switch"
                disabled={Boolean(coreBusy["desktop-control"])}
                aria-checked={desktopEnabled}
                onClick={() => void handleToggleCore("desktop-control", !desktopEnabled)}
                className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition disabled:opacity-50 ${
                  desktopEnabled ? "bg-emerald-600" : "bg-slate-300"
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition ${
                    desktopEnabled ? "translate-x-4.5" : "translate-x-1"
                  }`}
                />
              </button>
            </div>

            {desktopEnabled && missingMacDesktopPerms && onOpenPermissionsTab && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                <span className="text-[11px] text-amber-700">
                  {isZh
                    ? "macOS 需先授予「辅助功能」与「屏幕录制」权限后才能操作桌面。"
                    : "Grant Accessibility and Screen Recording permissions in macOS first."}
                </span>
                <button
                  type="button"
                  onClick={onOpenPermissionsTab}
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-slate-800"
                >
                  <span>{isZh ? "去授权" : "Grant Access"}</span>
                  <ArrowRight className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>

          {/* Chrome Browser Control (agentlimb) */}
          <div className="rounded-xl border border-slate-200/90 bg-white p-4">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-slate-900">
                    <Globe className="h-4 w-4 text-emerald-600" />
                    <span>{isZh ? "Chrome 浏览器控制" : "Chrome Browser Control"}</span>
                  </span>
                  {!browserEnabled ? (
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-medium text-slate-500">
                      {isZh ? "已关闭" : "Off"}
                    </span>
                  ) : coreStatus?.browser.connected ? (
                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] font-medium text-emerald-700">
                      {isZh ? "已连接" : "Connected"}
                    </span>
                  ) : coreStatus?.browser.ready ? (
                    <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10.5px] font-medium text-amber-700">
                      {isZh ? "待连接 Chrome 扩展" : "Extension Setup Needed"}
                    </span>
                  ) : (
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-medium text-slate-500">
                      {isZh ? "桥接未就绪" : "Bridge Missing"}
                    </span>
                  )}
                  {coreStatus?.browser.externalConfigured && browserEnabled && (
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-500">
                      {isZh ? "复用外部配置 · 无冲突" : "External config reused"}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[11.5px] leading-snug text-slate-500">
                  {coreStatus?.browser.connected
                    ? isZh
                      ? "已连上 Chrome 扩展，搭档可直接读写当前网页、多标签巡检与表单交互。"
                      : "Chrome extension connected. Partners can read pages, inspect tabs, and interact with forms."
                    : isZh
                      ? "让搭档读写当前网页、多标签巡检与填表。将扩展文件夹拖入 Chrome 即可启用，或点击右侧新建对话让 AI 一步步带你装。"
                      : "Let partners read pages, manage tabs, and fill forms. Drop the extension folder into Chrome, or click on the right to start an AI-guided setup chat."}
                </p>
              </div>

              <button
                type="button"
                role="switch"
                disabled={Boolean(coreBusy["browser-control"])}
                aria-checked={browserEnabled}
                onClick={() => void handleToggleCore("browser-control", !browserEnabled)}
                className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition disabled:opacity-50 ${
                  browserEnabled ? "bg-emerald-600" : "bg-slate-300"
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition ${
                    browserEnabled ? "translate-x-4.5" : "translate-x-1"
                  }`}
                />
              </button>
            </div>

            {browserEnabled && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                <button
                  type="button"
                  disabled={Boolean(coreBusy.revealExt)}
                  onClick={() => void handleRevealExtensionFolder()}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
                >
                  {coreBusy.revealExt ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <FolderOpen className="h-3 w-3" />
                  )}
                  <span>{isZh ? "打开扩展文件夹" : "Open Extension Folder"}</span>
                </button>

                {!coreStatus?.browser.connected && (
                  <button
                    type="button"
                    disabled={Boolean(coreBusy.aiGuide)}
                    onClick={() => void handleStartChromeAiGuide()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-medium text-white transition hover:bg-slate-800 disabled:opacity-50"
                  >
                    {coreBusy.aiGuide ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Sparkles className="h-3 w-3" />
                    )}
                    <span>{isZh ? "AI 引导安装" : "AI Guided Setup"}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      <div className="border-t border-slate-100" />

      {/* 2. Interface & Collaboration Toggles */}
      <section className="space-y-2.5">
        <div>
          <h3 className="text-[13.5px] font-semibold text-slate-900">
            {isZh ? "界面与协作开关" : "Workspace & Collaboration"}
          </h3>
          <p className="mt-0.5 text-[12px] text-slate-500">
            {isZh
              ? "按需开关聊天界面附加能力，关闭后零界面干扰。"
              : "Toggle workspace UI modules on or off without clutter."}
          </p>
        </div>

        <div className="space-y-2">
          {actionableUiPlugins.map((plugin) => {
            const enabled = pluginStates[plugin.id];
            return (
              <div
                key={plugin.id}
                className="flex items-center justify-between gap-4 rounded-xl border border-slate-200/90 bg-white px-4 py-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-semibold text-slate-900">
                    {isZh ? plugin.nameZh : plugin.name}
                  </div>
                  <div className="mt-0.5 text-[11.5px] leading-snug text-slate-500">
                    {isZh ? plugin.descriptionZh : plugin.description}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={enabled}
                  onClick={() => onTogglePlugin(plugin.id)}
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition ${
                    enabled ? "bg-emerald-600" : "bg-slate-300"
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition ${
                      enabled ? "translate-x-4.5" : "translate-x-1"
                    }`}
                  />
                </button>
              </div>
            );
          })}
        </div>
      </section>

      <div className="border-t border-slate-100" />

      {/* 3. On-Demand Tool Plugins (iOS Simulator) */}
      <section className="space-y-2.5">
        <div>
          <h3 className="text-[13.5px] font-semibold text-slate-900">
            {isZh ? "按需工具扩展" : "On-Demand Tool Extensions"}
          </h3>
          <p className="mt-0.5 text-[12px] text-slate-500">
            {isZh
              ? "未安装或关闭时零内存占用，需要时再按需启用。"
              : "Zero background footprint when disabled or not installed."}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200/90 bg-white p-4">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-slate-900">
                  <Smartphone className="h-4 w-4 text-sky-600" />
                  <span>{isZh ? "iOS 模拟器" : "iOS Simulator"}</span>
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                    iosSimStatus?.running
                      ? "bg-emerald-50 text-emerald-700"
                      : iosSimStatus?.installed
                        ? "bg-slate-100 text-slate-600"
                        : "bg-slate-100 text-slate-500"
                  }`}
                >
                  {iosSimStatus?.running
                    ? isZh
                      ? "运行中"
                      : "Running"
                    : iosSimStatus?.installed
                      ? isZh
                        ? "已安装"
                        : "Installed"
                      : isZh
                        ? "未安装"
                        : "Not Installed"}
                </span>
              </div>
              <p className="mt-1 text-[11.5px] text-slate-500">
                {iosSimStatus && !iosSimStatus.platformSupported
                  ? isZh
                    ? "仅支持 macOS（需本机 Xcode / CoreSimulator）"
                    : "Requires macOS with Xcode / CoreSimulator"
                  : isZh
                    ? "在侧栏无头运行 iOS 模拟器，支持关闭标签自动释放内存。"
                    : "Side-pane headless iOS Simulator with automatic VM shutdown on tab close."}
              </p>
            </div>

            {iosSimStatus?.installed && (
              <button
                type="button"
                role="switch"
                disabled={iosSimBusy}
                aria-checked={Boolean(iosSimStatus.enabled)}
                onClick={() => void handleToggleIosSim({ enabled: !iosSimStatus.enabled })}
                className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition disabled:opacity-50 ${
                  iosSimStatus.enabled ? "bg-emerald-600" : "bg-slate-300"
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition ${
                    iosSimStatus.enabled ? "translate-x-4.5" : "translate-x-1"
                  }`}
                />
              </button>
            )}
          </div>

          {iosSimError && (
            <div className="mt-2.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-700">
              {iosSimError}
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
            {iosSimStatus?.installed ? (
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-600">
                <input
                  type="checkbox"
                  disabled={iosSimBusy}
                  checked={iosSimStatus.autoShutdownOnTabClose ?? true}
                  onChange={(e) =>
                    void handleToggleIosSim({ autoShutdownOnTabClose: e.target.checked })
                  }
                  className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900"
                />
                <span>
                  {isZh
                    ? "关闭标签时自动关闭模拟器释放内存"
                    : "Auto-shut down VM when closing tab"}
                </span>
              </label>
            ) : (
              <span className="text-[11px] text-slate-400">
                {isZh ? "仅限 macOS 开发者按需安装" : "Optional for macOS developers"}
              </span>
            )}

            <div className="flex items-center gap-1.5">
              {!iosSimStatus?.installed ? (
                <button
                  type="button"
                  disabled={iosSimBusy || (iosSimStatus ? !iosSimStatus.platformSupported : false)}
                  onClick={() => void handleInstallIosSim(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-medium text-white transition hover:bg-slate-800 disabled:opacity-50"
                >
                  {iosSimBusy ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Download className="h-3 w-3" />
                  )}
                  <span>
                    {iosSimBusy
                      ? isZh
                        ? "安装中…"
                        : "Installing…"
                      : isZh
                        ? "安装插件"
                        : "Install"}
                  </span>
                </button>
              ) : (
                <>
                  {iosSimStatus.enabled && onOpenIosSimulatorTab && (
                    <button
                      type="button"
                      disabled={iosSimBusy}
                      onClick={() => {
                        onOpenChange(false);
                        onOpenIosSimulatorTab();
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-sky-700 disabled:opacity-50"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>{isZh ? "打开模拟器" : "Open"}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={iosSimBusy}
                    onClick={() => void handleInstallIosSim(true)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3 w-3 ${iosSimBusy ? "animate-spin" : ""}`} />
                    <span>{isZh ? "更新" : "Update"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={iosSimBusy}
                    onClick={() => void handleUninstallIosSim()}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-[11px] text-rose-600 transition hover:bg-rose-50 disabled:opacity-50"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>{isZh ? "卸载" : "Uninstall"}</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Subtle link to Read-Only Kernel Skeleton */}
      {onOpenKernelDashboard && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/70 bg-slate-50/60 px-3.5 py-2.5 text-[11.5px] text-slate-500">
          <span>
            {isZh
              ? "底层内核骨架、内置 MCP 与 Skills 透视已统一收纳至「系统仪表盘」。"
              : "Read-only kernel skeleton, MCP servers, and skills live in System Dashboard."}
          </span>
          <button
            type="button"
            onClick={onOpenKernelDashboard}
            className="inline-flex shrink-0 items-center gap-1 font-medium text-slate-700 hover:text-slate-900"
          >
            <span>{isZh ? "查看内核" : "View Kernel"}</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );

  if (embedded) {
    return <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{innerContent}</div>;
  }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="tedcub-dialog-overlay fixed inset-0 z-40 bg-slate-900/28" />
        <Dialog.Content className="tedcub-dialog-content fixed left-1/2 top-1/2 z-50 flex max-h-[86vh] w-[94vw] max-w-2xl -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
          <div className="flex shrink-0 items-center justify-between border-b border-slate-100 px-5 py-4">
            <div className="flex items-center gap-2">
              <Puzzle className="h-4.5 w-4.5 text-slate-700" />
              <Dialog.Title className="text-base font-semibold text-slate-900">
                {isZh ? "能力与扩展" : "Capabilities & Extensions"}
              </Dialog.Title>
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </Dialog.Close>
          </div>
          {innerContent}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
