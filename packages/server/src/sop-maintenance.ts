import fs from "node:fs";
import path from "node:path";
import {
  buildSopMaintenancePrompt,
  inspectSopTopology,
  type InspectSopTopologyOptions,
  type SopKernel,
  type SopTopologyReport,
} from "@chat-sop/sop-kernel";

export type SopMaintenanceInterval = "weekly" | "biweekly" | "monthly" | "manual";
export type SopMaintenanceDeliveryMode = "notify_only" | "dispatch_partner";
export type SopMaintenanceStatus = "never" | "healthy" | "attention" | "disconnected";

export interface SopMaintenanceConfig {
  enabled: boolean;
  interval: SopMaintenanceInterval;
  deliveryMode: SopMaintenanceDeliveryMode;
  targetPersonaId: string | null;
  lastCheckAt: string | null;
  lastStatus: SopMaintenanceStatus;
  lastIssueCount: number;
  lastSummary: string;
  lastDispatchedAt: string | null;
  nextDueAt: string | null;
  updatedAt: string;
}

export interface SopMaintenanceCheckOutcome {
  report: SopTopologyReport;
  config: SopMaintenanceConfig;
  prompt: string;
  skippedZeroToken: boolean;
  dispatchedRoomId: string | null;
}

const INTERVAL_MS: Record<Exclude<SopMaintenanceInterval, "manual">, number> = {
  weekly: 7 * 24 * 60 * 60 * 1000,
  biweekly: 14 * 24 * 60 * 60 * 1000,
  monthly: 30 * 24 * 60 * 60 * 1000,
};

const LAZY_POLL_MS = 60 * 60 * 1000; // Check timestamp once per hour (0 disk I/O unless due)
const MIN_DISPATCH_COOLDOWN_MS = 24 * 60 * 60 * 1000;

function computeNextDueAt(
  enabled: boolean,
  interval: SopMaintenanceInterval,
  baseMs: number,
): string | null {
  if (!enabled || interval === "manual") return null;
  return new Date(baseMs + INTERVAL_MS[interval]).toISOString();
}

function summarizeReport(report: SopTopologyReport): string {
  if (!report.connected) {
    return "未挂载外部 SOP 中枢";
  }
  const d = report.diagnostics;
  if (!d.needsMaintenance) {
    return `拓扑健康：${report.counts.masters} 主干 / ${report.counts.shared} 共享（AI 可达率 ${d.aiReachabilityRate}%，0 孤岛 / 0 断链）`;
  }
  const parts: string[] = [];
  if (d.orphans.length > 0) parts.push(`${d.orphans.length} 个孤岛`);
  if (d.brokenRefs.length > 0) parts.push(`${d.brokenRefs.length} 处断链`);
  if (d.brokenMounts.length > 0) parts.push(`${d.brokenMounts.length} 个失效挂载`);
  if (d.bloatedFieldNotes.length > 0) parts.push(`${d.bloatedFieldNotes.length} 个超限 Field Notes`);
  if (d.trailsHealth.exceedsSoftLimit) parts.push(`trails 超软上限(${d.trailsHealth.activeCount})`);
  if (d.trailsHealth.expiredCoolingCount > 0) {
    parts.push(`${d.trailsHealth.expiredCoolingCount} 条过期冷却`);
  }
  return `检出 ${d.issueCount} 项待整理：${parts.join("、")}`;
}

export interface SopMaintenanceManagerDeps {
  dataDir: string;
  getHubDir: () => string | null;
  onDispatchToPartner?: (input: {
    personaId: string;
    prompt: string;
    report: SopTopologyReport;
  }) => Promise<string | null>;
}

/**
 * Layer 2S: Lazy Slow-Consolidation Maintenance Coordinator.
 * - Persists user maintenance settings (like an "auto-save" toggle, default weekly).
 * - Runs a strictly zero-token local pre-flight check when due:
 *     * All-green -> silently logs healthy and advances `nextDueAt` (0 tokens, 0 interruption).
 *     * Attention -> records deterministic summary; optionally dispatches to bound partner
 *       when `deliveryMode === "dispatch_partner"`.
 */
