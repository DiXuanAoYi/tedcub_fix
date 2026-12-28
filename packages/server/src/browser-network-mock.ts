import fs from "node:fs";
import path from "node:path";

export interface BrowserNetworkMockRule {
  id: string;
  enabled: boolean;
  name: string;
  urlPattern: string;
  method: string; // "*" | "GET" | "POST" | "PUT" | "DELETE" | "PATCH"
  status: number;
  responseHeaders: Record<string, string>;
  responseBody: string;
  delayMs: number;
  updatedAt: number;
}

export interface CapturedNetworkEntry {
  id: string;
  url: string;
  method: string;
  status: number;
  durationMs: number;
  contentType?: string;
  requestHeaders?: Record<string, string>;
  requestBody?: string;
  responseHeaders?: Record<string, string>;
  responseBody?: string;
  mocked?: boolean;
  startedAt: number;
}

export function matchNetworkMockPattern(pattern: string, url: string): boolean {
  const p = String(pattern || "").trim();
  if (!p || !url) return false;
  if (p === "*") return true;
  if (p.startsWith("/") && p.endsWith("/") && p.length > 2) {
    try {
      return new RegExp(p.slice(1, -1), "i").test(url);
    } catch {
      return false;
    }
  }
  const escaped = p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(escaped, "i").test(url);
}

export function generateCurlFromEntry(entry: CapturedNetworkEntry): string {
  const parts: string[] = [`curl -X ${entry.method || "GET"}`];
  const headers = entry.requestHeaders ?? {};
  for (const [k, v] of Object.entries(headers)) {
    parts.push(`-H ${JSON.stringify(`${k}: ${v}`)}`);
  }
  if (entry.requestBody && entry.method !== "GET" && entry.method !== "HEAD") {
    parts.push(`--data-raw ${JSON.stringify(entry.requestBody)}`);
  }
  parts.push(JSON.stringify(entry.url));
  return parts.join(" \\\n  ");
}

function inferTsType(val: unknown, indent = 2): string {
  if (val === null) return "null";
  if (val === undefined) return "unknown";
  const t = typeof val;
  if (t === "string" || t === "number" || t === "boolean") return t;
  if (Array.isArray(val)) {
    if (val.length === 0) return "unknown[]";
    const elemTypes = Array.from(new Set(val.slice(0, 8).map((v) => inferTsType(v, indent))));
    return elemTypes.length === 1 ? `${elemTypes[0]}[]` : `(${elemTypes.join(" | ")})[]`;
  }
  if (t === "object") {
    const entries = Object.entries(val as Record<string, unknown>);
    if (entries.length === 0) return "Record<string, unknown>";
    const pad = " ".repeat(indent);
    const closePad = " ".repeat(Math.max(0, indent - 2));
    const lines = entries.slice(0, 40).map(([k, v]) => {
      const safeKey = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(k) ? k : JSON.stringify(k);
      return `${pad}${safeKey}: ${inferTsType(v, indent + 2)};`;
    });
    return `{\n${lines.join("\n")}\n${closePad}}`;
  }
  return "unknown";
}

export function generateTypeScriptFromJson(rawBody: string, rootName = "ApiResponse"): string {
  const safeName = rootName.replace(/[^a-zA-Z0-9_$]/g, "") || "ApiResponse";
  try {
    const parsed = JSON.parse(rawBody);
    const body = inferTsType(parsed, 2);
    if (body.startsWith("{")) {
      return `export interface ${safeName} ${body}\n`;
    }
    return `export type ${safeName} = ${body};\n`;
  } catch {
    return `// Response body is not valid JSON\nexport type ${safeName} = string;\n`;
  }
}

export function exportNetworkEntriesToHar(entries: CapturedNetworkEntry[]): Record<string, unknown> {
  return {
    log: {
      version: "1.2",
      creator: { name: "Tedcub Built-in Browser Network Studio", version: "1.3.0" },
      entries: entries.map((e) => ({
        startedDateTime: new Date(e.startedAt || Date.now()).toISOString(),
        time: e.durationMs || 0,
        request: {
          method: e.method || "GET",
          url: e.url,
          httpVersion: "HTTP/1.1",
          headers: Object.entries(e.requestHeaders ?? {}).map(([name, value]) => ({ name, value })),
          queryString: [],
          headersSize: -1,
          bodySize: e.requestBody ? e.requestBody.length : 0,
          ...(e.requestBody ? { postData: { mimeType: "application/json", text: e.requestBody } } : {}),
        },
        response: {
          status: e.status || 0,
          statusText: e.status >= 200 && e.status < 300 ? "OK" : "",
          httpVersion: "HTTP/1.1",
          headers: Object.entries(e.responseHeaders ?? {}).map(([name, value]) => ({ name, value })),
          content: {
            size: e.responseBody ? e.responseBody.length : 0,
            mimeType: e.contentType || "application/json",
            text: e.responseBody || "",
          },
          redirectURL: "",
          headersSize: -1,
          bodySize: e.responseBody ? e.responseBody.length : 0,
        },
        cache: {},
        timings: { send: 0, wait: e.durationMs || 0, receive: 0 },
      })),
    },
  };
}

