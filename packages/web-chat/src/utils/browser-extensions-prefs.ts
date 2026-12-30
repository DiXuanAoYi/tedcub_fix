export interface BrowserExtensionPrefs {
  pinnedIds: string[];
  incognitoAllowedIds: string[];
  safeModeBackupIds: string[] | null;
}

export interface ExtensionUrlCandidate {
  nativeId?: string;
  popupPage?: string;
  optionsPage?: string;
  sidePanelPage?: string;
  homepageUrl?: string;
}

export interface ExtensionBackupItem {
  id: string;
  name: string;
  version?: string;
  platform?: string;
  storeId?: string;
  homepageUrl?: string;
  unpackedPath?: string;
}

export interface ExtensionsBackupFile {
  schema: "tedcub.browser-extensions.backup.v1";
  exportedAt: string;
  extensions: ExtensionBackupItem[];
}

const STORAGE_KEY = "tedcub.builtinBrowser.extPrefs.v1";

const DEFAULT_PREFS: BrowserExtensionPrefs = {
  pinnedIds: [],
  incognitoAllowedIds: [],
  safeModeBackupIds: null,
};

const HIGH_RISK_PERMS = new Set([
  "<all_urls>",
  "*://*/*",
  "http://*/*",
  "https://*/*",
  "cookies",
  "webrequest",
  "webrequestblocking",
  "proxy",
  "debugger",
  "clipboardread",
  "nativemessaging",
  "management",
  "history",
  "bookmarks",
  "privacy",
  "browsingdata",
]);

export function loadBrowserExtensionPrefs(): BrowserExtensionPrefs {
  if (typeof window === "undefined") return { ...DEFAULT_PREFS };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<BrowserExtensionPrefs>;
    return {
      pinnedIds: Array.isArray(parsed.pinnedIds)
        ? parsed.pinnedIds.filter((x): x is string => typeof x === "string" && x.length > 0)
        : [],
      incognitoAllowedIds: Array.isArray(parsed.incognitoAllowedIds)
        ? parsed.incognitoAllowedIds.filter(
            (x): x is string => typeof x === "string" && x.length > 0,
          )
        : [],
      safeModeBackupIds: Array.isArray(parsed.safeModeBackupIds)
        ? parsed.safeModeBackupIds.filter((x): x is string => typeof x === "string" && x.length > 0)
        : null,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveBrowserExtensionPrefs(prefs: BrowserExtensionPrefs): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

export function toggleIdInList(list: string[], id: string): string[] {
  if (!id) return list;
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}

export function isHighRiskPermission(permission: string): boolean {
  const norm = permission.trim().toLowerCase();
  if (!norm) return false;
  if (HIGH_RISK_PERMS.has(norm)) return true;
  if (norm.includes("://*/*") || norm.includes("<all_urls>")) return true;
  return false;
}

export function formatBytesCompact(bytes?: number): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function resolveExtensionPageUrl(
  nativeId: string | undefined,
  relPath: string | undefined,
): string | null {
  const id = (nativeId || "").trim();
  const rel = (relPath || "").trim().replace(/^\/+/, "");
  if (!id || !rel) return null;
  return `chrome-extension://${id}/${rel}`;
}

export function resolveExtensionActionUrl(
  ext: ExtensionUrlCandidate,
  prefer: "popup" | "options" | "sidepanel" = "options",
): string | null {
  const order =
    prefer === "popup"
      ? [ext.popupPage, ext.sidePanelPage, ext.optionsPage]
      : prefer === "sidepanel"
        ? [ext.sidePanelPage, ext.popupPage, ext.optionsPage]
        : [ext.optionsPage, ext.sidePanelPage, ext.popupPage];
  for (const page of order) {
    const resolved = resolveExtensionPageUrl(ext.nativeId, page);
    if (resolved) return resolved;
  }
  if (ext.homepageUrl && /^https?:\/\//i.test(ext.homepageUrl.trim())) {
    return ext.homepageUrl.trim();
  }
  return null;
}

export function buildExtensionsBackupPayload(items: ExtensionBackupItem[]): ExtensionsBackupFile {
  return {
    schema: "tedcub.browser-extensions.backup.v1",
    exportedAt: new Date().toISOString(),
    extensions: items.map((item) => ({
      id: item.id,
      name: item.name,
      ...(item.version ? { version: item.version } : {}),
      ...(item.platform ? { platform: item.platform } : {}),
      ...(item.storeId ? { storeId: item.storeId } : {}),
      ...(item.homepageUrl ? { homepageUrl: item.homepageUrl } : {}),
      ...(item.unpackedPath ? { unpackedPath: item.unpackedPath } : {}),
    })),
  };
}

export function parseExtensionsBackupPayload(rawJson: string): ExtensionBackupItem[] {
  const parsed = JSON.parse(rawJson) as unknown;
  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && Array.isArray((parsed as { extensions?: unknown[] }).extensions)
      ? (parsed as { extensions: unknown[] }).extensions
      : null;
  if (!list) {
    throw new Error("无效的扩展备份 JSON 格式");
  }
  return list
    .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
    .map((x) => ({
      id: String(x.id || x.storeId || x.name || ""),
      name: String(x.name || x.id || "Extension"),
      version: typeof x.version === "string" ? x.version : undefined,
      platform: typeof x.platform === "string" ? x.platform : undefined,
      storeId: typeof x.storeId === "string" ? x.storeId : undefined,
      homepageUrl: typeof x.homepageUrl === "string" ? x.homepageUrl : undefined,
      unpackedPath: typeof x.unpackedPath === "string" ? x.unpackedPath : undefined,
    }))
    .filter((x) => Boolean(x.id));
}
