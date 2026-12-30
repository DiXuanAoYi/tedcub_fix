export const BROWSER_SETTINGS_STORAGE_KEY = "tedcub.builtinBrowser.settings.v1";
export const BROWSER_SETTINGS_EVENT = "tedcub:browser-settings-changed";

export type BrowserSearchEngine = "bing" | "google" | "duckduckgo" | "github" | "custom";
export type BrowserDefaultLayoutMode = "vertical" | "horizontal";
export type BrowserUserAgentPreset = "default" | "chrome-desktop" | "safari-mobile";
export type BrowserCoDrivingMode = "semi-auto" | "full-auto";
export type BrowserPermissionDecision = "ask" | "allow" | "deny";
export type BilingualTranslateMode = "bilingual" | "replace";
export type BilingualTranslateStyle = "card" | "underline" | "subtle";
export type BilingualTranslateEngine = "auto" | "edge" | "google" | "mymemory" | "custom";

export interface BrowserSitePolicy {
  camera?: BrowserPermissionDecision;
  microphone?: BrowserPermissionDecision;
  geolocation?: BrowserPermissionDecision;
  notifications?: BrowserPermissionDecision;
  clipboard?: BrowserPermissionDecision;
  adblockAllow?: boolean;
  translateTargetLang?: string;
}

export interface BuiltinBrowserSettings {
  // Sleep / hibernation policy
  sleepEnabled: boolean;
  sleepTimeoutMinutes: number;
  deepUnloadAfterMinutes: number;
  maxWarmTabs: number;
  exemptPinned: boolean;
  exemptLocalhost: boolean;
  neverSleepDomains: string[];

  // General browsing defaults
  defaultSearchEngine: BrowserSearchEngine;
  customSearchUrl: string;
  newTabHomeUrl: string;
  defaultLayoutMode: BrowserDefaultLayoutMode;
  defaultUseProxy: boolean;
  defaultZoom: number;
  /** When Ctrl/Cmd+clicking a link or opening a child tab, keep current tab active (background open). */
  ctrlClickOpenInBackground: boolean;

  // Downloads
  downloadDir: string;
  downloadAskWhereToSave: boolean;
  downloadNotifyOnComplete: boolean;

  // AI-friendly controls
  aiOpenInBackground: boolean;
  aiExtractMaxChars: number;
  aiBlockedDomains: string[];
  aiUserAgentPreset: BrowserUserAgentPreset;
  /** Semi-auto co-driving (recommended): AI drafts & highlights high-impact actions; human pulls final trigger. */
  aiCoDrivingMode: BrowserCoDrivingMode;

  // 100x Expansion: Adblock, Selection Toolbar, Bilingual Translation & Per-Domain Site Policies
  adblockEnabled: boolean;
  selectionToolbarEnabled: boolean;
  bilingualTranslateTargetLang: string;
  bilingualTranslateMode: BilingualTranslateMode;
  bilingualTranslateStyle: BilingualTranslateStyle;
  bilingualTranslateEngine: BilingualTranslateEngine;
  bilingualTranslateCustomUrl: string;
  bilingualTranslateCustomKey: string;
  bilingualTranslateCustomModel: string;
  sitePolicies: Record<string, BrowserSitePolicy>;
}

export const DEFAULT_BROWSER_SETTINGS: BuiltinBrowserSettings = {
  sleepEnabled: true,
  sleepTimeoutMinutes: 15,
  deepUnloadAfterMinutes: 30,
  maxWarmTabs: 4,
  exemptPinned: true,
  exemptLocalhost: true,
  neverSleepDomains: [],

  defaultSearchEngine: "bing",
  customSearchUrl: "",
  newTabHomeUrl: "",
  defaultLayoutMode: "vertical",
  defaultUseProxy: true,
  defaultZoom: 1,
  ctrlClickOpenInBackground: true,

  downloadDir: "",
  downloadAskWhereToSave: false,
  downloadNotifyOnComplete: true,

  aiOpenInBackground: true,
  aiExtractMaxChars: 12000,
  aiBlockedDomains: [],
  aiUserAgentPreset: "default",
  aiCoDrivingMode: "semi-auto",

  adblockEnabled: true,
  selectionToolbarEnabled: true,
  bilingualTranslateTargetLang: "zh-CN",
  bilingualTranslateMode: "bilingual",
  bilingualTranslateStyle: "card",
  bilingualTranslateEngine: "auto",
  bilingualTranslateCustomUrl: "",
  bilingualTranslateCustomKey: "",
  bilingualTranslateCustomModel: "",
  sitePolicies: {},
};

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === "number" ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function clampFloat(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === "number" ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n * 100) / 100));
}

