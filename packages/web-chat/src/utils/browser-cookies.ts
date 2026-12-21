import type {
  NativeBrowserCookieRecord,
  NativeBrowserCookieSameSite,
} from "../shell-bridge";

export type CookieSameSite = NativeBrowserCookieSameSite;

export type CookieInputFormat =
  | "empty"
  | "json"
  | "netscape"
  | "set-cookie"
  | "header"
  | "unknown";

export interface ParsedBrowserCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number | null;
  secure: boolean;
  httpOnly: boolean;
  sameSite: CookieSameSite;
  hostOnly: boolean;
}

export interface CookieParseOptions {
  defaultDomain?: string;
  domainFilter?: string;
  nowSec?: number;
  includeExpired?: boolean;
  maxCookies?: number;
}

export interface CookieParseResult {
  format: CookieInputFormat;
  cookies: ParsedBrowserCookie[];
  domains: string[];
  expiredSkipped: number;
  invalidSkipped: number;
  truncatedCount: number;
  needsTargetDomain: boolean;
  warnings: string[];
}

const DEFAULT_MAX_COOKIES = 2000;
const CONTROL_CHAR_RE = /[\r\n\0]/;
const INVALID_DOMAIN_RE = /[\s/\\?#]/;
const DOMAIN_CHAR_RE = /^[a-z0-9.-]+$/i;
const MAX_UNIX_SEC = 253402300799; // 9999-12-31T23:59:59Z

function stripLeadingDots(domain: string): string {
  return domain.replace(/^\.+/, "");
}

/**
 * Normalizes a user-supplied domain or URL (e.g. `https://github.com/foo`, `.github.com:443`)
 * into a lowercase hostname without leading dot, path, or port.
 */
export function normalizeCookieDomainInput(raw: string): string {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "";

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const u = new URL(trimmed);
      return stripLeadingDots(u.hostname.toLowerCase());
    } catch {
      return "";
    }
  }

  // Strip optional path/query/hash and trailing :port.
  const withoutPath = trimmed.split(/[/?#]/)[0] || "";
  const withoutPort = withoutPath.replace(/:\d+$/, "");
  const clean = stripLeadingDots(withoutPort.trim().toLowerCase());
  if (!clean || INVALID_DOMAIN_RE.test(clean) || !DOMAIN_CHAR_RE.test(clean)) {
    return "";
  }
  return clean;
}

function normalizeSameSite(raw: unknown): CookieSameSite {
  if (typeof raw !== "string") return "unspecified";
  const v = raw.trim().toLowerCase().replace(/[-_\s]/g, "");
  if (v === "none" || v === "norestriction") return "none";
  if (v === "lax") return "lax";
  if (v === "strict") return "strict";
  return "unspecified";
}

function parseExpirationSeconds(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    // Detect millisecond epoch timestamps (> year 33658 in seconds? actually > 1e12 is ~2001 in ms).
    const sec = raw > 1e12 ? raw / 1000 : raw;
    return Math.min(Math.floor(sec), MAX_UNIX_SEC);
  }
  if (typeof raw === "string") {
    const s = raw.trim();
    if (!s || s === "-1" || s === "0") return null;
    const asNum = Number(s);
    if (Number.isFinite(asNum)) {
      return parseExpirationSeconds(asNum);
    }
    const parsedMs = Date.parse(s);
    if (Number.isFinite(parsedMs) && parsedMs > 0) {
      return Math.min(Math.floor(parsedMs / 1000), MAX_UNIX_SEC);
    }
  }
  return null;
}

function isCookieObjectLike(val: unknown): val is Record<string, unknown> {
  if (!val || typeof val !== "object" || Array.isArray(val)) return false;
  const obj = val as Record<string, unknown>;
  return typeof obj.name === "string" && ("value" in obj);
}

