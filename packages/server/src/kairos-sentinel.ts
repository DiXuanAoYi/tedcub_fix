import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { SidecarBudgetManager } from "@chat-sop/harness-pi";

const execFileAsync = promisify(execFile);

/**
 * Pillar 6A: KAIROS Sentinel (100X beyond Claude Code raw `<tick>` heartbeat).
 *
 * Strictly 0-Token local sensors run first (Git status, file/dir hash, local port health).
 * Only when a sensor confirms a REAL state delta does KAIROS fold duplicates (15m window),
 * respect quiet hours, and optionally invoke a bounded micro-token summarizer (<= 800 tokens).
 */

export type KairosSensorKind = "git_status" | "fs_hash" | "port_health";

export interface KairosSensorSpec {
  id: string;
  name: string;
  kind: KairosSensorKind;
  /** Directory path for `git_status` / `fs_hash`, or `host:port` for `port_health`. */
  target: string;
  enabled: boolean;
  lastFingerprint?: string;
  lastCheckedAt?: string;
  lastDeltaAt?: string;
  lastStatusSummary?: string;
}

export interface KairosDeltaEvent {
  id: string;
  sensorId: string;
  sensorName: string;
  kind: KairosSensorKind;
  detectedAt: string;
  rawDelta: string;
  aiSummary?: string;
  foldedCount: number;
  suppressedByQuietHours: boolean;
}

export interface KairosConfig {
  enabled: boolean;
  /** Quiet hours in 24h local time (e.g. 23 -> 8). */
  quietHoursStart: number;
  quietHoursEnd: number;
  /** Fold identical sensor deltas within this window (default 15 min). */
  dedupWindowMs: number;
}

export type SidecarDeltaSummarizerFn = (params: {
  sensorName: string;
  rawDelta: string;
  maxTokens: number;
}) => Promise<{ summary: string; tokensUsed: number } | null>;

interface KairosStoreData {
  config: KairosConfig;
  sensors: KairosSensorSpec[];
  events: KairosDeltaEvent[];
}

function isQuietHour(now: Date, start: number, end: number): boolean {
  const h = now.getHours();
  if (start === end) return false;
  if (start < end) return h >= start && h < end;
  return h >= start || h < end;
}

