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
  activeLockCount: number;
  pendingApprovalCount: number;
  handoffCount: number;
  pausedTabCount: number;
}

export type BuiltinBrowserActionTier = "read" | "interact" | "script";

export interface BuiltinBrowserAuditEntry {
  id: string;
  ts: string;
  action: string;
  tier: BuiltinBrowserActionTier;
  roomId?: string;
  roomName?: string;
  roomPreset?: string;
  tabId?: string;
  url?: string;
  ok: boolean;
  blocked?: boolean;
  summary: string;
}

export interface BuiltinBrowserToolContext {
  roomId?: string;
  roomName?: string;
  roomPreset?: string;
}

export type BuiltinBrowserHandoffReason =
  | "login"
  | "captcha"
  | "2fa"
  | "payment"
  | "draft"
  | "manual"
  | "custom";

export type BuiltinBrowserCoDrivingMode = "semi-auto" | "full-auto";

export interface HighRiskBoundaryDecision {
  kind: "allow" | "handoff" | "draft_type" | "draft_highlight";
  reason?: BuiltinBrowserHandoffReason;
  message?: string;
}

const MUTATING_HIGH_RISK_ACTIONS = new Set([
  "click",
  "type",
  "press_key",
  "upload_file",
  "select_option",
]);

const LOGIN_URL_RE = /(?:^|\/|\.)(?:login|signin|sign-in|log-in|oauth2?|authorize|sso|auth)(?:\/|\?|$|\.)|accounts\.google\.com|login\.microsoftonline\.com|github\.com\/login/i;
const CAPTCHA_URL_RE = /(?:captcha|recaptcha|hcaptcha|turnstile|arkoselabs|cdn-cgi\/challenge|verify-human)/i;
const TWO_FA_URL_RE = /(?:^|\/|_|-)(?:2fa|mfa|totp|otp|two-factor|second-factor|verify-device|security-check)(?:\/|\?|$|_|-)/i;
const PAYMENT_URL_RE = /(?:checkout|payment|billing|cashier|pay\.stripe\.com|checkout\.stripe\.com|paypal\.com\/checkout|alipay|wxpay)/i;
const HIGH_IMPACT_TARGET_RE =
  /(?:^|[\s"'[\]=._:-])(?:submit|publish|send|post|delete|remove|destroy|confirm|pay|purchase|checkout|place[-_\s]?order|transfer)(?:$|[\s"'[\]=._:-])|(?:发送|发布|提交|删除|注销|确认支付|立即支付|下单|转账|付款)/i;

/**
 * Pure semi-auto co-driving boundary detector:
 * 1. High-risk auth / captcha / 2FA / payment pages ALWAYS hand off to the human on mutating actions.
 * 2. In `semi-auto` mode (or `draftOnly`), form submissions & high-impact click targets downgrade to
 *    draft-state delivery + element highlight so the human pulls the final trigger.
 */
export function detectHighRiskBrowserBoundary(opts: {
  action: string;
  url?: string;
  selector?: string;
  targetLabel?: string;
  submit?: boolean;
  key?: string;
  coDrivingMode: BuiltinBrowserCoDrivingMode;
  draftOnly?: boolean;
}): HighRiskBoundaryDecision {
  const { action, url = "", selector = "", targetLabel = "", submit, key = "", coDrivingMode, draftOnly } = opts;

  if (MUTATING_HIGH_RISK_ACTIONS.has(action) && url) {
    if (CAPTCHA_URL_RE.test(url)) {
      return {
        kind: "handoff",
        reason: "captcha",
        message: "检测到人机验证/验证码页面，已自动交由人工处理，绝不模拟轨迹绕过。",
      };
    }
    if (TWO_FA_URL_RE.test(url)) {
      return {
        kind: "handoff",
        reason: "2fa",
        message: "检测到二次验证 (2FA/MFA) 边界，已自动交由人工完成验证。",
      };
    }
    if (PAYMENT_URL_RE.test(url)) {
      return {
        kind: "handoff",
        reason: "payment",
        message: "检测到支付/结算高风控页面，已自动交由人工确认与操作。",
      };
    }
    if (LOGIN_URL_RE.test(url)) {
      return {
        kind: "handoff",
        reason: "login",
        message: "检测到账号登录/OAuth 授权页面，已自动交由人工在真实浏览器中完成登录。",
      };
    }
  }

  const semiAuto = coDrivingMode === "semi-auto" || Boolean(draftOnly);
  if (!semiAuto) return { kind: "allow" };

  if (action === "type" && submit) {
    return {
      kind: "draft_type",
      reason: "draft",
      message: "AI 已将内容作为草稿填入输入框并高亮，未自动提交，请核对后由你手动提交。",
    };
  }

  if (action === "click") {
    const probe = `${selector} ${targetLabel}`.trim();
    if (probe && HIGH_IMPACT_TARGET_RE.test(probe)) {
      return {
        kind: "draft_highlight",
        reason: "draft",
        message: `检测到高影响交互目标（${probe.slice(0, 48)}），半自动共驾已高亮目标元素，请人工确认后点击。`,
      };
    }
  }

  if (action === "press_key" && /^(?:Enter|Return)$/i.test(key.trim()) && draftOnly) {
    return {
      kind: "handoff",
      reason: "draft",
      message: "半自动草稿模式下已拦截自动回车提交，请人工核对后按 Enter 或点击提交。",
    };
  }

  return { kind: "allow" };
}

export interface BuiltinBrowserTabLock {
  tabId: string;
  roomId: string;
  roomName?: string;
  action: string;
  tier: BuiltinBrowserActionTier;
  summary: string;
  acquiredAt: number;
  expiresAt: number;
}

export interface BuiltinBrowserHandoff {
  tabId: string;
  roomId?: string;
  roomName?: string;
  reason: BuiltinBrowserHandoffReason;
  message: string;
  createdAt: number;
  waiting: boolean;
}

export interface BuiltinBrowserApprovalRequest {
  id: string;
  tabId?: string;
  roomId?: string;
  roomName?: string;
  action: string;
  tier: BuiltinBrowserActionTier;
  url?: string;
  summary: string;
  createdAt: number;
  expiresAt: number;
}

export interface BuiltinBrowserControlSnapshot {
  activeLocks: BuiltinBrowserTabLock[];
  pausedTabIds: string[];
  handoffs: BuiltinBrowserHandoff[];
  approvals: BuiltinBrowserApprovalRequest[];
  tabOwners: Record<string, { roomId: string; roomName?: string }>;
  coDrivingMode: BuiltinBrowserCoDrivingMode;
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
    | "captureFullScreenshot"
    | "getA11yTree"
    | "setFileInputFiles"
    | "cdpCall"
    | "networkCapture"
    | "printToPdf"
    | "getCapabilities"
    | "getLogs"
    | "listCookieDomains"
  | "importCookies";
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
const TAB_LOCK_TTL_MS = 30_000;
const DEFAULT_APPROVAL_TIMEOUT_MS = 90_000;
const DEFAULT_HANDOFF_TIMEOUT_MS = 120_000;

const READ_ACTIONS = new Set([
  "status",
  "tabs",
  "extract_content",
  "screenshot",
  "full_screenshot",
  "a11y_snapshot",
  "network_har",
  "get_logs",
  "cookies_status",
  "find_in_page",
  "request_handoff",
  "get_capabilities",
  "list_profiles",
]);

const TAB_SCOPED_ACTIONS = new Set([
  "navigate",
  "extract_content",
  "eval_js",
  "click",
  "type",
  "hover",
  "select_option",
  "press_key",
  "upload_file",
  "scroll",
  "wait",
  "screenshot",
  "full_screenshot",
  "a11y_snapshot",
  "pdf_export",
  "network_har",
  "cdp_call",
  "get_logs",
  "find_in_page",
  "back",
  "forward",
  "reload",
  "close_tab",
  "sleep_tab",
  "wake_tab",
  "prepare_draft",
]);

const ACTION_LABELS_ZH: Record<string, string> = {
  open: "打开网页",
  navigate: "跳转网页",
  search_x: "搜索 X 推文",
  extract_content: "读取页面内容",
  eval_js: "执行页面脚本",
  click: "点击页面元素",
  type: "输入文本",
  hover: "悬停元素",
  select_option: "选择下拉项",
  press_key: "按下按键",
  upload_file: "上传文件",
  scroll: "滚动页面",
  wait: "等待页面变化",
  screenshot: "截取画面",
  get_logs: "读取控制台日志",
  cookies_status: "查看 Cookie 域名",
  find_in_page: "页内查找",
  back: "后退",
  forward: "前进",
  reload: "刷新页面",
  close_tab: "关闭标签页",
  sleep_tab: "休眠标签页",
  wake_tab: "唤醒标签页",
  request_handoff: "请求人工接管",
  prepare_draft: "准备草稿并交由人工确认",
};

function describeToolAction(action: string, args: Record<string, unknown>): string {
  const base = ACTION_LABELS_ZH[action] || action;
  if (action === "open" || action === "navigate") {
    const raw = typeof args.url === "string" ? args.url.trim() : "";
    return raw ? `${base}：${raw.slice(0, 64)}` : base;
  }
  if (action === "search_x") {
    const q = typeof args.query === "string" ? args.query.trim() : "";
    return q ? `${base}：${q.slice(0, 48)}` : base;
  }
  if (action === "click" || action === "hover" || action === "select_option") {
    if (typeof args.ref === "number") return `${base} [ref=${args.ref}]`;
    if (typeof args.selector === "string" && args.selector.trim()) {
      return `${base} (${args.selector.trim().slice(0, 32)})`;
    }
    return base;
  }
  if (action === "press_key") {
    const key = typeof args.key === "string" ? args.key.trim() : "";
    return key ? `${base} ${key.slice(0, 24)}` : base;
  }
  if (action === "upload_file") {
    const list = Array.isArray(args.filePaths)
      ? args.filePaths.filter((p): p is string => typeof p === "string" && p.trim().length > 0)
      : typeof args.filePath === "string" && args.filePath.trim()
        ? [args.filePath.trim()]
        : [];
    if (list.length === 1) return `${base}：${path.basename(list[0]).slice(0, 36)}`;
    if (list.length > 1) return `${base}（${list.length} 个文件）`;
    return base;
  }
  if (action === "type") {
    const submitTag = args.submit ? "并提交" : "";
    if (typeof args.text === "string" && args.text.trim()) {
      return `${base}${submitTag}（${args.text.trim().length} 字）`;
    }
    return `${base}${submitTag}`;
  }
  if (action === "eval_js") {
    const script = typeof args.script === "string" ? args.script.replace(/\s+/g, " ").trim() : "";
    return script ? `${base}：${script.slice(0, 64)}` : base;
  }
  return base;
}

function isApprovalRequiredAction(action: string, args: Record<string, unknown>, roomPreset?: string): boolean {
  if (roomPreset !== "workspace") return false;
  if (action === "eval_js") return true;
  if (action === "upload_file") return true;
  if (action === "type" && Boolean(args.submit)) return true;
  if (args.requireApproval === true) return true;
  return false;
}

interface PendingApproval {
  request: BuiltinBrowserApprovalRequest;
  resolve: (decision: "allow" | "deny") => void;
  timer: ReturnType<typeof setTimeout>;
}

function normalizeHandoffReason(raw: unknown): BuiltinBrowserHandoffReason {
  if (
    raw === "login" ||
    raw === "captcha" ||
    raw === "2fa" ||
    raw === "payment" ||
    raw === "draft" ||
    raw === "manual"
  ) {
    return raw;
  }
  return "custom";
}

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
  private readonly auditFilePath: string;
  private queue: BuiltinBrowserBridgeCommand[] = [];
  private pending = new Map<string, PendingCommand>();
  private waiters: PollWaiter[] = [];
  private streamSubscribers = new Set<(cmd: BuiltinBrowserBridgeCommand) => void>();
  private tabProfiles = new Map<string, string>();
  private externalClients = new Map<string, { clientName: string; lastAction: string; tabId?: string; profileId?: string; ts: number }>();
  private lastPollAt = 0;
  private nativeEngine = false;
  private clientDomRuntimeVersion = 0;
  private activeTabId: string | null = null;
  private tabCount = 0;
  private blockedDomains: string[] = [];
  private auditLog: BuiltinBrowserAuditEntry[] = [];
  private tabUrls = new Map<string, string>();
  private tabOwners = new Map<string, { roomId: string; roomName?: string }>();
  private roomActiveTabs = new Map<string, string>();
  private tabLocks = new Map<string, BuiltinBrowserTabLock>();
  private pausedTabs = new Set<string>();
  private handoffs = new Map<string, BuiltinBrowserHandoff>();
  private handoffWaiters = new Map<string, Array<(decision: "resume" | "cancel") => void>>();
  private pendingApprovals = new Map<string, PendingApproval>();
  private approvalTimeoutMs = DEFAULT_APPROVAL_TIMEOUT_MS;
  private coDrivingMode: BuiltinBrowserCoDrivingMode = "semi-auto";
  private auditDirty = false;
  private auditDirEnsured = false;
  private auditFlushTimer: ReturnType<typeof setTimeout> | null = null;
  private auditFlushing = false;

  constructor(opts: { dataDir: string; approvalTimeoutMs?: number; coDrivingMode?: BuiltinBrowserCoDrivingMode }) {
    this.capturesDir = path.join(opts.dataDir, "captures");
    this.auditFilePath = path.join(opts.dataDir, "builtin-browser-audit.json");
    if (typeof opts.approvalTimeoutMs === "number" && opts.approvalTimeoutMs > 0) {
      this.approvalTimeoutMs = opts.approvalTimeoutMs;
    }
    if (opts.coDrivingMode === "full-auto" || opts.coDrivingMode === "semi-auto") {
      this.coDrivingMode = opts.coDrivingMode;
    }
    this.loadAuditFromDisk();
  }

  getCoDrivingMode(): BuiltinBrowserCoDrivingMode {
    return this.coDrivingMode;
  }

  setCoDrivingMode(mode: BuiltinBrowserCoDrivingMode): void {
    const next: BuiltinBrowserCoDrivingMode = mode === "full-auto" ? "full-auto" : "semi-auto";
    if (this.coDrivingMode !== next) {
      this.coDrivingMode = next;
      this.notifyStateChanged();
    }
  }

  private loadAuditFromDisk(): void {
    try {
      if (!fs.existsSync(this.auditFilePath)) return;
      const raw = fs.readFileSync(this.auditFilePath, "utf8");
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return;
      this.auditLog = parsed
        .filter(
          (item): item is BuiltinBrowserAuditEntry =>
            Boolean(item && typeof item === "object" && typeof (item as BuiltinBrowserAuditEntry).action === "string"),
        )
        .slice(0, MAX_AUDIT_ENTRIES);
    } catch {
      // Ignore corrupt or unreadable audit cache
      this.auditLog = [];
    }
  }

  private ensureAuditDir(): void {
    if (this.auditDirEnsured) return;
    fs.mkdirSync(path.dirname(this.auditFilePath), { recursive: true });
    this.auditDirEnsured = true;
  }

  private scheduleAuditFlush(): void {
    this.auditDirty = true;
    if (this.auditFlushTimer || this.auditFlushing) return;
    this.auditFlushTimer = setTimeout(() => {
      this.auditFlushTimer = null;
      void this.flushAuditAsync();
    }, 100);
    if (typeof this.auditFlushTimer.unref === "function") {
      this.auditFlushTimer.unref();
    }
  }

  private async flushAuditAsync(): Promise<void> {
    if (this.auditFlushing || !this.auditDirty) return;
    this.auditFlushing = true;
    this.auditDirty = false;
    const payload = JSON.stringify(this.auditLog);
    const tmpPath = `${this.auditFilePath}.tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`;
    try {
      this.ensureAuditDir();
      await fs.promises.writeFile(tmpPath, payload, "utf8");
      await fs.promises.rename(tmpPath, this.auditFilePath);
    } catch {
      try {
        await fs.promises.unlink(tmpPath);
      } catch {
        // ignore cleanup error
      }
    } finally {
      this.auditFlushing = false;
      if (this.auditDirty) {
        this.scheduleAuditFlush();
      }
    }
  }

  flushAuditToDisk(): void {
    if (this.auditFlushTimer) {
      clearTimeout(this.auditFlushTimer);
      this.auditFlushTimer = null;
    }
    this.auditDirty = false;
    this.saveAuditToDiskSync();
  }

  private saveAuditToDiskSync(): void {
    try {
      this.ensureAuditDir();
      const tmpPath = `${this.auditFilePath}.tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`;
      fs.writeFileSync(tmpPath, JSON.stringify(this.auditLog), "utf8");
      fs.renameSync(tmpPath, this.auditFilePath);
    } catch {
      // Non-fatal: keep in-memory audit log working even if disk is read-only
    }
  }

  private notifyStateChanged(): void {
    while (this.waiters.length > 0) {
      const w = this.waiters.shift();
      if (!w) break;
      clearTimeout(w.timer);
      w.resolve(null);
    }
  }

  private pruneExpiredLocks(): void {
    const now = Date.now();
    for (const [id, lock] of this.tabLocks.entries()) {
      if (lock.expiresAt <= now) this.tabLocks.delete(id);
    }
  }

  private syncTabUrl(tabId: string | undefined, url: string | undefined): void {
    if (!tabId || !url) return;
    if (/^https?:\/\//i.test(url)) {
      this.tabUrls.set(tabId, url);
    }
  }

  private pruneClosedTab(tabId: string): void {
    this.tabUrls.delete(tabId);
    this.tabLocks.delete(tabId);
    this.pausedTabs.delete(tabId);
    this.handoffs.delete(tabId);
    const waiters = this.handoffWaiters.get(tabId);
    if (waiters) {
      this.handoffWaiters.delete(tabId);
      for (const resolve of waiters) resolve("cancel");
    }
    const owner = this.tabOwners.get(tabId);
    if (owner) {
      this.tabOwners.delete(tabId);
      if (this.roomActiveTabs.get(owner.roomId) === tabId) {
        this.roomActiveTabs.delete(owner.roomId);
      }
    }
    for (const [roomId, mappedTabId] of this.roomActiveTabs.entries()) {
      if (mappedTabId === tabId) this.roomActiveTabs.delete(roomId);
    }
  }

  private bindTabOwner(tabId: string | undefined, ctx: BuiltinBrowserToolContext): void {
    if (!tabId || !ctx.roomId) return;
    this.tabOwners.set(tabId, { roomId: ctx.roomId, roomName: ctx.roomName });
    this.roomActiveTabs.set(ctx.roomId, tabId);
  }

  private acquireTabLock(
    tabId: string,
    ctx: BuiltinBrowserToolContext,
    action: string,
    tier: BuiltinBrowserActionTier,
    summary: string,
  ): { ok: true; tokenRoomId: string } | { ok: false; holder: BuiltinBrowserTabLock } {
    this.pruneExpiredLocks();
    const roomId = ctx.roomId || "__anonymous__";
    const existing = this.tabLocks.get(tabId);
    if (existing && existing.roomId !== roomId) {
      return { ok: false, holder: existing };
    }
    const now = Date.now();
    this.tabLocks.set(tabId, {
      tabId,
      roomId,
      roomName: ctx.roomName,
      action,
      tier,
      summary,
      acquiredAt: now,
      expiresAt: now + TAB_LOCK_TTL_MS,
    });
    this.notifyStateChanged();
    return { ok: true, tokenRoomId: roomId };
  }

  private releaseTabLock(tabId: string, tokenRoomId: string): void {
    const existing = this.tabLocks.get(tabId);
    if (!existing || existing.roomId !== tokenRoomId) return;
    this.tabLocks.delete(tabId);
    this.notifyStateChanged();
  }

  getControlSnapshot(): BuiltinBrowserControlSnapshot {
    this.pruneExpiredLocks();
    const now = Date.now();
    const owners: Record<string, { roomId: string; roomName?: string }> = {};
    for (const [tabId, meta] of this.tabOwners.entries()) {
      owners[tabId] = { ...meta };
    }
    const approvals: BuiltinBrowserApprovalRequest[] = [];
    for (const p of this.pendingApprovals.values()) {
      if (p.request.expiresAt > now) approvals.push({ ...p.request });
    }
    return {
      activeLocks: Array.from(this.tabLocks.values()).map((l) => ({ ...l })),
      pausedTabIds: Array.from(this.pausedTabs.values()),
      handoffs: Array.from(this.handoffs.values()).map((h) => ({ ...h })),
      approvals,
      tabOwners: owners,
      coDrivingMode: this.coDrivingMode,
    };
  }

  pauseTab(tabId: string): boolean {
    if (!tabId) return false;
    this.pausedTabs.add(tabId);
    this.handoffs.delete(tabId);
    const waiters = this.handoffWaiters.get(tabId);
    if (waiters) {
      this.handoffWaiters.delete(tabId);
      for (const resolve of waiters) resolve("cancel");
    }
    this.notifyStateChanged();
    return true;
  }

  resumeTab(tabId: string): boolean {
    if (!tabId) return false;
    const hadPause = this.pausedTabs.delete(tabId);
    const hadHandoff = this.handoffs.delete(tabId);
    const waiters = this.handoffWaiters.get(tabId);
    if (waiters) {
      this.handoffWaiters.delete(tabId);
      for (const resolve of waiters) resolve("resume");
    }
    if (hadPause || hadHandoff || waiters) {
      this.notifyStateChanged();
    }
    return true;
  }

  cancelHandoff(tabId: string): boolean {
    if (!tabId) return false;
    this.handoffs.delete(tabId);
    this.pausedTabs.add(tabId);
    const waiters = this.handoffWaiters.get(tabId);
    if (waiters) {
      this.handoffWaiters.delete(tabId);
      for (const resolve of waiters) resolve("cancel");
    }
    this.notifyStateChanged();
    return true;
  }

  releaseTabOwner(tabId: string): boolean {
    if (!tabId) return false;
    const owner = this.tabOwners.get(tabId);
    this.tabOwners.delete(tabId);
    if (owner && this.roomActiveTabs.get(owner.roomId) === tabId) {
      this.roomActiveTabs.delete(owner.roomId);
    }
    this.notifyStateChanged();
    return true;
  }

  setHandoff(opts: {
    tabId: string;
    roomId?: string;
    roomName?: string;
    reason?: BuiltinBrowserHandoffReason;
    message: string;
    waiting?: boolean;
  }): BuiltinBrowserHandoff {
    const entry: BuiltinBrowserHandoff = {
      tabId: opts.tabId,
      roomId: opts.roomId,
      roomName: opts.roomName,
      reason: opts.reason || "custom",
      message: opts.message,
      createdAt: Date.now(),
      waiting: Boolean(opts.waiting),
    };
    this.handoffs.set(opts.tabId, entry);
    this.pausedTabs.add(opts.tabId);
    this.notifyStateChanged();
    return entry;
  }

  private waitForHandoff(tabId: string, timeoutMs: number): Promise<"resume" | "cancel" | "timeout"> {
    const clamped = Math.max(500, Math.min(300_000, Math.floor(timeoutMs) || DEFAULT_HANDOFF_TIMEOUT_MS));
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        const list = this.handoffWaiters.get(tabId);
        if (list) {
          const idx = list.indexOf(onDecision);
          if (idx >= 0) list.splice(idx, 1);
          if (list.length === 0) this.handoffWaiters.delete(tabId);
        }
        const cur = this.handoffs.get(tabId);
        if (cur) cur.waiting = false;
        this.notifyStateChanged();
        resolve("timeout");
      }, clamped);
      const onDecision = (decision: "resume" | "cancel") => {
        clearTimeout(timer);
        resolve(decision);
      };
      const existing = this.handoffWaiters.get(tabId) || [];
      existing.push(onDecision);
      this.handoffWaiters.set(tabId, existing);
    });
  }

  requestApproval(opts: {
    tabId?: string;
    roomId?: string;
    roomName?: string;
    action: string;
    tier: BuiltinBrowserActionTier;
    url?: string;
    summary: string;
    timeoutMs?: number;
  }): { request: BuiltinBrowserApprovalRequest; decision: Promise<"allow" | "deny"> } {
    const id = `bbap_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const timeout = Math.max(1000, Math.min(300_000, opts.timeoutMs ?? this.approvalTimeoutMs));
    const now = Date.now();
    const request: BuiltinBrowserApprovalRequest = {
      id,
      tabId: opts.tabId,
      roomId: opts.roomId,
      roomName: opts.roomName,
      action: opts.action,
      tier: opts.tier,
      url: opts.url,
      summary: opts.summary,
      createdAt: now,
      expiresAt: now + timeout,
    };
    const decision = new Promise<"allow" | "deny">((resolve) => {
      const timer = setTimeout(() => {
        this.pendingApprovals.delete(id);
        this.notifyStateChanged();
        resolve("deny");
      }, timeout);
      this.pendingApprovals.set(id, { request, resolve, timer });
      this.notifyStateChanged();
    });
    return { request, decision };
  }

  resolveApproval(id: string, decision: "allow" | "deny"): boolean {
    const entry = this.pendingApprovals.get(id);
    if (!entry) return false;
    clearTimeout(entry.timer);
    this.pendingApprovals.delete(id);
    this.notifyStateChanged();
    entry.resolve(decision);
    return true;
  }

  recordClientHeartbeat(meta: {
    nativeEngine?: boolean;
    domRuntimeVersion?: number;
    activeTabId?: string | null;
    activeTabUrl?: string | null;
    tabCount?: number;
  }): void {
    this.lastPollAt = Date.now();
    if (typeof meta.nativeEngine === "boolean") this.nativeEngine = meta.nativeEngine;
    if (typeof meta.domRuntimeVersion === "number" && Number.isFinite(meta.domRuntimeVersion)) {
      this.clientDomRuntimeVersion = Math.max(0, Math.floor(meta.domRuntimeVersion));
    }
    if (meta.activeTabId !== undefined) this.activeTabId = meta.activeTabId || null;
    if (meta.activeTabId && meta.activeTabUrl) {
      this.syncTabUrl(meta.activeTabId, meta.activeTabUrl);
    }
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
    this.pruneExpiredLocks();
    return {
      connected: this.isConnected(),
      nativeEngine: this.nativeEngine,
      activeTabId: this.activeTabId,
      tabCount: this.tabCount,
      lastHeartbeatAt: this.lastPollAt > 0 ? new Date(this.lastPollAt).toISOString() : null,
      blockedDomainCount: this.blockedDomains.length,
      auditCount: this.auditLog.length,
      activeLockCount: this.tabLocks.size,
      pendingApprovalCount: this.pendingApprovals.size,
      handoffCount: this.handoffs.size,
      pausedTabCount: this.pausedTabs.size,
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
    this.flushAuditToDisk();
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
    this.scheduleAuditFlush();
  }

  subscribeCommands(listener: (cmd: BuiltinBrowserBridgeCommand) => void): () => void {
    this.lastPollAt = Date.now();
    this.streamSubscribers.add(listener);
    // Flush any queued commands immediately to the new real-time subscriber.
    while (this.queue.length > 0) {
      const next = this.queue.shift();
      if (next) {
        try {
          listener(next);
        } catch {
          // ignore subscriber errors
        }
      }
    }
    return () => {
      this.streamSubscribers.delete(listener);
    };
  }

  recordExternalClientActivity(input: {
    clientName: string;
    action: string;
    tabId?: string;
    profileId?: string;
  }): void {
    const key = (input.clientName || "external-mcp").trim().slice(0, 64) || "external-mcp";
    this.externalClients.set(key, {
      clientName: key,
      lastAction: input.action,
      tabId: input.tabId,
      profileId: input.profileId,
      ts: Date.now(),
    });
    // Prune stale clients older than 5 minutes.
    const cutoff = Date.now() - 5 * 60_000;
    for (const [k, v] of this.externalClients.entries()) {
      if (v.ts < cutoff) this.externalClients.delete(k);
    }
    this.notifyStateChanged();
  }

  getActiveExternalClients(): Array<{ clientName: string; lastAction: string; tabId?: string; profileId?: string; ts: number }> {
    const cutoff = Date.now() - 60_000;
    const active: Array<{ clientName: string; lastAction: string; tabId?: string; profileId?: string; ts: number }> = [];
    for (const v of this.externalClients.values()) {
      if (v.ts >= cutoff) active.push({ ...v });
    }
    return active.sort((a, b) => b.ts - a.ts);
  }

  bindTabProfile(tabId: string | undefined, profileId: string | undefined): void {
    if (!tabId) return;
    if (profileId && profileId.trim()) {
      this.tabProfiles.set(tabId, profileId.trim());
    }
  }

  getTabProfile(tabId: string | undefined): string | undefined {
    if (!tabId) return undefined;
    return this.tabProfiles.get(tabId);
  }

  findTabByProfile(profileId: string): string | undefined {
    const target = profileId.trim();
    if (!target) return undefined;
    for (const [tabId, pid] of this.tabProfiles.entries()) {
      if (pid === target) return tabId;
    }
    return undefined;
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
      if (this.streamSubscribers.size > 0) {
        let dispatched = false;
        for (const sub of this.streamSubscribers) {
          try {
            sub(command);
            dispatched = true;
            break;
          } catch {
            // try next subscriber
          }
        }
        if (dispatched) return;
      }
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
    if (this.auditFlushTimer) {
      clearTimeout(this.auditFlushTimer);
      this.auditFlushTimer = null;
    }
    if (this.auditDirty) {
      this.auditDirty = false;
      this.saveAuditToDiskSync();
    }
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
    for (const [, ap] of this.pendingApprovals) {
      clearTimeout(ap.timer);
      ap.resolve("deny");
    }
    this.pendingApprovals.clear();
    for (const [, waiters] of this.handoffWaiters) {
      for (const resolve of waiters) resolve("cancel");
    }
    this.handoffWaiters.clear();
    this.queue = [];
  }

  private async resolveTabUrlForPolicy(tabId: string | undefined): Promise<string | undefined> {
    if (tabId && this.tabUrls.has(tabId)) {
      return this.tabUrls.get(tabId);
    }
    if (!this.isConnected()) return undefined;
    const tabsRes = await this.sendCommand("listTabs", {}, 5000);
    if (!tabsRes.ok || !Array.isArray(tabsRes.data)) return undefined;
    const tabs = tabsRes.data as BuiltinBrowserBridgeTab[];
    const aliveIds = new Set<string>();
    let matchedUrl: string | undefined;
    for (const t of tabs) {
      aliveIds.add(t.tabId);
      if (t.url) this.syncTabUrl(t.tabId, t.url);
      if (tabId && t.tabId === tabId) matchedUrl = t.url;
      if (!tabId && t.isActive) matchedUrl = t.url;
    }
    for (const existingId of Array.from(this.tabOwners.keys())) {
      if (!aliveIds.has(existingId)) this.pruneClosedTab(existingId);
    }
    return matchedUrl;
  }

  private resolveTargetTabId(
    action: string,
    explicitTabId: string | undefined,
    ctx: BuiltinBrowserToolContext,
  ): string | undefined {
    if (explicitTabId) return explicitTabId;
    if (action === "open" || action === "search_x") return undefined;
    if (ctx.roomId) {
      const owned = this.roomActiveTabs.get(ctx.roomId);
      if (owned) return owned;
    }
    return this.activeTabId || undefined;
  }

  /** High-level Agent tool dispatcher for `tedcub_builtin_browser` with permission gating, tab locking, handoff, and persistent audit logging. */
  async executeTool(
    args: Record<string, unknown>,
    ctx: BuiltinBrowserToolContext = {},
  ): Promise<{ ok: boolean; text: string }> {
    const action = String(args.action || "status").trim();
    const tier = classifyBuiltinBrowserActionTier(action);
    const explicitTabId = typeof args.tabId === "string" && args.tabId.trim() ? args.tabId.trim() : undefined;
    const resolvedTabId = this.resolveTargetTabId(action, explicitTabId, ctx);
    const rawUrl = typeof args.url === "string" ? args.url.trim() : undefined;
    const roomPreset = typeof ctx.roomPreset === "string" ? ctx.roomPreset.toLowerCase() : undefined;
    const summaryLabel = describeToolAction(action, args);

    // 1) Permission gate: in readonly rooms only allow read-tier actions.
    if (roomPreset === "readonly" && tier !== "read") {
      const msg = `当前房间为「只读观察」模式，已拦截 ${tier === "script" ? "脚本执行" : "交互写入"} 动作（action="${action}"）。如需操作网页，请将房间权限切为「审批执行」或「全自动」。`;
      this.pushAudit({
        action,
        tier,
        roomId: ctx.roomId,
        roomName: ctx.roomName,
        roomPreset,
        tabId: resolvedTabId,
        url: rawUrl,
        ok: false,
        blocked: true,
        summary: `只读模式拦截 (${action})`,
      });
      return { ok: false, text: msg };
    }

    // 2) Manual pause / user takeover gate (blocks interact & script actions on paused tabs).
    if (resolvedTabId && this.pausedTabs.has(resolvedTabId) && tier !== "read" && action !== "wake_tab") {
      const msg = `标签页 \`${resolvedTabId}\` 当前处于「用户接管 / 暂停」状态，已拦截 ${action}。请提示用户在浏览器顶部条点击「交还给 AI」后再继续操作。`;
      this.pushAudit({
        action,
        tier,
        roomId: ctx.roomId,
        roomName: ctx.roomName,
        roomPreset,
        tabId: resolvedTabId,
        url: rawUrl || this.tabUrls.get(resolvedTabId),
        ok: false,
        blocked: true,
        summary: `用户接管中拦截 (${action})`,
      });
      return { ok: false, text: msg };
    }

    // 2b) Prevent silent cross-room takeover of another room's owned tab on mutating actions.
    if (!explicitTabId && resolvedTabId && ctx.roomId && tier !== "read") {
      const owner = this.tabOwners.get(resolvedTabId);
      if (owner && owner.roomId !== ctx.roomId) {
        const who = owner.roomName || owner.roomId;
        const msg = `标签页 \`${resolvedTabId}\` 当前归属「${who}」，为避免多搭档互踩已拦截隐式 ${action}。请使用 action="open" 新建本房间独立标签页，或显式传入 tabId="${resolvedTabId}"。`;
        this.pushAudit({
          action,
          tier,
          roomId: ctx.roomId,
          roomName: ctx.roomName,
          roomPreset,
          tabId: resolvedTabId,
          url: rawUrl || this.tabUrls.get(resolvedTabId),
          ok: false,
          blocked: true,
          summary: `跨房间归属保护拦截 (${who})`,
        });
        return { ok: false, text: msg };
      }
    }

    // 3) Explicit URL blacklist gate (open / navigate / search_x).
    const urlToCheck = rawUrl || (action === "search_x" ? "https://x.com/search" : undefined);
    if (urlToCheck && (action === "open" || action === "navigate" || action === "search_x")) {
      const hit = matchesBlockedDomain(urlToCheck, this.blockedDomains);
      if (hit) {
        const msg = `目标域名命中「AI 禁止访问域名」黑名单（${hit}），已拦截 ${action}。如需调整，请前往「设置 → 内置浏览器」。`;
        this.pushAudit({
          action,
          tier,
          roomId: ctx.roomId,
          roomName: ctx.roomName,
          roomPreset,
          tabId: resolvedTabId,
          url: urlToCheck,
          ok: false,
          blocked: true,
          summary: `域名黑名单拦截: ${hit}`,
        });
        return { ok: false, text: msg };
      }
    }

    // 4) Current tab URL blacklist gate for ALL tab-scoped actions (closes redirect/click bypass).
    let effectiveUrl = rawUrl || (resolvedTabId ? this.tabUrls.get(resolvedTabId) : undefined);
    if (
      this.blockedDomains.length > 0 &&
      TAB_SCOPED_ACTIONS.has(action) &&
      action !== "close_tab" &&
      action !== "sleep_tab"
    ) {
      const currentTabUrl = await this.resolveTabUrlForPolicy(resolvedTabId);
      if (currentTabUrl) effectiveUrl = currentTabUrl;
      const hit = currentTabUrl ? matchesBlockedDomain(currentTabUrl, this.blockedDomains) : null;
      if (hit) {
        const msg = `当前标签页域名命中「AI 禁止访问域名」黑名单（${hit}），已拦截 ${action}。如需调整，请前往「设置 → 内置浏览器」。`;
        this.pushAudit({
          action,
          tier,
          roomId: ctx.roomId,
          roomName: ctx.roomName,
          roomPreset,
          tabId: resolvedTabId,
          url: currentTabUrl,
          ok: false,
          blocked: true,
          summary: `当前页黑名单拦截 (${action}): ${hit}`,
        });
        return { ok: false, text: msg };
      }
    }

    // 5) Explicit handoff action (login / captcha / 2FA pause & resume loop).
    if (action === "request_handoff") {
      const targetId = resolvedTabId || this.activeTabId || "active";
      const reason = normalizeHandoffReason(args.reason);
      const message =
        typeof args.message === "string" && args.message.trim()
          ? args.message.trim().slice(0, 240)
          : reason === "login"
            ? "当前页面需要登录，请在浏览器中完成登录后点击「已完成，继续交给 AI」。"
            : reason === "captcha"
              ? "当前页面出现验证码，请在浏览器中手动验证后点击「已完成，继续交给 AI」。"
              : reason === "2fa"
                ? "当前页面需要二次验证 (2FA)，请在浏览器中完成后点击「已完成，继续交给 AI」。"
                : "需要人工操作，完成后请点击「已完成，继续交给 AI」。";
      const shouldWait = Boolean(args.wait);
      const timeoutMs = Number(args.timeoutMs) || DEFAULT_HANDOFF_TIMEOUT_MS;
      this.setHandoff({
        tabId: targetId,
        roomId: ctx.roomId,
        roomName: ctx.roomName,
        reason,
        message,
        waiting: shouldWait,
      });
      if (!shouldWait) {
        this.pushAudit({
          action,
          tier,
          roomId: ctx.roomId,
          roomName: ctx.roomName,
          roomPreset,
          tabId: targetId,
          url: effectiveUrl,
          ok: true,
          summary: `已挂起等待人工处理 (${reason})`,
        });
        return {
          ok: true,
          text: `已将标签页 \`${targetId}\` 挂起并提醒用户接管（${reason}）：${message}\n待用户点击「已完成，继续交给 AI」后可继续操作。`,
        };
      }
      const outcome = await this.waitForHandoff(targetId, timeoutMs);
      const ok = outcome === "resume";
      const text =
        outcome === "resume"
          ? `用户已完成人工操作并交回标签页 \`${targetId}\` 控制权，可继续执行后续步骤。`
          : outcome === "cancel"
            ? `用户已选择自行接管标签页 \`${targetId}\`，请暂停自动操作等待用户新指令。`
            : `等待人工处理超时（${Math.round(timeoutMs / 1000)}s），标签页 \`${targetId}\` 仍保持挂起状态。`;
      this.pushAudit({
        action,
        tier,
        roomId: ctx.roomId,
        roomName: ctx.roomName,
        roomPreset,
        tabId: targetId,
        url: effectiveUrl,
        ok,
        blocked: outcome === "cancel",
        summary: `人工交接结果: ${outcome}`,
      });
      return { ok, text };
    }

    // 5b) Semi-auto co-driving zero-script pre-check: high-risk auth/captcha/2FA/payment boundaries
    // (when already known from cached URL) and draftOnly Enter key hand off immediately before locking.
    // Mutating draft actions (draft_type / draft_highlight) and live DOM URL / target checks run
    // inside executeToolInner under the per-tab concurrency lock to prevent race conditions and TOCTOU.
    if (action !== "request_handoff" && action !== "prepare_draft") {
      const boundary = detectHighRiskBrowserBoundary({
        action,
        url: effectiveUrl,
        selector: typeof args.selector === "string" ? args.selector : undefined,
        targetLabel: typeof args.targetLabel === "string" ? args.targetLabel : typeof args.label === "string" ? args.label : undefined,
        submit: Boolean(args.submit),
        key: typeof args.key === "string" ? args.key : undefined,
        coDrivingMode: this.coDrivingMode,
        draftOnly: Boolean(args.draftOnly),
      });
      if (boundary.kind === "handoff") {
        const targetId = resolvedTabId || this.activeTabId || "active";
        const reason = boundary.reason || "manual";
        const message = boundary.message || "检测到高风控边界，已交由人工操作。";
        this.setHandoff({
          tabId: targetId,
          roomId: ctx.roomId,
          roomName: ctx.roomName,
          reason,
          message,
          waiting: false,
        });
        this.pushAudit({
          action,
          tier,
          roomId: ctx.roomId,
          roomName: ctx.roomName,
          roomPreset,
          tabId: targetId,
          url: effectiveUrl,
          ok: false,
          blocked: true,
          summary: `高风控边界自动交接 (${reason})`,
        });
        return {
          ok: false,
          text: `${message}\n（半自动人机共驾已自动暂停该标签页写入并提醒用户接管，完成后点击「已完成，继续交给 AI」。）`,
        };
      }
    }

    // 6) Lightweight approval gate in `workspace` (审批执行) mode for eval_js & submit actions.
    if (isApprovalRequiredAction(action, args, roomPreset)) {
      if (this.isConnected()) {
        const { decision } = this.requestApproval({
          tabId: resolvedTabId,
          roomId: ctx.roomId,
          roomName: ctx.roomName,
          action,
          tier,
          url: effectiveUrl,
          summary: summaryLabel,
        });
        const resolved = await decision;
        if (resolved !== "allow") {
          const msg = `在「审批执行」模式下，用户未批准本次敏感操作（${summaryLabel}），已取消执行。`;
          this.pushAudit({
            action,
            tier,
            roomId: ctx.roomId,
            roomName: ctx.roomName,
            roomPreset,
            tabId: resolvedTabId,
            url: effectiveUrl,
            ok: false,
            blocked: true,
            summary: `审批拒绝/超时 (${action})`,
          });
          return { ok: false, text: msg };
        }
      }
    }

    // 7) Per-tab temporary operation lock to prevent multi-room / multi-partner races.
    const needsLock =
      Boolean(resolvedTabId) &&
      action !== "status" &&
      action !== "tabs" &&
      action !== "cookies_status";
    let lockTokenRoomId: string | null = null;
    if (needsLock && resolvedTabId) {
      const lockRes = this.acquireTabLock(resolvedTabId, ctx, action, tier, summaryLabel);
      if (!lockRes.ok) {
        const who = lockRes.holder.roomName || lockRes.holder.roomId;
        const msg = `标签页 \`${resolvedTabId}\` 正在被「${who}」执行「${lockRes.holder.summary}」，为避免冲突已拦截本次 ${action}。请稍后重试，或使用 action="open" 新建独立标签页。`;
        this.pushAudit({
          action,
          tier,
          roomId: ctx.roomId,
          roomName: ctx.roomName,
          roomPreset,
          tabId: resolvedTabId,
          url: effectiveUrl,
          ok: false,
          blocked: true,
          summary: `标签页并发锁冲突 (${who})`,
        });
        return { ok: false, text: msg };
      }
      lockTokenRoomId = lockRes.tokenRoomId;
    }

    try {
      const res = await this.executeToolInner(
        {
          ...args,
          tabId: resolvedTabId ?? args.tabId,
        },
        ctx,
      );
      const summaryLine = res.text.replace(/\s+/g, " ").trim().slice(0, 120);
      this.pushAudit({
        action,
        tier,
        roomId: ctx.roomId,
        roomName: ctx.roomName,
        roomPreset,
        tabId: resolvedTabId,
        url: effectiveUrl,
        ok: res.ok,
        summary: summaryLine || (res.ok ? "ok" : "error"),
      });
      return res;
    } finally {
      if (needsLock && resolvedTabId && lockTokenRoomId) {
        this.releaseTabLock(resolvedTabId, lockTokenRoomId);
      }
    }
  }

  /**
   * Executes a DOM action script using the pre-registered `window.__tedcubDom` runtime (<200 B payload)
   * whenever the connected bridge advertises `domRuntimeVersion >= BUILTIN_BROWSER_DOM_RUNTIME_VERSION`.
   * Self-healing: if a newly navigated page or older desktop binary replies `{ __needRuntime: true }`,
   * installs `BUILTIN_BROWSER_DOM_RUNTIME_JS` once into that document and retries transparently.
   */
  private async execDomActionScript(
    tabId: string | undefined,
    buildScript: (usePreloadedRuntime: boolean) => string,
    timeoutMs: number,
  ): Promise<{ ok: boolean; data?: unknown; error?: string }> {
    const usePreloaded = this.clientDomRuntimeVersion >= BUILTIN_BROWSER_DOM_RUNTIME_VERSION;
    const res = await this.sendCommand("execScript", { tabId, script: buildScript(usePreloaded) }, timeoutMs);
    if (!usePreloaded || !res.ok) return res;
    const resultObj = (res.data as { result?: Record<string, unknown> } | undefined)?.result;
    if (resultObj && resultObj.__needRuntime === true) {
      const installRes = await this.sendCommand(
        "execScript",
        { tabId, script: BUILTIN_BROWSER_DOM_RUNTIME_JS },
        Math.min(timeoutMs, 10_000),
      );
      if (!installRes.ok) {
        return this.sendCommand("execScript", { tabId, script: buildScript(false) }, timeoutMs);
      }
      return this.sendCommand("execScript", { tabId, script: buildScript(true) }, timeoutMs);
    }
    return res;
  }

  private handleDomBoundaryOrDraftResult(
    tabId: string | undefined,
    ctx: BuiltinBrowserToolContext,
    r: {
      ok?: boolean;
      message?: string;
      blockedBoundary?: string;
      draftBlocked?: boolean;
      url?: string;
      label?: string;
    },
  ): { ok: boolean; text: string } | null {
    if (r.url) this.syncTabUrl(tabId, r.url);
    const targetId = tabId || this.activeTabId || "active";
    if (r.blockedBoundary) {
      const reason = normalizeHandoffReason(r.blockedBoundary);
      const message = r.message || "检测到高风控边界，已交由人工操作。";
      this.setHandoff({
        tabId: targetId,
        roomId: ctx.roomId,
        roomName: ctx.roomName,
        reason,
        message,
        waiting: false,
      });
      return {
        ok: false,
        text: `${message}\n（半自动人机共驾已自动暂停该标签页写入并提醒用户接管，完成后点击「已完成，继续交给 AI」。）`,
      };
    }
    if (r.draftBlocked) {
      const message = r.message || "AI 已高亮建议点击的高影响按钮，请人工确认后点击。";
      this.setHandoff({
        tabId: targetId,
        roomId: ctx.roomId,
        roomName: ctx.roomName,
        reason: "draft",
        message,
        waiting: false,
      });
      return {
        ok: true,
        text: `半自动人机共驾：检测到高影响操作目标${r.label ? `（${r.label}）` : ""}，已在页面高亮该元素并挂起等待人工确认点击（未自动点击）。`,
      };
    }
    return null;
  }

  private async executeToolInner(
    args: Record<string, unknown>,
    ctx: BuiltinBrowserToolContext = {},
  ): Promise<{ ok: boolean; text: string }> {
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
      if (tabsRes.ok) {
        const aliveIds = new Set<string>();
        for (const t of tabs) {
          aliveIds.add(t.tabId);
          this.syncTabUrl(t.tabId, t.url);
        }
        for (const existingId of Array.from(this.tabOwners.keys())) {
          if (!aliveIds.has(existingId)) this.pruneClosedTab(existingId);
        }
      }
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
      const aliveIds = new Set<string>();
      for (const t of tabs) {
        aliveIds.add(t.tabId);
        this.syncTabUrl(t.tabId, t.url);
      }
      for (const existingId of Array.from(this.tabOwners.keys())) {
        if (!aliveIds.has(existingId)) this.pruneClosedTab(existingId);
      }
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
      this.bindTabOwner(resolvedTabId, ctx);
      this.syncTabUrl(resolvedTabId, m.url || url);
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
      this.bindTabOwner(targetTabId, ctx);
      this.syncTabUrl(targetTabId, searchUrl);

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
      this.syncTabUrl(targetTabId, payload.url || searchUrl);
      if (payload.loginRequired) {
        if (targetTabId) {
          this.setHandoff({
            tabId: targetTabId,
            roomId: ctx.roomId,
            roomName: ctx.roomName,
            reason: "login",
            message: "X 搜索需要登录，请在浏览器中完成登录或导入 Cookie 后点击「已完成，继续交给 AI」。",
            waiting: false,
          });
        }
        return {
          ok: true,
          text: `X 搜索页需要登录才能浏览完整结果（已自动挂起标签页提醒用户处理）。\nURL: ${payload.url || searchUrl}\ntabId: \`${targetTabId || ""}\`\n提示：请在右侧内置浏览器中直接登录 X 或通过地址栏左侧「站点数据 → 导入 Cookie」导入 x.com 登录 Cookie，完成后点击顶部条「已完成，继续交给 AI」。`,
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
      const maxRefs = Math.max(20, Math.min(200, Number(args.maxRefs) || 120));
      const res = await this.sendCommand(
        "execScript",
        { tabId, script: buildExtractMarkdownAndRefsScript(maxChars, maxRefs) },
        20_000,
      );
      if (!res.ok) return { ok: false, text: res.error || "提取页面内容失败" };
      const r = ((res.data as { result?: Record<string, unknown> })?.result || {}) as {
        url?: string;
        title?: string;
        markdown?: string;
        refs?: Array<{
          ref: number;
          tag: string;
          role?: string;
          inputType?: string;
          label: string;
          href?: string;
          frame?: string;
        }>;
        truncated?: boolean;
        refsTruncated?: boolean;
      };
      this.syncTabUrl(tabId, r.url);
      const lines = [
        `# ${r.title || "(无标题)"}`,
        `URL: ${r.url || ""}`,
        "",
        r.markdown || "(页面正文为空)",
      ];
      if (r.truncated) lines.push("\n…(正文已按 maxChars 截断)");
      if (Array.isArray(r.refs) && r.refs.length > 0) {
        lines.push("", `## 可交互元素（共 ${r.refs.length} 项${r.refsTruncated ? `，已达 maxRefs=${maxRefs} 上限` : ""}，供 click/type/hover/select_option/press_key/upload_file 使用 ref）`);
        for (const item of r.refs) {
          const attrs = [
            item.role ? `role=${item.role}` : "",
            item.inputType ? `type=${item.inputType}` : "",
          ]
            .filter(Boolean)
            .join(" ");
          const frameTag = item.frame ? ` [${item.frame}]` : "";
          lines.push(
            `- [ref=${item.ref}] <${item.tag}${attrs ? ` ${attrs}` : ""}>${frameTag} ${item.label}${item.href ? ` -> ${item.href}` : ""}`,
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
      this.syncTabUrl(tabId, data.url);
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

    if (action === "prepare_draft") {
      const targetId = tabId || this.activeTabId || "active";
      const text = typeof args.text === "string" ? args.text : undefined;
      const badge =
        typeof args.badge === "string" && args.badge.trim()
          ? args.badge.trim().slice(0, 60)
          : text !== undefined
            ? "AI 草稿已填入 · 请人工确认提交"
            : "AI 建议操作 · 请人工确认";
      const res = await this.execDomActionScript(
        tabId,
        (usePreloadedRuntime) =>
          text !== undefined
            ? buildTypeScript({
                ref: typeof args.ref === "number" ? args.ref : undefined,
                selector: typeof args.selector === "string" ? args.selector : undefined,
                text,
                submit: false,
                draftBadge: badge,
                usePreloadedRuntime,
              })
            : buildHighlightOnlyScript({
                ref: typeof args.ref === "number" ? args.ref : undefined,
                selector: typeof args.selector === "string" ? args.selector : undefined,
                x: typeof args.x === "number" ? args.x : undefined,
                y: typeof args.y === "number" ? args.y : undefined,
                badge,
                usePreloadedRuntime,
              }),
        15_000,
      );
      if (!res.ok) return { ok: false, text: res.error || "准备草稿失败" };
      const r = ((res.data as { result?: Record<string, unknown> })?.result || {}) as {
        ok?: boolean;
        message?: string;
        blockedBoundary?: string;
        url?: string;
      };
      const guarded = this.handleDomBoundaryOrDraftResult(tabId, ctx, r);
      if (guarded) return guarded;
      if (r.ok === false) return { ok: false, text: r.message || "准备草稿失败" };
      const message =
        typeof args.message === "string" && args.message.trim()
          ? args.message.trim().slice(0, 240)
          : text !== undefined
            ? "AI 已将草稿填入页面，请人工核对后手动提交。"
            : "AI 已高亮目标元素，请人工核对后手动点击。";
      this.setHandoff({
        tabId: targetId,
        roomId: ctx.roomId,
        roomName: ctx.roomName,
        reason: "draft",
        message,
        waiting: false,
      });
      return { ok: true, text: `草稿态已就绪并通知用户确认：${message}` };
    }

    if (action === "click") {
      const semiAuto = this.coDrivingMode === "semi-auto" || Boolean(args.draftOnly);
      const preBoundary = detectHighRiskBrowserBoundary({
        action,
        selector: typeof args.selector === "string" ? args.selector : undefined,
        targetLabel: typeof args.targetLabel === "string" ? args.targetLabel : typeof args.label === "string" ? args.label : undefined,
        coDrivingMode: this.coDrivingMode,
        draftOnly: Boolean(args.draftOnly),
      });
      if (preBoundary.kind === "draft_highlight") {
        const targetId = tabId || this.activeTabId || "active";
        const res = await this.execDomActionScript(
          tabId,
          (usePreloadedRuntime) =>
            buildHighlightOnlyScript({
              ref: typeof args.ref === "number" ? args.ref : undefined,
              selector: typeof args.selector === "string" ? args.selector : undefined,
              x: typeof args.x === "number" ? args.x : undefined,
              y: typeof args.y === "number" ? args.y : undefined,
              badge: "AI 建议点击 · 请人工确认",
              usePreloadedRuntime,
            }),
          15_000,
        );
        if (!res.ok) return { ok: false, text: res.error || "高亮目标元素失败" };
        const r = ((res.data as { result?: Record<string, unknown> })?.result || {}) as {
          ok?: boolean;
          message?: string;
          blockedBoundary?: string;
          url?: string;
        };
        const guarded = this.handleDomBoundaryOrDraftResult(tabId, ctx, r);
        if (guarded) return guarded;
        if (r.ok === false) return { ok: false, text: r.message || "高亮目标元素失败" };
        this.setHandoff({
          tabId: targetId,
          roomId: ctx.roomId,
          roomName: ctx.roomName,
          reason: "draft",
          message: preBoundary.message || "AI 已高亮建议点击的高影响按钮，请人工确认后点击。",
          waiting: false,
        });
        return {
          ok: true,
          text: `半自动人机共驾：检测到高影响操作目标，已在页面高亮该元素并挂起等待人工确认点击（未自动点击）。`,
        };
      }
      const res = await this.execDomActionScript(
        tabId,
        (usePreloadedRuntime) =>
          buildClickScript({
            ref: typeof args.ref === "number" ? args.ref : undefined,
            selector: typeof args.selector === "string" ? args.selector : undefined,
            x: typeof args.x === "number" ? args.x : undefined,
            y: typeof args.y === "number" ? args.y : undefined,
            semiAuto,
            usePreloadedRuntime,
          }),
        15_000,
      );
      if (!res.ok) return { ok: false, text: res.error || "点击失败" };
      const r = ((res.data as { result?: Record<string, unknown> })?.result || {}) as {
        ok?: boolean;
        message?: string;
        blockedBoundary?: string;
        draftBlocked?: boolean;
        url?: string;
        label?: string;
      };
      const guarded = this.handleDomBoundaryOrDraftResult(tabId, ctx, r);
      if (guarded) return guarded;
      return { ok: r.ok !== false, text: r.message || "已执行点击" };
    }

    if (action === "type") {
      const text = typeof args.text === "string" ? args.text : "";
      const semiAuto = this.coDrivingMode === "semi-auto" || Boolean(args.draftOnly);
      const isDraftSubmit = semiAuto && Boolean(args.submit);
      const res = await this.execDomActionScript(
        tabId,
        (usePreloadedRuntime) =>
          buildTypeScript({
            ref: typeof args.ref === "number" ? args.ref : undefined,
            selector: typeof args.selector === "string" ? args.selector : undefined,
            text,
            submit: isDraftSubmit ? false : Boolean(args.submit),
            draftBadge: isDraftSubmit ? "AI 草稿已填入 · 请人工确认提交" : undefined,
            usePreloadedRuntime,
          }),
        15_000,
      );
      if (!res.ok) return { ok: false, text: res.error || (isDraftSubmit ? "草稿填入失败" : "输入失败") };
      const r = ((res.data as { result?: Record<string, unknown> })?.result || {}) as {
        ok?: boolean;
        message?: string;
        blockedBoundary?: string;
        url?: string;
      };
      const guarded = this.handleDomBoundaryOrDraftResult(tabId, ctx, r);
      if (guarded) return guarded;
      if (r.ok === false) return { ok: false, text: r.message || (isDraftSubmit ? "草稿填入失败" : "输入失败") };
      if (isDraftSubmit) {
        const targetId = tabId || this.activeTabId || "active";
        this.setHandoff({
          tabId: targetId,
          roomId: ctx.roomId,
          roomName: ctx.roomName,
          reason: "draft",
          message: "AI 已将内容作为草稿填入输入框并高亮，未自动提交，请核对后由你手动提交。",
          waiting: false,
        });
        return {
          ok: true,
          text: `半自动人机共驾：已将 ${text.length} 字符作为草稿填入输入框并高亮提示，未自动提交。请用户在浏览器中核对后手动点击提交。`,
        };
      }
      return { ok: true, text: r.message || "已完成输入" };
    }

    if (action === "hover") {
      const res = await this.execDomActionScript(
        tabId,
        (usePreloadedRuntime) =>
          buildHoverScript({
            ref: typeof args.ref === "number" ? args.ref : undefined,
            selector: typeof args.selector === "string" ? args.selector : undefined,
            x: typeof args.x === "number" ? args.x : undefined,
            y: typeof args.y === "number" ? args.y : undefined,
            usePreloadedRuntime,
          }),
        15_000,
      );
      if (!res.ok) return { ok: false, text: res.error || "悬停失败" };
      const r = ((res.data as { result?: Record<string, unknown> })?.result || {}) as {
        ok?: boolean;
        message?: string;
      };
      return { ok: r.ok !== false, text: r.message || "已执行悬停" };
    }

    if (action === "select_option") {
      const res = await this.execDomActionScript(
        tabId,
        (usePreloadedRuntime) =>
          buildSelectOptionScript({
            ref: typeof args.ref === "number" ? args.ref : undefined,
            selector: typeof args.selector === "string" ? args.selector : undefined,
            value: typeof args.value === "string" ? args.value : typeof args.text === "string" ? args.text : undefined,
            index: typeof args.index === "number" ? args.index : undefined,
            usePreloadedRuntime,
          }),
        15_000,
      );
      if (!res.ok) return { ok: false, text: res.error || "下拉选择失败" };
      const r = ((res.data as { result?: Record<string, unknown> })?.result || {}) as {
        ok?: boolean;
        message?: string;
        blockedBoundary?: string;
        url?: string;
      };
      const guarded = this.handleDomBoundaryOrDraftResult(tabId, ctx, r);
      if (guarded) return guarded;
      return { ok: r.ok !== false, text: r.message || "已选择选项" };
    }

    if (action === "press_key") {
      const key = typeof args.key === "string" ? args.key.trim() : "";
      if (!key) return { ok: false, text: "press_key 需要提供 key 参数（如 Enter / Escape / Tab / ArrowDown / Control+a）。" };
      const res = await this.execDomActionScript(
        tabId,
        (usePreloadedRuntime) =>
          buildPressKeyScript({
            ref: typeof args.ref === "number" ? args.ref : undefined,
            selector: typeof args.selector === "string" ? args.selector : undefined,
            key,
            usePreloadedRuntime,
          }),
        15_000,
      );
      if (!res.ok) return { ok: false, text: res.error || "按键失败" };
      const r = ((res.data as { result?: Record<string, unknown> })?.result || {}) as {
        ok?: boolean;
        message?: string;
        blockedBoundary?: string;
        url?: string;
      };
      const guarded = this.handleDomBoundaryOrDraftResult(tabId, ctx, r);
      if (guarded) return guarded;
      return { ok: r.ok !== false, text: r.message || `已按下 ${key}` };
    }

    if (action === "upload_file") {
      const rawPaths = Array.isArray(args.filePaths)
        ? args.filePaths.filter((p): p is string => typeof p === "string" && p.trim().length > 0)
        : typeof args.filePath === "string" && args.filePath.trim()
          ? [args.filePath.trim()]
          : [];
      if (rawPaths.length === 0) {
        return { ok: false, text: "upload_file 需要提供 filePath 或 filePaths 参数（本地绝对路径）。" };
      }
      const files: Array<{ name: string; mimeType: string; base64: string; size: number }> = [];
      let totalBytes = 0;
      for (const raw of rawPaths) {
        const filePath = raw.trim();
        if (!path.isAbsolute(filePath)) {
          return { ok: false, text: `upload_file 仅支持绝对路径：${filePath}` };
        }
        if (isForbiddenUploadPath(filePath)) {
          return { ok: false, text: `安全限制：禁止上传敏感凭证/配置文件（${path.basename(filePath)}）。` };
        }
        let stat: fs.Stats;
        try {
          stat = fs.statSync(filePath);
        } catch {
          return { ok: false, text: `找不到要上传的文件：${filePath}` };
        }
        if (!stat.isFile()) {
          return { ok: false, text: `上传目标不是普通文件：${filePath}` };
        }
        totalBytes += stat.size;
        if (totalBytes > MAX_UPLOAD_BYTES) {
          return {
            ok: false,
            text: `上传文件总大小超过上限（${Math.round(totalBytes / 1024)}KB > ${MAX_UPLOAD_BYTES / 1024 / 1024}MB）。`,
          };
        }
        const buf = fs.readFileSync(filePath);
        files.push({
          name: path.basename(filePath),
          mimeType: inferMimeType(filePath),
          base64: buf.toString("base64"),
          size: buf.byteLength,
        });
      }
      const res = await this.execDomActionScript(
        tabId,
        (usePreloadedRuntime) =>
          buildUploadFileScript({
            ref: typeof args.ref === "number" ? args.ref : undefined,
            selector: typeof args.selector === "string" ? args.selector : undefined,
            files,
            usePreloadedRuntime,
          }),
        25_000,
      );
      if (!res.ok) return { ok: false, text: res.error || "文件上传失败" };
      const r = ((res.data as { result?: Record<string, unknown> })?.result || {}) as {
        ok?: boolean;
        message?: string;
        blockedBoundary?: string;
        url?: string;
      };
      const guarded = this.handleDomBoundaryOrDraftResult(tabId, ctx, r);
      if (guarded) return guarded;
      return { ok: r.ok !== false, text: r.message || "已注入上传文件" };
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
      if (closedId) this.pruneClosedTab(closedId);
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
      if (tabId) this.tabUrls.delete(tabId);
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

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

function isForbiddenUploadPath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/").toLowerCase();
  const base = path.posix.basename(normalized);
  if (base === ".env" || base.startsWith(".env.")) return true;
  if (base === "id_rsa" || base === "id_ed25519" || base === "credentials" || base === ".npmrc") return true;
  if (/\/(\.ssh|\.aws|\.gnupg)\//.test(normalized)) return true;
  return false;
}

function inferMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".pdf": "application/pdf",
    ".txt": "text/plain",
    ".md": "text/markdown",
    ".csv": "text/csv",
    ".json": "application/json",
    ".xml": "application/xml",
    ".html": "text/html",
    ".zip": "application/zip",
    ".doc": "application/msword",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xls": "application/vnd.ms-excel",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".ppt": "application/vnd.ms-powerpoint",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".mp4": "video/mp4",
  };
  return map[ext] || "application/octet-stream";
}

const DOM_HELPERS_JS = [
  `function __tcGetHlTarget(e){if(!e||!e.getBoundingClientRect)return null;var r=e.getBoundingClientRect();if(r.width>=2&&r.height>=2)return e;try{var d=e.ownerDocument||document,l=e.id&&d.querySelector('label[for="'+e.id.replace(/"/g,'\\\\"')+'"]');if(l){var lr=l.getBoundingClientRect();if(lr.width>=2&&lr.height>=2)return l}var w=e.closest&&e.closest('label');if(w){var wr=w.getBoundingClientRect();if(wr.width>=2&&wr.height>=2)return w}if(e.parentElement){var pr=e.parentElement.getBoundingClientRect();if(pr.width>=2&&pr.height>=2)return e.parentElement}}catch(_){}return e}`,
  `function __tcTopRect(e){var t=__tcGetHlTarget(e);if(!t||!t.getBoundingClientRect)return null;var r=t.getBoundingClientRect(),L=r.left,T=r.top,w=t.ownerDocument&&t.ownerDocument.defaultView,h=0;while(w&&w!==window&&h++<8){try{var f=w.frameElement;if(!f)break;var fr=f.getBoundingClientRect();L+=fr.left+(f.clientLeft||0);T+=fr.top+(f.clientTop||0);w=w.parent}catch(_){break}}return{left:L,top:T,width:Math.max(r.width,14),height:Math.max(r.height,14)}}`,
  `function __tedcubHighlight(e,lbl,c){try{if(!document.body)return;var r=__tcTopRect(e);if(!r)return;var s=c||'#4f46e5',o=document.getElementById('__tedcub_ai_hl__');if(!o){o=document.createElement('div');o.id='__tedcub_ai_hl__';o.setAttribute('aria-hidden','true');o.style.cssText='position:fixed;pointer-events:none;z-index:2147483647;border-radius:6px;box-sizing:border-box;transition:opacity .24s ease-out,transform .14s ease-out;opacity:0;';var b=document.createElement('span');b.id='__tedcub_ai_hl_badge__';b.style.cssText='position:absolute;top:-20px;left:-2px;padding:1px 6px;border-radius:4px;font:600 10px/16px system-ui,-apple-system,sans-serif;color:#fff;white-space:nowrap;box-shadow:0 1px 4px rgba(0,0,0,.22);';o.appendChild(b);document.body.appendChild(o)}var bg=document.getElementById('__tedcub_ai_hl_badge__'),p=3,bl=Math.max(0,r.left-p),bt=Math.max(0,r.top-p);o.style.left=bl+'px';o.style.top=bt+'px';o.style.width=(r.width+p*2)+'px';o.style.height=(r.height+p*2)+'px';o.style.border='2px solid '+s;o.style.boxShadow='0 0 0 3px '+s+'33';o.style.background=s+'14';if(bg){bg.textContent=lbl||'AI';bg.style.background=s;bg.style.top=bt<22?'calc(100% + 4px)':'-20px'}if(window.__tedcubHlTimer)clearTimeout(window.__tedcubHlTimer);if(window.__tedcubHlFadeTimer)clearTimeout(window.__tedcubHlFadeTimer);o.style.opacity='1';o.style.transform='scale(1.015)';setTimeout(function(){if(o)o.style.transform='scale(1)'},90);window.__tedcubHlFadeTimer=setTimeout(function(){var n=document.getElementById('__tedcub_ai_hl__');if(n)n.style.opacity='0'},650);window.__tedcubHlTimer=setTimeout(function(){var n=document.getElementById('__tedcub_ai_hl__');if(n&&n.parentNode)n.parentNode.removeChild(n)},950)}catch(_){}}`,
  `function __tcQueryDeep(sel,root,d){if(!root||d>5)return null;try{var f=root.querySelector?root.querySelector(sel):null;if(f)return f}catch(_){return null}var ns;try{ns=root.querySelectorAll?root.querySelectorAll('*'):[]}catch(_){ns=[]}for(var i=0;i<ns.length;i++){var n=ns[i];if(n.shadowRoot){var sh=__tcQueryDeep(sel,n.shadowRoot,d+1);if(sh)return sh}if(n.tagName==='IFRAME'){try{var id=n.contentDocument;if(id){var fh=__tcQueryDeep(sel,id,d+1);if(fh)return fh}}catch(_){}}}return null}`,
  `function __tcPointDeep(x,y){var d=document,cx=x,cy=y,e=null;for(var h=0;h<6;h++){e=d.elementFromPoint(cx,cy);if(!e)break;if(e.shadowRoot&&typeof e.shadowRoot.elementFromPoint==='function'){var inn=e.shadowRoot.elementFromPoint(cx,cy);if(inn&&inn!==e){e=inn;continue}}if(e.tagName==='IFRAME'){try{var id=e.contentDocument;if(id){var fr=e.getBoundingClientRect();cx-=fr.left+(e.clientLeft||0);cy-=fr.top+(e.clientTop||0);d=id;continue}}catch(_){}}break}return e}`,
  `function __tcCheckHighRiskUrl(){var u=String((typeof location!=='undefined'&&location&&location.href)||'');if(!u)return null;if(new RegExp(${JSON.stringify(CAPTCHA_URL_RE.source)},'i').test(u))return{reason:'captcha',url:u,message:'检测到人机验证/验证码页面，已自动交由人工处理，绝不模拟轨迹绕过。'};if(new RegExp(${JSON.stringify(TWO_FA_URL_RE.source)},'i').test(u))return{reason:'2fa',url:u,message:'检测到二次验证 (2FA/MFA) 边界，已自动交由人工完成验证。'};if(new RegExp(${JSON.stringify(PAYMENT_URL_RE.source)},'i').test(u))return{reason:'payment',url:u,message:'检测到支付/结算高风控页面，已自动交由人工确认与操作。'};if(new RegExp(${JSON.stringify(LOGIN_URL_RE.source)},'i').test(u))return{reason:'login',url:u,message:'检测到账号登录/OAuth 授权页面，已自动交由人工在真实浏览器中完成登录。'};return null}`,
  `function __tcResolveTarget(c){var e=null;if(typeof c.ref==='number'){e=(window.__tedcubRefs&&window.__tedcubRefs[c.ref])||null;if(!e)return{err:'找不到 ref='+c.ref+' 对应'+(c.noun||'元素')+'，请先重新调用 extract_content。'}}else if(c.sel){e=__tcQueryDeep(c.sel,document,0);if(!e)return{err:'找不到选择器: '+c.sel}}else if(c.xy&&typeof c.x==='number'&&typeof c.y==='number'){e=__tcPointDeep(c.x,c.y);if(!e)return{err:'坐标 ('+c.x+', '+c.y+') 处无元素。'}}else if(c.fb==='active'){e=document.activeElement;if(!e)return{err:'无可用输入目标。'}}else if(c.fb==='activeOrBody'){e=document.activeElement||document.body;if(!e)return{err:'无可用按键目标。'}}else if(c.fb==='file'){e=__tcQueryDeep('input[type="file"]',document,0);if(!e)return{err:'页面未找到 <input type="file"> 文件上传控件。'}}else{return{err:c.req||'缺少目标定位参数。'}}return{el:e}}`,
].join(";");

export function buildExtractMarkdownAndRefsScript(maxChars: number, maxRefs = 120): string {
  const safeMaxChars = Math.max(1000, Math.min(40_000, Math.floor(maxChars)));
  const safeMaxRefs = Math.max(20, Math.min(200, Math.floor(maxRefs)));
  return `(function(){
    var MAX = ${safeMaxChars};
    var MAX_REFS = ${safeMaxRefs};
    var refs = [];
    var refsTruncated = false;
    window.__tedcubRefs = {};
    var interactiveSel = 'a[href], button, input:not([type="hidden"]), textarea, select, [role="button"], [role="link"], [role="textbox"], [role="combobox"], [role="checkbox"], [role="switch"]';
    var seenEls = new Set();
    var refId = 1;
    function getLabelFor(el, doc) {
      var raw = el.getAttribute('aria-label') || el.innerText || el.getAttribute('placeholder') || el.getAttribute('title') || el.value || '';
      if (!raw.trim() && el.id && doc && doc.querySelector) {
        try {
          var lbl = doc.querySelector('label[for="' + el.id.replace(/"/g, '\\\\"') + '"]');
          if (lbl) raw = lbl.innerText || lbl.textContent || '';
        } catch(_) {}
      }
      if (!raw.trim() && el.tagName === 'INPUT' && el.getAttribute('type') === 'file') {
        raw = el.getAttribute('name') || el.getAttribute('accept') || '文件上传';
      }
      return raw.replace(/\\s+/g, ' ').trim().slice(0, 80);
    }
    function recordEl(el, doc, frameLabel, offsetTop) {
      if (refs.length >= MAX_REFS) { refsTruncated = true; return; }
      if (!el || seenEls.has(el)) return;
      var tag = el.tagName.toLowerCase();
      var inputType = tag === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : '';
      var isFile = tag === 'input' && inputType === 'file';
      var rect = el.getBoundingClientRect();
      if (!isFile) {
        if (rect.width < 2 || rect.height < 2) return;
        var absTop = rect.top + offsetTop;
        var absBottom = rect.bottom + offsetTop;
        if (absBottom < -100 || absTop > window.innerHeight * 3.5) return;
      } else {
        if (!el.id && !el.getAttribute('name') && !el.getAttribute('accept') && !el.getAttribute('aria-label')) {
          if (rect.width < 2 || rect.height < 2) return;
        }
      }
      var label = getLabelFor(el, doc);
      var href = tag === 'a' ? (el.getAttribute('href') || '').slice(0, 140) : '';
      if (!label && !href && !isFile) return;
      seenEls.add(el);
      window.__tedcubRefs[refId] = el;
      var item = { ref: refId, tag: tag, role: el.getAttribute('role') || '', label: label || (isFile ? '(文件选择)' : '(无文本)'), href: href };
      if (inputType && inputType !== 'text') item.inputType = inputType;
      if (frameLabel) item.frame = frameLabel;
      refs.push(item);
      refId++;
    }
    function collectRefs(root, doc, frameLabel, offsetTop, depth) {
      if (!root || depth > 5 || refsTruncated) return;
      try {
        var matches = root.querySelectorAll(interactiveSel);
        for (var i = 0; i < matches.length; i++) {
          if (refs.length >= MAX_REFS) { refsTruncated = true; return; }
          recordEl(matches[i], doc, frameLabel, offsetTop);
        }
        var all = root.querySelectorAll('*');
        for (var j = 0; j < all.length && !refsTruncated; j++) {
          var n = all[j];
          if (n.shadowRoot) {
            collectRefs(n.shadowRoot, doc, frameLabel ? (frameLabel + '+shadow') : 'shadow', offsetTop, depth + 1);
          }
          if (n.tagName === 'IFRAME') {
            try {
              var idoc = n.contentDocument;
              if (idoc && idoc.body) {
                var fr = n.getBoundingClientRect();
                var fTag = 'iframe:' + ((n.getAttribute('title') || n.getAttribute('name') || 'same-origin').slice(0, 20));
                collectRefs(idoc, idoc, fTag, offsetTop + fr.top, depth + 1);
              }
            } catch(_) {}
          }
        }
      } catch(_) {}
    }
    collectRefs(document, document, '', 0, 0);
    if (!document.body) return { url: location.href, title: document.title, markdown: '', refs: refs, truncated: false, refsTruncated: refsTruncated };
    var skipTags = { script: 1, style: 1, noscript: 1, svg: 1, template: 1, head: 1, meta: 1, link: 1 };
    var blockTags = { p: 1, div: 1, section: 1, article: 1, header: 1, main: 1, blockquote: 1, tr: 1, br: 1, hr: 1, footer: 1 };
    var lines = [];
    function walk(node, depth) {
      if (!node || depth > 40) return;
      if (node.nodeType === 3) {
        var t = (node.textContent || '').replace(/\\s+/g, ' ');
        if (t.trim()) lines.push(t);
        return;
      }
      if (node.nodeType !== 1 && node.nodeType !== 11) return;
      if (node.nodeType === 11) {
        node.childNodes.forEach(function(ch){ walk(ch, depth + 1); });
        return;
      }
      var tag = node.tagName.toLowerCase();
      if (skipTags[tag]) return;
      if (tag === 'nav' && node.getAttribute('aria-label') === 'Footer') return;
      if (node.hidden || node.getAttribute('aria-hidden') === 'true') return;
      if (tag === 'iframe') {
        try {
          var idoc = node.contentDocument;
          if (idoc && idoc.body) {
            lines.push('\\n');
            walk(idoc.body, depth + 1);
            lines.push('\\n');
          }
        } catch(_) {}
        return;
      }
      if (/^h[1-6]$/.test(tag)) {
        lines.push('\\n' + '#'.repeat(parseInt(tag[1], 10)) + ' ');
        node.childNodes.forEach(function(ch){ walk(ch, depth + 1); });
        if (node.shadowRoot) walk(node.shadowRoot, depth + 1);
        lines.push('\\n');
        return;
      }
      if (tag === 'pre') {
        lines.push('\\n\`\`\`\\n' + (node.textContent || '').trim() + '\\n\`\`\`\\n');
        return;
      }
      if (tag === 'li') {
        lines.push('\\n- ');
        node.childNodes.forEach(function(ch){ walk(ch, depth + 1); });
        if (node.shadowRoot) walk(node.shadowRoot, depth + 1);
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
      var isBlock = Boolean(blockTags[tag]);
      if (isBlock) lines.push('\\n');
      if (node.shadowRoot) walk(node.shadowRoot, depth + 1);
      node.childNodes.forEach(function(ch){ walk(ch, depth + 1); });
      if (isBlock) lines.push('\\n');
    }
    var mainEl = document.querySelector('main, article, [role="main"]');
    var useMain = Boolean(mainEl && ((mainEl.innerText || '').trim().length >= 80 || mainEl.shadowRoot));
    walk(useMain ? mainEl : document.body, 0);
    var md = lines.join('').split('\\n').map(function(l){ return l.replace(/[ \\t]+/g, ' ').trim(); });
    var compact = [];
    for (var k = 0; k < md.length; k++) {
      if (!md[k]) {
        if (compact.length && compact[compact.length - 1] !== '') compact.push('');
      } else if (compact[compact.length - 1] !== md[k]) {
        compact.push(md[k]);
      }
    }
    var out = compact.join('\\n').trim();
    var truncated = out.length > MAX;
    if (truncated) out = out.slice(0, MAX);
    return { url: location.href, title: document.title || '', markdown: out, refs: refs, truncated: truncated, refsTruncated: refsTruncated };
  })()`;
}

export const BUILTIN_BROWSER_DOM_RUNTIME_VERSION = 1;

/**
 * Versioned, idempotent persistent DOM runtime installed once per document
 * (via WebView2 `AddScriptToExecuteOnDocumentCreatedAsync`, WKWebView `WKUserScript`,
 * or lazy one-shot bridge install). Reduces every subsequent DOM action payload from ~7.3 KB to <200 B.
 */
export const BUILTIN_BROWSER_DOM_RUNTIME_JS = `(function(){if(window.__tedcubDom&&window.__tedcubDom.v===${BUILTIN_BROWSER_DOM_RUNTIME_VERSION})return{ok:true,v:${BUILTIN_BROWSER_DOM_RUNTIME_VERSION}};${DOM_HELPERS_JS};var __impactRe=new RegExp(${JSON.stringify(HIGH_IMPACT_TARGET_RE.source)},'i');function __u(){return String((typeof location!=='undefined'&&location&&location.href)||'')}function __g(){var h=__tcCheckHighRiskUrl();return h?{ok:false,blockedBoundary:h.reason,url:h.url,message:h.message}:null}function __lbl(e){return(e.innerText||(e.getAttribute&&e.getAttribute('aria-label'))||e.tagName).replace(/\\s+/g,' ').trim().slice(0,60)}var api={v:${BUILTIN_BROWSER_DOM_RUNTIME_VERSION},hl:__tedcubHighlight,qd:__tcQueryDeep,pd:__tcPointDeep,hr:__tcCheckHighRiskUrl,rt:__tcResolveTarget,click:function(o){var g=__g();if(g)return g;var tr=__tcResolveTarget({ref:o.ref,sel:o.sel,xy:true,x:o.x,y:o.y,req:'click 需要提供 ref、selector 或 x+y。'});if(tr.err)return{ok:false,message:tr.err};var el=tr.el;if(o.semiAuto){var t=(el.getAttribute&&(el.getAttribute('type')||'')).toLowerCase();var probe=[el.innerText||'',(el.getAttribute&&el.getAttribute('aria-label'))||'',(el.getAttribute&&el.getAttribute('title'))||'',(el.getAttribute&&el.getAttribute('name'))||'',(el.getAttribute&&el.getAttribute('data-testid'))||'',typeof el.value==='string'?el.value:'',(el.tagName==='BUTTON'||el.tagName==='INPUT')&&t==='submit'?'submit':''].join(' ').replace(/\\s+/g,' ').trim();if(probe&&__impactRe.test(probe)){try{el.scrollIntoView({behavior:'instant',block:'center'})}catch(_){}__tedcubHighlight(el,'AI 建议点击 · 请人工确认','#d97706');var dl=__lbl(el);return{ok:true,draftBlocked:true,label:dl,url:__u(),message:'检测到高影响交互目标（'+dl+'），半自动共驾已高亮目标元素，请人工确认后点击。'}}}try{el.scrollIntoView({behavior:'instant',block:'center'})}catch(_){}__tedcubHighlight(el,'AI · 点击','#4f46e5');try{el.click()}catch(e){return{ok:false,message:'点击异常: '+(e.message||e)}}return{ok:true,url:__u(),message:'已点击 <'+el.tagName.toLowerCase()+'> '+__lbl(el)}},hlOnly:function(o){var g=__g();if(g)return g;var tr=__tcResolveTarget({ref:o.ref,sel:o.sel,xy:true,x:o.x,y:o.y,req:'高亮目标需要提供 ref、selector 或 x+y。'});if(tr.err)return{ok:false,message:tr.err};var el=tr.el;try{el.scrollIntoView({behavior:'instant',block:'center'})}catch(_){}__tedcubHighlight(el,o.badge||'AI 建议点击 · 请人工确认','#d97706');return{ok:true,message:'已高亮待确认 <'+el.tagName.toLowerCase()+'> '+__lbl(el)}},type:function(o){var g=__g();if(g)return g;var tr=__tcResolveTarget({ref:o.ref,sel:o.sel,noun:'输入框',fb:'active'});if(tr.err)return{ok:false,message:tr.err};var el=tr.el;try{el.scrollIntoView({behavior:'instant',block:'center'})}catch(_){}__tedcubHighlight(el,o.badge||'AI · 输入',o.badge?'#d97706':'#0ea5e9');try{el.focus()}catch(_){}var text=String(o.text==null?'':o.text);if('value' in el){var win=(el.ownerDocument&&el.ownerDocument.defaultView)||window;var proto=el.tagName==='TEXTAREA'?win.HTMLTextAreaElement.prototype:win.HTMLInputElement.prototype;var setter=Object.getOwnPropertyDescriptor(proto,'value')?.set;if(setter)setter.call(el,text);else el.value=text;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}))}else if(el.isContentEditable){var doc=el.ownerDocument||document;doc.execCommand('selectAll',false,null);doc.execCommand('insertText',false,text)}else{return{ok:false,message:'目标元素不支持文本输入: <'+el.tagName.toLowerCase()+'>'}}if(o.submit){el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true}));el.dispatchEvent(new KeyboardEvent('keypress',{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true}));el.dispatchEvent(new KeyboardEvent('keyup',{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true}));if(el.form&&typeof el.form.requestSubmit==='function'){try{el.form.requestSubmit()}catch(_){}}}return{ok:true,message:'已输入 '+text.length+' 字符'+(o.submit?' 并提交':'')}},hover:function(o){var tr=__tcResolveTarget({ref:o.ref,sel:o.sel,xy:true,x:o.x,y:o.y,req:'hover 需要提供 ref、selector 或 x+y。'});if(tr.err)return{ok:false,message:tr.err};var el=tr.el;try{el.scrollIntoView({behavior:'instant',block:'center'})}catch(_){}__tedcubHighlight(el,'AI · 悬停','#8b5cf6');var r=el.getBoundingClientRect(),cx=r.left+r.width/2,cy=r.top+r.height/2,win=(el.ownerDocument&&el.ownerDocument.defaultView)||window,mo={bubbles:true,cancelable:true,view:win,clientX:cx,clientY:cy};try{if(typeof win.PointerEvent==='function'){el.dispatchEvent(new win.PointerEvent('pointerover',mo));el.dispatchEvent(new win.PointerEvent('pointerenter',Object.assign({},mo,{bubbles:false})));el.dispatchEvent(new win.PointerEvent('pointermove',mo))}el.dispatchEvent(new win.MouseEvent('mouseover',mo));el.dispatchEvent(new win.MouseEvent('mouseenter',Object.assign({},mo,{bubbles:false})));el.dispatchEvent(new win.MouseEvent('mousemove',mo))}catch(e){return{ok:false,message:'悬停事件异常: '+(e.message||e)}}return{ok:true,message:'已悬停 <'+el.tagName.toLowerCase()+'> '+__lbl(el)}},sel:function(o){var g=__g();if(g)return g;var tr=__tcResolveTarget({ref:o.ref,sel:o.sel,noun:'下拉框',req:'select_option 需要提供 ref 或 selector。'});if(tr.err)return{ok:false,message:tr.err};var el=tr.el;if(el.tagName!=='SELECT')return{ok:false,message:'目标元素不是 <select> 下拉框（实际为 <'+el.tagName.toLowerCase()+'>）。自定义下拉组件请改用 click。'};var optsList=Array.from(el.options||[]);if(optsList.length===0)return{ok:false,message:'下拉框没有可选项。'};var targetOpt=null;if(typeof o.index==='number'){if(o.index>=0&&o.index<optsList.length)targetOpt=optsList[o.index]}else{var want=String(o.value==null?'':o.value).trim(),wl=want.toLowerCase();targetOpt=optsList.find(function(x){return x.value===want})||optsList.find(function(x){return(x.text||'').trim()===want})||optsList.find(function(x){return x.value.toLowerCase()===wl||(x.text||'').trim().toLowerCase()===wl})||null}if(!targetOpt)return{ok:false,message:'未找到匹配选项，可选前几项：'+optsList.slice(0,12).map(function(x){return(x.text||x.value).trim()}).join(' / ')};try{el.scrollIntoView({behavior:'instant',block:'center'})}catch(_){}__tedcubHighlight(el,'AI · 选择','#059669');var win=(el.ownerDocument&&el.ownerDocument.defaultView)||window,setter=Object.getOwnPropertyDescriptor(win.HTMLSelectElement.prototype,'value')?.set;if(setter)setter.call(el,targetOpt.value);else el.value=targetOpt.value;targetOpt.selected=true;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return{ok:true,message:'已选择：'+(targetOpt.text||targetOpt.value).trim()+' (value='+targetOpt.value+')'}},key:function(o){var g=__g();if(g)return g;var tr=__tcResolveTarget({ref:o.ref,sel:o.sel,fb:'activeOrBody'});if(tr.err)return{ok:false,message:tr.err};var el=tr.el;if(typeof o.ref==='number'||o.sel){try{el.focus()}catch(_){}}var rawSpec=String(o.key||''),parts=rawSpec.split('+').map(function(s){return s.trim()}).filter(Boolean),ctrlKey=false,altKey=false,shiftKey=false,metaKey=false,mainKey=parts.length?parts[parts.length-1]:rawSpec;for(var i=0;i<parts.length-1;i++){var m=parts[i].toLowerCase();if(m==='ctrl'||m==='control')ctrlKey=true;else if(m==='alt'||m==='option')altKey=true;else if(m==='shift')shiftKey=true;else if(m==='meta'||m==='cmd'||m==='command'||m==='win')metaKey=true}var km={enter:['Enter','Enter',13],escape:['Escape','Escape',27],esc:['Escape','Escape',27],tab:['Tab','Tab',9],space:[' ','Space',32],backspace:['Backspace','Backspace',8],delete:['Delete','Delete',46],arrowdown:['ArrowDown','ArrowDown',40],arrowup:['ArrowUp','ArrowUp',38],arrowleft:['ArrowLeft','ArrowLeft',37],arrowright:['ArrowRight','ArrowRight',39],home:['Home','Home',36],end:['End','End',35],pageup:['PageUp','PageUp',33],pagedown:['PageDown','PageDown',34]},mp=km[mainKey.toLowerCase()],key=mp?mp[0]:mainKey,code=mp?mp[1]:(mainKey.length===1&&/[a-z]/i.test(mainKey)?'Key'+mainKey.toUpperCase():mainKey),kc=mp?mp[2]:(mainKey.length===1?mainKey.toUpperCase().charCodeAt(0):0);if(el!==document.body&&el!==document.documentElement)__tedcubHighlight(el,'AI · 按键 '+rawSpec,'#d97706');var win=(el.ownerDocument&&el.ownerDocument.defaultView)||window,ei={key:key,code:code,keyCode:kc,which:kc,ctrlKey:ctrlKey,altKey:altKey,shiftKey:shiftKey,metaKey:metaKey,bubbles:true,cancelable:true},nc=el.dispatchEvent(new win.KeyboardEvent('keydown',ei));if(key==='Enter'||(key.length===1&&!ctrlKey&&!altKey&&!metaKey))el.dispatchEvent(new win.KeyboardEvent('keypress',ei));el.dispatchEvent(new win.KeyboardEvent('keyup',ei));if(nc&&key==='Enter'&&!ctrlKey&&!altKey&&!metaKey&&el.tagName==='INPUT'&&el.form&&typeof el.form.requestSubmit==='function'){try{el.form.requestSubmit()}catch(_){}}return{ok:true,message:'已在 <'+el.tagName.toLowerCase()+'> 按下 '+rawSpec}},upload:function(o){var g=__g();if(g)return g;var tr=__tcResolveTarget({ref:o.ref,sel:o.sel,noun:'文件输入框',fb:'file'});if(tr.err)return{ok:false,message:tr.err};var el=tr.el;if(el.tagName==='LABEL'){var doc=el.ownerDocument||document,tid=el.getAttribute('for'),lnk=tid?doc.getElementById(tid):el.querySelector('input[type="file"]');if(lnk)el=lnk}if(el.tagName!=='INPUT'||(el.getAttribute('type')||'').toLowerCase()!=='file')return{ok:false,message:'目标元素不是 <input type="file">（实际为 <'+el.tagName.toLowerCase()+'>）。'};var payload=o.files||[],dt=new DataTransfer();for(var i=0;i<payload.length;i++){var f=payload[i],bin=atob(f.base64),bytes=new Uint8Array(bin.length);for(var j=0;j<bin.length;j++)bytes[j]=bin.charCodeAt(j);dt.items.add(new File([bytes],f.name,{type:f.mimeType||'application/octet-stream'}))}__tedcubHighlight(el,'AI · 上传','#0d9488');el.files=dt.files;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return{ok:true,message:'已向文件输入框注入 '+payload.length+' 个文件：'+payload.map(function(x){return x.name}).join(', ')}}};Object.defineProperty(window,'__tedcubDom',{value:api,configurable:true,enumerable:false,writable:true});return{ok:true,v:${BUILTIN_BROWSER_DOM_RUNTIME_VERSION}}})()`;

function buildPreloadedRuntimeCall(
  method: "click" | "hlOnly" | "type" | "hover" | "sel" | "key" | "upload",
  args: Record<string, unknown>,
): string {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    if (v !== undefined) clean[k] = v;
  }
  return `(function(){var d=window.__tedcubDom;return d&&d.v===${BUILTIN_BROWSER_DOM_RUNTIME_VERSION}?d.${method}(${JSON.stringify(clean)}):{__needRuntime:true}})()`;
}

function buildTargetResolverCall(opts: {
  ref?: number;
  selector?: string;
  x?: number;
  y?: number;
  xy?: boolean;
  noun?: string;
  fb?: "active" | "activeOrBody" | "file";
  req?: string;
}): string {
  const cfg: Record<string, unknown> = {};
  if (typeof opts.ref === "number") cfg.ref = opts.ref;
  if (opts.selector) cfg.sel = opts.selector;
  if (opts.xy && typeof opts.x === "number" && typeof opts.y === "number") {
    cfg.xy = true;
    cfg.x = opts.x;
    cfg.y = opts.y;
  }
  if (opts.noun) cfg.noun = opts.noun;
  if (opts.fb) cfg.fb = opts.fb;
  if (opts.req) cfg.req = opts.req;
  return `var __tr=__tcResolveTarget(${JSON.stringify(cfg)});if(__tr.err)return{ok:false,message:__tr.err};var el=__tr.el;`;
}

function wrapDomActionScript(opts: { checkHighRisk?: boolean; body: string }): string {
  const hrGuard = opts.checkHighRisk
    ? `var __hr=__tcCheckHighRiskUrl();if(__hr)return{ok:false,blockedBoundary:__hr.reason,url:__hr.url,message:__hr.message};`
    : "";
  return `(function(){${DOM_HELPERS_JS};${hrGuard}${opts.body}})()`;
}

export function buildClickScript(opts: {
  ref?: number;
  selector?: string;
  x?: number;
  y?: number;
  semiAuto?: boolean;
  usePreloadedRuntime?: boolean;
}): string {
  if (opts.usePreloadedRuntime) {
    return buildPreloadedRuntimeCall("click", {
      ref: opts.ref,
      sel: opts.selector,
      x: opts.x,
      y: opts.y,
      semiAuto: opts.semiAuto || undefined,
    });
  }
  const semiAutoCheck = opts.semiAuto
    ? `var __impactRe=new RegExp(${JSON.stringify(HIGH_IMPACT_TARGET_RE.source)},'i');var __t=(el.getAttribute&&(el.getAttribute('type')||'')).toLowerCase();var __probe=[el.innerText||'',(el.getAttribute&&el.getAttribute('aria-label'))||'',(el.getAttribute&&el.getAttribute('title'))||'',(el.getAttribute&&el.getAttribute('name'))||'',(el.getAttribute&&el.getAttribute('data-testid'))||'',typeof el.value==='string'?el.value:'',(el.tagName==='BUTTON'||el.tagName==='INPUT')&&__t==='submit'?'submit':''].join(' ').replace(/\\s+/g,' ').trim();if(__probe&&__impactRe.test(__probe)){try{el.scrollIntoView({behavior:'instant',block:'center'})}catch(_){}__tedcubHighlight(el,'AI 建议点击 · 请人工确认','#d97706');var __dl=(el.innerText||(el.getAttribute&&el.getAttribute('aria-label'))||el.tagName).replace(/\\s+/g,' ').trim().slice(0,60);return{ok:true,draftBlocked: true,label:__dl,url:String((typeof location!=='undefined'&&location&&location.href)||''),message:'检测到高影响交互目标（'+__dl+'），半自动共驾已高亮目标元素，请人工确认后点击。'}}`
    : "";
  return wrapDomActionScript({
    checkHighRisk: true,
    body: `${buildTargetResolverCall({ ...opts, xy: true, req: "click 需要提供 ref、selector 或 x+y。" })}${semiAutoCheck}try{el.scrollIntoView({behavior:'instant',block:'center'})}catch(_){}__tedcubHighlight(el,'AI · 点击','#4f46e5');try{el.click()}catch(e){return{ok:false,message:'点击异常: '+(e.message||e)}}var lbl=(el.innerText||el.getAttribute('aria-label')||el.tagName).replace(/\\s+/g,' ').trim().slice(0,60);return{ok:true,url:String((typeof location!=='undefined'&&location&&location.href)||''),message:'已点击 <'+el.tagName.toLowerCase()+'> '+lbl}`,
  });
}

export function buildHighlightOnlyScript(opts: {
  ref?: number;
  selector?: string;
  x?: number;
  y?: number;
  badge?: string;
  usePreloadedRuntime?: boolean;
}): string {
  if (opts.usePreloadedRuntime) {
    return buildPreloadedRuntimeCall("hlOnly", {
      ref: opts.ref,
      sel: opts.selector,
      x: opts.x,
      y: opts.y,
      badge: opts.badge,
    });
  }
  const badge = opts.badge || "AI 建议点击 · 请人工确认";
  return wrapDomActionScript({
    checkHighRisk: true,
    body: `${buildTargetResolverCall({ ...opts, xy: true, req: "高亮目标需要提供 ref、selector 或 x+y。" })}try{el.scrollIntoView({behavior:'instant',block:'center'})}catch(_){}__tedcubHighlight(el,${JSON.stringify(badge)},'#d97706');var lbl=(el.innerText||el.getAttribute('aria-label')||el.tagName).replace(/\\s+/g,' ').trim().slice(0,60);return{ok:true,message:'已高亮待确认 <'+el.tagName.toLowerCase()+'> '+lbl}`,
  });
}

export function buildTypeScript(opts: {
  ref?: number;
  selector?: string;
  text: string;
  submit?: boolean;
  draftBadge?: string;
  usePreloadedRuntime?: boolean;
}): string {
  if (opts.usePreloadedRuntime) {
    return buildPreloadedRuntimeCall("type", {
      ref: opts.ref,
      sel: opts.selector,
      text: opts.text,
      submit: opts.submit || undefined,
      badge: opts.draftBadge,
    });
  }
  const badge = opts.draftBadge || "AI · 输入";
  const badgeColor = opts.draftBadge ? "#d97706" : "#0ea5e9";
  const submitCode = `if (${opts.submit ? "true" : "false"}){el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true}));el.dispatchEvent(new KeyboardEvent('keypress',{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true}));el.dispatchEvent(new KeyboardEvent('keyup',{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true}));if(el.form&&typeof el.form.requestSubmit==='function'){try{el.form.requestSubmit()}catch(_){}}}`;
  return wrapDomActionScript({
    checkHighRisk: true,
    body: `${buildTargetResolverCall({ ref: opts.ref, selector: opts.selector, noun: "输入框", fb: "active" })}try{el.scrollIntoView({behavior:'instant',block:'center'})}catch(_){}__tedcubHighlight(el,${JSON.stringify(badge)},${JSON.stringify(badgeColor)});try{el.focus()}catch(_){}var text=${JSON.stringify(opts.text)};if('value' in el){var win=(el.ownerDocument&&el.ownerDocument.defaultView)||window;var proto=el.tagName==='TEXTAREA'?win.HTMLTextAreaElement.prototype:win.HTMLInputElement.prototype;var setter=Object.getOwnPropertyDescriptor(proto,'value')?.set;if(setter)setter.call(el,text);else el.value=text;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}))}else if(el.isContentEditable){var doc=el.ownerDocument||document;doc.execCommand('selectAll',false,null);doc.execCommand('insertText',false,text)}else{return{ok:false,message:'目标元素不支持文本输入: <'+el.tagName.toLowerCase()+'>'}}${submitCode}return{ok:true,message:'已输入 '+text.length+' 字符'+(${opts.submit ? "true" : "false"}?' 并提交':'')}`,
  });
}

export function buildHoverScript(opts: {
  ref?: number;
  selector?: string;
  x?: number;
  y?: number;
  usePreloadedRuntime?: boolean;
}): string {
  if (opts.usePreloadedRuntime) {
    return buildPreloadedRuntimeCall("hover", {
      ref: opts.ref,
      sel: opts.selector,
      x: opts.x,
      y: opts.y,
    });
  }
  return wrapDomActionScript({
    body: `${buildTargetResolverCall({ ...opts, xy: true, req: "hover 需要提供 ref、selector 或 x+y。" })}try{el.scrollIntoView({behavior:'instant',block:'center'})}catch(_){}__tedcubHighlight(el,'AI · 悬停','#8b5cf6');var r=el.getBoundingClientRect(),cx=r.left+r.width/2,cy=r.top+r.height/2,win=(el.ownerDocument&&el.ownerDocument.defaultView)||window,mo={bubbles:true,cancelable:true,view:win,clientX:cx,clientY:cy};try{if(typeof win.PointerEvent==='function'){el.dispatchEvent(new win.PointerEvent('pointerover',mo));el.dispatchEvent(new win.PointerEvent('pointerenter',Object.assign({},mo,{bubbles:false})));el.dispatchEvent(new win.PointerEvent('pointermove',mo))}el.dispatchEvent(new win.MouseEvent('mouseover',mo));el.dispatchEvent(new win.MouseEvent('mouseenter',Object.assign({},mo,{bubbles:false})));el.dispatchEvent(new win.MouseEvent('mousemove',mo))}catch(e){return{ok:false,message:'悬停事件异常: '+(e.message||e)}}var lbl=(el.innerText||el.getAttribute('aria-label')||el.tagName).replace(/\\s+/g,' ').trim().slice(0,60);return{ok:true,message:'已悬停 <'+el.tagName.toLowerCase()+'> '+lbl}`,
  });
}

export function buildSelectOptionScript(opts: {
  ref?: number;
  selector?: string;
  value?: string;
  index?: number;
  usePreloadedRuntime?: boolean;
}): string {
  if (opts.usePreloadedRuntime) {
    return buildPreloadedRuntimeCall("sel", {
      ref: opts.ref,
      sel: opts.selector,
      value: opts.value,
      index: opts.index,
    });
  }
  const pickCode =
    typeof opts.index === "number"
      ? `var idx=${Number(opts.index)};if(idx>=0&&idx<optsList.length)targetOpt=optsList[idx];`
      : `var want=${JSON.stringify(String(opts.value ?? "").trim())},wl=want.toLowerCase();targetOpt=optsList.find(function(o){return o.value===want})||optsList.find(function(o){return(o.text||'').trim()===want})||optsList.find(function(o){return o.value.toLowerCase()===wl||(o.text||'').trim().toLowerCase()===wl})||null;`;
  return wrapDomActionScript({
    checkHighRisk: true,
    body: `${buildTargetResolverCall({ ref: opts.ref, selector: opts.selector, noun: "下拉框", req: "select_option 需要提供 ref 或 selector。" })}if(el.tagName!=='SELECT')return{ok:false,message:'目标元素不是 <select> 下拉框（实际为 <'+el.tagName.toLowerCase()+'>）。自定义下拉组件请改用 click。'};var optsList=Array.from(el.options||[]);if(optsList.length===0)return{ok:false,message:'下拉框没有可选项。'};var targetOpt=null;${pickCode}if(!targetOpt)return{ok:false,message:'未找到匹配选项，可选前几项：'+optsList.slice(0,12).map(function(o){return(o.text||o.value).trim()}).join(' / ')};try{el.scrollIntoView({behavior:'instant',block:'center'})}catch(_){}__tedcubHighlight(el,'AI · 选择','#059669');var win=(el.ownerDocument&&el.ownerDocument.defaultView)||window,setter=Object.getOwnPropertyDescriptor(win.HTMLSelectElement.prototype,'value')?.set;if(setter)setter.call(el,targetOpt.value);else el.value=targetOpt.value;targetOpt.selected=true;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return{ok:true,message:'已选择：'+(targetOpt.text||targetOpt.value).trim()+' (value='+targetOpt.value+')'}`,
  });
}

export function buildPressKeyScript(opts: {
  ref?: number;
  selector?: string;
  key: string;
  usePreloadedRuntime?: boolean;
}): string {
  if (opts.usePreloadedRuntime) {
    return buildPreloadedRuntimeCall("key", {
      ref: opts.ref,
      sel: opts.selector,
      key: opts.key,
    });
  }
  const focusCode = typeof opts.ref === "number" || Boolean(opts.selector) ? `try{el.focus()}catch(_){}` : "";
  return wrapDomActionScript({
    checkHighRisk: true,
    body: `${buildTargetResolverCall({ ref: opts.ref, selector: opts.selector, fb: "activeOrBody" })}${focusCode}var rawSpec=${JSON.stringify(opts.key)},parts=rawSpec.split('+').map(function(s){return s.trim()}).filter(Boolean),ctrlKey=false,altKey=false,shiftKey=false,metaKey=false,mainKey=parts.length?parts[parts.length-1]:rawSpec;for(var i=0;i<parts.length-1;i++){var m=parts[i].toLowerCase();if(m==='ctrl'||m==='control')ctrlKey=true;else if(m==='alt'||m==='option')altKey=true;else if(m==='shift')shiftKey=true;else if(m==='meta'||m==='cmd'||m==='command'||m==='win')metaKey=true}var km={enter:['Enter','Enter',13],escape:['Escape','Escape',27],esc:['Escape','Escape',27],tab:['Tab','Tab',9],space:[' ','Space',32],backspace:['Backspace','Backspace',8],delete:['Delete','Delete',46],arrowdown:['ArrowDown','ArrowDown',40],arrowup:['ArrowUp','ArrowUp',38],arrowleft:['ArrowLeft','ArrowLeft',37],arrowright:['ArrowRight','ArrowRight',39],home:['Home','Home',36],end:['End','End',35],pageup:['PageUp','PageUp',33],pagedown:['PageDown','PageDown',34]},mp=km[mainKey.toLowerCase()],key=mp?mp[0]:mainKey,code=mp?mp[1]:(mainKey.length===1&&/[a-z]/i.test(mainKey)?'Key'+mainKey.toUpperCase():mainKey),kc=mp?mp[2]:(mainKey.length===1?mainKey.toUpperCase().charCodeAt(0):0);if(el!==document.body&&el!==document.documentElement)__tedcubHighlight(el,'AI · 按键 '+rawSpec,'#d97706');var win=(el.ownerDocument&&el.ownerDocument.defaultView)||window,ei={key:key,code:code,keyCode:kc,which:kc,ctrlKey:ctrlKey,altKey:altKey,shiftKey:shiftKey,metaKey:metaKey,bubbles:true,cancelable:true},nc=el.dispatchEvent(new win.KeyboardEvent('keydown',ei));if(key==='Enter'||(key.length===1&&!ctrlKey&&!altKey&&!metaKey))el.dispatchEvent(new win.KeyboardEvent('keypress',ei));el.dispatchEvent(new win.KeyboardEvent('keyup',ei));if(nc&&key==='Enter'&&!ctrlKey&&!altKey&&!metaKey&&el.tagName==='INPUT'&&el.form&&typeof el.form.requestSubmit==='function'){try{el.form.requestSubmit()}catch(_){}}return{ok:true,message:'已在 <'+el.tagName.toLowerCase()+'> 按下 '+rawSpec}`,
  });
}

export function buildUploadFileScript(opts: {
  ref?: number;
  selector?: string;
  files: Array<{ name: string; mimeType: string; base64: string; size: number }>;
  usePreloadedRuntime?: boolean;
}): string {
  if (opts.usePreloadedRuntime) {
    return buildPreloadedRuntimeCall("upload", {
      ref: opts.ref,
      sel: opts.selector,
      files: opts.files,
    });
  }
  return wrapDomActionScript({
    checkHighRisk: true,
    body: `${buildTargetResolverCall({ ref: opts.ref, selector: opts.selector, noun: "文件输入框", fb: "file" })}if(el.tagName==='LABEL'){var doc=el.ownerDocument||document,tid=el.getAttribute('for'),lnk=tid?doc.getElementById(tid):el.querySelector('input[type="file"]');if(lnk)el=lnk}if(el.tagName!=='INPUT'||(el.getAttribute('type')||'').toLowerCase()!=='file')return{ok:false,message:'目标元素不是 <input type="file">（实际为 <'+el.tagName.toLowerCase()+'>）。'};var payload=${JSON.stringify(opts.files)},dt=new DataTransfer();for(var i=0;i<payload.length;i++){var f=payload[i],bin=atob(f.base64),bytes=new Uint8Array(bin.length);for(var j=0;j<bin.length;j++)bytes[j]=bin.charCodeAt(j);dt.items.add(new File([bytes],f.name,{type:f.mimeType||'application/octet-stream'}))}__tedcubHighlight(el,'AI · 上传','#0d9488');el.files=dt.files;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return{ok:true,message:'已向文件输入框注入 '+payload.length+' 个文件：'+payload.map(function(x){return x.name}).join(', ')}`,
  });
}