export class SopMaintenanceManager {
  private readonly configPath: string;
  private readonly deps: SopMaintenanceManagerDeps;
  private config: SopMaintenanceConfig;
  private timer: NodeJS.Timeout | null = null;
  private runningCheck = false;

  constructor(deps: SopMaintenanceManagerDeps) {
    this.deps = deps;
    this.configPath = path.join(deps.dataDir, "sop-maintenance-config.json");
    this.config = this.loadConfig();
  }

  private defaultConfig(nowMs = Date.now()): SopMaintenanceConfig {
    const nowIso = new Date(nowMs).toISOString();
    return {
      enabled: true,
      interval: "weekly",
      deliveryMode: "notify_only",
      targetPersonaId: null,
      lastCheckAt: null,
      lastStatus: "never",
      lastIssueCount: 0,
      lastSummary: "",
      lastDispatchedAt: null,
      nextDueAt: computeNextDueAt(true, "weekly", nowMs),
      updatedAt: nowIso,
    };
  }

  private loadConfig(): SopMaintenanceConfig {
    const fallback = this.defaultConfig();
    if (!fs.existsSync(this.configPath)) return fallback;
    try {
      const raw = JSON.parse(fs.readFileSync(this.configPath, "utf8")) as Partial<SopMaintenanceConfig>;
      const interval: SopMaintenanceInterval =
        raw.interval === "weekly" ||
        raw.interval === "biweekly" ||
        raw.interval === "monthly" ||
        raw.interval === "manual"
          ? raw.interval
          : fallback.interval;
      const enabled = typeof raw.enabled === "boolean" ? raw.enabled : fallback.enabled;
      const deliveryMode: SopMaintenanceDeliveryMode =
        raw.deliveryMode === "dispatch_partner" ? "dispatch_partner" : "notify_only";
      return {
        enabled,
        interval,
        deliveryMode,
        targetPersonaId:
          typeof raw.targetPersonaId === "string" && raw.targetPersonaId.trim()
            ? raw.targetPersonaId.trim()
            : null,
        lastCheckAt: typeof raw.lastCheckAt === "string" ? raw.lastCheckAt : null,
        lastStatus:
          raw.lastStatus === "healthy" ||
          raw.lastStatus === "attention" ||
          raw.lastStatus === "disconnected"
            ? raw.lastStatus
            : "never",
        lastIssueCount: typeof raw.lastIssueCount === "number" ? raw.lastIssueCount : 0,
        lastSummary: typeof raw.lastSummary === "string" ? raw.lastSummary : "",
        lastDispatchedAt: typeof raw.lastDispatchedAt === "string" ? raw.lastDispatchedAt : null,
        nextDueAt:
          typeof raw.nextDueAt === "string"
            ? raw.nextDueAt
            : computeNextDueAt(enabled, interval, Date.now()),
        updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : fallback.updatedAt,
      };
    } catch {
      return fallback;
    }
  }

  private saveConfig(): void {
    try {
      fs.mkdirSync(path.dirname(this.configPath), { recursive: true });
      fs.writeFileSync(this.configPath, JSON.stringify(this.config, null, 2), "utf8");
    } catch {
      // non-fatal
    }
  }

  getConfig(): SopMaintenanceConfig {
    return { ...this.config };
  }

  updateConfig(
    patch: Partial<
      Pick<SopMaintenanceConfig, "enabled" | "interval" | "deliveryMode" | "targetPersonaId">
    >,
  ): SopMaintenanceConfig {
    const nowMs = Date.now();
    const nextEnabled =
      typeof patch.enabled === "boolean" ? patch.enabled : this.config.enabled;
    const nextInterval: SopMaintenanceInterval =
      patch.interval === "weekly" ||
      patch.interval === "biweekly" ||
      patch.interval === "monthly" ||
      patch.interval === "manual"
        ? patch.interval
        : this.config.interval;
    const nextDeliveryMode: SopMaintenanceDeliveryMode =
      patch.deliveryMode === "dispatch_partner" || patch.deliveryMode === "notify_only"
        ? patch.deliveryMode
        : this.config.deliveryMode;
    const nextTargetPersonaId =
      patch.targetPersonaId === undefined
        ? this.config.targetPersonaId
        : patch.targetPersonaId && patch.targetPersonaId.trim()
          ? patch.targetPersonaId.trim()
          : null;

    const scheduleChanged =
      nextEnabled !== this.config.enabled || nextInterval !== this.config.interval;

    this.config = {
      ...this.config,
      enabled: nextEnabled,
      interval: nextInterval,
      deliveryMode: nextDeliveryMode,
      targetPersonaId: nextTargetPersonaId,
      nextDueAt: scheduleChanged
        ? computeNextDueAt(nextEnabled, nextInterval, nowMs)
        : this.config.nextDueAt,
      updatedAt: new Date(nowMs).toISOString(),
    };
    this.saveConfig();
    return this.getConfig();
  }

