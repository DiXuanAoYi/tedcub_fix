/**
 * Tedcub Official TypeScript SDK (NS-6).
 * Zero runtime dependencies (uses Node 22+ / browser native fetch).
 */
export interface TedcubClientOptions {
  baseUrl?: string;
  apiKey?: string;
}

export class TedcubClient {
  private readonly baseUrl: string;
  private readonly apiKey?: string;

  constructor(options: TedcubClientOptions = {}) {
    this.baseUrl = (options.baseUrl || "http://127.0.0.1:4310").replace(/\/+$/, "");
    this.apiKey = options.apiKey;
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (this.apiKey) headers["Authorization"] = `Bearer ${this.apiKey}`;
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error((data as { error?: string })?.error || `HTTP ${res.status}`);
    }
    return data as T;
  }

  health() {
    return this.request<Record<string, unknown>>("GET", "/api/health");
  }

  listRooms() {
    return this.request<{ rooms: Array<Record<string, unknown>> }>("GET", "/api/v1/rooms");
  }

  sendMessage(roomId: string, text: string) {
    return this.request<Record<string, unknown>>("POST", `/api/v1/rooms/${encodeURIComponent(roomId)}/messages`, {
      text,
    });
  }

  searchStructured(query: string, limit = 40) {
    return this.request<{ total: number; hits: Array<Record<string, unknown>> }>(
      "GET",
      `/api/archive/search-structured?q=${encodeURIComponent(query)}&limit=${limit}`,
    );
  }

  listEvalSuites() {
    return this.request<{ suites: Array<Record<string, unknown>> }>("GET", "/api/eval/suites");
  }

  runEvalSuite(suiteId: string, options?: { modelLabel?: string; outputsByCaseId?: Record<string, string> }) {
    return this.request<Record<string, unknown>>("POST", `/api/eval/suites/${encodeURIComponent(suiteId)}/run`, options || {});
  }

  listHubCatalog(q?: string) {
    const suffix = q ? `?q=${encodeURIComponent(q)}` : "";
    return this.request<{ total: number; bundles: Array<Record<string, unknown>> }>("GET", `/api/hub/catalog${suffix}`);
  }

  gatewayModels() {
    return this.request<{ object: string; data: Array<{ id: string; owned_by: string }> }>("GET", "/v1/models");
  }

  gatewayChat(model: string, messages: Array<{ role: string; content: string }>) {
    return this.request<Record<string, unknown>>("POST", "/v1/chat/completions", { model, messages });
  }
}
