import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export interface BuiltinBrowserBridgeTab {
  tabId: string;
  url: string;
  title?: string;
  incognito?: boolean;
  isActive?: boolean;
  canGoBack?: boolean;
  canGoForward?: boolean;
  isLoading?: boolean;
  sleepLevel?: "awake" | "light" | "deep";
  scrollY?: number;
  lastActiveAt?: number;
}

export interface BuiltinBrowserBridgeStatus {
  connected: boolean;
  nativeEngine: boolean;
  activeTabId: string | null;
  tabCount: number;
  lastHeartbeatAt: string | null;
  blockedDomainCount: number;
  auditCount: number;
}

export type BuiltinBrowserActionTier = "read" | "interact" | "script";

export interface BuiltinBrowserAuditEntry {
  id: string;
  ts: string;
  action: string;
  tier: BuiltinBrowserActionTier;
  roomId?: string;
  roomPreset?: string;
  tabId?: string;
  url?: string;
  ok: boolean;
  blocked?: boolean;
  summary: string;
}

export interface BuiltinBrowserToolContext {
  roomId?: string;
  roomPreset?: string;
}

export interface BuiltinBrowserBridgeCommand {
  id: string;
  method:
    | "status"
    | "listTabs"
    | "ensureTab"
    | "navigate"
    | "closeTab"
    | "sleepTab"
    | "wakeTab"
    | "findInPage"
    | "action"
    | "execScript"
    | "captureScreenshot"
    | "getLogs"
    | "listCookieDomains";
  params: Record<string, unknown>;
  createdAt: number;
}

interface PendingCommand {
  command: BuiltinBrowserBridgeCommand;
  resolve: (result: { ok: boolean; data?: unknown; error?: string }) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface PollWaiter {
  resolve: (cmd: BuiltinBrowserBridgeCommand | null) => void;
  timer: ReturnType<typeof setTimeout>;
}

const DEFAULT_TIMEOUT_MS = 25_000;
const HEARTBEAT_TTL_MS = 45_000;
const MAX_AUDIT_ENTRIES = 120;

const READ_ACTIONS = new Set([
  "status",
  "tabs",
  "extract_content",
  "screenshot",
  "get_logs",
  "cookies_status",
  "find_in_page",
]);

export function classifyBuiltinBrowserActionTier(action: string): BuiltinBrowserActionTier {
  if (action === "eval_js") return "script";
  if (READ_ACTIONS.has(action)) return "read";
  return "interact";
}

function normalizeDomainToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
    .replace(/^\.+/, "");
}

