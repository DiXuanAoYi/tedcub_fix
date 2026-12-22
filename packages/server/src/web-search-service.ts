import fs from "node:fs";
import path from "node:path";

export type WebSearchProviderId = "none" | "xai" | "tavily" | "exa" | "searxng";

export interface WebSearchConfig {
  provider: WebSearchProviderId;
  apiKey: string;
  baseUrl: string;
  model: string;
  maxResults: number;
}

export interface PublicWebSearchConfig {
  provider: WebSearchProviderId;
  hasApiKey: boolean;
  apiKeyMasked: string;
  baseUrl: string;
  model: string;
  maxResults: number;
  available: boolean;
}

export interface WebSearchResultItem {
  title: string;
  url: string;
  snippet: string;
  publishedDate?: string;
}

const DEFAULT_CONFIG: WebSearchConfig = {
  provider: "none",
  apiKey: "",
  baseUrl: "",
  model: "grok-3-mini",
  maxResults: 8,
};

function maskKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return "";
  if (trimmed.length <= 8) return "****";
  return `${trimmed.slice(0, 4)}…${trimmed.slice(-4)}`;
}

function normalizeProvider(v: unknown): WebSearchProviderId {
  const s = String(v || "").trim().toLowerCase();
  if (s === "xai" || s === "tavily" || s === "exa" || s === "searxng") return s;
  return "none";
}