export function normalizeDomainToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
    .replace(/^\.+/, "");
}

export function parseDomainList(raw: string | string[] | null | undefined): string[] {
  const items = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[\s,;，；]+/) : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    if (typeof item !== "string") continue;
    const normalized = normalizeDomainToken(item);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
  }
  return out.slice(0, 100);
}

export function normalizeBrowserSettings(raw: unknown): BuiltinBrowserSettings {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_BROWSER_SETTINGS };
  const obj = raw as Partial<Record<keyof BuiltinBrowserSettings, unknown>>;

  const sleepTimeoutMinutes = clampInt(
    obj.sleepTimeoutMinutes,
    1,
    240,
    DEFAULT_BROWSER_SETTINGS.sleepTimeoutMinutes,
  );
  const deepUnloadRaw = clampInt(
    obj.deepUnloadAfterMinutes,
    2,
    480,
    DEFAULT_BROWSER_SETTINGS.deepUnloadAfterMinutes,
  );
  const deepUnloadAfterMinutes = Math.max(sleepTimeoutMinutes + 1, deepUnloadRaw);

  const engine = obj.defaultSearchEngine;
  const defaultSearchEngine: BrowserSearchEngine =
    engine === "bing" ||
    engine === "google" ||
    engine === "duckduckgo" ||
    engine === "github" ||
    engine === "custom"
      ? engine
      : DEFAULT_BROWSER_SETTINGS.defaultSearchEngine;

  const layout = obj.defaultLayoutMode;
  const defaultLayoutMode: BrowserDefaultLayoutMode =
    layout === "horizontal" || layout === "vertical"
      ? layout
      : DEFAULT_BROWSER_SETTINGS.defaultLayoutMode;

  const uaPreset = obj.aiUserAgentPreset;
  const aiUserAgentPreset: BrowserUserAgentPreset =
    uaPreset === "default" || uaPreset === "chrome-desktop" || uaPreset === "safari-mobile"
      ? uaPreset
      : DEFAULT_BROWSER_SETTINGS.aiUserAgentPreset;

  return {
    sleepEnabled:
      typeof obj.sleepEnabled === "boolean"
        ? obj.sleepEnabled
        : DEFAULT_BROWSER_SETTINGS.sleepEnabled,
    sleepTimeoutMinutes,
    deepUnloadAfterMinutes,
    maxWarmTabs: clampInt(obj.maxWarmTabs, 1, 12, DEFAULT_BROWSER_SETTINGS.maxWarmTabs),
    exemptPinned:
      typeof obj.exemptPinned === "boolean"
        ? obj.exemptPinned
        : DEFAULT_BROWSER_SETTINGS.exemptPinned,
    exemptLocalhost:
      typeof obj.exemptLocalhost === "boolean"
        ? obj.exemptLocalhost
        : DEFAULT_BROWSER_SETTINGS.exemptLocalhost,
    neverSleepDomains: parseDomainList(obj.neverSleepDomains as string[] | string | undefined),

    defaultSearchEngine,
    customSearchUrl: typeof obj.customSearchUrl === "string" ? obj.customSearchUrl.trim() : "",
    newTabHomeUrl: typeof obj.newTabHomeUrl === "string" ? obj.newTabHomeUrl.trim() : "",
    defaultLayoutMode,
    defaultUseProxy:
      typeof obj.defaultUseProxy === "boolean"
        ? obj.defaultUseProxy
        : DEFAULT_BROWSER_SETTINGS.defaultUseProxy,
    defaultZoom: clampFloat(obj.defaultZoom, 0.5, 2, DEFAULT_BROWSER_SETTINGS.defaultZoom),
    ctrlClickOpenInBackground:
      typeof obj.ctrlClickOpenInBackground === "boolean"
        ? obj.ctrlClickOpenInBackground
        : DEFAULT_BROWSER_SETTINGS.ctrlClickOpenInBackground,

    downloadDir: typeof obj.downloadDir === "string" ? obj.downloadDir.trim() : "",
    downloadAskWhereToSave:
      typeof obj.downloadAskWhereToSave === "boolean"
        ? obj.downloadAskWhereToSave
        : DEFAULT_BROWSER_SETTINGS.downloadAskWhereToSave,
    downloadNotifyOnComplete:
      typeof obj.downloadNotifyOnComplete === "boolean"
        ? obj.downloadNotifyOnComplete
        : DEFAULT_BROWSER_SETTINGS.downloadNotifyOnComplete,

    aiOpenInBackground:
      typeof obj.aiOpenInBackground === "boolean"
        ? obj.aiOpenInBackground
        : DEFAULT_BROWSER_SETTINGS.aiOpenInBackground,
    aiExtractMaxChars: clampInt(
      obj.aiExtractMaxChars,
      2000,
      40000,
      DEFAULT_BROWSER_SETTINGS.aiExtractMaxChars,
    ),
    aiBlockedDomains: parseDomainList(obj.aiBlockedDomains as string[] | string | undefined),
    aiUserAgentPreset,
    aiCoDrivingMode: obj.aiCoDrivingMode === "full-auto" ? "full-auto" : "semi-auto",

    adblockEnabled:
      typeof obj.adblockEnabled === "boolean"
        ? obj.adblockEnabled
        : DEFAULT_BROWSER_SETTINGS.adblockEnabled,
    selectionToolbarEnabled:
      typeof obj.selectionToolbarEnabled === "boolean"
        ? obj.selectionToolbarEnabled
        : DEFAULT_BROWSER_SETTINGS.selectionToolbarEnabled,
    bilingualTranslateTargetLang:
      typeof obj.bilingualTranslateTargetLang === "string" && obj.bilingualTranslateTargetLang.trim()
        ? obj.bilingualTranslateTargetLang.trim()
        : DEFAULT_BROWSER_SETTINGS.bilingualTranslateTargetLang,
    bilingualTranslateMode:
      obj.bilingualTranslateMode === "replace" ? "replace" : "bilingual",
    bilingualTranslateStyle:
      obj.bilingualTranslateStyle === "underline" || obj.bilingualTranslateStyle === "subtle"
        ? obj.bilingualTranslateStyle
        : "card",
    bilingualTranslateEngine:
      obj.bilingualTranslateEngine === "edge" ||
      obj.bilingualTranslateEngine === "google" ||
      obj.bilingualTranslateEngine === "mymemory" ||
      obj.bilingualTranslateEngine === "custom"
        ? obj.bilingualTranslateEngine
        : "auto",
    bilingualTranslateCustomUrl:
      typeof obj.bilingualTranslateCustomUrl === "string"
        ? obj.bilingualTranslateCustomUrl.trim()
        : "",
    bilingualTranslateCustomKey:
      typeof obj.bilingualTranslateCustomKey === "string"
        ? obj.bilingualTranslateCustomKey.trim()
        : "",
    bilingualTranslateCustomModel:
      typeof obj.bilingualTranslateCustomModel === "string"
        ? obj.bilingualTranslateCustomModel.trim()
        : "",
    sitePolicies: normalizeSitePolicies(obj.sitePolicies),
  };
}

