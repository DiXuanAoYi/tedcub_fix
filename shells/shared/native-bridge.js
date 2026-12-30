/**
 * Shared source of truth for the `window.TedcubNativeShell` injection script used by the
 * Windows (WebView2) and macOS (WKWebView) desktop shells.
 *
 * This module is consumed by `scripts/generate-native-bridge.mjs`, which emits the host-specific
 * sources (`shells/windows/GeneratedNativeBridge.cs` and
 * `shells/macos/Sources/GeneratedNativeBridge.swift`). The shells only substitute the appearance
 * placeholder at runtime; everything else (the pending-call map, the resolver, the transport and
 * the per-host method surface) is defined once here.
 *
 * Host differences that are intentionally preserved:
 * - Windows transports through `window.chrome.webview.postMessage`, wraps installation in a
 *   try/catch that reports `bridge-error` back to the host, and adds the native file drop bridge.
 * - macOS transports through `window.webkit.messageHandlers.tedcubBridge.postMessage`, sets the
 *   `tedcubVibrancy` dataset flag, and exposes extra window/update/notification methods.
 */

/** Runtime placeholder replaced by each host with its current system appearance ("dark"/"light"). */
export const NATIVE_BRIDGE_APPEARANCE_PLACEHOLDER = "__TEDCUB_SYSTEM_APPEARANCE__";

/** Hosts this builder knows how to generate. */
export const NATIVE_BRIDGE_HOSTS = Object.freeze(["windows", "macos"]);

const CORE_METHODS = [
  "getShellInfo: () => invoke('getShellInfo'),",
  "pickDirectory: (prompt) => invoke('pickDirectory', { prompt: prompt || '' }),",
  "pickLocalPaths: (prompt) => invoke('pickLocalPaths', { prompt: prompt || '' }),",
  "checkOsPermissions: () => invoke('checkOsPermissions'),",
  "requestFolderPermissions: () => invoke('requestFolderPermissions'),",
  "openPermissionAssistant: (pane) => invoke('openPermissionAssistant', { pane: pane || 'full_disk_access' }),",
  "guideFullDiskAccess: () => invoke('guideFullDiskAccess'),",
  "installToApplications: (relaunch) => invoke('installToApplications', { relaunch: Boolean(relaunch) }),",
  "openSystemPrivacy: (pane) => invoke('openSystemPrivacy', { pane }),",
  "revealInFileManager: (targetPath) => invoke('revealInFileManager', { targetPath }),",
  "revealAppBundle: () => invoke('revealAppBundle'),",
];

// macOS-only window chrome helpers (inserted after revealAppBundle, before the appearance methods).
const MACOS_WINDOW_METHODS = [
  "startWindowDrag: () => invoke('startWindowDrag'),",
  "toggleWindowZoom: () => invoke('toggleWindowZoom'),",
];

const APPEARANCE_METHODS = [
  "getSystemAppearance: () => invoke('getSystemAppearance'),",
  "setAppearance: (mode) => invoke('setAppearance', { mode: mode || 'system' }),",
];

