export type EvolutionCategory = "theme" | "perf" | "error" | "ux";
export type EvolutionSeverity = "P0" | "P1" | "P2";
export type EvolutionStatus = "open" | "ignored" | "dispatched";

export interface EvolutionProposal {
  id: string;
  fingerprint: string;
  category: EvolutionCategory;
  severity: EvolutionSeverity;
  title: string;
  titleEn: string;
  evidence: string;
  recommendation: string;
  recommendationEn: string;
  promptForAi: string;
  occurrences: number;
  status: EvolutionStatus;
  createdAt: string;
  updatedAt: string;
}

const STORAGE_KEY = "tedcub.evolution.proposals.v1";
const MAX_PROPOSALS = 80;
const COLD_BOOT_WINDOW_MS = 8000;

export interface LongTaskClassificationInput {
  name: string;
  duration: number;
  timeOriginElapsedMs: number;
  route?: string;
  lastAction?: string | null;
}

export interface LongTaskProposalSpec {
  fingerprint: string;
  category: "perf";
  severity: EvolutionSeverity;
  title: string;
  titleEn: string;
  evidence: string;
  recommendation: string;
  recommendationEn: string;
  promptForAi: string;
}

/**
 * Classifies a PerformanceLongTaskTiming entry into a deduplicated, actionable proposal,
 * or returns null for noise (third-party cross-origin iframes or sub-threshold jank).
 */
export function classifyLongTask(input: LongTaskClassificationInput): LongTaskProposalSpec | null {
  const { name, duration, timeOriginElapsedMs, route = "/", lastAction } = input;
  // Third-party cross-origin iframes are not Tedcub main-thread code; skip to prevent false alarms.
  if (name && name.startsWith("cross-origin")) {
    return null;
  }
  const rounded = Math.round(duration);
  if (rounded < 220) return null;

  const triggerPart = lastAction ? `, trigger=${lastAction}` : "";
  if (timeOriginElapsedMs < COLD_BOOT_WINDOW_MS) {
    if (rounded < 350) return null;
    return {
      fingerprint: "perf:cold-boot",
      category: "perf",
      severity: rounded >= 800 ? "P1" : "P2",
      title: `应用冷启动长任务 (${rounded}ms)`,
      titleEn: `Cold-boot long task (${rounded}ms)`,
      evidence: `duration=${rounded}ms, phase=cold-boot(${Math.round(timeOriginElapsedMs)}ms), name=${name || "self"}, route=${route}`,
      recommendation: "排查首屏挂载时的同步初始化、大体积本地存储解析或重组件同步渲染，将非关键副作用延后到 requestIdleCallback 或 React.lazy 分包。",
      recommendationEn: "Defer non-critical mount effects and heavy localStorage parsing to requestIdleCallback or React.lazy chunks.",
      promptForAi: `应用冷启动阶段监测到主线程长任务 ${rounded}ms（启动后 ${Math.round(timeOriginElapsedMs)}ms，页面 ${route}），请排查首屏挂载阻塞并优化。`,
    };
  }

  const isSevere = rounded >= 500;
  return {
    fingerprint: isSevere ? "perf:longtask:severe" : "perf:longtask:moderate",
    category: "perf",
    severity: isSevere ? "P1" : "P2",
    title: isSevere ? `主线程严重卡顿 (${rounded}ms)` : `主线程卡顿 (${rounded}ms)`,
    titleEn: isSevere ? `Severe main-thread jank (${rounded}ms)` : `Main-thread jank (${rounded}ms)`,
    evidence: `duration=${rounded}ms, name=${name || "self"}${triggerPart}, route=${route}`,
    recommendation: "排查大列表同步渲染、高频状态更新或未包裹 startTransition 的视图切换，考虑虚拟列表 / useMemo / 延后空闲任务。",
    recommendationEn: "Profile heavy synchronous renders or view switches; consider virtualization, useMemo, or startTransition.",
    promptForAi: `交互运行中监测到主线程${isSevere ? "严重" : ""}卡顿 ${rounded}ms（${lastAction ? `触发操作：${lastAction}，` : ""}页面 ${route}），请帮我排查并优化渲染性能瓶颈。`,
  };
}

