import fs from "node:fs";
import path from "node:path";

export interface BrowserAdblockConfig {
  enabled: boolean;
  blockTrackers: boolean;
  cosmeticFilter: boolean;
  customBlockRules: string[];
  allowlistedSites: string[];
}

export interface BrowserAdblockStats {
  totalBlocked: number;
  byDomain: Record<string, number>;
  lastBlockedAt: number | null;
}

/** Curated high-signal ad, tracker, telemetry, and annoyance domains (EasyList + EasyPrivacy core). */
export const DEFAULT_ADBLOCK_DOMAINS: readonly string[] = [
  // Google / DoubleClick Ads & Telemetry
  "doubleclick.net",
  "googlesyndication.com",
  "googleadservices.com",
  "google-analytics.com",
  "googletagmanager.com",
  "googletagservices.com",
  "adservice.google.com",
  "pagead2.googlesyndication.com",
  "tpc.googlesyndication.com",
  "fundingchoicesmessages.google.com",
  // Meta / Social Trackers
  "connect.facebook.net",
  "pixel.facebook.com",
  "an.facebook.com",
  "ads-twitter.com",
  "analytics.twitter.com",
  "static.ads-twitter.com",
  "ads.linkedin.com",
  "px.ads.linkedin.com",
  "analytics.tiktok.com",
  "ads.tiktok.com",
  "sc-static.net",
  "tr.snapchat.com",
  "ct.pinterest.com",
  // Major Ad Networks & SSPs
  "adnxs.com",
  "adsrvr.org",
  "amazon-adsystem.com",
  "criteo.com",
  "criteo.net",
  "outbrain.com",
  "taboola.com",
  "pubmatic.com",
  "rubiconproject.com",
  "openx.net",
  "casalemedia.com",
  "indexww.com",
  "media.net",
  "sharethrough.com",
  "smartadserver.com",
  "bidswitch.net",
  "adform.net",
  "advertising.com",
  "yieldmo.com",
  "triplelift.com",
  "33across.com",
  "contextweb.com",
  "lijit.com",
  "revcontent.com",
  "mgid.com",
  "popads.net",
  "popcash.net",
  "propellerads.com",
  "exoclick.com",
  "trafficjunky.net",
  "juicyads.com",
  // Analytics, Session Replay & Fingerprinting
  "hotjar.com",
  "hotjar.io",
  "fullstory.com",
  "mouseflow.com",
  "clarity.ms",
  "mixpanel.com",
  "segment.io",
  "segment.com",
  "amplitude.com",
  "heapanalytics.com",
  "crazyegg.com",
  "newrelic.com",
  "nr-data.net",
  "scorecardresearch.com",
  "quantserve.com",
  "chartbeat.com",
  "chartbeat.net",
  "omtrdc.net",
  "demdex.net",
  "krxd.net",
  "bluekai.com",
  "rlcdn.com",
  "tapad.com",
  "branch.io",
  "appsflyer.com",
  "adjust.com",
  // China Ads & Trackers
  "pos.baidu.com",
  "cpro.baidu.com",
  "hm.baidu.com",
  "eclick.baidu.com",
  "dup.baidustatic.com",
  "tanx.com",
  "mmstat.com",
  "alimama.com",
  "gdt.qq.com",
  "e.qq.com",
  "tajs.qq.com",
  "beacon.qq.com",
  "cnzz.com",
  "51.la",
  "umeng.com",
  "pangolin-sdk-toutiao.com",
  "sf16-scmcdn-sg.ibytedtos.com",
  // Cookie Consent / Annoyance Overlays
  "cookielaw.org",
  "onetrust.com",
  "trustarc.com",
  "quantcast.mgr.consensu.org",
];

export const DEFAULT_COSMETIC_SELECTORS: readonly string[] = [
  "ins.adsbygoogle",
  "[id^='google_ads_iframe']",
  "[id^='div-gpt-ad']",
  ".ad-banner",
  ".ad-container",
  ".sponsored-content",
  "[data-ad-slot]",
  "[data-google-query-id]",
  "#onetrust-consent-sdk",
  ".fc-consent-root",
];