function matchesBlockedDomain(urlStr: string, rules: string[]): string | null {
  if (!urlStr || rules.length === 0) return null;
  let host = "";
  try {
    host = new URL(urlStr).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (!host) return null;
  for (const rawRule of rules) {
    const rule = normalizeDomainToken(rawRule.replace(/^\*\./, ""));
    if (!rule) continue;
    if (host === rule || host.endsWith(`.${rule}`)) return rule;
  }
  return null;
}

/**
 * Coordinates Server (MCP / in-process Agent tools) <-> Desktop Renderer (WebView2 / WKWebView).
 * Uses a single lightweight local long-poll channel so commands execute in <10ms without polling spam.
 */
export class BuiltinBrowserHub {
  private readonly capturesDir: string;
  private queue: BuiltinBrowserBridgeCommand[] = [];
  private pending = new Map<string, PendingCommand>();
  private waiters: PollWaiter[] = [];
  private lastPollAt = 0;
  private nativeEngine = false;
  private activeTabId: string | null = null;
  private tabCount = 0;
  private blockedDomains: string[] = [];
  private auditLog: BuiltinBrowserAuditEntry[] = [];

  constructor(opts: { dataDir: string }) {
    this.capturesDir = path.join(opts.dataDir, "captures");
  }

  recordClientHeartbeat(meta: {
    nativeEngine?: boolean;
    activeTabId?: string | null;
    tabCount?: number;
  }): void {
    this.lastPollAt = Date.now();
    if (typeof meta.nativeEngine === "boolean") this.nativeEngine = meta.nativeEngine;
    if (meta.activeTabId !== undefined) this.activeTabId = meta.activeTabId || null;
    if (typeof meta.tabCount === "number" && Number.isFinite(meta.tabCount)) {
      this.tabCount = Math.max(0, Math.floor(meta.tabCount));
    }
  }

  isConnected(): boolean {
    if (this.waiters.length > 0) return true;
    return this.lastPollAt > 0 && Date.now() - this.lastPollAt < HEARTBEAT_TTL_MS;
  }

  isAvailable(): boolean {
    return this.isConnected() && this.nativeEngine;
  }

  getStatus(): BuiltinBrowserBridgeStatus {
    return {
      connected: this.isConnected(),
      nativeEngine: this.nativeEngine,
      activeTabId: this.activeTabId,
      tabCount: this.tabCount,
      lastHeartbeatAt: this.lastPollAt > 0 ? new Date(this.lastPollAt).toISOString() : null,
      blockedDomainCount: this.blockedDomains.length,
      auditCount: this.auditLog.length,
    };
  }

  setBlockedDomains(domains: string[]): string[] {
    const seen = new Set<string>();
    const clean: string[] = [];
    for (const raw of domains) {
      if (typeof raw !== "string") continue;
      const token = normalizeDomainToken(raw);
      if (!token || seen.has(token)) continue;
      seen.add(token);
      clean.push(token);
      if (clean.length >= 100) break;
    }
    this.blockedDomains = clean;
    return [...this.blockedDomains];
  }

  getBlockedDomains(): string[] {
    return [...this.blockedDomains];
  }

  getAuditLog(limit = 60): BuiltinBrowserAuditEntry[] {
    const clamped = Math.max(1, Math.min(MAX_AUDIT_ENTRIES, Math.floor(limit) || 60));
    return this.auditLog.slice(0, clamped);
  }

  clearAuditLog(): void {
    this.auditLog = [];
  }

  private pushAudit(entry: Omit<BuiltinBrowserAuditEntry, "id" | "ts">): void {
    const record: BuiltinBrowserAuditEntry = {
      id: `bba_${Date.now()}_${crypto.randomBytes(2).toString("hex")}`,
      ts: new Date().toISOString(),
      ...entry,
    };
    this.auditLog.unshift(record);
    if (this.auditLog.length > MAX_AUDIT_ENTRIES) {
      this.auditLog.length = MAX_AUDIT_ENTRIES;
    }
  }

  async waitForCommand(timeoutMs = 20_000): Promise<BuiltinBrowserBridgeCommand | null> {
    this.lastPollAt = Date.now();
    if (this.queue.length > 0) {
      return this.queue.shift() || null;
    }
    const clamped = Math.max(1000, Math.min(30_000, Math.floor(timeoutMs)));
    return new Promise<BuiltinBrowserBridgeCommand | null>((resolve) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.findIndex((w) => w.timer === timer);
        if (idx >= 0) this.waiters.splice(idx, 1);
        resolve(null);
      }, clamped);
      this.waiters.push({ resolve, timer });
    });
  }

  submitResult(payload: { id: string; ok: boolean; data?: unknown; error?: string }): boolean {
    this.lastPollAt = Date.now();
    const entry = this.pending.get(payload.id);
    if (!entry) return false;
    clearTimeout(entry.timer);
    this.pending.delete(payload.id);
    entry.resolve({
      ok: Boolean(payload.ok),
      data: payload.data,
      error: payload.error,
    });
    return true;
  }

  async sendCommand(
    method: BuiltinBrowserBridgeCommand["method"],
    params: Record<string, unknown> = {},
    timeoutMs = DEFAULT_TIMEOUT_MS,
  ): Promise<{ ok: boolean; data?: unknown; error?: string }> {
    if (!this.isConnected()) {
      return {
        ok: false,
        error: "内置浏览器桥接未连接（请确保 Tedcub 桌面端主窗口已打开）。",
      };
    }
    const id = `bb_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const command: BuiltinBrowserBridgeCommand = {
      id,
      method,
      params,
      createdAt: Date.now(),
    };
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ ok: false, error: `内置浏览器命令超时 (${method}, ${timeoutMs}ms)` });
      }, timeoutMs);
      this.pending.set(id, { command, resolve, timer });
      const waiter = this.waiters.shift();
      if (waiter) {
        clearTimeout(waiter.timer);
        waiter.resolve(command);
      } else {
        this.queue.push(command);
      }
    });
  }

  saveScreenshotDataUrl(dataUrl: string, prefix = "browser"): { filePath: string; bytes: number } {
    const match = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl.trim());
    if (!match) {
      throw new Error("Invalid screenshot data URL");
    }
    const ext = match[1].toLowerCase() === "jpeg" ? "jpg" : match[1].toLowerCase();
    const buf = Buffer.from(match[2].replace(/\s+/g, ""), "base64");
    fs.mkdirSync(this.capturesDir, { recursive: true });
    const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24) || "browser";
    const fileName = `${safePrefix}-${Date.now()}-${crypto.randomBytes(3).toString("hex")}.${ext}`;
    const filePath = path.join(this.capturesDir, fileName);
    fs.writeFileSync(filePath, buf);
    return { filePath, bytes: buf.length };
  }

  dispose(): void {
    for (const w of this.waiters) {
      clearTimeout(w.timer);
      w.resolve(null);
    }
    this.waiters = [];
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.resolve({ ok: false, error: "Server shutting down" });
    }
    this.pending.clear();
    this.queue = [];
  }

  /** High-level Agent tool dispatcher for `tedcub_builtin_browser` with permission gating and audit logging. */
  async executeTool(
    args: Record<string, unknown>,
    ctx: BuiltinBrowserToolContext = {},
  ): Promise<{ ok: boolean; text: string }> {
    const action = String(args.action || "status").trim();
    const tier = classifyBuiltinBrowserActionTier(action);
    const tabId = typeof args.tabId === "string" && args.tabId.trim() ? args.tabId.trim() : undefined;
    const rawUrl = typeof args.url === "string" ? args.url.trim() : undefined;
    const roomPreset = typeof ctx.roomPreset === "string" ? ctx.roomPreset.toLowerCase() : undefined;

    // Permission gate: in readonly rooms only allow read-tier actions.
    if (roomPreset === "readonly" && tier !== "read") {
      const msg = `当前房间为「只读观察」模式，已拦截 ${tier === "script" ? "脚本执行" : "交互写入"} 动作（action="${action}"）。如需操作网页，请将房间权限切为「审批执行」或「全自动」。`;
      this.pushAudit({
        action,
        tier,
        roomId: ctx.roomId,
        roomPreset,
        tabId,
        url: rawUrl,
        ok: false,
        blocked: true,
        summary: `只读模式拦截 (${action})`,
      });
      return { ok: false, text: msg };
    }

    // Domain blacklist gate for open / navigate / search_x.
    if (rawUrl && (action === "open" || action === "navigate")) {
      const hit = matchesBlockedDomain(rawUrl, this.blockedDomains);
      if (hit) {
        const msg = `目标域名命中「AI 禁止访问域名」黑名单（${hit}），已拦截 ${action}。如需调整，请前往「设置 → 通用 → 内置浏览器」。`;
        this.pushAudit({
          action,
          tier,
          roomId: ctx.roomId,
          roomPreset,
          tabId,
          url: rawUrl,
          ok: false,
          blocked: true,
          summary: `域名黑名单拦截: ${hit}`,
        });
        return { ok: false, text: msg };
      }
    }

    const res = await this.executeToolInner(args);
    const summaryLine = res.text.replace(/\s+/g, " ").trim().slice(0, 120);
    this.pushAudit({
      action,
      tier,
      roomId: ctx.roomId,
      roomPreset,
      tabId,
      url: rawUrl,
      ok: res.ok,
      summary: summaryLine || (res.ok ? "ok" : "error"),
    });
    return res;
  }

  private async executeToolInner(args: Record<string, unknown>): Promise<{ ok: boolean; text: string }> {
    const action = String(args.action || "status").trim();
    const tabId = typeof args.tabId === "string" && args.tabId.trim() ? args.tabId.trim() : undefined;

    if (action === "status") {
      const st = this.getStatus();
      if (!st.connected) {
        return {
          ok: true,
          text: "内置浏览器状态：未连接（请在 Tedcub 桌面端保持窗口开启）。如需操控外部 Chrome，可使用 tedcub_browser_control。",
        };
      }
      const tabsRes = await this.sendCommand("listTabs", {}, 8000);
      const tabs = Array.isArray(tabsRes.data) ? (tabsRes.data as BuiltinBrowserBridgeTab[]) : [];
      const lines = [
        `内置浏览器状态：已连接（原生内核：${st.nativeEngine ? "是" : "否/降级模式"}，打开标签页：${tabs.length}）`,
      ];
      for (const t of tabs) {
        const sleepTag =
          t.sleepLevel === "deep"
            ? " [深度休眠]"
            : t.sleepLevel === "light"
              ? " [轻休眠]"
              : "";
        const activeAge =
          typeof t.lastActiveAt === "number" && t.lastActiveAt > 0
            ? ` | 上次活跃 ${Math.max(0, Math.round((Date.now() - t.lastActiveAt) / 60000))}m 前`
            : "";
        lines.push(
          `- [${t.isActive ? "当前" : "后台"}] tabId=\`${t.tabId}\`${t.incognito ? " (无痕)" : ""}${sleepTag} | ${t.title || "(无标题)"} | ${t.url || "about:blank"}${t.isLoading ? " [加载中]" : ""}${activeAge}`,
        );
      }
      return { ok: true, text: lines.join("\n") };
    }

    if (action === "tabs") {
      const res = await this.sendCommand("listTabs", {}, 10_000);
      if (!res.ok) return { ok: false, text: res.error || "获取标签页失败" };
      const tabs = Array.isArray(res.data) ? (res.data as BuiltinBrowserBridgeTab[]) : [];
      if (tabs.length === 0) return { ok: true, text: "当前没有已打开的原生浏览器标签页。可先调用 action=\"open\" 打开网页。" };
      return {
        ok: true,
        text: tabs
          .map((t, i) => {
            const sleepTag =
              t.sleepLevel === "deep"
                ? " [sleep:deep]"
                : t.sleepLevel === "light"
                  ? " [sleep:light]"
                  : "";
            return `${i + 1}. \`${t.tabId}\`${t.isActive ? " [active]" : ""}${t.incognito ? " [incognito]" : ""}${sleepTag} — ${t.title || "(无标题)"} (${t.url || "about:blank"})`;
          })
          .join("\n"),
      };
    }

    if (!this.nativeEngine) {
      return {
        ok: false,
        text: "当前环境未启用桌面原生 WebView 内核（WebView2/WKWebView），无法执行内置浏览器操控。请在 Tedcub 桌面端使用。",
      };
    }

    if (action === "open" || action === "navigate") {
      const url = String(args.url || "").trim();
      if (!/^https?:\/\//i.test(url)) {
        return { ok: false, text: "请提供有效的 http:// 或 https:// URL。" };
      }
      const incognito = Boolean(args.incognito);
      const background = Boolean(args.background);
      const ensureRes = await this.sendCommand(
        "ensureTab",
        { tabId, url, incognito, background, createNew: action === "open" && !tabId },
        20_000,
      );
      if (!ensureRes.ok) return { ok: false, text: ensureRes.error || "打开页面失败" };
      const data = (ensureRes.data || {}) as { tabId?: string; url?: string };
      const resolvedTabId = data.tabId || tabId;
      // Wait briefly for initial load & DOM ready
      await sleep(1600);
      await waitForDocReady(this, resolvedTabId, 6000);
      const meta = await this.sendCommand(
        "execScript",
        { tabId: resolvedTabId, script: "({ url: location.href, title: document.title, readyState: document.readyState })" },
        8000,
      );
      const m = ((meta.data as { result?: Record<string, unknown> })?.result || {}) as {
        url?: string;
        title?: string;
      };
      return {
        ok: true,
        text: `已${action === "open" ? "打开" : "导航至"}：${m.title || url}\nURL: ${m.url || url}\ntabId: \`${resolvedTabId || ""}\``,
      };
    }

    if (action === "search_x") {
      const query = String(args.query || "").trim();
      if (!query) return { ok: false, text: "search_x 需要提供 query 参数。" };
      const mode = args.mode === "top" ? "top" : "live";
      const maxItems = Math.max(1, Math.min(40, Number(args.maxItems) || 15));
      const scrollRounds = Math.max(0, Math.min(6, args.scrollRounds !== undefined ? Number(args.scrollRounds) : 2));
      const searchUrl = `https://x.com/search?q=${encodeURIComponent(query)}&src=typed_query${mode === "live" ? "&f=live" : ""}`;

      const ensureRes = await this.sendCommand(
        "ensureTab",
        { tabId, url: searchUrl, background: Boolean(args.background), createNew: !tabId },
        20_000,
      );
      if (!ensureRes.ok) return { ok: false, text: ensureRes.error || "打开 X 搜索页失败" };
      const targetTabId = ((ensureRes.data || {}) as { tabId?: string }).tabId || tabId;

      await sleep(2500);
      await waitForDocReady(this, targetTabId, 8000);
      // Wait up to ~6s for tweets or login wall to render
      await waitForConditionScript(
        this,
        targetTabId,
        "Boolean(document.querySelector('article[data-testid=\"tweet\"]') || /Log in to X|Sign in to X|登录 X/i.test(document.body?.innerText || ''))",
        6500,
      );

      for (let r = 0; r < scrollRounds; r++) {
        await this.sendCommand(
          "execScript",
          {
            tabId: targetTabId,
            script: buildExpandShowMoreScript(),
          },
          8000,
        );
        await this.sendCommand(
          "execScript",
          { tabId: targetTabId, script: "window.scrollBy(0, Math.max(900, window.innerHeight * 0.9))" },
          6000,
        );
        await sleep(1400);
      }

      await this.sendCommand(
        "execScript",
        { tabId: targetTabId, script: buildExpandShowMoreScript() },
        8000,
      );

      const ext = await this.sendCommand(
        "execScript",
        { tabId: targetTabId, script: buildExtractXTweetsScript(maxItems) },
        15_000,
      );
      if (!ext.ok) return { ok: false, text: ext.error || "提取 X 推文失败" };
      const payload = ((ext.data as { result?: Record<string, unknown> })?.result || {}) as {
        url?: string;
        loginRequired?: boolean;
        count?: number;
        tweets?: Array<{
          author?: string;
          handle?: string;
          time?: string;
          url?: string;
          text?: string;
          metrics?: string;
          articleTitle?: string;
        }>;
      };
      if (payload.loginRequired) {
        return {
          ok: true,
          text: `X 搜索页需要登录才能浏览完整结果。\nURL: ${payload.url || searchUrl}\ntabId: \`${targetTabId || ""}\`\n提示：请在右侧内置浏览器中直接登录 X 或通过地址栏左侧「站点数据 → 导入 Cookie」导入 x.com 登录 Cookie 后再试。`,
        };
      }
      const tweets = Array.isArray(payload.tweets) ? payload.tweets : [];
      if (tweets.length === 0) {
        return {
          ok: true,
          text: `已打开 X 搜索页但暂未抓取到推文节点（可能正在加载、无匹配结果或受登录墙限制）。\nURL: ${payload.url || searchUrl}\ntabId: \`${targetTabId || ""}\`\n可调用 extract_content 或 screenshot 查看当前页面真实状态。`,
        };
      }
      const lines = [
        `X 搜索结果（${mode === "live" ? "最新" : "热门"}）| 关键词: \`${query}\` | 提取 ${tweets.length} 条`,
        `URL: ${payload.url || searchUrl} | tabId: \`${targetTabId || ""}\``,
        "",
      ];
      tweets.forEach((tw, i) => {
        lines.push(`### ${i + 1}. ${tw.author || ""} ${tw.handle || ""} · ${tw.time || ""}`);
        if (tw.articleTitle) lines.push(`**Article**: ${tw.articleTitle}`);
        if (tw.url) lines.push(`链接: ${tw.url}`);
        if (tw.text) lines.push(tw.text);
        if (tw.metrics) lines.push(`> ${tw.metrics}`);
        lines.push("");
      });
      return { ok: true, text: lines.join("\n").trim() };
    }

    if (action === "extract_content") {
      const maxChars = Math.max(1000, Math.min(40_000, Number(args.maxChars) || 12_000));
      const res = await this.sendCommand(
        "execScript",
        { tabId, script: buildExtractMarkdownAndRefsScript(maxChars) },
        20_000,
      );
      if (!res.ok) return { ok: false, text: res.error || "提取页面内容失败" };
      const r = ((res.data as { result?: Record<string, unknown> })?.result || {}) as {
        url?: string;
        title?: string;
        markdown?: string;
        refs?: Array<{ ref: number; tag: string; role?: string; label: string; href?: string }>;
        truncated?: boolean;
      };
      const lines = [
        `# ${r.title || "(无标题)"}`,
        `URL: ${r.url || ""}`,
        "",
        r.markdown || "(页面正文为空)",
      ];
      if (r.truncated) lines.push("\n…(正文已按 maxChars 截断)");
      if (Array.isArray(r.refs) && r.refs.length > 0) {
        lines.push("", "## 可交互元素（供 click/type 使用 ref）");
        for (const item of r.refs) {
          lines.push(
            `- [ref=${item.ref}] <${item.tag}${item.role ? ` role=${item.role}` : ""}> ${item.label}${item.href ? ` -> ${item.href}` : ""}`,
          );
        }
      }
      return { ok: true, text: lines.join("\n") };
    }

    if (action === "eval_js") {
      const script = String(args.script || "").trim();
      if (!script) return { ok: false, text: "eval_js 需要提供 script 参数。" };
      const res = await this.sendCommand("execScript", { tabId, script }, 20_000);
      if (!res.ok) return { ok: false, text: res.error || "执行 JS 失败" };
      const data = (res.data || {}) as { url?: string; title?: string; result?: unknown };
      const serialized =
        typeof data.result === "string"
          ? data.result
          : JSON.stringify(data.result, null, 2) ?? "undefined";
      const clipped = serialized.length > 16_000 ? serialized.slice(0, 16_000) + "\n…(truncated)" : serialized;
      return {
        ok: true,
        text: `URL: ${data.url || ""}\n结果:\n\`\`\`json\n${clipped}\n\`\`\``,
      };
    }

    if (action === "click") {
      const script = buildClickScript({
        ref: typeof args.ref === "number" ? args.ref : undefined,
        selector: typeof args.selector === "string" ? args.selector : undefined,
        x: typeof args.x === "number" ? args.x : undefined,
        y: typeof args.y === "number" ? args.y : undefined,
      });
      const res = await this.sendCommand("execScript", { tabId, script }, 15_000);
      if (!res.ok) return { ok: false, text: res.error || "点击失败" };
      const r = ((res.data as { result?: Record<string, unknown> })?.result || {}) as {
        ok?: boolean;
        message?: string;
      };
      return { ok: r.ok !== false, text: r.message || "已执行点击" };
    }

    if (action === "type") {
      const text = typeof args.text === "string" ? args.text : "";
      const script = buildTypeScript({
        ref: typeof args.ref === "number" ? args.ref : undefined,
        selector: typeof args.selector === "string" ? args.selector : undefined,
        text,
        submit: Boolean(args.submit),
      });
      const res = await this.sendCommand("execScript", { tabId, script }, 15_000);
      if (!res.ok) return { ok: false, text: res.error || "输入失败" };
      const r = ((res.data as { result?: Record<string, unknown> })?.result || {}) as {
        ok?: boolean;
        message?: string;
      };
      return { ok: r.ok !== false, text: r.message || "已完成输入" };
    }

    if (action === "scroll") {
      const direction = String(args.direction || "down");
      const amount = Math.max(100, Math.min(5000, Number(args.amount) || 800));
      const expandMore = Boolean(args.expandMore);
      const js = `(function(){
        if (${direction === "top" ? "true" : "false"}) window.scrollTo(0, 0);
        else if (${direction === "bottom" ? "true" : "false"}) window.scrollTo(0, document.body.scrollHeight);
        else window.scrollBy(0, ${direction === "up" ? -amount : amount});
        let expanded = 0;
        if (${expandMore ? "true" : "false"}) {
          const btns = Array.from(document.querySelectorAll('button, [role="button"], a')).filter(el => /^(show more|显示更多|展开全文|read more)$/i.test((el.innerText || '').trim()));
          btns.slice(0, 12).forEach(el => { try { el.click(); expanded++; } catch(_) {} });
        }
        return { scrollY: Math.round(window.scrollY), scrollHeight: Math.round(document.body.scrollHeight), expanded };
      })()`;
      const res = await this.sendCommand("execScript", { tabId, script: js }, 12_000);
      if (!res.ok) return { ok: false, text: res.error || "滚动失败" };
      const r = ((res.data as { result?: Record<string, unknown> })?.result || {}) as {
        scrollY?: number;
        scrollHeight?: number;
        expanded?: number;
      };
      return {
        ok: true,
        text: `已滚动 (${direction}, ${amount}px) → scrollY=${r.scrollY ?? 0}/${r.scrollHeight ?? 0}${expandMore ? `，已展开 ${r.expanded ?? 0} 处「显示更多」` : ""}`,
      };
    }

    if (action === "wait") {
      const ms = Math.max(100, Math.min(15_000, Number(args.ms) || 1000));
      const selector = typeof args.selector === "string" ? args.selector.trim() : "";
      const text = typeof args.text === "string" ? args.text.trim() : "";
      if (selector) {
        const matched = await waitForConditionScript(
          this,
          tabId,
          `Boolean(document.querySelector(${JSON.stringify(selector)}))`,
          ms,
        );
        return {
          ok: matched,
          text: matched ? `已检测到选择器: ${selector}` : `等待选择器超时 (${ms}ms): ${selector}`,
        };
      }
      if (text) {
        const matched = await waitForConditionScript(
          this,
          tabId,
          `(document.body?.innerText || '').includes(${JSON.stringify(text)})`,
          ms,
        );
        return {
          ok: matched,
          text: matched ? `页面已出现文本: ${text}` : `等待文本超时 (${ms}ms): ${text}`,
        };
      }
      await sleep(ms);
      return { ok: true, text: `已等待 ${ms}ms` };
    }

    if (action === "screenshot") {
      const res = await this.sendCommand("captureScreenshot", { tabId }, 20_000);
      if (!res.ok) return { ok: false, text: res.error || "截图失败" };
      const d = (res.data || {}) as { dataUrl?: string; url?: string; title?: string };
      if (!d.dataUrl) return { ok: false, text: "未收到截图数据" };
      try {
        const saved = this.saveScreenshotDataUrl(d.dataUrl, "builtin-browser");
        return {
          ok: true,
          text: `截图已保存：${saved.filePath}\n大小：${saved.bytes} bytes\n页面：${d.title || ""} (${d.url || ""})\n提示：如需查看画面内容，请用 read_file 读取上述图片路径。`,
        };
      } catch (err) {
        return { ok: false, text: (err as Error).message || "保存截图失败" };
      }
    }

    if (action === "get_logs") {
      const res = await this.sendCommand("getLogs", { tabId, clear: Boolean(args.clear) }, 12_000);
      if (!res.ok) return { ok: false, text: res.error || "读取日志失败" };
      const d = (res.data || {}) as {
        url?: string;
        title?: string;
        console?: Array<{ level?: string; message?: string; ts?: number }>;
        network?: Array<{ method?: string; status?: number; url?: string; reason?: string }>;
      };
      const consoleLogs = Array.isArray(d.console) ? d.console : [];
      const networkLogs = Array.isArray(d.network) ? d.network : [];
      const lines = [`页面日志 | ${d.title || ""} (${d.url || ""})`];
      lines.push(`\n### Console error/warn (${consoleLogs.length})`);
      if (consoleLogs.length === 0) lines.push("- 无错误或警告");
      else {
        for (const c of consoleLogs.slice(-40)) {
          lines.push(`- [${c.level || "log"}] ${c.message || ""}`);
        }
      }
      lines.push(`\n### 失败网络请求 HTTP >= 400 (${networkLogs.length})`);
      if (networkLogs.length === 0) lines.push("- 无失败请求");
      else {
        for (const n of networkLogs.slice(-40)) {
          lines.push(`- \`${n.method || "GET"} ${n.status || 0}\` ${n.url || ""} ${n.reason || ""}`.trim());
        }
      }
      return { ok: true, text: lines.join("\n") };
    }

    if (action === "cookies_status") {
      const domainFilter = typeof args.domain === "string" ? args.domain.trim().toLowerCase().replace(/^\./, "") : "";
      const res = await this.sendCommand("listCookieDomains", { incognito: Boolean(args.incognito) }, 12_000);
      if (!res.ok) return { ok: false, text: res.error || "读取 Cookie 域名统计失败" };
      const items = (Array.isArray(res.data) ? res.data : []) as Array<{
        domain: string;
        cookieCount: number;
        hasSessionCookie?: boolean;
      }>;
      const filtered = domainFilter
        ? items.filter((d) => {
            const clean = d.domain.replace(/^\./, "").toLowerCase();
            return clean === domainFilter || clean.endsWith(`.${domainFilter}`);
          })
        : items;
      if (filtered.length === 0) {
        return {
          ok: true,
          text: domainFilter
            ? `域名 ${domainFilter} 当前无已保存 Cookie（可能未登录）。`
            : "内置浏览器当前暂无任何已保存 Cookie。",
        };
      }
      return {
        ok: true,
        text: [
          `Cookie 域名统计（仅数量，不暴露值）：共 ${filtered.length} 个域名`,
          ...filtered
            .slice(0, 50)
            .map((d) => `- \`${d.domain}\`: ${d.cookieCount} 条${d.hasSessionCookie ? " (含会话)" : ""}`),
        ].join("\n"),
      };
    }

    if (action === "close_tab") {
      const res = await this.sendCommand("closeTab", { tabId }, 10_000);
      if (!res.ok) return { ok: false, text: res.error || "关闭标签页失败" };
      const closedId = ((res.data || {}) as { tabId?: string }).tabId || tabId || "";
      return { ok: true, text: `已关闭标签页：\`${closedId}\`` };
    }

    if (action === "sleep_tab") {
      const level = args.level === "deep" ? "deep" : "light";
      const res = await this.sendCommand("sleepTab", { tabId, level }, 12_000);
      if (!res.ok) return { ok: false, text: res.error || "休眠标签页失败（当前活跃标签或新标签页不支持休眠）" };
      const data = (res.data || {}) as { tabId?: string; level?: string };
      return {
        ok: true,
        text: `已${data.level === "deep" ? "深度卸载" : "轻休眠"}标签页：\`${data.tabId || tabId || ""}\``,
      };
    }

    if (action === "wake_tab") {
      const res = await this.sendCommand("wakeTab", { tabId }, 15_000);
      if (!res.ok) return { ok: false, text: res.error || "唤醒标签页失败" };
      const data = (res.data || {}) as { tabId?: string };
      return { ok: true, text: `已唤醒标签页：\`${data.tabId || tabId || ""}\`` };
    }

    if (action === "back" || action === "forward" || action === "reload") {
      const res = await this.sendCommand("action", { tabId, action }, 10_000);
      if (!res.ok) return { ok: false, text: res.error || `执行 ${action} 失败` };
      if (action === "reload") {
        await sleep(800);
        await waitForDocReady(this, tabId, 6000);
      }
      const label = action === "back" ? "后退" : action === "forward" ? "前进" : "刷新";
      return { ok: true, text: `已在标签页 \`${tabId || "active"}\` 执行${label}。` };
    }

    if (action === "find_in_page") {
      const query = String(args.query || args.text || "").trim();
      if (!query) return { ok: false, text: "find_in_page 需要提供 query 参数。" };
      const forward = args.forward !== false;
      const res = await this.sendCommand("findInPage", { tabId, query, forward }, 10_000);
      if (!res.ok) return { ok: false, text: res.error || "页内查找失败" };
      const found = Boolean(((res.data || {}) as { found?: boolean }).found);
      return {
        ok: true,
        text: found ? `页内查找命中：\`${query}\`` : `当前页面未找到：\`${query}\``,
      };
    }

    return { ok: false, text: `不支持的 builtin browser action: ${action}` };
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForDocReady(hub: BuiltinBrowserHub, tabId: string | undefined, maxMs: number): Promise<void> {
  await waitForConditionScript(
    hub,
    tabId,
    "document.readyState === 'complete' || document.readyState === 'interactive'",
    maxMs,
  );
}