// Native embedded browser methods (isolated WebView2 on Windows, WKWebView on macOS).
const NATIVE_BROWSER_METHODS = [
  "browserEnsureTab: (payload) => invoke('browserEnsureTab', payload || {}),",
  "browserNavigate: (payload) => invoke('browserNavigate', payload || {}),",
  "browserAction: (payload) => invoke('browserAction', payload || {}),",
  "browserSyncState: (payload) => post('browserSyncState', payload || {}),",
  "browserSetVisible: (visible) => invoke('browserSetVisible', { visible: Boolean(visible) }),",
  "browserCloseTab: (tabId) => invoke('browserCloseTab', { tabId: String(tabId || '') }),",
  "browserCloseAllTabs: () => invoke('browserCloseAllTabs'),",
  "browserSleepTab: (payload) => invoke('browserSleepTab', payload || {}),",
  "browserWakeTab: (payload) => invoke('browserWakeTab', payload || {}),",
  "browserListCookieDomains: (payload) => invoke('browserListCookieDomains', payload || {}),",
  "browserClearDomainData: (payload) => invoke('browserClearDomainData', payload || {}),",
  "browserClearAllData: (payload) => invoke('browserClearAllData', payload || {}),",
  "browserImportCookies: (payload) => invoke('browserImportCookies', payload || {}),",
  "browserExportCookies: (payload) => invoke('browserExportCookies', payload || {}),",
  "browserExecScript: (payload) => invoke('browserExecScript', payload || {}),",
  "browserCaptureScreenshot: (payload) => invoke('browserCaptureScreenshot', payload || {}),",
  "browserGetLogs: (payload) => invoke('browserGetLogs', payload || {}),",
  "browserListTabs: () => invoke('browserListTabs'),",
  "browserListDownloads: () => invoke('browserListDownloads'),",
  "browserControlDownload: (payload) => invoke('browserControlDownload', payload || {}),",
  "browserConfigureDownloads: (payload) => invoke('browserConfigureDownloads', payload || {}),",
  "browserStartDownload: (payload) => invoke('browserStartDownload', payload || {}),",
  "browserSetTabMuted: (payload) => invoke('browserSetTabMuted', payload || {}),",
  "browserSetTabZoom: (payload) => invoke('browserSetTabZoom', payload || {}),",
  "browserListExtensions: () => invoke('browserListExtensions'),",
  "browserInstallExtension: (payload) => invoke('browserInstallExtension', payload || {}),",
  "browserSetExtensionEnabled: (payload) => invoke('browserSetExtensionEnabled', payload || {}),",
  "browserRemoveExtension: (payload) => invoke('browserRemoveExtension', payload || {}),",
  "browserOpenExtensionPopup: (payload) => invoke('browserOpenExtensionPopup', payload || {}),",
  "browserCloseExtensionPopup: () => invoke('browserCloseExtensionPopup'),",
  "browserPrintToPdf: (payload) => invoke('browserPrintToPdf', payload || {}),",
  "browserSetAdblockRules: (payload) => invoke('browserSetAdblockRules', payload || {}),",
  "browserSetSitePolicies: (payload) => invoke('browserSetSitePolicies', payload || {}),",
  "browserCdpCall: (payload) => invoke('browserCdpCall', payload || {}),",
  "browserSetFileInputFiles: (payload) => invoke('browserSetFileInputFiles', payload || {}),",
  "browserGetA11yTree: (payload) => invoke('browserGetA11yTree', payload || {}),",
  "browserCaptureFullScreenshot: (payload) => invoke('browserCaptureFullScreenshot', payload || {}),",
  "browserNetworkCapture: (payload) => invoke('browserNetworkCapture', payload || {}),",
  "browserGetCapabilities: () => invoke('browserGetCapabilities'),",
];

// macOS-only updater / reload / notification helpers (after the appearance methods).
const MACOS_UPDATE_METHODS = [
  "getUpdateState: () => invoke('getUpdateState'),",
  "checkForUpdates: () => invoke('checkForUpdates'),",
  "installUpdate: () => invoke('installUpdate'),",
  "reloadApp: () => invoke('reloadApp'),",
  "playNotificationSound: (payload) => invoke('playNotificationSound', payload || {}),",
];

// WebView2-only native file drag/drop bridge. Indentation here is relative to the surrounding
// try-block body (the builder adds the outer indentation).
const WINDOWS_DROP_BRIDGE_LINES = [
  "const isLocalFileDropTarget = (ev) => {",
  "  const t = ev && ev.target;",
  "  return Boolean(t && typeof t.closest === 'function' && t.closest('[data-local-file-drop=\"true\"]'));",
  "};",
  "window.addEventListener('dragover', (ev) => {",
  "  if (isLocalFileDropTarget(ev)) return;",
  "  if (ev.dataTransfer && ev.dataTransfer.types && Array.from(ev.dataTransfer.types).includes('Files')) {",
  "    window.dispatchEvent(new CustomEvent('tedcub:native-drag-state', { detail: { active: true } }));",
  "  }",
  "}, true);",
  "window.addEventListener('dragleave', (ev) => {",
  "  if (isLocalFileDropTarget(ev)) return;",
  "  if (ev.clientX <= 0 || ev.clientY <= 0 || ev.clientX >= window.innerWidth || ev.clientY >= window.innerHeight) {",
  "    window.dispatchEvent(new CustomEvent('tedcub:native-drag-state', { detail: { active: false } }));",
  "  }",
  "}, true);",
  "window.addEventListener('drop', (ev) => {",
  "  window.dispatchEvent(new CustomEvent('tedcub:native-drag-state', { detail: { active: false } }));",
  "  if (isLocalFileDropTarget(ev)) return;",
  "  const files = ev.dataTransfer && ev.dataTransfer.files ? Array.from(ev.dataTransfer.files) : [];",
  "  if (files.length > 0 && window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessageWithAdditionalObjects === 'function') {",
  "    ev.preventDefault();",
  "    ev.stopImmediatePropagation();",
  "    window.chrome.webview.postMessageWithAdditionalObjects({ type: 'native-file-drop' }, files);",
  "  }",
  "}, true);",
];