export function normalizeRuleDomain(raw: string): string {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/^@@/, "")
    .replace(/^\|\|/, "")
    .replace(/\^.*$/, "")
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
    .replace(/^\*+\.?/, "")
    .replace(/^\.+/, "");
}

function extractHost(urlOrDomain: string): string {
  const s = String(urlOrDomain || "").trim();
  if (!s) return "";
  try {
    if (/^https?:\/\//i.test(s)) {
      return new URL(s).hostname.toLowerCase();
    }
  } catch {
    // fallback
  }
  return normalizeRuleDomain(s);
}

function hostMatchesSet(host: string, set: Set<string>): string | null {
  if (!host) return null;
  if (set.has(host)) return host;
  let idx = host.indexOf(".");
  while (idx >= 0) {
    const parent = host.slice(idx + 1);
    if (set.has(parent)) return parent;
    idx = host.indexOf(".", idx + 1);
  }
  return null;
}

export class BrowserAdblockStore {
  private readonly filePath: string;
  private config: BrowserAdblockConfig;
  private stats: BrowserAdblockStats = {
    totalBlocked: 0,
    byDomain: {},
    lastBlockedAt: null,
  };
  private blockSet = new Set<string>();
  private allowSet = new Set<string>();
  private allowSiteSet = new Set<string>();

  constructor(dataDir: string) {
    this.filePath = path.join(dataDir, "browser-adblock.json");
    this.config = this.load();
    this.rebuildIndex();
  }