async function waitForConditionScript(
  hub: BuiltinBrowserHub,
  tabId: string | undefined,
  expr: string,
  maxMs: number,
): Promise<boolean> {
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    const res = await hub.sendCommand("execScript", { tabId, script: expr }, 5000);
    const val = (res.data as { result?: unknown } | undefined)?.result;
    if (val === true) return true;
    await sleep(450);
  }
  return false;
}

function buildExpandShowMoreScript(): string {
  return `(function(){
    var count = 0;
    var nodes = document.querySelectorAll('button[data-testid="tweet-text-show-more-link"], button, [role="button"]');
    for (var i = 0; i < nodes.length && count < 15; i++) {
      var el = nodes[i];
      var txt = (el.innerText || el.textContent || '').trim();
      if (el.getAttribute('data-testid') === 'tweet-text-show-more-link' || /^(show more|显示更多|展开全文)$/i.test(txt)) {
        try { el.click(); count++; } catch(_) {}
      }
    }
    return count;
  })()`;
}

function buildExtractXTweetsScript(maxItems: number): string {
  return `(function(){
    var url = location.href;
    var bodyText = (document.body && document.body.innerText) ? document.body.innerText : '';
    var loginRequired = /Log in to X|Sign in to X|登录 X|加入 X/i.test(bodyText) && !document.querySelector('article[data-testid="tweet"]');
    var articles = Array.from(document.querySelectorAll('article[data-testid="tweet"], article'));
    var seen = new Set();
    var tweets = [];
    for (var i = 0; i < articles.length && tweets.length < ${Math.max(1, Math.min(40, maxItems))}; i++) {
      var art = articles[i];
      var linkEl = art.querySelector('a[href*="/status/"]');
      var href = linkEl ? ('https://x.com' + linkEl.getAttribute('href').split('?')[0]).replace('https://x.comhttps://', 'https://') : '';
      var key = href || (art.innerText || '').slice(0, 120);
      if (seen.has(key)) continue;
      seen.add(key);
      var nameBlock = art.querySelector('[data-testid="User-Name"]');
      var nameParts = nameBlock ? (nameBlock.innerText || '').split('\\n').map(function(s){ return s.trim(); }).filter(Boolean) : [];
      var author = nameParts[0] || '';
      var handle = nameParts.find(function(s){ return s.startsWith('@'); }) || '';
      var timeEl = art.querySelector('time');
      var time = timeEl ? (timeEl.getAttribute('datetime') || timeEl.innerText || '') : '';
      var textEl = art.querySelector('[data-testid="tweetText"]');
      var text = textEl ? (textEl.innerText || '').trim() : '';
      var articleTitleEl = art.querySelector('[data-testid="card.wrapper"] [dir="auto"], [data-testid="article-title"]');
      var articleTitle = articleTitleEl ? (articleTitleEl.innerText || '').trim() : '';
      if (!text && !articleTitle) continue;
      var group = art.querySelector('[role="group"]');
      var metrics = group ? (group.getAttribute('aria-label') || '') : '';
      tweets.push({ author: author, handle: handle, time: time, url: href, text: text.slice(0, 2000), metrics: metrics, articleTitle: articleTitle });
    }
    return { url: url, loginRequired: loginRequired, count: tweets.length, tweets: tweets };
  })()`;
}

