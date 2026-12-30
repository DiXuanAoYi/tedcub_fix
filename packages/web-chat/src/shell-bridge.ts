export type OsPrivacyPane =
  | "full_disk_access"
  | "files_and_folders"
  | "accessibility"
  | "screen_recording"
  | "automation";

export interface OsPermissionCheckItem {
  id: string;
  label: string;
  status: "granted" | "denied" | "unknown";
  detail: string;
  privacyPane?: OsPrivacyPane;
}

export interface OsShellInfo {
  platform: "macos" | "windows" | "linux" | "web";
  isNativeDesktop: boolean;
  framelessTitlebar?: boolean;
  appVersion: string;
  appBuild?: string;
  shellVersion?: string;
  shellBuild?: string;
  isDevMode?: boolean;
  bundleId?: string;
  appPath?: string;
  isInApplications?: boolean;
  installedInApplications?: boolean;
}

export interface FullDiskAccessGuideResult {
  openedSettings: boolean;
  revealedApp: boolean;
  appPath: string;
}

export interface InstallToApplicationsResult {
  ok: boolean;
  alreadyInstalled?: boolean;
  targetPath: string;
  relaunched: boolean;
  error?: string;
}

export type OsAppearanceMode = "system" | "light" | "dark";
export type OsResolvedAppearance = "light" | "dark";

export interface AppUpdateReleaseInfo {
  version: string;
  build: number;
  downloadUrl: string;
  publishedAt?: string;
  sizeBytes?: number;
  notes?: string;
  releasePageUrl?: string;
}

export interface AppUpdateState {
  status:
    | "idle"
    | "checking"
    | "up_to_date"
    | "available"
    | "downloading"
    | "verifying"
    | "installing"
    | "error";
  currentVersion: string;
  currentBuild: number;
  progress: number;
  message?: string;
  checkedAt?: number;
  manifestUrl?: string;
  release?: AppUpdateReleaseInfo;
}

export interface NativePickedLocalPathItem {
  path: string;
  name: string;
  kind: "image" | "file" | "folder";
  size: number;
  mimeType: string;
}

export interface NativeSoundPlayPayload {
  soundId: string;
  url: string;
  volume: number;
  isPreview?: boolean;
}

export interface NativeBrowserBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface NativeBrowserEnsureTabPayload {
  tabId: string;
  url?: string;
  incognito?: boolean;
  profileId?: string;
  proxyServer?: string;
}

export interface NativeBrowserNavigatePayload {
  tabId: string;
  url: string;
}

export type NativeBrowserActionType = "back" | "forward" | "reload" | "stop" | "devtools";

export interface NativeBrowserActionPayload {
  tabId: string;
  action: NativeBrowserActionType;
}

export type NativeBrowserAnchorMode = "docked-right" | "expanded" | "none";

export interface NativeBrowserPaneSyncSlot {
  paneId: "primary" | "secondary";
  tabId: string;
  bounds: NativeBrowserBounds;
}

export interface NativeBrowserCutoutRect {
  x: number;
  y: number;
  width: number;
  height: number;
  radius?: number;
}

export interface NativeBrowserSyncStatePayload {
  visible: boolean;
  activeTabId: string | null;
  bounds: NativeBrowserBounds;
  anchorMode?: NativeBrowserAnchorMode;
  clientWidth?: number;
  clientHeight?: number;
  panes?: NativeBrowserPaneSyncSlot[];
  cutouts?: NativeBrowserCutoutRect[];
}

export interface NativeBrowserCookieDomainItem {
  domain: string;
  cookieCount: number;
  hasSessionCookie: boolean;
}

export type NativeBrowserCookieSameSite = "unspecified" | "none" | "lax" | "strict";

export interface NativeBrowserCookieRecord {
  name: string;
  value: string;
  domain: string;
  path?: string;
  expires?: number | null;
  isSession?: boolean;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: NativeBrowserCookieSameSite;
  hostOnly?: boolean;
}

export interface NativeBrowserImportCookiesPayload {
  cookies: NativeBrowserCookieRecord[];
  incognito?: boolean;
}

export interface NativeBrowserImportCookiesResult {
  imported: number;
  failed: number;
  errors?: string[];
}

export interface NativeBrowserSleepTabPayload {
  tabId: string;
  level?: "light" | "deep";
}

export interface NativeBrowserSleepTabResult {
  ok: boolean;
  level?: "light" | "deep";
  scrollY?: number;
}

export interface NativeBrowserWakeTabPayload {
  tabId: string;
  url?: string;
  scrollY?: number;
  incognito?: boolean;
}

export interface NativeBrowserWakeTabResult {
  ok: boolean;
  restoredFrom?: "suspended" | "recreated" | "active";
}

export type NativeBrowserDownloadState =
  | "in_progress"
  | "paused"
  | "pending_confirm"
  | "completed"
  | "interrupted"
  | "cancelled";

export type NativeBrowserDownloadAction =
  | "pause"
  | "resume"
  | "cancel"
  | "keep"
  | "discard"
  | "open"
  | "reveal"
  | "remove"
  | "clear";