function tryParseJsonPayload(trimmed: string): { ok: true; items: Record<string, unknown>[] } | { ok: false } {
  if (!trimmed.startsWith("[") && !trimmed.startsWith("{")) return { ok: false };
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (Array.isArray(parsed)) {
      return { ok: true, items: parsed.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object" && !Array.isArray(x))) };
    }
    if (parsed && typeof parsed === "object") {
      const obj = parsed as Record<string, unknown>;
      if (Array.isArray(obj.cookies)) {
        return {
          ok: true,
          items: obj.cookies.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object" && !Array.isArray(x))),
        };
      }
      if (isCookieObjectLike(obj)) {
        return { ok: true, items: [obj] };
      }
    }
    return { ok: false };
  } catch {
    return { ok: false };
  }
}

function looksLikeNetscape(trimmed: string): boolean {
  if (/^#\s*Netscape HTTP Cookie File/im.test(trimmed)) return true;
  if (/^#HttpOnly_/m.test(trimmed)) return true;
  const lines = trimmed.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.split("\t").length >= 7) return true;
  }
  return false;
}

function looksLikeSetCookie(trimmed: string): boolean {
  return /^set-cookie\s*:/im.test(trimmed);
}

function extractCurlCookieHeader(trimmed: string): string | null {
  if (!/\bcurl\b/i.test(trimmed)) return null;
  // Prefer -H "Cookie: ..." / --header 'cookie: ...'
  const headerRe = /(?:-H|--header)\s+(?:'([^']*)'|"([^"]*)")/gi;
  let m: RegExpExecArray | null;
  while ((m = headerRe.exec(trimmed)) !== null) {
    const hdr = (m[1] ?? m[2] ?? "").trim();
    const cm = /^cookie\s*:\s*([\s\S]+)$/i.exec(hdr);
    if (cm) return cm[1].trim();
  }
  // Fallback: -b "..." / --cookie '...'
  const cookieFlagRe = /(?:-b|--cookie)\s+(?:'([^']*)'|"([^"]*)")/i;
  const fm = cookieFlagRe.exec(trimmed);
  if (fm) {
    const val = (fm[1] ?? fm[2] ?? "").trim();
    if (val.includes("=")) return val;
  }
  return null;
}

function looksLikeCookieHeader(trimmed: string): boolean {
  if (extractCurlCookieHeader(trimmed)) return true;
  if (/^cookie\s*:/im.test(trimmed)) return true;
  // Single-line or compact `k=v; k2=v2`
  if (!trimmed.includes("\t") && /^[^=\s;]+=[^;\r\n]*(?:;\s*[^=\s;]+=[^;\r\n]*)*;?$/.test(trimmed)) {
    return true;
  }
  return false;
}

export function detectCookieInputFormat(raw: string): CookieInputFormat {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "empty";
  if (tryParseJsonPayload(trimmed).ok) return "json";
  if (looksLikeNetscape(trimmed)) return "netscape";
  if (looksLikeSetCookie(trimmed)) return "set-cookie";
  if (looksLikeCookieHeader(trimmed)) return "header";
  return "unknown";
}

function parseDomainFilters(rawFilter?: string): string[] {
  if (!rawFilter) return [];
  return rawFilter
    .split(/[\s,;]+/)
    .map((token) => normalizeCookieDomainInput(token))
    .filter(Boolean);
}

function matchesDomainFilter(domain: string, filters: ReadonlyArray<string>): boolean {
  if (filters.length === 0) return true;
  const clean = stripLeadingDots(domain.toLowerCase());
  return filters.some((f) => clean === f || clean.endsWith(`.${f}`) || clean.includes(f));
}