export function buildExtractMarkdownAndRefsScript(maxChars: number): string {
  return `(function(){
    var MAX = ${Math.max(1000, Math.min(40_000, Math.floor(maxChars)))};
    var refs = [];
    window.__tedcubRefs = {};
    var interactiveSel = 'a[href], button, input:not([type="hidden"]), textarea, select, [role="button"], [role="link"], [role="textbox"]';
    var els = document.querySelectorAll(interactiveSel);
    var refId = 1;
    for (var i = 0; i < els.length && refs.length < 40; i++) {
      var el = els[i];
      var rect = el.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) continue;
      if (rect.bottom < 0 || rect.top > window.innerHeight * 2.5) continue;
      var label = (el.getAttribute('aria-label') || el.innerText || el.getAttribute('placeholder') || el.getAttribute('title') || el.value || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
      var tag = el.tagName.toLowerCase();
      var href = tag === 'a' ? (el.getAttribute('href') || '').slice(0, 140) : '';
      if (!label && !href) continue;
      window.__tedcubRefs[refId] = el;
      refs.push({ ref: refId, tag: tag, role: el.getAttribute('role') || '', label: label || '(无文本)', href: href });
      refId++;
    }
    var clone = document.body ? document.body.cloneNode(true) : null;
    if (!clone) return { url: location.href, title: document.title, markdown: '', refs: refs, truncated: false };
    clone.querySelectorAll('script, style, noscript, svg, template, iframe, nav[aria-label="Footer"]').forEach(function(n){ n.remove(); });
    var lines = [];
    function walk(node) {
      if (node.nodeType === 3) {
        var t = (node.textContent || '').replace(/\\s+/g, ' ');
        if (t.trim()) lines.push(t);
        return;
      }
      if (node.nodeType !== 1) return;
      var tag = node.tagName.toLowerCase();
      if (/^h[1-6]$/.test(tag)) {
        lines.push('\\n' + '#'.repeat(parseInt(tag[1], 10)) + ' ');
        node.childNodes.forEach(walk);
        lines.push('\\n');
        return;
      }
      if (tag === 'pre') {
        lines.push('\\n\`\`\`\\n' + (node.textContent || '').trim() + '\\n\`\`\`\\n');
        return;
      }
      if (tag === 'li') {
        lines.push('\\n- ');
        node.childNodes.forEach(walk);
        return;
      }
      if (tag === 'a') {
        var h = node.getAttribute('href') || '';
        var tx = (node.textContent || '').replace(/\\s+/g, ' ').trim();
        if (tx && h && /^https?:|^\\//.test(h)) {
          lines.push('[' + tx + '](' + h + ')');
          return;
        }
      }
      var isBlock = /^(p|div|section|article|header|main|blockquote|tr|br|hr)$/.test(tag);
      if (isBlock) lines.push('\\n');
      node.childNodes.forEach(walk);
      if (isBlock) lines.push('\\n');
    }
    var main = clone.querySelector('main, article, [role="main"]') || clone;
    walk(main);
    var md = lines.join('').split('\\n').map(function(l){ return l.replace(/[ \\t]+/g, ' ').trim(); });
    var compact = [];
    for (var j = 0; j < md.length; j++) {
      if (!md[j]) {
        if (compact.length && compact[compact.length - 1] !== '') compact.push('');
      } else if (compact[compact.length - 1] !== md[j]) {
        compact.push(md[j]);
      }
    }
    var out = compact.join('\\n').trim();
    var truncated = out.length > MAX;
    if (truncated) out = out.slice(0, MAX);
    return { url: location.href, title: document.title || '', markdown: out, refs: refs, truncated: truncated };
  })()`;
}