function normalizeBaseUrl(raw: unknown): string {
  const s = String(raw || "").trim().replace(/\/+$/, "");
  if (!s) return "";
  if (!/^https?:\/\//i.test(s)) return "";
  return s;
}

export class WebSearchService {
  private readonly configPath: string;
  private config: WebSearchConfig;

  constructor(opts: { dataDir: string }) {
    this.configPath = path.join(opts.dataDir, "web-search-config.json");
    this.config = this.load();
  }

  private load(): WebSearchConfig {
    try {
      if (!fs.existsSync(this.configPath)) return { ...DEFAULT_CONFIG };
      const raw = JSON.parse(fs.readFileSync(this.configPath, "utf8")) as Partial<WebSearchConfig>;
      return {
        provider: normalizeProvider(raw.provider),
        apiKey: typeof raw.apiKey === "string" ? raw.apiKey.trim() : "",
        baseUrl: normalizeBaseUrl(raw.baseUrl),
        model: typeof raw.model === "string" && raw.model.trim() ? raw.model.trim() : DEFAULT_CONFIG.model,
        maxResults: Math.max(1, Math.min(20, Number(raw.maxResults) || DEFAULT_CONFIG.maxResults)),
      };
    } catch {
      return { ...DEFAULT_CONFIG };
    }
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.configPath), { recursive: true });
    fs.writeFileSync(this.configPath, JSON.stringify(this.config, null, 2), "utf8");
  }

  isAvailable(): boolean {
    if (this.config.provider === "none") return false;
    if (this.config.provider === "searxng") return Boolean(this.config.baseUrl);
    return Boolean(this.config.apiKey);
  }

  getPublicConfig(): PublicWebSearchConfig {
    return {
      provider: this.config.provider,
      hasApiKey: Boolean(this.config.apiKey),
      apiKeyMasked: maskKey(this.config.apiKey),
      baseUrl: this.config.baseUrl,
      model: this.config.model,
      maxResults: this.config.maxResults,
      available: this.isAvailable(),
    };
  }

  /** Returns full config including API key strictly for encrypted user vault exports. */
  getConfigForVaultExport(): WebSearchConfig {
    return { ...this.config };
  }

  updateConfig(patch: Partial<WebSearchConfig> & { clearApiKey?: boolean }): PublicWebSearchConfig {
    const next: WebSearchConfig = { ...this.config };
    if (patch.provider !== undefined) next.provider = normalizeProvider(patch.provider);
    if (patch.clearApiKey) {
      next.apiKey = "";
    } else if (typeof patch.apiKey === "string" && patch.apiKey.trim() && !patch.apiKey.includes("…")) {
      next.apiKey = patch.apiKey.trim();
    }
    if (patch.baseUrl !== undefined) next.baseUrl = normalizeBaseUrl(patch.baseUrl);
    if (typeof patch.model === "string" && patch.model.trim()) next.model = patch.model.trim();
    if (patch.maxResults !== undefined) {
      next.maxResults = Math.max(1, Math.min(20, Number(patch.maxResults) || DEFAULT_CONFIG.maxResults));
    }
    this.config = next;
    this.save();
    return this.getPublicConfig();
  }

  async search(args: Record<string, unknown>): Promise<{ ok: boolean; text: string }> {
    const query = String(args.query || "").trim();
    if (!query) return { ok: false, text: "search 需要提供非空 query 参数。" };
    if (!this.isAvailable()) {
      return {
        ok: false,
        text: "外置增强联网检索尚未配置（请在「设置 → 通用 → 增强联网检索」中选择 xAI / Tavily / Exa / SearXNG 并填写 API Key 或地址）。如需检索 X 原帖，也可优先使用 tedcub_builtin_browser 的 search_x。",
      };
    }
    const maxResults = Math.max(
      1,
      Math.min(20, Number(args.maxResults) || this.config.maxResults || 8),
    );
    const includeDomains = Array.isArray(args.includeDomains)
      ? args.includeDomains.map((d) => String(d || "").trim()).filter(Boolean)
      : [];
    const topic = args.topic === "x" || args.topic === "news" ? args.topic : "general";

    try {
      if (this.config.provider === "tavily") {
        return await this.searchTavily(query, maxResults, includeDomains, topic);
      }
      if (this.config.provider === "exa") {
        return await this.searchExa(query, maxResults, includeDomains);
      }
      if (this.config.provider === "searxng") {
        return await this.searchSearxng(query, maxResults, includeDomains);
      }
      if (this.config.provider === "xai") {
        return await this.searchXai(query, maxResults, includeDomains, topic);
      }
      return { ok: false, text: `不支持的搜索源: ${this.config.provider}` };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, text: `外置联网检索失败 (${this.config.provider}): ${msg}` };
    }
  }

  async testConnection(): Promise<{ ok: boolean; provider: WebSearchProviderId; latencyMs: number; message: string }> {
    const started = Date.now();
    if (!this.isAvailable()) {
      return {
        ok: false,
        provider: this.config.provider,
        latencyMs: 0,
        message: "尚未启用或缺少 API Key / Base URL",
      };
    }
    const res = await this.search({ query: "OpenAI latest news", maxResults: 3 });
    const latencyMs = Date.now() - started;
    return {
      ok: res.ok,
      provider: this.config.provider,
      latencyMs,
      message: res.ok ? `连通正常（${latencyMs}ms）` : res.text.slice(0, 260),
    };
  }

  private async searchTavily(
    query: string,
    maxResults: number,
    includeDomains: string[],
    topic: string,
  ): Promise<{ ok: boolean; text: string }> {
    const endpoint = `${this.config.baseUrl || "https://api.tavily.com"}/search`;
    const body: Record<string, unknown> = {
      query,
      max_results: maxResults,
      search_depth: "basic",
      include_answer: true,
      topic: topic === "news" ? "news" : "general",
    };
    if (includeDomains.length > 0) body.include_domains = includeDomains;
    else if (topic === "x") body.include_domains = ["x.com", "twitter.com"];

    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.config.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status}: ${txt.slice(0, 240)}`);
    }
    const data = (await res.json()) as {
      answer?: string;
      results?: Array<{ title?: string; url?: string; content?: string; published_date?: string }>;
    };
    const items: WebSearchResultItem[] = (data.results || []).map((r) => ({
      title: r.title || "(无标题)",
      url: r.url || "",
      snippet: (r.content || "").replace(/\s+/g, " ").trim().slice(0, 420),
      publishedDate: r.published_date,
    }));
    return {
      ok: true,
      text: formatSearchOutput("Tavily", query, items, data.answer),
    };
  }

  private async searchExa(
    query: string,
    maxResults: number,
    includeDomains: string[],
  ): Promise<{ ok: boolean; text: string }> {
    const endpoint = `${this.config.baseUrl || "https://api.exa.ai"}/search`;
    const body: Record<string, unknown> = {
      query,
      numResults: maxResults,
      type: "auto",
      contents: { text: { maxCharacters: 450 } },
    };
    if (includeDomains.length > 0) body.includeDomains = includeDomains;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": this.config.apiKey,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status}: ${txt.slice(0, 240)}`);
    }
    const data = (await res.json()) as {
      results?: Array<{ title?: string; url?: string; text?: string; publishedDate?: string }>;
    };
    const items: WebSearchResultItem[] = (data.results || []).map((r) => ({
      title: r.title || "(无标题)",
      url: r.url || "",
      snippet: (r.text || "").replace(/\s+/g, " ").trim().slice(0, 420),
      publishedDate: r.publishedDate,
    }));
    return { ok: true, text: formatSearchOutput("Exa", query, items) };
  }

  private async searchSearxng(
    query: string,
    maxResults: number,
    includeDomains: string[],
  ): Promise<{ ok: boolean; text: string }> {
    const q = includeDomains.length
      ? `${query} (${includeDomains.map((d) => `site:${d}`).join(" OR ")})`
      : query;
    const url = new URL(`${this.config.baseUrl}/search`);
    url.searchParams.set("q", q);
    url.searchParams.set("format", "json");
    const headers: Record<string, string> = {};
    if (this.config.apiKey) headers.Authorization = `Bearer ${this.config.apiKey}`;
    const res = await fetch(url.toString(), {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status}: ${txt.slice(0, 240)}`);
    }
    const data = (await res.json()) as {
      results?: Array<{ title?: string; url?: string; content?: string; publishedDate?: string }>;
    };
    const items: WebSearchResultItem[] = (data.results || []).slice(0, maxResults).map((r) => ({
      title: r.title || "(无标题)",
      url: r.url || "",
      snippet: (r.content || "").replace(/\s+/g, " ").trim().slice(0, 420),
      publishedDate: r.publishedDate,
    }));
    return { ok: true, text: formatSearchOutput("SearXNG", query, items) };
  }

  private async searchXai(
    query: string,
    maxResults: number,
    includeDomains: string[],
    topic: string,
  ): Promise<{ ok: boolean; text: string }> {
    const endpoint = `${this.config.baseUrl || "https://api.x.ai/v1"}/chat/completions`;
    const sources =
      topic === "x"
        ? [{ type: "x" }]
        : includeDomains.length > 0
          ? [{ type: "web", allowed_websites: includeDomains.slice(0, 5) }]
          : [{ type: "web" }, { type: "x" }];
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.config.apiKey}`,
      },
      body: JSON.stringify({
        model: this.config.model || "grok-3-mini",
        messages: [
          {
            role: "user",
            content: `Search and summarize up to ${maxResults} most relevant recent results with direct URLs for: ${query}. Return concise bullet points with exact source links.`,
          },
        ],
        search_parameters: {
          mode: "on",
          return_citations: true,
          max_search_results: maxResults,
          sources,
        },
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status}: ${txt.slice(0, 240)}`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      citations?: string[];
    };
    const answer = data.choices?.[0]?.message?.content?.trim() || "";
    const citations = Array.isArray(data.citations) ? data.citations : [];
    const lines = [`联网检索结果（xAI Grok）| 关键词: \`${query}\``];
    if (answer) lines.push("", answer);
    if (citations.length > 0) {
      lines.push("", "### 引用链接");
      for (const c of citations.slice(0, maxResults)) lines.push(`- ${c}`);
    }
    return { ok: true, text: lines.join("\n").trim() };
  }
}

function formatSearchOutput(
  providerName: string,
  query: string,
  items: WebSearchResultItem[],
  summary?: string,
): string {
  const lines = [`联网检索结果（${providerName}）| 关键词: \`${query}\` | 命中 ${items.length} 条`];
  if (summary && summary.trim()) {
    lines.push("", `> 摘要：${summary.trim()}`);
  }
  if (items.length === 0) {
    lines.push("", "（未命中结果，可尝试简化关键词或切换内置浏览器 search_x）");
    return lines.join("\n");
  }
  lines.push("");
  items.forEach((it, idx) => {
    const meta = it.publishedDate ? ` · ${it.publishedDate}` : "";
    lines.push(`${idx + 1}. **${it.title}**${meta}`);
    if (it.url) lines.push(`   ${it.url}`);
    if (it.snippet) lines.push(`   ${it.snippet}`);
  });
  return lines.join("\n");
}