function normalizeAndValidateCookie(
  candidate: Partial<ParsedBrowserCookie>,
  defaultDomain: string,
  nowSec: number,
  includeExpired: boolean,
): { ok: true; cookie: ParsedBrowserCookie } | { ok: false; reason: "expired" | "invalid" | "needs_domain" } {
  const name = typeof candidate.name === "string" ? candidate.name.trim() : "";
  const value = typeof candidate.value === "string" ? candidate.value : "";
  if (!name || CONTROL_CHAR_RE.test(name) || CONTROL_CHAR_RE.test(value)) {
    return { ok: false, reason: "invalid" };
  }

  let rawDomain = typeof candidate.domain === "string" ? candidate.domain.trim() : "";
  if (rawDomain && CONTROL_CHAR_RE.test(rawDomain)) {
    return { ok: false, reason: "invalid" };
  }
  if (!rawDomain) {
    if (!defaultDomain) return { ok: false, reason: "needs_domain" };
    rawDomain = defaultDomain;
  }

  const hadLeadingDot = rawDomain.startsWith(".");
  const cleanHost = normalizeCookieDomainInput(rawDomain);
  if (!cleanHost) return { ok: false, reason: "invalid" };

  let hostOnly = candidate.hostOnly !== undefined ? Boolean(candidate.hostOnly) : !hadLeadingDot;
  let path = typeof candidate.path === "string" && candidate.path.trim() ? candidate.path.trim() : "/";
  if (CONTROL_CHAR_RE.test(path)) return { ok: false, reason: "invalid" };
  if (!path.startsWith("/")) path = `/${path}`;

  let secure = Boolean(candidate.secure);
  let httpOnly = Boolean(candidate.httpOnly);
  const sameSite = normalizeSameSite(candidate.sameSite);

  // Enforce browser prefix & SameSite=None invariants so WebView2/WKWebView never silently drop them.
  if (name.startsWith("__Secure-")) {
    secure = true;
  }
  if (name.startsWith("__Host-")) {
    secure = true;
    path = "/";
    hostOnly = true;
  }
  if (sameSite === "none") {
    secure = true;
  }

  const expires = candidate.expires !== undefined ? parseExpirationSeconds(candidate.expires) : null;
  if (!includeExpired && expires !== null && expires <= nowSec) {
    return { ok: false, reason: "expired" };
  }

  const domain = hostOnly ? cleanHost : `.${cleanHost}`;

  return {
    ok: true,
    cookie: {
      name,
      value,
      domain,
      path,
      expires,
      secure,
      httpOnly,
      sameSite,
      hostOnly,
    },
  };
}

function parseJsonCookies(trimmed: string): Partial<ParsedBrowserCookie>[] {
  const res = tryParseJsonPayload(trimmed);
  if (!res.ok) return [];
  const out: Partial<ParsedBrowserCookie>[] = [];
  for (const item of res.items) {
    const name = typeof item.name === "string" ? item.name : "";
    const value = typeof item.value === "string" ? item.value : String(item.value ?? "");
    let domain = typeof item.domain === "string" ? item.domain : "";
    if (!domain && typeof item.url === "string") {
      domain = normalizeCookieDomainInput(item.url);
    }
    const rawHostOnly = typeof item.hostOnly === "boolean" ? item.hostOnly : undefined;
    const rawExpires =
      "expirationDate" in item
        ? item.expirationDate
        : "expires" in item
          ? item.expires
          : "expiry" in item
            ? item.expiry
            : null;
    const isSession = Boolean(item.session);
    out.push({
      name,
      value,
      domain,
      path: typeof item.path === "string" ? item.path : "/",
      expires: isSession ? null : parseExpirationSeconds(rawExpires),
      secure: Boolean(item.secure),
      httpOnly: Boolean(item.httpOnly),
      sameSite: normalizeSameSite(item.sameSite),
      hostOnly: rawHostOnly,
    });
  }
  return out;
}