function buildClickScript(opts: { ref?: number; selector?: string; x?: number; y?: number }): string {
  return `(function(){
    var el = null;
    if (${typeof opts.ref === "number" ? "true" : "false"}) {
      el = (window.__tedcubRefs && window.__tedcubRefs[${JSON.stringify(opts.ref ?? -1)}]) || null;
      if (!el) return { ok: false, message: '找不到 ref=${opts.ref} 对应元素，请先重新调用 extract_content 获取最新 ref。' };
    } else if (${opts.selector ? "true" : "false"}) {
      el = document.querySelector(${JSON.stringify(opts.selector || "")});
      if (!el) return { ok: false, message: '找不到选择器: ' + ${JSON.stringify(opts.selector || "")} };
    } else if (${typeof opts.x === "number" && typeof opts.y === "number" ? "true" : "false"}) {
      el = document.elementFromPoint(${Number(opts.x) || 0}, ${Number(opts.y) || 0});
      if (!el) return { ok: false, message: '坐标 (${opts.x}, ${opts.y}) 处无元素。' };
    } else {
      return { ok: false, message: 'click 需要提供 ref、selector 或 x+y。' };
    }
    try { el.scrollIntoView({ behavior: 'instant', block: 'center' }); } catch(_) {}
    try { el.click(); } catch(e) { return { ok: false, message: '点击异常: ' + (e.message || e) }; }
    var lbl = (el.innerText || el.getAttribute('aria-label') || el.tagName).replace(/\\s+/g, ' ').trim().slice(0, 60);
    return { ok: true, message: '已点击 <' + el.tagName.toLowerCase() + '> ' + lbl };
  })()`;
}