export function sanitizeLoadedProposals(raw: EvolutionProposal[]): EvolutionProposal[] {
  return raw
    .filter((p) => {
      if (!p || typeof p.fingerprint !== "string") return false;
      // Drop legacy false positives from third-party cross-origin iframes.
      if (typeof p.evidence === "string" && p.evidence.includes("cross-origin-")) return false;
      // Drop legacy 100ms-bucketed longtask cards superseded by perf:cold-boot / perf:longtask:moderate|severe.
      if (/^perf:longtask:\d+$/.test(p.fingerprint)) return false;
      return true;
    })
    .slice(0, MAX_PROPOSALS);
}

type Listener = (proposals: EvolutionProposal[]) => void;

export function parseRgbColor(raw: string): { r: number; g: number; b: number; a: number } | null {
  const m = raw
    .trim()
    .match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/i);
  if (!m) return null;
  return {
    r: Math.max(0, Math.min(255, Number(m[1]))),
    g: Math.max(0, Math.min(255, Number(m[2]))),
    b: Math.max(0, Math.min(255, Number(m[3]))),
    a: m[4] === undefined ? 1 : Math.max(0, Math.min(1, Number(m[4]))),
  };
}

function relativeLuminance(r: number, g: number, b: number): number {
  const toLin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
}