  private load(): BrowserAdblockConfig {
    const fallback: BrowserAdblockConfig = {
      enabled: true,
      blockTrackers: true,
      cosmeticFilter: true,
      customBlockRules: [],
      allowlistedSites: [],
    };
    try {
      if (!fs.existsSync(this.filePath)) return fallback;
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8")) as Partial<BrowserAdblockConfig>;
      return {
        enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : fallback.enabled,
        blockTrackers: typeof parsed.blockTrackers === "boolean" ? parsed.blockTrackers : fallback.blockTrackers,
        cosmeticFilter: typeof parsed.cosmeticFilter === "boolean" ? parsed.cosmeticFilter : fallback.cosmeticFilter,
        customBlockRules: Array.isArray(parsed.customBlockRules)
          ? parsed.customBlockRules.filter((r): r is string => typeof r === "string" && r.trim().length > 0).slice(0, 2000)
          : [],
        allowlistedSites: Array.isArray(parsed.allowlistedSites)
          ? parsed.allowlistedSites.map(normalizeRuleDomain).filter(Boolean).slice(0, 500)
          : [],
      };
    } catch {
      return fallback;
    }
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.config, null, 2), "utf8");
    } catch {
      // ignore fs errors
    }
  }

  private rebuildIndex(): void {
    this.blockSet = new Set<string>();
    this.allowSet = new Set<string>();
    this.allowSiteSet = new Set<string>(this.config.allowlistedSites.map(normalizeRuleDomain).filter(Boolean));
    if (this.config.blockTrackers) {
      for (const d of DEFAULT_ADBLOCK_DOMAINS) {
        this.blockSet.add(d);
      }
    }
    for (const raw of this.config.customBlockRules) {
      const trimmed = raw.trim();
      if (!trimmed || trimmed.startsWith("!") || trimmed.startsWith("#")) continue;
      if (trimmed.startsWith("@@")) {
        const d = normalizeRuleDomain(trimmed);
        if (d) this.allowSet.add(d);
      } else {
        const d = normalizeRuleDomain(trimmed);
        if (d) this.blockSet.add(d);
      }
    }
  }

  getConfig(): BrowserAdblockConfig {
    return {
      ...this.config,
      customBlockRules: [...this.config.customBlockRules],
      allowlistedSites: [...this.config.allowlistedSites],
    };
  }

  updateConfig(patch: Partial<BrowserAdblockConfig>): BrowserAdblockConfig {
    this.config = {
      enabled: typeof patch.enabled === "boolean" ? patch.enabled : this.config.enabled,
      blockTrackers: typeof patch.blockTrackers === "boolean" ? patch.blockTrackers : this.config.blockTrackers,
      cosmeticFilter: typeof patch.cosmeticFilter === "boolean" ? patch.cosmeticFilter : this.config.cosmeticFilter,
      customBlockRules: Array.isArray(patch.customBlockRules)
        ? patch.customBlockRules.filter((r): r is string => typeof r === "string" && r.trim().length > 0).slice(0, 2000)
        : this.config.customBlockRules,
      allowlistedSites: Array.isArray(patch.allowlistedSites)
        ? Array.from(new Set(patch.allowlistedSites.map(normalizeRuleDomain).filter(Boolean))).slice(0, 500)
        : this.config.allowlistedSites,
    };
    this.rebuildIndex();
    this.save();
    return this.getConfig();
  }

  toggleSiteAllowlist(siteUrlOrDomain: string): { allowlisted: boolean; config: BrowserAdblockConfig } {
    const domain = extractHost(siteUrlOrDomain);
    if (!domain) return { allowlisted: false, config: this.getConfig() };
    const exists = this.config.allowlistedSites.includes(domain);
    const next = exists
      ? this.config.allowlistedSites.filter((d) => d !== domain)
      : [...this.config.allowlistedSites, domain];
    const config = this.updateConfig({ allowlistedSites: next });
    return { allowlisted: !exists, config };
  }

  shouldBlockRequest(requestUrl: string, pageUrlOrDomain?: string): { blocked: boolean; matchedRule?: string } {
    if (!this.config.enabled) return { blocked: false };
    const pageHost = pageUrlOrDomain ? extractHost(pageUrlOrDomain) : "";
    if (pageHost && hostMatchesSet(pageHost, this.allowSiteSet)) {
      return { blocked: false };
    }
    const reqHost = extractHost(requestUrl);
    if (!reqHost || reqHost === "localhost" || reqHost === "127.0.0.1") {
      return { blocked: false };
    }
    if (hostMatchesSet(reqHost, this.allowSet)) {
      return { blocked: false };
    }
    const matched = hostMatchesSet(reqHost, this.blockSet);
    if (matched) {
      return { blocked: true, matchedRule: matched };
    }
    return { blocked: false };
  }

  recordBlocked(domain: string, count = 1): BrowserAdblockStats {
    const clean = extractHost(domain) || "unknown";
    const inc = Math.max(1, Math.round(count));
    this.stats.totalBlocked += inc;
    this.stats.byDomain[clean] = (this.stats.byDomain[clean] || 0) + inc;
    this.stats.lastBlockedAt = Date.now();
    return this.getStats();
  }

  getStats(): BrowserAdblockStats {
    return {
      totalBlocked: this.stats.totalBlocked,
      byDomain: { ...this.stats.byDomain },
      lastBlockedAt: this.stats.lastBlockedAt,
    };
  }

  resetStats(): BrowserAdblockStats {
    this.stats = { totalBlocked: 0, byDomain: {}, lastBlockedAt: null };
    return this.getStats();
  }

  getNativeFilterPayload(): {
    enabled: boolean;
    blockDomains: string[];
    allowSites: string[];
    cosmeticCss: string;
  } {
    const domains = Array.from(this.blockSet).filter((d) => !this.allowSet.has(d));
    const cosmeticCss =
      this.config.enabled && this.config.cosmeticFilter
        ? `${DEFAULT_COSMETIC_SELECTORS.join(", ")} { display: none !important; visibility: hidden !important; }`
        : "";
    return {
      enabled: this.config.enabled,
      blockDomains: domains,
      allowSites: Array.from(this.allowSiteSet),
      cosmeticCss,
    };
  }
}