export interface NativeBrowserDownloadRecord {
  id: string;
  tabId: string;
  url: string;
  fileName: string;
  savePath: string;
  mimeType?: string;
  state: NativeBrowserDownloadState;
  bytesReceived: number;
  totalBytes: number;
  canResume?: boolean;
  error?: string;
  startedAt: number;
  completedAt?: number;
  incognito?: boolean;
  isDangerous?: boolean;
  dangerReason?: string;
}

export interface NativeBrowserExtensionInfo {
  id: string;
  name: string;
  version?: string;
  enabled: boolean;
  installPath?: string;
  source?: string;
  description?: string;
  homepageUrl?: string;
}

export interface NativeBrowserConfigureDownloadsPayload {
  defaultDir?: string;
  askWhereToSave?: boolean;
}

export interface NativeBrowserStartDownloadPayload {
  tabId?: string;
  url: string;
  fileName?: string;
  incognito?: boolean;
}

export interface NativeBrowserEventDetail {
  type:
    | "state"
    | "new-tab"
    | "error"
    | "cite-selection"
    | "download"
    | "focus"
    | "zoom-shortcut"
    | "zoom-changed"
    | "audio"
    | "crashed"
    | "adblock";
  tabId: string;
  url?: string;
  title?: string;
  canGoBack?: boolean;
  canGoForward?: boolean;
  isLoading?: boolean;
  error?: string;
  selectionText?: string;
  fromCtrlClick?: boolean;
  delta?: "in" | "out" | "reset";
  zoomFactor?: number;
  download?: NativeBrowserDownloadRecord;
  playing?: boolean;
  domain?: string;
  crashKind?: string;
}