function parseNetscapeCookies(trimmed: string): { items: Partial<ParsedBrowserCookie>[]; invalid: number } {
  const items: Partial<ParsedBrowserCookie>[] = [];
  let invalid = 0;
  for (const rawLine of trimmed.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line) continue;
    let httpOnly = false;
    if (line.startsWith("#HttpOnly_")) {
      httpOnly = true;
      line = line.slice("#HttpOnly_".length);
    } else if (line.startsWith("#")) {
      continue;
    }
    const cols = line.split("\t");
    if (cols.length < 7) {
      invalid += 1;
      continue;
    }
    const rawDomain = cols[0].trim();
    const includeSubdomains = cols[1].trim().toUpperCase() === "TRUE";
    const path = cols[2].trim() || "/";
    const secure = cols[3].trim().toUpperCase() === "TRUE";
    const expiresRaw = cols[4].trim();
    const name = cols[5];
    const value = cols.slice(6).join("\t");
    const cleanHost = normalizeCookieDomainInput(rawDomain);
    if (!cleanHost || !name.trim()) {
      invalid += 1;
      continue;
    }
    items.push({
      name: name.trim(),
      value,
      domain: includeSubdomains ? `.${cleanHost}` : cleanHost,
      path,
      secure,
      httpOnly,
      hostOnly: !includeSubdomains,
      expires: parseExpirationSeconds(expiresRaw),
      sameSite: "unspecified",
    });
  }
  return { items, invalid };
}

function parseSetCookieLines(trimmed: string, nowSec: number): { items: Partial<ParsedBrowserCookie>[]; invalid: number } {
  const items: Partial<ParsedBrowserCookie>[] = [];
  let invalid = 0;
  for (const rawLine of trimmed.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line) continue;
    line = line.replace(/^set-cookie\s*:\s*/i, "").trim();
    const parts = line.split(";");
    const first = parts[0] || "";
    const eqIdx = first.indexOf("=");
    if (eqIdx <= 0) {
      invalid += 1;
      continue;
    }
    const name = first.slice(0, eqIdx).trim();
    const value = first.slice(eqIdx + 1).trim();
    let domain = "";
    let path = "/";
    let secure = false;
    let httpOnly = false;
    let sameSite: CookieSameSite = "unspecified";
    let expires: number | null = null;
    let hasMaxAge = false;
    let hostOnly: boolean | undefined = true;

    for (let i = 1; i < parts.length; i += 1) {
      const attr = parts[i].trim();
      if (!attr) continue;
      const aEq = attr.indexOf("=");
      const key = (aEq >= 0 ? attr.slice(0, aEq) : attr).trim().toLowerCase();
      const val = aEq >= 0 ? attr.slice(aEq + 1).trim() : "";
      if (key === "domain") {
        domain = val;
        hostOnly = false;
      } else if (key === "path") {
        path = val || "/";
      } else if (key === "secure") {
        secure = true;
      } else if (key === "httponly") {
        httpOnly = true;
      } else if (key === "samesite") {
        sameSite = normalizeSameSite(val);
      } else if (key === "max-age") {
        const secs = Number(val);
        if (Number.isFinite(secs)) {
          hasMaxAge = true;
          expires = secs <= 0 ? 1 : Math.min(Math.floor(nowSec + secs), MAX_UNIX_SEC);
        }
      } else if (key === "expires" && !hasMaxAge) {
        expires = parseExpirationSeconds(val);
      }
    }

    items.push({
      name,
      value,
      domain,
      path,
      secure,
      httpOnly,
      sameSite,
      expires,
      hostOnly,
    });
  }
  return { items, invalid };
}

function parseHeaderCookies(trimmed: string): { items: Partial<ParsedBrowserCookie>[]; invalid: number } {
  const curlHdr = extractCurlCookieHeader(trimmed);
  let source = curlHdr !== null ? curlHdr : trimmed.replace(/^cookie\s*:\s*/i, "");
  source = source.replace(/\r?\n/g, "; ");
  const items: Partial<ParsedBrowserCookie>[] = [];
  let invalid = 0;
  for (const segment of source.split(";")) {
    const part = segment.trim();
    if (!part) continue;
    const eqIdx = part.indexOf("=");
    if (eqIdx <= 0) {
      invalid += 1;
      continue;
    }
    const name = part.slice(0, eqIdx).trim();
    const value = part.slice(eqIdx + 1).trim();
    if (!name) {
      invalid += 1;
      continue;
    }
    items.push({
      name,
      value,
      path: "/",
      secure: false,
      httpOnly: false,
      sameSite: "unspecified",
      expires: null,
      hostOnly: true,
    });
  }
  return { items, invalid };
}