function normalizePermissionDecision(v: unknown): BrowserPermissionDecision | undefined {
  return v === "allow" || v === "deny" || v === "ask" ? v : undefined;
}

export function normalizeSitePolicies(raw: unknown): Record<string, BrowserSitePolicy> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, BrowserSitePolicy> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const domain = normalizeDomainToken(k);
    if (!domain || !v || typeof v !== "object") continue;
    const p = v as Record<string, unknown>;
    const clean: BrowserSitePolicy = {};
    const cam = normalizePermissionDecision(p.camera);
    const mic = normalizePermissionDecision(p.microphone);
    const geo = normalizePermissionDecision(p.geolocation);
    const notif = normalizePermissionDecision(p.notifications);
    const clip = normalizePermissionDecision(p.clipboard);
    if (cam) clean.camera = cam;
    if (mic) clean.microphone = mic;
    if (geo) clean.geolocation = geo;
    if (notif) clean.notifications = notif;
    if (clip) clean.clipboard = clip;
    if (typeof p.adblockAllow === "boolean") clean.adblockAllow = p.adblockAllow;
    if (typeof p.translateTargetLang === "string" && p.translateTargetLang.trim()) {
      clean.translateTargetLang = p.translateTargetLang.trim();
    }
    if (Object.keys(clean).length > 0) out[domain] = clean;
  }
  return out;
}

export function getBrowserSitePolicy(
  settings: BuiltinBrowserSettings,
  urlOrDomain: string | null | undefined,
): BrowserSitePolicy {
  if (!urlOrDomain) return {};
  const domain = normalizeDomainToken(urlOrDomain);
  return (domain && settings.sitePolicies[domain]) || {};
}