export interface DesktopShellBridge {
  getShellInfo(): Promise<OsShellInfo>;
  pickDirectory(prompt?: string): Promise<string | null>;
  pickLocalPaths?(prompt?: string): Promise<NativePickedLocalPathItem[]>;
  checkOsPermissions(): Promise<OsPermissionCheckItem[]>;
  requestFolderPermissions(): Promise<OsPermissionCheckItem[]>;
  openPermissionAssistant(pane?: OsPrivacyPane): Promise<FullDiskAccessGuideResult>;
  guideFullDiskAccess(): Promise<FullDiskAccessGuideResult>;
  installToApplications(relaunch?: boolean): Promise<InstallToApplicationsResult>;
  openSystemPrivacy(pane: OsPrivacyPane): Promise<boolean>;
  revealInFileManager(targetPath: string): Promise<boolean>;
  revealAppBundle(): Promise<boolean>;
  startWindowDrag?(): Promise<boolean>;
  toggleWindowZoom?(): Promise<boolean>;
  getSystemAppearance?(): Promise<OsResolvedAppearance>;
  setAppearance?(mode: OsAppearanceMode): Promise<OsResolvedAppearance>;
  hasNativeUpdater?(): boolean;
  hasNativeInstallUpdate?(): boolean;
  getUpdateState?(): Promise<AppUpdateState | null>;
  checkForUpdates?(): Promise<AppUpdateState | null>;
  installUpdate?(): Promise<AppUpdateState | null>;
  reloadApp?(): Promise<boolean>;
  restartCore?(): Promise<boolean>;
  playNotificationSound?(payload: NativeSoundPlayPayload): Promise<boolean>;
  hasNativeBrowser?(): boolean;
  browserEnsureTab?(payload: NativeBrowserEnsureTabPayload): Promise<boolean>;
  browserNavigate?(payload: NativeBrowserNavigatePayload): Promise<boolean>;
  browserAction?(payload: NativeBrowserActionPayload): Promise<boolean>;
  browserSyncState?(payload: NativeBrowserSyncStatePayload): Promise<boolean>;
  browserSetVisible?(visible: boolean): Promise<boolean>;
  browserCloseTab?(tabId: string): Promise<boolean>;
  browserCloseAllTabs?(): Promise<boolean>;
  browserSleepTab?(payload: NativeBrowserSleepTabPayload): Promise<NativeBrowserSleepTabResult>;
  browserWakeTab?(payload: NativeBrowserWakeTabPayload): Promise<NativeBrowserWakeTabResult>;
  browserListCookieDomains?(payload?: { incognito?: boolean }): Promise<NativeBrowserCookieDomainItem[]>;
  browserClearDomainData?(payload: { domain: string; incognito?: boolean }): Promise<number>;
  browserClearAllData?(payload?: { incognito?: boolean }): Promise<boolean>;
  browserImportCookies?(payload: NativeBrowserImportCookiesPayload): Promise<NativeBrowserImportCookiesResult>;
  browserExportCookies?(payload?: { domain?: string; incognito?: boolean }): Promise<NativeBrowserCookieRecord[]>;
  browserUpsertCookie?(payload: { cookie: NativeBrowserCookieRecord; incognito?: boolean }): Promise<NativeBrowserImportCookiesResult>;
  browserDeleteCookies?(payload: { cookies: Array<{ name: string; domain?: string; path?: string }>; incognito?: boolean }): Promise<number>;
  browserExecScript?(payload: { tabId?: string; script: string }): Promise<{ url?: string; title?: string; result?: unknown } | null>;
  browserCaptureScreenshot?(payload?: { tabId?: string }): Promise<{ dataUrl?: string; url?: string; title?: string; byteLength?: number } | null>;
  browserGetLogs?(payload?: { tabId?: string; clear?: boolean }): Promise<{
    url?: string;
    title?: string;
    console?: Array<{ level?: string; message?: string; ts?: number }>;
    network?: Array<{ method?: string; status?: number; url?: string; reason?: string }>;
  } | null>;
  browserListTabs?(): Promise<Array<{
    tabId: string;
    url?: string;
    title?: string;
    incognito?: boolean;
    isActive?: boolean;
    isLoading?: boolean;
    sleepLevel?: "awake" | "light" | "deep";
    scrollY?: number;
  }>>;
  browserListDownloads?(): Promise<NativeBrowserDownloadRecord[]>;
  browserControlDownload?(payload: {
    id: string;
    action: NativeBrowserDownloadAction;
  }): Promise<boolean>;
  browserConfigureDownloads?(
    payload: NativeBrowserConfigureDownloadsPayload,
  ): Promise<{ ok: boolean; defaultDir?: string; askWhereToSave?: boolean }>;
  browserStartDownload?(
    payload: NativeBrowserStartDownloadPayload,
  ): Promise<{ ok: boolean; id?: string; error?: string }>;
  browserSetTabMuted?(payload: { tabId: string; muted: boolean }): Promise<boolean>;
  browserSetTabZoom?(payload: { tabId: string; zoomFactor: number }): Promise<boolean>;
  browserListExtensions?(): Promise<NativeBrowserExtensionInfo[]>;
  browserInstallExtension?(payload: {
    unpackedPath: string;
    source?: string;
    storeId?: string;
  }): Promise<{ ok: boolean; extension?: NativeBrowserExtensionInfo; error?: string }>;
  browserSetExtensionEnabled?(payload: { id: string; enabled: boolean }): Promise<boolean>;
  browserRemoveExtension?(payload: { id: string }): Promise<boolean>;
  browserOpenExtensionPopup?(payload: {
    url: string;
    title?: string;
    anchorX?: number;
    anchorY?: number;
    width?: number;
    height?: number;
    pinned?: boolean;
  }): Promise<{ ok: boolean; toggledClosed?: boolean; error?: string }>;
  browserCloseExtensionPopup?(): Promise<boolean>;
  browserPrintToPdf?(payload: { tabId?: string; filePath?: string }): Promise<{ ok: boolean; filePath?: string; error?: string }>;
  browserSetAdblockRules?(payload: { enabled: boolean; blockDomains: string[]; allowSites: string[] }): Promise<boolean>;
  browserSetSitePolicies?(payload: { policies: Record<string, Record<string, unknown>> }): Promise<boolean>;
  browserCdpCall?(payload: {
    tabId?: string;
    method: string;
    params?: Record<string, unknown>;
    paramsJson?: string;
  }): Promise<{ ok: boolean; tabId?: string; method?: string; result?: unknown; error?: string }>;
  browserSetFileInputFiles?(payload: {
    tabId?: string;
    selector?: string;
    files: string[];
  }): Promise<{ ok: boolean; tabId?: string; selector?: string; files?: string[]; method?: string; error?: string }>;
  browserGetA11yTree?(payload?: {
    tabId?: string;
    maxNodes?: number;
  }): Promise<{
    ok: boolean;
    tabId?: string;
    url?: string;
    title?: string;
    totalRawNodes?: number;
    nodeCount?: number;
    nodes?: Array<{ ref: string; role: string; name?: string; value?: string; backendDOMNodeId?: number }>;
    error?: string;
  }>;
  browserCaptureFullScreenshot?(payload?: {
    tabId?: string;
    format?: "png" | "jpeg";
  }): Promise<{ ok: boolean; tabId?: string; url?: string; title?: string; dataUrl?: string; byteLength?: number; fullPage?: boolean; error?: string }>;
  browserNetworkCapture?(payload?: {
    tabId?: string;
    action?: "start" | "stop" | "list" | "clear" | "export_har";
  }): Promise<{
    ok: boolean;
    tabId?: string;
    enabled?: boolean;
    entries?: Array<Record<string, unknown>>;
    har?: Record<string, unknown>;
    count?: number;
    error?: string;
  }>;
  browserGetCapabilities?(): Promise<{
    engine?: string;
    platform?: string;
    cdp?: boolean;
    silentFileUpload?: boolean;
    a11yTree?: boolean;
    fullPageScreenshot?: boolean;
    networkHar?: boolean;
    printToPdf?: boolean;
    multiProfile?: boolean;
  } | null>;
}

declare global {
  interface Window {
    TedcubNativeShell?: Partial<DesktopShellBridge>;
  }
}

function detectBrowserPlatform(): OsShellInfo["platform"] {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent.toLowerCase() : "";
  if (ua.includes("mac")) return "macos";
  if (ua.includes("win")) return "windows";
  if (ua.includes("linux")) return "linux";
  return "web";
}