export function contrastRatio(
  fg: { r: number; g: number; b: number },
  bg: { r: number; g: number; b: number },
): number {
  const l1 = relativeLuminance(fg.r, fg.g, fg.b);
  const l2 = relativeLuminance(bg.r, bg.g, bg.b);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

class EvolutionProbeEngine {
  private proposals: EvolutionProposal[] = [];
  private listeners = new Set<Listener>();
  private started = false;
  private clickHistory: Array<{ targetKey: string; ts: number }> = [];
  private lastUserAction: { label: string; ts: number } | null = null;

  constructor() {
    this.load();
  }

  private load() {
    try {
      const raw = typeof localStorage !== "undefined" ? localStorage.getItem(STORAGE_KEY) : null;
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const cleaned = sanitizeLoadedProposals(parsed);
        this.proposals = cleaned;
        if (cleaned.length !== parsed.length) {
          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(cleaned));
          } catch {
            // ignore quota errors
          }
        }
      }
    } catch {
      this.proposals = [];
    }
  }

  private persist() {
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.proposals.slice(0, MAX_PROPOSALS)));
      }
    } catch {
      // ignore quota errors
    }
    const snap = this.list();
    for (const fn of this.listeners) fn(snap);
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    fn(this.list());
    return () => this.listeners.delete(fn);
  }

  list(): EvolutionProposal[] {
    return this.proposals.map((p) => ({ ...p }));
  }

  record(input: {
    fingerprint: string;
    category: EvolutionCategory;
    severity: EvolutionSeverity;
    title: string;
    titleEn: string;
    evidence: string;
    recommendation: string;
    recommendationEn: string;
    promptForAi: string;
  }): EvolutionProposal {
    const now = new Date().toISOString();
    const existing = this.proposals.find((p) => p.fingerprint === input.fingerprint);
    if (existing) {
      existing.occurrences += 1;
      existing.evidence = input.evidence;
      existing.updatedAt = now;
      if (input.severity === "P0") existing.severity = "P0";
      this.persist();
      return { ...existing };
    }
    const created: EvolutionProposal = {
      id: `evo_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      fingerprint: input.fingerprint,
      category: input.category,
      severity: input.severity,
      title: input.title,
      titleEn: input.titleEn,
      evidence: input.evidence,
      recommendation: input.recommendation,
      recommendationEn: input.recommendationEn,
      promptForAi: input.promptForAi,
      occurrences: 1,
      status: "open",
      createdAt: now,
      updatedAt: now,
    };
    this.proposals.unshift(created);
    if (this.proposals.length > MAX_PROPOSALS) {
      this.proposals = this.proposals.slice(0, MAX_PROPOSALS);
    }
    this.persist();
    return { ...created };
  }

  setStatus(id: string, status: EvolutionStatus) {
    const item = this.proposals.find((p) => p.id === id);
    if (!item) return;
    item.status = status;
    item.updatedAt = new Date().toISOString();
    this.persist();
  }

  clearAll() {
    this.proposals = [];
    this.persist();
  }

  /**
   * Scans visible DOM containers/inputs for dark-mode white flashes or WCAG contrast < 3.0.
   */
  scanCurrentPageThemeAndLayout(): number {
    if (typeof document === "undefined" || typeof window === "undefined") return 0;
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    const skin = document.documentElement.getAttribute("data-skin") || (isDark ? "dark" : "light");
    const candidates = document.querySelectorAll<HTMLElement>(
      "input, textarea, select, button, [role='dialog'], aside, section",
    );
    let found = 0;
    const maxCheck = Math.min(candidates.length, 240);
    for (let i = 0; i < maxCheck; i++) {
      const el = candidates[i];
      if (!el.offsetParent) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 24 || rect.height < 18) continue;
      const style = window.getComputedStyle(el);
      const bg = parseRgbColor(style.backgroundColor);
      const fg = parseRgbColor(style.color);
      if (!bg || !fg || bg.a < 0.7) continue;

      const label =
        el.getAttribute("aria-label") ||
        el.getAttribute("placeholder") ||
        el.tagName.toLowerCase() + (el.className && typeof el.className === "string" ? `.${el.className.split(/\s+/)[0]}` : "");

      // 1) Pure white large surface in dark mode
      if (isDark && rect.width >= 220 && rect.height >= 120 && bg.r >= 245 && bg.g >= 245 && bg.b >= 245) {
        this.record({
          fingerprint: `theme:white-surface:${skin}:${label.slice(0, 40)}`,
          category: "theme",
          severity: "P0",
          title: `暗色皮肤下检测到纯白大面积表面 (${label.slice(0, 32)})`,
          titleEn: `Bright white surface detected in dark skin (${label.slice(0, 32)})`,
          evidence: `skin=${skin}, element=${label}, bg=${style.backgroundColor}, size=${Math.round(rect.width)}x${Math.round(rect.height)}`,
          recommendation: "将该容器的背景色替换为 var(--tc-surface) 或 var(--tc-surface-elevated)，边框使用 var(--tc-border)。",
          recommendationEn: "Replace hardcoded white background with var(--tc-surface) or var(--tc-surface-elevated) and var(--tc-border).",
          promptForAi: `请修复当前暗色皮肤 (${skin}) 下组件 ${label} 出现纯白背景 (${style.backgroundColor}, ${Math.round(rect.width)}x${Math.round(rect.height)}) 的问题，将其迁移到 --tc-surface / --tc-ink 语义变量。`,
        });
        found += 1;
        continue;
      }

      // 2) Low contrast text on opaque background
      const ratio = contrastRatio(fg, bg);
      if (ratio < 2.6 && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "BUTTON")) {
        this.record({
          fingerprint: `theme:low-contrast:${skin}:${label.slice(0, 40)}`,
          category: "theme",
          severity: "P1",
          title: `控件文字对比度偏低 (${ratio.toFixed(1)}:1 · ${label.slice(0, 28)})`,
          titleEn: `Low text contrast (${ratio.toFixed(1)}:1 · ${label.slice(0, 28)})`,
          evidence: `skin=${skin}, element=${label}, fg=${style.color}, bg=${style.backgroundColor}, contrast=${ratio.toFixed(2)}:1`,
          recommendation: "使用 var(--tc-input-bg) + var(--tc-input-text) 或 var(--tc-ink) 保证对比度 >= 4.5:1。",
          recommendationEn: "Use var(--tc-input-bg) + var(--tc-input-text) or var(--tc-ink) to achieve >= 4.5:1 contrast.",
          promptForAi: `请修复皮肤 (${skin}) 下控件 ${label} 文字对比度过低的问题（当前 ${ratio.toFixed(2)}:1，fg=${style.color}, bg=${style.backgroundColor}），改为使用 --tc-input-bg / --tc-input-text。`,
        });
        found += 1;
      }
    }
    return found;
  }

  start(): () => void {
    if (this.started || typeof window === "undefined") return () => {};
    this.started = true;

    const onError = (ev: ErrorEvent) => {
      const msg = (ev.message || "Unknown error").slice(0, 140);
      const loc = ev.filename ? `${ev.filename.split("/").pop()}:${ev.lineno}` : "runtime";
      this.record({
        fingerprint: `error:${loc}:${msg.slice(0, 60)}`,
        category: "error",
        severity: "P0",
        title: `运行时未捕获异常 (${loc})`,
        titleEn: `Uncaught runtime error (${loc})`,
        evidence: `${msg} @ ${loc}`,
        recommendation: "检查该位置空值边界并补充 ErrorBoundary / 防御性校验与单元测试。",
        recommendationEn: "Add null guards, error boundary handling, and a regression test at this callsite.",
        promptForAi: `程序运行中捕获到未处理异常：${msg} (${loc})。请定位根因、修复并补充回归单测。`,
      });
    };

    const onRejection = (ev: PromiseRejectionEvent) => {
      const reason = String((ev.reason as Error)?.message || ev.reason || "Unhandled rejection").slice(0, 140);
      // Ignore transient local network disconnects / aborted requests (e.g. during core hot-restart).
      if (/^(?:Failed to fetch|Load failed|NetworkError|The user aborted a request|AbortError)/i.test(reason.trim())) {
        return;
      }
      this.record({
        fingerprint: `rejection:${reason.slice(0, 60)}`,
        category: "error",
        severity: "P1",
        title: `未处理的异步 Promise 拒绝`,
        titleEn: `Unhandled Promise rejection`,
        evidence: reason,
        recommendation: "为该异步调用补充 catch 与用户可读的错误提示或自动降级。",
        recommendationEn: "Handle rejection with user-facing feedback or graceful fallback.",
        promptForAi: `程序运行中出现未处理的 Promise Rejection：${reason}。请排查调用链并补充优雅降级与错误提示。`,
      });
    };

    const onClick = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (!target) return;
      const btn = target.closest("button, a, [role='button']") as HTMLElement | null;
      if (!btn) return;
      const key = (btn.getAttribute("aria-label") || btn.textContent || btn.tagName).trim().slice(0, 40);
      if (!key) return;
      const now = Date.now();
      this.lastUserAction = { label: `点击「${key}」`, ts: now };
      this.clickHistory.push({ targetKey: key, ts: now });
      this.clickHistory = this.clickHistory.filter((c) => now - c.ts <= 1600);
      const hits = this.clickHistory.filter((c) => c.targetKey === key).length;
      if (hits >= 4) {
        this.clickHistory = this.clickHistory.filter((c) => c.targetKey !== key);
        this.record({
          fingerprint: `ux:rage-click:${key}`,
          category: "ux",
          severity: "P2",
          title: `检测到高频重复点击（可能无反馈或卡顿）:「${key}」`,
          titleEn: `Rage-click detected on "${key}"`,
          evidence: `用户在 1.6 秒内连续点击「${key}」${hits} 次`,
          recommendation: "检查该按钮是否缺少点击即时反馈（Loading 态 / Toast 提示）或事件被遮罩拦截。",
          recommendationEn: "Ensure this control gives immediate visual/loading feedback or check if clicks are swallowed.",
          promptForAi: `检测到用户短时间内连续 4 次点击「${key}」，可能存在无反馈、卡顿或点击失效问题。请检查该按钮交互并优化响应反馈。`,
        });
      }
    };

    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    window.addEventListener("click", onClick, true);

    let perfObserver: PerformanceObserver | null = null;
    try {
      if (typeof PerformanceObserver !== "undefined") {
        perfObserver = new PerformanceObserver((list) => {
          const nowMs = Date.now();
          const recentAction =
            this.lastUserAction && nowMs - this.lastUserAction.ts <= 3000
              ? this.lastUserAction.label
              : null;
          const elapsed = typeof performance !== "undefined" ? performance.now() : COLD_BOOT_WINDOW_MS;
          for (const entry of list.getEntries()) {
            const spec = classifyLongTask({
              name: entry.name || "self",
              duration: entry.duration,
              timeOriginElapsedMs: elapsed,
              route: window.location.hash || "/",
              lastAction: recentAction,
            });
            if (spec) {
              this.record(spec);
            }
          }
        });
        perfObserver.observe({ entryTypes: ["longtask"] });
      }
    } catch {
      // longtask observer unsupported in this environment
    }

    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
      window.removeEventListener("click", onClick, true);
      try { perfObserver?.disconnect(); } catch { /* ignore */ }
      this.started = false;
    };
  }
}

export const evolutionProbes = new EvolutionProbeEngine();