  inspectOnly(options?: InspectSopTopologyOptions): SopTopologyReport {
    return inspectSopTopology(this.deps.getHubDir(), options);
  }

  /**
   * Executes the zero-token pre-flight audit and updates maintenance metadata.
   * When `allowDispatch` is true, only invokes the AI partner if issues exist AND
   * `deliveryMode === "dispatch_partner"` AND cooldown has elapsed.
   */
  async runPreFlightCheck(options?: {
    allowDispatch?: boolean;
    locale?: "zh-CN" | "en";
    auditOptions?: InspectSopTopologyOptions;
    nowMs?: number;
  }): Promise<SopMaintenanceCheckOutcome> {
    const nowMs = options?.nowMs ?? Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const report = this.inspectOnly(options?.auditOptions);
    const prompt = buildSopMaintenancePrompt(report, options?.locale || "zh-CN");
    const status: SopMaintenanceStatus = !report.connected
      ? "disconnected"
      : report.diagnostics.needsMaintenance
        ? "attention"
        : "healthy";

    let dispatchedRoomId: string | null = null;
    let skippedZeroToken = true;

    if (
      options?.allowDispatch &&
      status === "attention" &&
      this.config.deliveryMode === "dispatch_partner" &&
      this.config.targetPersonaId &&
      this.deps.onDispatchToPartner
    ) {
      const lastDispatchMs = this.config.lastDispatchedAt
        ? Date.parse(this.config.lastDispatchedAt)
        : 0;
      if (!lastDispatchMs || nowMs - lastDispatchMs >= MIN_DISPATCH_COOLDOWN_MS) {
        try {
          dispatchedRoomId = await this.deps.onDispatchToPartner({
            personaId: this.config.targetPersonaId,
            prompt,
            report,
          });
          if (dispatchedRoomId) {
            skippedZeroToken = false;
            this.config.lastDispatchedAt = nowIso;
          }
        } catch {
          dispatchedRoomId = null;
        }
      }
    }

    this.config = {
      ...this.config,
      lastCheckAt: nowIso,
      lastStatus: status,
      lastIssueCount: report.diagnostics.issueCount,
      lastSummary: summarizeReport(report),
      nextDueAt: computeNextDueAt(this.config.enabled, this.config.interval, nowMs),
      updatedAt: nowIso,
    };
    this.saveConfig();

    return {
      report,
      config: this.getConfig(),
      prompt,
      skippedZeroToken,
      dispatchedRoomId,
    };
  }

  /** Called lazily by the background timer; returns null immediately (0 disk I/O) if not due. */
  async tickIfDue(nowMs = Date.now()): Promise<SopMaintenanceCheckOutcome | null> {
    if (this.runningCheck) return null;
    if (!this.config.enabled || this.config.interval === "manual") return null;
    if (!this.config.nextDueAt) return null;
    const dueMs = Date.parse(this.config.nextDueAt);
    if (!Number.isFinite(dueMs) || nowMs < dueMs) return null;

    this.runningCheck = true;
    try {
      return await this.runPreFlightCheck({ allowDispatch: true, nowMs });
    } finally {
      this.runningCheck = false;
    }
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tickIfDue().catch(() => {});
    }, LAZY_POLL_MS);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

export function createSopMaintenanceManager(
  kernel: SopKernel,
  dataDir: string,
  onDispatchToPartner?: SopMaintenanceManagerDeps["onDispatchToPartner"],
): SopMaintenanceManager {
  return new SopMaintenanceManager({
    dataDir,
    getHubDir: () => kernel.getHubSnapshot().hubDir ?? null,
    onDispatchToPartner,
  });
}