export function parseExternalCookies(
  raw: string,
  options: CookieParseOptions = {},
): CookieParseResult {
  const trimmed = (raw || "").trim();
  const format = detectCookieInputFormat(trimmed);
  const warnings: string[] = [];
  if (format === "empty") {
    return {
      format,
      cookies: [],
      domains: [],
      expiredSkipped: 0,
      invalidSkipped: 0,
      truncatedCount: 0,
      needsTargetDomain: false,
      warnings,
    };
  }
  if (format === "unknown") {
    warnings.push("Unrecognized cookie format");
    return {
      format,
      cookies: [],
      domains: [],
      expiredSkipped: 0,
      invalidSkipped: 0,
      truncatedCount: 0,
      needsTargetDomain: false,
      warnings,
    };
  }

  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  const includeExpired = Boolean(options.includeExpired);
  const maxCookies = options.maxCookies && options.maxCookies > 0 ? options.maxCookies : DEFAULT_MAX_COOKIES;
  const defaultDomain = normalizeCookieDomainInput(options.defaultDomain || "");
  const filters = parseDomainFilters(options.domainFilter);

  let rawItems: Partial<ParsedBrowserCookie>[] = [];
  let invalidSkipped = 0;

  if (format === "json") {
    rawItems = parseJsonCookies(trimmed);
  } else if (format === "netscape") {
    const res = parseNetscapeCookies(trimmed);
    rawItems = res.items;
    invalidSkipped += res.invalid;
  } else if (format === "set-cookie") {
    const res = parseSetCookieLines(trimmed, nowSec);
    rawItems = res.items;
    invalidSkipped += res.invalid;
  } else if (format === "header") {
    if (!defaultDomain) {
      return {
        format,
        cookies: [],
        domains: [],
        expiredSkipped: 0,
        invalidSkipped: 0,
        truncatedCount: 0,
        needsTargetDomain: true,
        warnings: ["Target domain is required for Cookie header / document.cookie"],
      };
    }
    const res = parseHeaderCookies(trimmed);
    rawItems = res.items;
    invalidSkipped += res.invalid;
  }

  let expiredSkipped = 0;
  let needsTargetDomain = false;
  const dedup = new Map<string, ParsedBrowserCookie>();

  for (const item of rawItems) {
    const norm = normalizeAndValidateCookie(item, defaultDomain, nowSec, includeExpired);
    if (!norm.ok) {
      if (norm.reason === "expired") expiredSkipped += 1;
      else if (norm.reason === "needs_domain") needsTargetDomain = true;
      else invalidSkipped += 1;
      continue;
    }
    if (!matchesDomainFilter(norm.cookie.domain, filters)) continue;
    const key = `${norm.cookie.domain.toLowerCase()}\t${norm.cookie.path}\t${norm.cookie.name}`;
    dedup.delete(key);
    dedup.set(key, norm.cookie);
  }

  const allCookies = Array.from(dedup.values());
  let truncatedCount = 0;
  const finalCookies = allCookies.length > maxCookies
    ? ((truncatedCount = allCookies.length - maxCookies), allCookies.slice(0, maxCookies))
    : allCookies;

  const domainCounts = new Map<string, number>();
  for (const c of finalCookies) {
    const host = stripLeadingDots(c.domain.toLowerCase());
    domainCounts.set(host, (domainCounts.get(host) || 0) + 1);
  }
  const domains = Array.from(domainCounts.entries())
    .sort((a, b) => (b[1] !== a[1] ? b[1] - a[1] : a[0].localeCompare(b[0])))
    .map(([d]) => d);

  if (truncatedCount > 0) {
    warnings.push(`Truncated ${truncatedCount} cookie(s) exceeding limit ${maxCookies}`);
  }
  if (needsTargetDomain && finalCookies.length === 0) {
    warnings.push("Target domain is required");
  }

  return {
    format,
    cookies: finalCookies,
    domains,
    expiredSkipped,
    invalidSkipped,
    truncatedCount,
    needsTargetDomain,
    warnings,
  };
}

