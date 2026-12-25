/**
 * Non-mouse-hijacking, NOCA-inspired desktop control bus for `cua-driver`.
 *
 * Design invariants:
 * 1. Zero physical cursor hijack in default `semantic-only` mode: bare coordinate pointer
 *    actions (`click({ x, y })`, `move`, `drag`) are rejected before IPC unless routed to an
 *    isolated virtual desktop/session (`isolatedSessionId`) or explicitly unlocked.
 * 2. Observation-bound execution (`snapshot_id` / `state_hash`): tracks window snapshots
 *    and rejects stale or superseded `element_token`s locally in <1ms before calling the driver.
 * 3. Action Graph batching & snapshot caching (`run_action_graph`): resolves declarative
 *    multi-step UI queries against a single `get_window_state` snapshot, eliminating
 *    screenshot-VLM-click round trips.
 */

export type DesktopControlMode = "semantic-only" | "isolated-only" | "full";

export interface ParsedElementEntry {
  element_token: string;
  snapshot_id: string;
  role?: string;
  label?: string;
  value?: string;
  enabled?: boolean;
}

export interface WindowObservation {
  snapshotId: string;
  stateHash: string;
  pid?: number;
  windowId?: string | number;
  appName?: string;
  title?: string;
  observedAt: number;
  elements: ParsedElementEntry[];
}

export interface ActionGraphStep {
  action: "click" | "set_value" | "type_text" | "scroll" | "press_key";
  query?: string;
  role?: string;
  element_token?: string;
  value?: string;
  text?: string;
  amount?: number;
  direction?: string;
  key?: string;
  modifiers?: string[];
}

export interface CuaGuardStats {
  mode: DesktopControlMode;
  totalCalls: number;
  blockedCursorHijacks: number;
  blockedBrowserFallback: number;
  blockedStaleTokens: number;
  cacheHits: number;
  actionGraphRuns: number;
  ipcCallsSaved: number;
}

export type DriverCallFn = (tool: string, args: Record<string, unknown>) => Promise<{ ok: boolean; text: string }>;

const POINTER_TOOLS = new Set([
  "click",
  "double_click",
  "right_click",
  "middle_click",
  "mouse_move",
  "move",
  "move_to",
  "drag",
  "scroll",
]);

const ELEMENT_BOUND_TOOLS = new Set(["click", "set_value", "type_text", "scroll"]);

const BROWSER_APP_RE = /\b(?:chrome|chromium|msedge|edge|brave|firefox|arc|safari)\b/i;

const TOKEN_RE = /^([a-zA-Z0-9_-]{2,32}):(\d{1,6})$/;

export function fnv1aHash(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

function hasRawCoordinates(args: Record<string, unknown>): boolean {
  const keys = ["x", "y", "start_x", "start_y", "end_x", "end_y", "coordinate", "coords"];
  return keys.some((k) => args[k] !== undefined && args[k] !== null);
}

/** Extract `snapshot_id`, window metadata, and elements from `cua-driver` text or JSON output. */
export function parseWindowObservation(
  rawText: string,
  args: Record<string, unknown> = {},
  now = Date.now(),
): WindowObservation | null {
  const text = String(rawText || "").trim();
  if (!text) return null;

  let snapshotId = "";
  let appName: string | undefined;
  let title: string | undefined;
  const elements: ParsedElementEntry[] = [];

  if (text.startsWith("{") || text.startsWith("[")) {
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      if (typeof parsed.snapshot_id === "string") snapshotId = parsed.snapshot_id;
      if (typeof parsed.app_name === "string") appName = parsed.app_name;
      if (typeof parsed.title === "string") title = parsed.title;
      const list = Array.isArray(parsed.elements) ? parsed.elements : [];
      for (const el of list) {
        if (!el || typeof el !== "object") continue;
        const rec = el as Record<string, unknown>;
        const tok = typeof rec.element_token === "string" ? rec.element_token : "";
        const m = TOKEN_RE.exec(tok);
        if (m && !snapshotId) snapshotId = m[1];
        if (tok) {
          elements.push({
            element_token: tok,
            snapshot_id: m ? m[1] : snapshotId,
            role: typeof rec.role === "string" ? rec.role : undefined,
            label: typeof rec.label === "string" ? rec.label : typeof rec.name === "string" ? rec.name : undefined,
            value: typeof rec.value === "string" ? rec.value : undefined,
            enabled: typeof rec.enabled === "boolean" ? rec.enabled : undefined,
          });
        }
      }
    } catch {
      /* fall through to text parser */
    }
  }

  if (elements.length === 0) {
    // Parse compact text tree lines like: `[s000b:12] Button "Save"` or `element_token=s000b:12 role=Button label="Save"`
    const snapMatch = /snapshot_id["':=\s]+([a-zA-Z0-9_-]{2,32})/i.exec(text);
    if (snapMatch) snapshotId = snapMatch[1];

    for (const line of text.split(/\r?\n/)) {
      const tokMatch = /\b([a-zA-Z0-9_-]{2,32}:\d{1,6})\b/.exec(line);
      if (!tokMatch) continue;
      const tok = tokMatch[1];
      const parts = TOKEN_RE.exec(tok);
      if (parts && !snapshotId) snapshotId = parts[1];
      const roleMatch = /(?:role[=:\s]+|\]\s*)([A-Za-z][A-Za-z0-9_-]{1,32})/.exec(line);
      const labelMatch = /"([^"]{1,160})"/.exec(line);
      elements.push({
        element_token: tok,
        snapshot_id: parts ? parts[1] : snapshotId,
        role: roleMatch?.[1],
        label: labelMatch?.[1],
      });
    }
  }

  if (!snapshotId && elements.length === 0) return null;

  const pid = typeof args.pid === "number" ? args.pid : undefined;
  const windowId =
    typeof args.window_id === "string" || typeof args.window_id === "number" ? args.window_id : undefined;
  const signature = `${appName || ""}|${title || ""}|${elements.map((e) => `${e.role || ""}:${e.label || ""}`).join(";")}`;

  return {
    snapshotId: snapshotId || elements[0]?.snapshot_id || "unknown",
    stateHash: fnv1aHash(signature),
    pid,
    windowId,
    appName,
    title,
    observedAt: now,
    elements,
  };
}