function bridgeMethodsFor(host) {
  if (host === "macos") {
    return [...CORE_METHODS, ...MACOS_WINDOW_METHODS, ...APPEARANCE_METHODS, ...NATIVE_BROWSER_METHODS, ...MACOS_UPDATE_METHODS];
  }
  return [...CORE_METHODS, ...APPEARANCE_METHODS, ...NATIVE_BROWSER_METHODS];
}

/**
 * Builds the JavaScript injected at document start for a host.
 *
 * @param {"windows" | "macos"} host
 * @returns {string} JavaScript source containing `NATIVE_BRIDGE_APPEARANCE_PLACEHOLDER` in place
 *   of the current system appearance; the host replaces that placeholder before injection.
 */
export function buildNativeBridgeScript(host) {
  if (!NATIVE_BRIDGE_HOSTS.includes(host)) {
    throw new Error(`Unsupported native bridge host: ${String(host)}`);
  }
  const isWindows = host === "windows";
  const isMacos = host === "macos";
  const lines = [];
  const push = (level, text) => {
    lines.push(`${"  ".repeat(level)}${text}`);
  };

  push(0, "(() => {");
  if (isWindows) push(1, "try {");
  const base = isWindows ? 2 : 1;

  push(base, "const applyDataset = () => {");
  push(base + 1, "const root = document.documentElement;");
  push(base + 1, "if (!root) return false;");
  push(base + 1, `root.dataset.tedcubShell = '${host}';`);
  if (isMacos) push(base + 1, "root.dataset.tedcubVibrancy = 'macos';");
  push(base + 1, `root.dataset.tedcubSystemAppearance = '${NATIVE_BRIDGE_APPEARANCE_PLACEHOLDER}';`);
  push(base + 1, "return true;");
  push(base, "};");
  push(base, "if (!applyDataset()) {");
  push(base + 1, "window.addEventListener('DOMContentLoaded', () => { applyDataset(); }, { once: true });");
  push(base, "}");
  push(base, "if (window.__tedcubNativeBridgeInstalled && window.TedcubNativeShell) return;");
  push(base, "const pending = new Map();");
  push(base, "let seq = 1;");
  push(base, "window.__tedcubBridgeResolve = (id, ok, payload) => {");
  push(base + 1, "const entry = pending.get(id);");
  push(base + 1, "if (!entry) return;");
  push(base + 1, "pending.delete(id);");
  push(base + 1, "if (ok) entry.resolve(payload);");
  push(base + 1, "else entry.reject(new Error(String(payload || 'Native shell call failed')));");
  push(base, "};");
  push(base, "const invoke = (method, args = {}) => new Promise((resolve, reject) => {");
  push(base + 1, "const id = seq++;");
  push(base + 1, "pending.set(id, { resolve, reject });");
  push(
    base + 1,
    isWindows
      ? "window.chrome.webview.postMessage({ id, method, args });"
      : "window.webkit.messageHandlers.tedcubBridge.postMessage({ id, method, args });",
  );
  push(base, "});");
  push(base, "const post = (method, args = {}) => {");
  push(
    base + 1,
    isWindows
      ? "window.chrome.webview.postMessage({ id: 0, method, args });"
      : "window.webkit.messageHandlers.tedcubBridge.postMessage({ id: 0, method, args });",
  );
  push(base + 1, "return Promise.resolve(true);");
  push(base, "};");
  push(base, "window.TedcubNativeShell = {");
  for (const method of bridgeMethodsFor(host)) push(base + 1, method);
  push(base, "};");
  push(base, "window.__tedcubNativeBridgeInstalled = true;");

  if (isWindows) {
    for (const line of WINDOWS_DROP_BRIDGE_LINES) push(base, line);
    // Windows-only diagnostic wrapper: report installation failures to the host via bridge-error.
    push(1, "} catch (err) {");
    push(2, "try {");
    push(3, "if (window.chrome && window.chrome.webview) {");
    push(
      4,
      "window.chrome.webview.postMessage({ type: 'bridge-error', message: String(err && err.stack ? err.stack : err) });",
    );
    push(3, "}");
    push(2, "} catch (_) {}");
    push(1, "}");
  }

  push(0, "})();");
  return lines.join("\n");
}