/**
 * Infers the most likely login destination URL from an imported batch of cookies.
 */
export function inferPrimaryCookieUrl(
  cookies: ReadonlyArray<Pick<ParsedBrowserCookie, "domain" | "secure">>,
): string | null {
  const stats = new Map<string, { count: number; hasSecure: boolean }>();
  for (const c of cookies) {
    const host = normalizeCookieDomainInput(c.domain);
    if (!host) continue;
    const prev = stats.get(host) || { count: 0, hasSecure: false };
    prev.count += 1;
    prev.hasSecure = prev.hasSecure || Boolean(c.secure);
    stats.set(host, prev);
  }
  if (stats.size === 0) return null;
  const sorted = Array.from(stats.entries()).sort((a, b) =>
    b[1].count !== a[1].count ? b[1].count - a[1].count : a[0].localeCompare(b[0]),
  );
  const [host, meta] = sorted[0];
  const isLoopback = host === "localhost" || host === "127.0.0.1";
  const scheme = isLoopback && !meta.hasSecure ? "http" : "https";
  return `${scheme}://${host}/`;
}

export function formatCookiesAsJson(
  cookies: ReadonlyArray<NativeBrowserCookieRecord>,
): string {
  const exported = cookies.map((c) => {
    const entry: Record<string, unknown> = {
      domain: c.domain,
      hostOnly: Boolean(c.hostOnly ?? !c.domain.startsWith(".")),
      httpOnly: Boolean(c.httpOnly),
      name: c.name,
      path: c.path || "/",
      sameSite: c.sameSite || "unspecified",
      secure: Boolean(c.secure),
      session: Boolean(c.isSession || c.expires === null || c.expires === undefined),
      value: c.value,
    };
    if (!entry.session && typeof c.expires === "number" && Number.isFinite(c.expires)) {
      entry.expirationDate = Math.floor(c.expires);
    }
    return entry;
  });
  return JSON.stringify(exported, null, 2);
}

export function formatCookiesAsNetscape(
  cookies: ReadonlyArray<NativeBrowserCookieRecord>,
): string {
  const lines = [
    "# Netscape HTTP Cookie File",
    "# Exported by Tedcub Built-in Browser",
    "",
  ];
  for (const c of cookies) {
    const cleanHost = normalizeCookieDomainInput(c.domain);
    if (!cleanHost || !c.name) continue;
    const includeSubdomains = c.hostOnly === undefined ? c.domain.startsWith(".") : !c.hostOnly;
    const baseDomain = includeSubdomains ? `.${cleanHost}` : cleanHost;
    const domainField = c.httpOnly ? `#HttpOnly_${baseDomain}` : baseDomain;
    const exp =
      c.isSession || c.expires === null || c.expires === undefined || !Number.isFinite(c.expires)
        ? 0
        : Math.max(0, Math.floor(c.expires));
    const safeVal = String(c.value ?? "").replace(/[\r\n\0]/g, "");
    lines.push(
      [
        domainField,
        includeSubdomains ? "TRUE" : "FALSE",
        c.path || "/",
        c.secure ? "TRUE" : "FALSE",
        String(exp),
        c.name,
        safeVal,
      ].join("\t"),
    );
  }
  return `${lines.join("\n")}\n`;
}