function buildTypeScript(opts: { ref?: number; selector?: string; text: string; submit?: boolean }): string {
  return `(function(){
    var el = null;
    if (${typeof opts.ref === "number" ? "true" : "false"}) {
      el = (window.__tedcubRefs && window.__tedcubRefs[${JSON.stringify(opts.ref ?? -1)}]) || null;
      if (!el) return { ok: false, message: '找不到 ref=${opts.ref} 对应输入框，请先重新调用 extract_content。' };
    } else if (${opts.selector ? "true" : "false"}) {
      el = document.querySelector(${JSON.stringify(opts.selector || "")});
      if (!el) return { ok: false, message: '找不到选择器: ' + ${JSON.stringify(opts.selector || "")} };
    } else {
      el = document.activeElement;
    }
    if (!el) return { ok: false, message: '无可用输入目标。' };
    try { el.focus(); } catch(_) {}
    var text = ${JSON.stringify(opts.text)};
    if ('value' in el) {
      var proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      var setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(el, text); else el.value = text;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (el.isContentEditable) {
      document.execCommand('selectAll', false, null);
      document.execCommand('insertText', false, text);
    } else {
      return { ok: false, message: '目标元素不支持文本输入: <' + el.tagName.toLowerCase() + '>' };
    }
    if (${opts.submit ? "true" : "false"}) {
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
      el.dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
      el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
      if (el.form && typeof el.form.requestSubmit === 'function') {
        try { el.form.requestSubmit(); } catch(_) {}
      }
    }
    return { ok: true, message: '已输入 ' + text.length + ' 字符' + (${opts.submit ? "true" : "false"} ? ' 并提交' : '') };
  })()`;
}