export class CuaControlBus {
  private mode: DesktopControlMode;
  private snapshotTtlMs: number;
  private now: () => number;
  private snapshots = new Map<string, WindowObservation>();
  private latestByWindow = new Map<string, string>();
  private hasObserved = false;
  private stats: CuaGuardStats;

  constructor(opts?: {
    mode?: DesktopControlMode;
    snapshotTtlMs?: number;
    now?: () => number;
  }) {
    this.mode = opts?.mode || "semantic-only";
    this.snapshotTtlMs = opts?.snapshotTtlMs ?? 30_000;
    this.now = opts?.now || Date.now;
    this.stats = {
      mode: this.mode,
      totalCalls: 0,
      blockedCursorHijacks: 0,
      blockedBrowserFallback: 0,
      blockedStaleTokens: 0,
      cacheHits: 0,
      actionGraphRuns: 0,
      ipcCallsSaved: 0,
    };
  }

  setMode(mode: DesktopControlMode): void {
    this.mode = mode;
    this.stats.mode = mode;
  }

  getStats(): CuaGuardStats {
    return { ...this.stats };
  }

  private windowKey(pid?: number, windowId?: string | number): string | null {
    if (pid === undefined && windowId === undefined) return null;
    return `${pid ?? "*"}::${windowId ?? "*"}`;
  }

  private pruneExpired(): void {
    const t = this.now();
    for (const [id, obs] of this.snapshots.entries()) {
      if (t - obs.observedAt > this.snapshotTtlMs) {
        this.snapshots.delete(id);
      }
    }
    if (this.snapshots.size > 64) {
      const oldest = Array.from(this.snapshots.entries()).sort((a, b) => a[1].observedAt - b[1].observedAt);
      for (let i = 0; i < oldest.length - 64; i += 1) {
        this.snapshots.delete(oldest[i][0]);
      }
    }
  }