async function probeGitStatus(dir: string): Promise<{ fingerprint: string; summary: string }> {
  try {
    const { stdout } = await execFileAsync("git", ["status", "--porcelain=v1", "-b"], {
      cwd: dir,
      timeout: 5_000,
      windowsHide: true,
    });
    const text = String(stdout || "").trim();
    const lines = text.split(/\r?\n/).filter(Boolean);
    const branchLine = lines[0] || "";
    const changedCount = Math.max(0, lines.length - 1);
    const fp = crypto.createHash("sha1").update(text).digest("hex").slice(0, 12);
    return {
      fingerprint: fp,
      summary: `${branchLine}（${changedCount} 处变更）`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message.slice(0, 80) : "git 探测失败";
    return { fingerprint: `err:${msg}`, summary: `Git 状态异常：${msg}` };
  }
}

function probeFsHash(targetPath: string): { fingerprint: string; summary: string } {
  if (!fs.existsSync(targetPath)) {
    return { fingerprint: "missing", summary: `路径不存在：${targetPath}` };
  }
  const stat = fs.statSync(targetPath);
  if (stat.isFile()) {
    const hash = crypto
      .createHash("sha1")
      .update(fs.readFileSync(targetPath))
      .digest("hex")
      .slice(0, 12);
    return { fingerprint: hash, summary: `文件 ${path.basename(targetPath)} (${stat.size}B, #${hash})` };
  }
  const entries = fs.readdirSync(targetPath).sort().slice(0, 200);
  const sig = entries
    .map((name) => {
      try {
        const s = fs.statSync(path.join(targetPath, name));
        return `${name}:${s.size}:${Math.floor(s.mtimeMs)}`;
      } catch {
        return `${name}:err`;
      }
    })
    .join("|");
  const hash = crypto.createHash("sha1").update(sig).digest("hex").slice(0, 12);
  return {
    fingerprint: hash,
    summary: `目录 ${path.basename(targetPath)}（${entries.length} 项, #${hash}）`,
  };
}

function probePortHealth(target: string): Promise<{ fingerprint: string; summary: string }> {
  const [hostPart, portPart] = target.includes(":") ? target.split(":") : ["127.0.0.1", target];
  const host = hostPart || "127.0.0.1";
  const port = Number(portPart);
  if (!Number.isFinite(port) || port <= 0 || port > 65535) {
    return Promise.resolve({ fingerprint: "invalid-port", summary: `无效端口配置：${target}` });
  }
  return new Promise((resolve) => {
    const sock = net.createConnection({ host, port, timeout: 1500 });
    let settled = false;
    const finish = (up: boolean) => {
      if (settled) return;
      settled = true;
      try {
        sock.destroy();
      } catch {
        // ignore
      }
      resolve({
        fingerprint: up ? "up" : "down",
        summary: `端口 ${host}:${port} ${up ? "在线" : "离线/拒绝连接"}`,
      });
    };
    sock.once("connect", () => finish(true));
    sock.once("timeout", () => finish(false));
    sock.once("error", () => finish(false));
  });
}

export class KairosSentinel {
  private readonly storePath: string;
  private readonly budget?: SidecarBudgetManager;
  private data: KairosStoreData;

  constructor(options: {
    dataDir: string;
    budget?: SidecarBudgetManager;
    config?: Partial<KairosConfig>;
  }) {
    this.storePath = path.join(options.dataDir, "kairos-sentinel.json");
    this.budget = options.budget;
    this.data = this.loadOrInit(options.config);
  }

  private loadOrInit(initial?: Partial<KairosConfig>): KairosStoreData {
    if (fs.existsSync(this.storePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.storePath, "utf8")) as Partial<KairosStoreData>;
        return {
          config: {
            enabled: parsed.config?.enabled ?? initial?.enabled ?? true,
            quietHoursStart: parsed.config?.quietHoursStart ?? initial?.quietHoursStart ?? 23,
            quietHoursEnd: parsed.config?.quietHoursEnd ?? initial?.quietHoursEnd ?? 8,
            dedupWindowMs: parsed.config?.dedupWindowMs ?? initial?.dedupWindowMs ?? 15 * 60_000,
          },
          sensors: Array.isArray(parsed.sensors) ? parsed.sensors : [],
          events: Array.isArray(parsed.events) ? parsed.events : [],
        };
      } catch {
        // Reset cleanly
      }
    }
    return {
      config: {
        enabled: initial?.enabled ?? true,
        quietHoursStart: initial?.quietHoursStart ?? 23,
        quietHoursEnd: initial?.quietHoursEnd ?? 8,
        dedupWindowMs: initial?.dedupWindowMs ?? 15 * 60_000,
      },
      sensors: [],
      events: [],
    };
  }

  private persist(): void {
    try {
      fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
      const tmp = `${this.storePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), "utf8");
      fs.renameSync(tmp, this.storePath);
    } catch {
      // Non-fatal
    }
  }

  getState(): KairosStoreData {
    return {
      config: { ...this.data.config },
      sensors: this.data.sensors.map((s) => ({ ...s })),
      events: this.data.events.slice(-40).map((e) => ({ ...e })),
    };
  }

  updateConfig(patch: Partial<KairosConfig>): KairosConfig {
    this.data.config = { ...this.data.config, ...patch };
    this.persist();
    return { ...this.data.config };
  }

  addSensor(input: { name: string; kind: KairosSensorKind; target: string; enabled?: boolean }): KairosSensorSpec {
    const sensor: KairosSensorSpec = {
      id: `ks-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      name: input.name.trim() || input.target.trim(),
      kind: input.kind,
      target: input.target.trim(),
      enabled: input.enabled ?? true,
    };
    this.data.sensors.push(sensor);
    this.persist();
    return { ...sensor };
  }

  removeSensor(sensorId: string): boolean {
    const before = this.data.sensors.length;
    this.data.sensors = this.data.sensors.filter((s) => s.id !== sensorId);
    if (this.data.sensors.length === before) return false;
    this.persist();
    return true;
  }

  /**
   * Run all enabled 0-Token local sensors once.
   * Returns only newly detected deltas (baseline first-run establishes fingerprint with 0 alerts).
   */
  async pollOnce(options?: {
    now?: Date;
    summarizer?: SidecarDeltaSummarizerFn;
  }): Promise<{ checked: number; deltas: KairosDeltaEvent[]; zeroTokenSkips: number }> {
    const now = options?.now ?? new Date();
    const quiet = isQuietHour(now, this.data.config.quietHoursStart, this.data.config.quietHoursEnd);
    const deltas: KairosDeltaEvent[] = [];
    let checked = 0;
    let zeroTokenSkips = 0;

    for (const sensor of this.data.sensors) {
      if (!sensor.enabled) continue;
      checked += 1;

      const probe =
        sensor.kind === "git_status"
          ? await probeGitStatus(sensor.target)
          : sensor.kind === "fs_hash"
            ? probeFsHash(sensor.target)
            : await probePortHealth(sensor.target);

      const prevFp = sensor.lastFingerprint;
      sensor.lastCheckedAt = now.toISOString();
      sensor.lastStatusSummary = probe.summary;

      // Baseline establishment or unchanged state -> strictly 0 Token
      if (!prevFp || prevFp === probe.fingerprint) {
        sensor.lastFingerprint = probe.fingerprint;
        zeroTokenSkips += 1;
        continue;
      }

      sensor.lastFingerprint = probe.fingerprint;
      sensor.lastDeltaAt = now.toISOString();
      const rawDelta = `${sensor.name} 状态变化：${probe.summary}`;

      // 15-min dedup folding for same sensor
      const recentSame = this.data.events
        .slice()
        .reverse()
        .find(
          (e) =>
            e.sensorId === sensor.id &&
            now.getTime() - new Date(e.detectedAt).getTime() <= this.data.config.dedupWindowMs,
        );
      if (recentSame) {
        recentSame.foldedCount += 1;
        recentSame.rawDelta = rawDelta;
        recentSame.detectedAt = now.toISOString();
        deltas.push({ ...recentSame });
        continue;
      }

      let aiSummary: string | undefined;
      if (!quiet && options?.summarizer) {
        const spend = this.budget
          ? this.budget.canSpend("kairos", 600, now)
          : { allowed: true, grantedTokens: 600 };
        if (spend.allowed) {
          try {
            const res = await options.summarizer({
              sensorName: sensor.name,
              rawDelta,
              maxTokens: spend.grantedTokens,
            });
            if (res?.summary.trim()) {
              aiSummary = res.summary.trim();
              this.budget?.recordUsage("kairos", res.tokensUsed || 300, now);
            }
          } catch {
            this.budget?.recordDowngrade("kairos", now);
          }
        } else {
          this.budget?.recordDowngrade("kairos", now);
        }
      }

      const evt: KairosDeltaEvent = {
        id: `ke-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        sensorId: sensor.id,
        sensorName: sensor.name,
        kind: sensor.kind,
        detectedAt: now.toISOString(),
        rawDelta,
        ...(aiSummary ? { aiSummary } : {}),
        foldedCount: 1,
        suppressedByQuietHours: quiet,
      };
      this.data.events.push(evt);
      if (this.data.events.length > 100) {
        this.data.events.splice(0, this.data.events.length - 100);
      }
      deltas.push({ ...evt });
    }

    this.persist();
    return { checked, deltas, zeroTokenSkips };
  }
}