export function updateBrowserSitePolicy(
  urlOrDomain: string,
  patch: Partial<BrowserSitePolicy>,
): BuiltinBrowserSettings {
  const domain = normalizeDomainToken(urlOrDomain);
  const current = loadBrowserSettings();
  if (!domain) return current;
  const merged: BrowserSitePolicy = { ...(current.sitePolicies[domain] ?? {}), ...patch };
  return saveBrowserSettings({
    ...current,
    sitePolicies: {
      ...current.sitePolicies,
      [domain]: merged,
    },
  });
}

export function loadBrowserSettings(): BuiltinBrowserSettings {
  if (typeof window === "undefined") return { ...DEFAULT_BROWSER_SETTINGS };
  try {
    const raw = window.localStorage.getItem(BROWSER_SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_BROWSER_SETTINGS };
    return normalizeBrowserSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_BROWSER_SETTINGS };
  }
}

export function saveBrowserSettings(settings: BuiltinBrowserSettings): BuiltinBrowserSettings {
  const normalized = normalizeBrowserSettings(settings);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(BROWSER_SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
      window.dispatchEvent(
        new CustomEvent<BuiltinBrowserSettings>(BROWSER_SETTINGS_EVENT, {
          detail: normalized,
        }),
      );
    } catch {
      // ignore storage errors
    }
  }
  return normalized;
}

export function updateBrowserSettings(
  patch: Partial<BuiltinBrowserSettings>,
): BuiltinBrowserSettings {
  return saveBrowserSettings({
    ...loadBrowserSettings(),
    ...patch,
  });
}

export function resetBrowserSettings(): BuiltinBrowserSettings {
  return saveBrowserSettings({ ...DEFAULT_BROWSER_SETTINGS });
}

export function subscribeBrowserSettings(
  listener: (settings: BuiltinBrowserSettings) => void,
): () => void {
  if (typeof window === "undefined") return () => {};
  const onCustom = (ev: Event) => {
    const detail = (ev as CustomEvent<BuiltinBrowserSettings>).detail;
    listener(detail ? normalizeBrowserSettings(detail) : loadBrowserSettings());
  };
  const onStorage = (ev: StorageEvent) => {
    if (ev.key && ev.key !== BROWSER_SETTINGS_STORAGE_KEY) return;
    listener(loadBrowserSettings());
  };
  window.addEventListener(BROWSER_SETTINGS_EVENT, onCustom);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(BROWSER_SETTINGS_EVENT, onCustom);
    window.removeEventListener("storage", onStorage);
  };
}

export function matchesDomainRule(
  urlOrDomain: string | null | undefined,
  rules: string[],
): boolean {
  if (!urlOrDomain || rules.length === 0) return false;
  let host = "";
  try {
    if (/^https?:\/\//i.test(urlOrDomain.trim())) {
      host = new URL(urlOrDomain.trim()).hostname.toLowerCase();
    } else {
      host = normalizeDomainToken(urlOrDomain);
    }
  } catch {
    host = normalizeDomainToken(urlOrDomain);
  }
  if (!host) return false;
  for (const rawRule of rules) {
    const rule = normalizeDomainToken(rawRule.replace(/^\*\./, ""));
    if (!rule) continue;
    if (host === rule || host.endsWith(`.${rule}`)) return true;
  }
  return false;
}

export function buildBrowserSearchUrl(
  query: string,
  settings: Pick<BuiltinBrowserSettings, "defaultSearchEngine" | "customSearchUrl">,
): string {
  const encoded = encodeURIComponent(query.trim());
  switch (settings.defaultSearchEngine) {
    case "google":
      return `https://www.google.com/search?q=${encoded}`;
    case "duckduckgo":
      return `https://duckduckgo.com/?q=${encoded}`;
    case "github":
      return `https://github.com/search?q=${encoded}&type=repositories`;
    case "custom": {
      const tpl = (settings.customSearchUrl || "").trim();
      if (tpl && /^https?:\/\//i.test(tpl)) {
        return tpl.includes("%s") ? tpl.replace(/%s/g, encoded) : `${tpl}${encoded}`;
      }
      return `https://www.bing.com/search?q=${encoded}`;
    }
    case "bing":
    default:
      return `https://www.bing.com/search?q=${encoded}`;
  }
}

export function resolveBrowserUserAgent(
  preset: BrowserUserAgentPreset,
): string | undefined {
  if (preset === "chrome-desktop") {
    return "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
  }
  if (preset === "safari-mobile") {
    return "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
  }
  return undefined;
}