  /** Pre-flight NOCA-style guard before forwarding any call to `cua-driver`. */
  validateBeforeCall(tool: string, args: Record<string, unknown>): { ok: true } | { ok: false; text: string } {
    const t = tool.trim();
    const isolated = typeof args.isolatedSessionId === "string" && args.isolatedSessionId.trim().length > 0;

    if (this.mode === "isolated-only" && POINTER_TOOLS.has(t) && !isolated) {
      this.stats.blockedCursorHijacks += 1;
      this.stats.ipcCallsSaved += 1;
      return {
        ok: false,
        text: "[CuaGuard] 当前为 isolated-only 模式：禁止在用户主桌面执行物理指针操作，请传入 isolatedSessionId 路由到隔离桌面/沙箱会话。",
      };
    }

    // 1. Block bare coordinate pointer hijacking in semantic-only mode unless isolated
    const hasToken = typeof args.element_token === "string" && args.element_token.trim().length > 0;
    if (this.mode === "semantic-only" && POINTER_TOOLS.has(t) && !hasToken && !isolated) {
      if (hasRawCoordinates(args) || t === "mouse_move" || t === "move" || t === "move_to" || t === "drag") {
        this.stats.blockedCursorHijacks += 1;
        this.stats.ipcCallsSaved += 1;
        return {
          ok: false,
          text:
            `[CuaGuard] 已拦截可能抢占用户物理鼠标的坐标操作 (${t})。` +
            `请改用无光标语义操作：1) 调用 get_window_state 获取 element_token（或用 run_action_graph 批量语义执行）；` +
            `2) 浏览器页面请改用 agentlimb；3) 若必须使用坐标拖拽，请传入 isolatedSessionId 在隔离桌面执行。`,
        };
      }
    }

    // 2. Reject browser set_value / coordinate fallback when target window is known to be a browser
    const wKey = this.windowKey(
      typeof args.pid === "number" ? args.pid : undefined,
      typeof args.window_id === "string" || typeof args.window_id === "number" ? args.window_id : undefined,
    );
    if (wKey && ELEMENT_BOUND_TOOLS.has(t) && t === "set_value") {
      const latestSnapId = this.latestByWindow.get(wKey);
      const latestObs = latestSnapId ? this.snapshots.get(latestSnapId) : undefined;
      if (latestObs?.appName && BROWSER_APP_RE.test(latestObs.appName)) {
        this.stats.blockedBrowserFallback += 1;
        this.stats.ipcCallsSaved += 1;
        return {
          ok: false,
          text: `[CuaGuard] 目标窗口 (${latestObs.appName}) 为浏览器，禁止用 cua-driver:set_value 降级操作，请改用 agentlimb。`,
        };
      }
    }

    // 3. Observation-bound `element_token` & `expected_state_hash` stale check
    if (hasToken && ELEMENT_BOUND_TOOLS.has(t)) {
      const token = String(args.element_token).trim();
      const match = TOKEN_RE.exec(token);
      if (!match) {
        this.stats.blockedStaleTokens += 1;
        this.stats.ipcCallsSaved += 1;
        return {
          ok: false,
          text: `[CuaGuard] 非法 element_token 格式 (${token})，必须为 "<snapshot_id>:<row>"。`,
        };
      }
      const snapId = match[1];
      const obs = this.snapshots.get(snapId);
      const expired = obs ? this.now() - obs.observedAt > this.snapshotTtlMs : false;
      this.pruneExpired();
      if (expired || (!obs && this.hasObserved)) {
        this.stats.blockedStaleTokens += 1;
        this.stats.ipcCallsSaved += 1;
        return {
          ok: false,
          text: `[CuaGuard] element_token (${token}) 所属快照 ${snapId} 已过期或不存在，已阻止盲点；请重新调用 get_window_state。`,
        };
      }
      if (obs) {
        const key = this.windowKey(obs.pid, obs.windowId);
        const latest = key ? this.latestByWindow.get(key) : undefined;
        if (latest && latest !== snapId) {
          this.stats.blockedStaleTokens += 1;
          this.stats.ipcCallsSaved += 1;
          return {
            ok: false,
            text: `[CuaGuard] 检测到界面状态漂移（${snapId} 已被 ${latest} 取代），已拒绝陈旧操作 (TOCTOU guard)。`,
          };
        }
        if (typeof args.expected_state_hash === "string" && args.expected_state_hash !== obs.stateHash) {
          this.stats.blockedStaleTokens += 1;
          this.stats.ipcCallsSaved += 1;
          return {
            ok: false,
            text: `[CuaGuard] state_hash 不匹配（期望 ${args.expected_state_hash}，当前 ${obs.stateHash}），已拒绝操作。`,
          };
        }
      }
    }

    return { ok: true };
  }

  recordObservation(tool: string, args: Record<string, unknown>, rawText: string): void {
    if (tool !== "get_window_state" && tool !== "get_desktop_state") return;
    const obs = parseWindowObservation(rawText, args, this.now());
    if (!obs) return;
    this.hasObserved = true;
    this.snapshots.set(obs.snapshotId, obs);
    const key = this.windowKey(obs.pid, obs.windowId);
    if (key) this.latestByWindow.set(key, obs.snapshotId);
    this.pruneExpired();
  }

  /** Execute a tool or meta-tool (`run_action_graph`, `get_guard_stats`) through the guard bus. */
  async execute(
    tool: string,
    args: Record<string, unknown>,
    driverCall: DriverCallFn,
  ): Promise<{ ok: boolean; text: string }> {
    this.stats.totalCalls += 1;

    if (tool === "get_guard_stats") {
      return { ok: true, text: JSON.stringify(this.getStats(), null, 2) };
    }

    if (tool === "run_action_graph") {
      return this.runActionGraph(args, driverCall);
    }

    const guard = this.validateBeforeCall(tool, args);
    if (!guard.ok) return guard;

    const cleanArgs = { ...args };
    delete cleanArgs.expected_state_hash;
    delete cleanArgs.isolatedSessionId;

    const res = await driverCall(tool, cleanArgs);
    if (res.ok) {
      this.recordObservation(tool, args, res.text);
    }
    return res;
  }