export function buildPageNetworkHookScript(mocks: BrowserNetworkMockRule[]): string {
  const activeMocks = mocks
    .filter((m) => m.enabled)
    .map((m) => ({
      id: m.id,
      urlPattern: m.urlPattern,
      method: (m.method || "*").toUpperCase(),
      status: m.status,
      headers: m.responseHeaders,
      body: m.responseBody,
      delayMs: m.delayMs,
    }));
  return `(function(){
  try {
    window.__tedcubNetMocks = ${JSON.stringify(activeMocks)};
    if (!Array.isArray(window.__tedcubNetLog)) window.__tedcubNetLog = [];
    if (window.__tedcubNetHookInstalled) return { ok: true, mocks: window.__tedcubNetMocks.length, captured: window.__tedcubNetLog.length };
    window.__tedcubNetHookInstalled = true;
    function matchPat(pat, url) {
      if (!pat || !url) return false;
      if (pat === '*') return true;
      var esc = pat.replace(/[.+?^\${}()|[\\]\\\\]/g, '\\\\$&').replace(/\\*/g, '.*');
      try { return new RegExp(esc, 'i').test(url); } catch(e) { return url.indexOf(pat) >= 0; }
    }
    function findMock(url, method) {
      var list = window.__tedcubNetMocks || [];
      var mUp = String(method || 'GET').toUpperCase();
      for (var i = 0; i < list.length; i++) {
        var r = list[i];
        if ((r.method === '*' || r.method === mUp) && matchPat(r.urlPattern, url)) return r;
      }
      return null;
    }
    function pushLog(item) {
      window.__tedcubNetLog.unshift(item);
      if (window.__tedcubNetLog.length > 150) window.__tedcubNetLog.length = 150;
    }
    var origFetch = window.fetch;
    if (typeof origFetch === 'function') {
      window.fetch = function(input, init) {
        var url = typeof input === 'string' ? input : (input && input.url ? input.url : String(input || ''));
        var method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
        var startedAt = Date.now();
        var mock = findMock(url, method);
        if (mock) {
          return new Promise(function(resolve) {
            setTimeout(function() {
              pushLog({
                id: 'net-' + startedAt.toString(36) + '-' + Math.random().toString(36).slice(2, 6),
                url: url,
                method: method,
                status: mock.status || 200,
                durationMs: Date.now() - startedAt,
                contentType: (mock.headers && (mock.headers['content-type'] || mock.headers['Content-Type'])) || 'application/json',
                requestBody: init && typeof init.body === 'string' ? init.body.slice(0, 4000) : undefined,
                responseBody: String(mock.body || '').slice(0, 12000),
                mocked: true,
                startedAt: startedAt
              });
              resolve(new Response(mock.body || '', { status: mock.status || 200, headers: mock.headers || { 'content-type': 'application/json' } }));
            }, Math.max(0, Number(mock.delayMs || 0)));
          });
        }
        return origFetch.apply(this, arguments).then(function(res) {
          var clone = res.clone();
          var ct = res.headers.get('content-type') || '';
          clone.text().then(function(txt) {
            pushLog({
              id: 'net-' + startedAt.toString(36) + '-' + Math.random().toString(36).slice(2, 6),
              url: url,
              method: method,
              status: res.status,
              durationMs: Date.now() - startedAt,
              contentType: ct,
              requestBody: init && typeof init.body === 'string' ? init.body.slice(0, 4000) : undefined,
              responseBody: txt.slice(0, 12000),
              mocked: false,
              startedAt: startedAt
            });
          }).catch(function(){});
          return res;
        });
      };
    }
    return { ok: true, mocks: window.__tedcubNetMocks.length, captured: window.__tedcubNetLog.length };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
})()`;
}

export class BrowserNetworkMockStore {
  private readonly filePath: string;
  private rules: BrowserNetworkMockRule[];

  constructor(dataDir: string) {
    this.filePath = path.join(dataDir, "browser-network-mocks.json");
    this.rules = this.load();
  }

  private load(): BrowserNetworkMockRule[] {
    try {
      if (!fs.existsSync(this.filePath)) return [];
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      return Array.isArray(parsed) ? (parsed as BrowserNetworkMockRule[]) : [];
    } catch {
      return [];
    }
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.rules, null, 2), "utf8");
    } catch {
      // ignore
    }
  }

  list(): BrowserNetworkMockRule[] {
    return this.rules.map((r) => ({ ...r, responseHeaders: { ...r.responseHeaders } }));
  }

  upsert(input: Partial<BrowserNetworkMockRule> & { urlPattern: string }): BrowserNetworkMockRule {
    const pattern = String(input.urlPattern || "").trim();
    if (!pattern) throw new Error("urlPattern is required");
    const id = input.id?.trim() || `mock-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const idx = this.rules.findIndex((r) => r.id === id);
    const rule: BrowserNetworkMockRule = {
      id,
      enabled: typeof input.enabled === "boolean" ? input.enabled : true,
      name: (input.name || "").trim() || pattern,
      urlPattern: pattern,
      method: (input.method || "*").toUpperCase(),
      status: Math.max(100, Math.min(599, Math.round(input.status ?? 200))),
      responseHeaders: input.responseHeaders ?? { "content-type": "application/json; charset=utf-8" },
      responseBody: typeof input.responseBody === "string" ? input.responseBody : "{}",
      delayMs: Math.max(0, Math.min(15000, Math.round(input.delayMs ?? 0))),
      updatedAt: Date.now(),
    };
    if (idx >= 0) this.rules[idx] = rule;
    else this.rules.unshift(rule);
    this.save();
    return rule;
  }

  remove(id: string): boolean {
    const before = this.rules.length;
    this.rules = this.rules.filter((r) => r.id !== id);
    const removed = this.rules.length < before;
    if (removed) this.save();
    return removed;
  }

  match(url: string, method = "GET"): BrowserNetworkMockRule | null {
    const mUp = method.toUpperCase();
    for (const r of this.rules) {
      if (!r.enabled) continue;
      if (r.method !== "*" && r.method !== mUp) continue;
      if (matchNetworkMockPattern(r.urlPattern, url)) return r;
    }
    return null;
  }
}