export const shellBridge: DesktopShellBridge = {
  async getShellInfo(): Promise<OsShellInfo> {
    if (window.TedcubNativeShell?.getShellInfo) {
      try {
        return await window.TedcubNativeShell.getShellInfo();
      } catch {
        // Fall through
      }
    }
    return {
      platform: detectBrowserPlatform(),
      isNativeDesktop: false,
      appVersion: "web",
    };
  },

  async pickDirectory(prompt?: string): Promise<string | null> {
    if (window.TedcubNativeShell?.pickDirectory) {
      return await window.TedcubNativeShell.pickDirectory(prompt);
    }
    return null;
  },

  async pickLocalPaths(prompt?: string): Promise<NativePickedLocalPathItem[]> {
    if (window.TedcubNativeShell?.pickLocalPaths) {
      try {
        const res = await window.TedcubNativeShell.pickLocalPaths(prompt);
        return Array.isArray(res) ? res : [];
      } catch {
        return [];
      }
    }
    return [];
  },

  async checkOsPermissions(): Promise<OsPermissionCheckItem[]> {
    if (window.TedcubNativeShell?.checkOsPermissions) {
      try {
        return await window.TedcubNativeShell.checkOsPermissions();
      } catch {
        // Fall through
      }
    }
    return [];
  },

  async requestFolderPermissions(): Promise<OsPermissionCheckItem[]> {
    if (window.TedcubNativeShell?.requestFolderPermissions) {
      try {
        return await window.TedcubNativeShell.requestFolderPermissions();
      } catch {
        // Fall through
      }
    }
    return await this.checkOsPermissions();
  },

  async openPermissionAssistant(pane: OsPrivacyPane = "full_disk_access"): Promise<FullDiskAccessGuideResult> {
    if (window.TedcubNativeShell?.openPermissionAssistant) {
      try {
        return await window.TedcubNativeShell.openPermissionAssistant(pane);
      } catch {
        // Fall through
      }
    }
    return await this.guideFullDiskAccess();
  },

  async guideFullDiskAccess(): Promise<FullDiskAccessGuideResult> {
    if (window.TedcubNativeShell?.guideFullDiskAccess) {
      try {
        return await window.TedcubNativeShell.guideFullDiskAccess();
      } catch {
        // Fall through
      }
    }
    const opened = await this.openSystemPrivacy("full_disk_access");
    return { openedSettings: opened, revealedApp: false, appPath: "" };
  },

  async installToApplications(relaunch = false): Promise<InstallToApplicationsResult> {
    if (window.TedcubNativeShell?.installToApplications) {
      try {
        return await window.TedcubNativeShell.installToApplications(relaunch);
      } catch (err) {
        return {
          ok: false,
          targetPath: "/Applications/Tedcub.app",
          relaunched: false,
          error: (err as Error).message,
        };
      }
    }
    return {
      ok: false,
      targetPath: "/Applications/Tedcub.app",
      relaunched: false,
      error: "仅在 macOS 原生桌面窗口中支持一键安装到应用程序",
    };
  },

  async openSystemPrivacy(pane: OsPrivacyPane): Promise<boolean> {
    if (window.TedcubNativeShell?.openSystemPrivacy) {
      return await window.TedcubNativeShell.openSystemPrivacy(pane);
    }
    return false;
  },

  async revealInFileManager(targetPath: string): Promise<boolean> {
    if (window.TedcubNativeShell?.revealInFileManager) {
      return await window.TedcubNativeShell.revealInFileManager(targetPath);
    }
    return false;
  },

  async revealAppBundle(): Promise<boolean> {
    if (window.TedcubNativeShell?.revealAppBundle) {
      return await window.TedcubNativeShell.revealAppBundle();
    }
    return false;
  },

  async startWindowDrag(): Promise<boolean> {
    if (window.TedcubNativeShell?.startWindowDrag) {
      return await window.TedcubNativeShell.startWindowDrag();
    }
    return false;
  },

  async toggleWindowZoom(): Promise<boolean> {
    if (window.TedcubNativeShell?.toggleWindowZoom) {
      return await window.TedcubNativeShell.toggleWindowZoom();
    }
    return false;
  },

  async getSystemAppearance(): Promise<OsResolvedAppearance> {
    if (window.TedcubNativeShell?.getSystemAppearance) {
      try {
        const res = await window.TedcubNativeShell.getSystemAppearance();
        if (res === "dark" || res === "light") return res;
      } catch {
        // Fall through
      }
    }
    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }
    return "light";
  },

  async setAppearance(mode: OsAppearanceMode): Promise<OsResolvedAppearance> {
    if (window.TedcubNativeShell?.setAppearance) {
      try {
        const res = await window.TedcubNativeShell.setAppearance(mode);
        if (res === "dark" || res === "light") return res;
      } catch {
        // Fall through
      }
    }
    if (mode === "light" || mode === "dark") return mode;
    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }
    return "light";
  },

  hasNativeUpdater(): boolean {
    return typeof window !== "undefined" && typeof window.TedcubNativeShell?.checkForUpdates === "function";
  },

  hasNativeInstallUpdate(): boolean {
    return typeof window !== "undefined" && typeof window.TedcubNativeShell?.installUpdate === "function";
  },

  async getUpdateState(): Promise<AppUpdateState | null> {
    if (window.TedcubNativeShell?.getUpdateState) {
      try {
        return (await window.TedcubNativeShell.getUpdateState()) ?? null;
      } catch {
        return null;
      }
    }
    return null;
  },

  async checkForUpdates(): Promise<AppUpdateState | null> {
    if (window.TedcubNativeShell?.checkForUpdates) {
      try {
        return (await window.TedcubNativeShell.checkForUpdates()) ?? null;
      } catch {
        return null;
      }
    }
    return null;
  },

  async installUpdate(): Promise<AppUpdateState | null> {
    if (window.TedcubNativeShell?.installUpdate) {
      try {
        return (await window.TedcubNativeShell.installUpdate()) ?? null;
      } catch {
        return null;
      }
    }
    return null;
  },

  async reloadApp(): Promise<boolean> {
    if (window.TedcubNativeShell?.reloadApp) {
      try {
        return Boolean(await window.TedcubNativeShell.reloadApp());
      } catch {
        // Fall through
      }
    }
    if (typeof window !== "undefined") {
      window.location.reload();
      return true;
    }
    return false;
  },

  async restartCore(): Promise<boolean> {
    if (window.TedcubNativeShell?.restartCore) {
      try {
        return Boolean(await window.TedcubNativeShell.restartCore());
      } catch {
        return false;
      }
    }
    return false;
  },

  async playNotificationSound(payload: NativeSoundPlayPayload): Promise<boolean> {
    if (window.TedcubNativeShell?.playNotificationSound) {
      try {
        return Boolean(await window.TedcubNativeShell.playNotificationSound(payload));
      } catch {
        return false;
      }
    }
    return false;
  },

  hasNativeBrowser(): boolean {
    return (
      typeof window !== "undefined" &&
      typeof window.TedcubNativeShell?.browserEnsureTab === "function" &&
      typeof window.TedcubNativeShell?.browserSyncState === "function"
    );
  },

  async browserEnsureTab(payload: NativeBrowserEnsureTabPayload): Promise<boolean> {
    if (window.TedcubNativeShell?.browserEnsureTab) {
      try {
        return Boolean(await window.TedcubNativeShell.browserEnsureTab(payload));
      } catch {
        return false;
      }
    }
    return false;
  },

  async browserNavigate(payload: NativeBrowserNavigatePayload): Promise<boolean> {
    if (window.TedcubNativeShell?.browserNavigate) {
      try {
        return Boolean(await window.TedcubNativeShell.browserNavigate(payload));
      } catch {
        return false;
      }
    }
    return false;
  },

  async browserAction(payload: NativeBrowserActionPayload): Promise<boolean> {
    if (window.TedcubNativeShell?.browserAction) {
      try {
        return Boolean(await window.TedcubNativeShell.browserAction(payload));
      } catch {
        return false;
      }
    }
    return false;
  },

  async browserSyncState(payload: NativeBrowserSyncStatePayload): Promise<boolean> {
    if (window.TedcubNativeShell?.browserSyncState) {
      try {
        return Boolean(await window.TedcubNativeShell.browserSyncState(payload));
      } catch {
        return false;
      }
    }
    return false;
  },

  async browserSetVisible(visible: boolean): Promise<boolean> {
    if (window.TedcubNativeShell?.browserSetVisible) {
      try {
        return Boolean(await window.TedcubNativeShell.browserSetVisible(visible));
      } catch {
        return false;
      }
    }
    return false;
  },

  async browserCloseTab(tabId: string): Promise<boolean> {
    if (window.TedcubNativeShell?.browserCloseTab) {
      try {
        return Boolean(await window.TedcubNativeShell.browserCloseTab(tabId));
      } catch {
        return false;
      }
    }
    return false;
  },

  async browserCloseAllTabs(): Promise<boolean> {
    if (window.TedcubNativeShell?.browserCloseAllTabs) {
      try {
        return Boolean(await window.TedcubNativeShell.browserCloseAllTabs());
      } catch {
        return false;
      }
    }
    return false;
  },

  async browserSleepTab(payload: NativeBrowserSleepTabPayload): Promise<NativeBrowserSleepTabResult> {
    if (window.TedcubNativeShell?.browserSleepTab) {
      try {
        const res = await window.TedcubNativeShell.browserSleepTab(payload);
        if (res && typeof res === "object") {
          return {
            ok: Boolean(res.ok),
            level: res.level === "deep" ? "deep" : "light",
            scrollY: typeof res.scrollY === "number" ? res.scrollY : undefined,
          };
        }
        return { ok: Boolean(res), level: payload.level || "light" };
      } catch {
        return { ok: false };
      }
    }
    return { ok: false };
  },

  async browserWakeTab(payload: NativeBrowserWakeTabPayload): Promise<NativeBrowserWakeTabResult> {
    if (window.TedcubNativeShell?.browserWakeTab) {
      try {
        const res = await window.TedcubNativeShell.browserWakeTab(payload);
        if (res && typeof res === "object") {
          return {
            ok: Boolean(res.ok),
            restoredFrom: res.restoredFrom,
          };
        }
        return { ok: Boolean(res) };
      } catch {
        return { ok: false };
      }
    }
    return { ok: false };
  },

  async browserListCookieDomains(payload?: { incognito?: boolean }): Promise<NativeBrowserCookieDomainItem[]> {
    if (window.TedcubNativeShell?.browserListCookieDomains) {
      try {
        const res = await window.TedcubNativeShell.browserListCookieDomains(payload);
        return Array.isArray(res) ? res : [];
      } catch {
        return [];
      }
    }
    return [];
  },

  async browserExecScript(payload: { tabId?: string; script: string }): Promise<{ url?: string; title?: string; result?: unknown } | null> {
    if (!window.TedcubNativeShell?.browserExecScript) return null;
    const res = await window.TedcubNativeShell.browserExecScript(payload);
    return res && typeof res === "object" ? res : null;
  },

  async browserCaptureScreenshot(payload?: { tabId?: string }): Promise<{ dataUrl?: string; url?: string; title?: string; byteLength?: number } | null> {
    if (!window.TedcubNativeShell?.browserCaptureScreenshot) return null;
    const res = await window.TedcubNativeShell.browserCaptureScreenshot(payload);
    return res && typeof res === "object" ? res : null;
  },

  async browserGetLogs(payload?: { tabId?: string; clear?: boolean }): Promise<{
    url?: string;
    title?: string;
    console?: Array<{ level?: string; message?: string; ts?: number }>;
    network?: Array<{ method?: string; status?: number; url?: string; reason?: string }>;
  } | null> {
    if (!window.TedcubNativeShell?.browserGetLogs) return null;
    const res = await window.TedcubNativeShell.browserGetLogs(payload);
    return res && typeof res === "object" ? res : null;
  },

  async browserListTabs(): Promise<Array<{
    tabId: string;
    url?: string;
    title?: string;
    incognito?: boolean;
    isActive?: boolean;
    isLoading?: boolean;
    sleepLevel?: "awake" | "light" | "deep";
    scrollY?: number;
  }>> {
    if (!window.TedcubNativeShell?.browserListTabs) return [];
    try {
      const res = await window.TedcubNativeShell.browserListTabs();
      return Array.isArray(res) ? res : [];
    } catch {
      return [];
    }
  },

  async browserClearDomainData(payload: { domain: string; incognito?: boolean }): Promise<number> {
    if (window.TedcubNativeShell?.browserClearDomainData) {
      try {
        const res = await window.TedcubNativeShell.browserClearDomainData(payload);
        return typeof res === "number" ? res : 0;
      } catch {
        return 0;
      }
    }
    return 0;
  },

  async browserClearAllData(payload?: { incognito?: boolean }): Promise<boolean> {
    if (window.TedcubNativeShell?.browserClearAllData) {
      try {
        return Boolean(await window.TedcubNativeShell.browserClearAllData(payload));
      } catch {
        return false;
      }
    }
    return false;
  },

  async browserImportCookies(payload: NativeBrowserImportCookiesPayload): Promise<NativeBrowserImportCookiesResult> {
    if (window.TedcubNativeShell?.browserImportCookies) {
      try {
        const res = await window.TedcubNativeShell.browserImportCookies(payload);
        if (res && typeof res === "object") {
          return {
            imported: typeof res.imported === "number" ? res.imported : 0,
            failed: typeof res.failed === "number" ? res.failed : 0,
            errors: Array.isArray(res.errors) ? res.errors.map(String) : undefined,
          };
        }
      } catch (err) {
        return {
          imported: 0,
          failed: payload.cookies.length,
          errors: [err instanceof Error ? err.message : String(err)],
        };
      }
    }
    return {
      imported: 0,
      failed: payload.cookies.length,
      errors: ["Native cookie import API is unavailable in this shell build."],
    };
  },

  async browserExportCookies(payload?: { domain?: string; incognito?: boolean }): Promise<NativeBrowserCookieRecord[]> {
    if (window.TedcubNativeShell?.browserExportCookies) {
      try {
        const res = await window.TedcubNativeShell.browserExportCookies(payload);
        return Array.isArray(res) ? res : [];
      } catch {
        return [];
      }
    }
    return [];
  },

  async browserUpsertCookie(payload: {
    cookie: NativeBrowserCookieRecord;
    incognito?: boolean;
  }): Promise<NativeBrowserImportCookiesResult> {
    if (window.TedcubNativeShell?.browserUpsertCookie) {
      try {
        const res = await window.TedcubNativeShell.browserUpsertCookie(payload);
        if (res && typeof res === "object") {
          return {
            imported: typeof res.imported === "number" ? res.imported : 0,
            failed: typeof res.failed === "number" ? res.failed : 0,
            errors: Array.isArray(res.errors) ? res.errors.map(String) : undefined,
          };
        }
      } catch (err) {
        return {
          imported: 0,
          failed: 1,
          errors: [err instanceof Error ? err.message : String(err)],
        };
      }
    }
    return await shellBridge.browserImportCookies!({
      cookies: [payload.cookie],
      incognito: payload.incognito,
    });
  },

  async browserDeleteCookies(payload: {
    cookies: Array<{ name: string; domain?: string; path?: string }>;
    incognito?: boolean;
  }): Promise<number> {
    if (window.TedcubNativeShell?.browserDeleteCookies) {
      try {
        const res = await window.TedcubNativeShell.browserDeleteCookies(payload);
        return typeof res === "number" ? res : 0;
      } catch {
        return 0;
      }
    }
    return 0;
  },

  async browserListDownloads(): Promise<NativeBrowserDownloadRecord[]> {
    if (!window.TedcubNativeShell?.browserListDownloads) return [];
    try {
      const res = await window.TedcubNativeShell.browserListDownloads();
      return Array.isArray(res) ? res : [];
    } catch {
      return [];
    }
  },

  async browserControlDownload(payload: {
    id: string;
    action: NativeBrowserDownloadAction;
  }): Promise<boolean> {
    if (!window.TedcubNativeShell?.browserControlDownload) return false;
    try {
      return Boolean(await window.TedcubNativeShell.browserControlDownload(payload));
    } catch {
      return false;
    }
  },

  async browserConfigureDownloads(
    payload: NativeBrowserConfigureDownloadsPayload,
  ): Promise<{ ok: boolean; defaultDir?: string; askWhereToSave?: boolean }> {
    if (!window.TedcubNativeShell?.browserConfigureDownloads) return { ok: false };
    try {
      const res = await window.TedcubNativeShell.browserConfigureDownloads(payload);
      return res && typeof res === "object" ? res : { ok: Boolean(res) };
    } catch {
      return { ok: false };
    }
  },

  async browserStartDownload(
    payload: NativeBrowserStartDownloadPayload,
  ): Promise<{ ok: boolean; id?: string; error?: string }> {
    if (!window.TedcubNativeShell?.browserStartDownload) {
      return { ok: false, error: "Native download manager unavailable in this shell build." };
    }
    try {
      const res = await window.TedcubNativeShell.browserStartDownload(payload);
      return res && typeof res === "object" ? res : { ok: Boolean(res) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },

  async browserSetTabMuted(payload: { tabId: string; muted: boolean }): Promise<boolean> {
    if (!window.TedcubNativeShell?.browserSetTabMuted) return false;
    try {
      return Boolean(await window.TedcubNativeShell.browserSetTabMuted(payload));
    } catch {
      return false;
    }
  },

  async browserSetTabZoom(payload: { tabId: string; zoomFactor: number }): Promise<boolean> {
    if (!window.TedcubNativeShell?.browserSetTabZoom) return false;
    try {
      return Boolean(await window.TedcubNativeShell.browserSetTabZoom(payload));
    } catch {
      return false;
    }
  },

  async browserListExtensions(): Promise<NativeBrowserExtensionInfo[]> {
    if (!window.TedcubNativeShell?.browserListExtensions) return [];
    try {
      const res = await window.TedcubNativeShell.browserListExtensions();
      return Array.isArray(res) ? res : [];
    } catch {
      return [];
    }
  },

  async browserInstallExtension(payload: {
    unpackedPath: string;
    source?: string;
    storeId?: string;
  }): Promise<{ ok: boolean; extension?: NativeBrowserExtensionInfo; error?: string }> {
    if (!window.TedcubNativeShell?.browserInstallExtension) {
      return { ok: false, error: "Native browser extension API is unavailable in this shell build." };
    }
    try {
      const res = await window.TedcubNativeShell.browserInstallExtension(payload);
      return res && typeof res === "object" ? res : { ok: Boolean(res) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },

  async browserSetExtensionEnabled(payload: { id: string; enabled: boolean }): Promise<boolean> {
    if (!window.TedcubNativeShell?.browserSetExtensionEnabled) return false;
    try {
      return Boolean(await window.TedcubNativeShell.browserSetExtensionEnabled(payload));
    } catch {
      return false;
    }
  },

  async browserRemoveExtension(payload: { id: string }): Promise<boolean> {
    if (!window.TedcubNativeShell?.browserRemoveExtension) return false;
    try {
      return Boolean(await window.TedcubNativeShell.browserRemoveExtension(payload));
    } catch {
      return false;
    }
  },

  async browserOpenExtensionPopup(payload: {
    url: string;
    title?: string;
    anchorX?: number;
    anchorY?: number;
    width?: number;
    height?: number;
    pinned?: boolean;
  }): Promise<{ ok: boolean; toggledClosed?: boolean; error?: string }> {
    const raw = window.TedcubNativeShell as unknown as {
      browserOpenExtensionPopup?: (p: typeof payload) => Promise<{ ok: boolean; toggledClosed?: boolean; error?: string }>;
    } | undefined;
    if (!raw?.browserOpenExtensionPopup) {
      return { ok: false, error: "Native extension popup is unavailable in this shell build." };
    }
    try {
      const res = await raw.browserOpenExtensionPopup(payload);
      return res && typeof res === "object" ? res : { ok: Boolean(res) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },

  async browserCloseExtensionPopup(): Promise<boolean> {
    const raw = window.TedcubNativeShell as unknown as {
      browserCloseExtensionPopup?: () => Promise<boolean>;
    } | undefined;
    if (!raw?.browserCloseExtensionPopup) return false;
    try {
      return Boolean(await raw.browserCloseExtensionPopup());
    } catch {
      return false;
    }
  },

  async browserPrintToPdf(payload: { tabId?: string; filePath?: string }): Promise<{ ok: boolean; filePath?: string; error?: string }> {
    if (!window.TedcubNativeShell?.browserPrintToPdf) {
      return { ok: false, error: "Native PDF export is only available in the desktop shell" };
    }
    try {
      const res = await window.TedcubNativeShell.browserPrintToPdf(payload);
      return res && typeof res === "object" ? res : { ok: Boolean(res) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },

  async browserSetAdblockRules(payload: { enabled: boolean; blockDomains: string[]; allowSites: string[] }): Promise<boolean> {
    if (!window.TedcubNativeShell?.browserSetAdblockRules) return false;
    try {
      return Boolean(await window.TedcubNativeShell.browserSetAdblockRules(payload));
    } catch {
      return false;
    }
  },

  async browserSetSitePolicies(payload: { policies: Record<string, Record<string, unknown>> }): Promise<boolean> {
    if (!window.TedcubNativeShell?.browserSetSitePolicies) return false;
    try {
      return Boolean(await window.TedcubNativeShell.browserSetSitePolicies(payload));
    } catch {
      return false;
    }
  },

  async browserCdpCall(payload: {
    tabId?: string;
    method: string;
    params?: Record<string, unknown>;
    paramsJson?: string;
  }): Promise<{ ok: boolean; tabId?: string; method?: string; result?: unknown; error?: string }> {
    if (!window.TedcubNativeShell?.browserCdpCall) {
      return { ok: false, error: "Native CDP bridge is unavailable in this shell" };
    }
    try {
      const res = await window.TedcubNativeShell.browserCdpCall(payload);
      return res && typeof res === "object" ? res : { ok: Boolean(res) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },

  async browserSetFileInputFiles(payload: {
    tabId?: string;
    selector?: string;
    files: string[];
  }): Promise<{ ok: boolean; tabId?: string; selector?: string; files?: string[]; method?: string; error?: string }> {
    if (!window.TedcubNativeShell?.browserSetFileInputFiles) {
      return { ok: false, error: "Native CDP file upload is unavailable in this shell" };
    }
    try {
      const res = await window.TedcubNativeShell.browserSetFileInputFiles(payload);
      return res && typeof res === "object" ? res : { ok: Boolean(res) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },

  async browserGetA11yTree(payload?: { tabId?: string; maxNodes?: number }) {
    if (!window.TedcubNativeShell?.browserGetA11yTree) {
      return { ok: false, error: "Native CDP Accessibility Tree is unavailable in this shell" };
    }
    try {
      const res = await window.TedcubNativeShell.browserGetA11yTree(payload);
      return res && typeof res === "object" ? res : { ok: false, error: "Invalid A11y response" };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },

  async browserCaptureFullScreenshot(payload?: { tabId?: string; format?: "png" | "jpeg" }) {
    if (!window.TedcubNativeShell?.browserCaptureFullScreenshot) {
      return { ok: false, error: "Native CDP full-page screenshot is unavailable in this shell" };
    }
    try {
      const res = await window.TedcubNativeShell.browserCaptureFullScreenshot(payload);
      return res && typeof res === "object" ? res : { ok: false, error: "Invalid full screenshot response" };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },

  async browserNetworkCapture(payload?: { tabId?: string; action?: "start" | "stop" | "list" | "clear" | "export_har" }) {
    if (!window.TedcubNativeShell?.browserNetworkCapture) {
      return { ok: false, error: "Native CDP network capture is unavailable in this shell" };
    }
    try {
      const res = await window.TedcubNativeShell.browserNetworkCapture(payload);
      return res && typeof res === "object" ? res : { ok: false, error: "Invalid network capture response" };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },

  async browserGetCapabilities() {
    if (!window.TedcubNativeShell?.browserGetCapabilities) return null;
    try {
      return (await window.TedcubNativeShell.browserGetCapabilities()) ?? null;
    } catch {
      return null;
    }
  },
};

export function isMacOsFramelessShell(): boolean {
  if (typeof window === "undefined") return false;
  const shellTag = document.documentElement.dataset.tedcubShell;
  if (shellTag === "windows" || shellTag === "linux") return false;
  return (
    shellTag === "macos" ||
    Boolean(window.TedcubNativeShell?.startWindowDrag)
  );
}

export function handleFramelessTopbarMouseDown(e: React.MouseEvent<HTMLElement>): void {
  if (e.button !== 0 || !isMacOsFramelessShell()) return;
  const target = e.target as HTMLElement | null;
  if (target?.closest("button, a, input, textarea, select, [role='button'], [data-no-drag='true']")) {
    return;
  }
  if (e.detail === 2) {
    void shellBridge.toggleWindowZoom?.();
    return;
  }
  void shellBridge.startWindowDrag?.();
}