  /**
   * Batch-resolve declarative UI queries against a single `get_window_state` snapshot
   * (or fresh cached snapshot) and execute without VLM/cursor round-trips.
   */
  private async runActionGraph(
    args: Record<string, unknown>,
    driverCall: DriverCallFn,
  ): Promise<{ ok: boolean; text: string }> {
    this.stats.actionGraphRuns += 1;
    const steps = Array.isArray(args.steps) ? (args.steps as ActionGraphStep[]) : [];
    if (steps.length === 0) {
      return { ok: false, text: "[CuaGuard] run_action_graph 需要非空 steps 数组。" };
    }

    const pid = typeof args.pid === "number" ? args.pid : undefined;
    const windowId =
      typeof args.window_id === "string" || typeof args.window_id === "number" ? args.window_id : undefined;
    const cacheMaxAgeMs = typeof args.cache_max_age_ms === "number" ? Math.max(0, args.cache_max_age_ms) : 1500;
    const wKey = this.windowKey(pid, windowId);
    const latestId = wKey ? this.latestByWindow.get(wKey) : undefined;
    let obs = latestId ? this.snapshots.get(latestId) : undefined;

    if (obs && this.now() - obs.observedAt <= cacheMaxAgeMs) {
      this.stats.cacheHits += 1;
      this.stats.ipcCallsSaved += 1;
    } else {
      const stateArgs: Record<string, unknown> = {};
      if (pid !== undefined) stateArgs.pid = pid;
      if (windowId !== undefined) stateArgs.window_id = windowId;
      const stateRes = await driverCall("get_window_state", stateArgs);
      if (!stateRes.ok) return stateRes;
      this.recordObservation("get_window_state", stateArgs, stateRes.text);
      obs = parseWindowObservation(stateRes.text, stateArgs, this.now()) ?? undefined;
    }

    if (!obs) {
      return { ok: false, text: "[CuaGuard] 无法解析窗口状态快照，无法执行 Action Graph。" };
    }
    if (typeof args.expected_state_hash === "string" && args.expected_state_hash !== obs.stateHash) {
      this.stats.blockedStaleTokens += 1;
      return {
        ok: false,
        text: `[CuaGuard] Action Graph state_hash 不匹配（期望 ${args.expected_state_hash}，当前 ${obs.stateHash}）。`,
      };
    }

    // Atomic pre-flight resolution of every query before mutating any UI state
    const resolved: Array<{ step: ActionGraphStep; token?: string }> = [];
    for (let i = 0; i < steps.length; i += 1) {
      const step = steps[i];
      if (step.action === "press_key") {
        resolved.push({ step });
        continue;
      }
      let token = step.element_token;
      if (!token && step.query) {
        const q = step.query.toLowerCase();
        const role = step.role?.toLowerCase();
        const hit = obs.elements.find((e) => {
          const labelOk = (e.label || "").toLowerCase().includes(q);
          const roleOk = !role || (e.role || "").toLowerCase() === role;
          return labelOk && roleOk;
        });
        token = hit?.element_token;
      }
      if (!token) {
        return {
          ok: false,
          text: `[CuaGuard] Action Graph 第 ${i + 1} 步未匹配到控件（query=${step.query || ""}, role=${step.role || ""}），已中止执行，未产生任何副作用。`,
        };
      }
      resolved.push({ step, token });
    }

    const results: Array<{ index: number; action: string; ok: boolean; text: string }> = [];
    for (let i = 0; i < resolved.length; i += 1) {
      const { step, token } = resolved[i];
      const stepArgs: Record<string, unknown> = {
        ...(pid !== undefined ? { pid } : {}),
        ...(windowId !== undefined ? { window_id: windowId } : {}),
        ...(token ? { element_token: token } : {}),
        ...(step.value !== undefined ? { value: step.value } : {}),
        ...(step.text !== undefined ? { text: step.text } : {}),
        ...(step.amount !== undefined ? { amount: step.amount } : {}),
        ...(step.direction !== undefined ? { direction: step.direction } : {}),
        ...(step.key !== undefined ? { key: step.key } : {}),
        ...(step.modifiers !== undefined ? { modifiers: step.modifiers } : {}),
      };
      const guard = this.validateBeforeCall(step.action, stepArgs);
      if (!guard.ok) return guard;
      const r = await driverCall(step.action, stepArgs);
      results.push({ index: i, action: step.action, ok: r.ok, text: r.text });
      if (!r.ok) {
        return {
          ok: false,
          text: JSON.stringify({ stateHash: obs.stateHash, snapshotId: obs.snapshotId, completed: results }, null, 2),
        };
      }
    }
    this.stats.ipcCallsSaved += Math.max(0, steps.length - 1);
    return {
      ok: true,
      text: JSON.stringify({ stateHash: obs.stateHash, snapshotId: obs.snapshotId, completed: results }, null, 2),
    };
  }
}
