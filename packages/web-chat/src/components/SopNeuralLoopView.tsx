import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowRight,
  Brain,
  ChevronLeft,
  ChevronRight,
  Database,
  Flame,
  GitBranch,
  Layers,
  Loader2,
  Moon,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Zap,
} from "lucide-react";
import {
  api,
  type ChatArchiveStats,
  type HealthInfo,
  type HotContextData,
  type SopHubSnapshot,
  type SopMaintenanceConfig,
  type SopTopologyReport,
  type TrailEntry,
  type VirtualRoom,
} from "../api";
import { useAppPreferences } from "../preferences";

export type NeuralLoopPhaseId = "assemble" | "guard" | "backprop" | "consolidate";

export interface SopNeuralLoopViewProps {
  active: boolean;
  isZh: boolean;
  sopTopologyEnabled: boolean;
  refreshSignal?: number;
  room: VirtualRoom | null;
  health: HealthInfo | null;
  hub: SopHubSnapshot | null;
  trails: TrailEntry[];
  onJumpTab: (tab: "memory" | "topology") => void;
  onOpenHubSettings?: () => void;
}

const PHASE_ORDER: NeuralLoopPhaseId[] = ["assemble", "guard", "backprop", "consolidate"];

function formatShortDateTime(iso: string | null | undefined, isZh: boolean): string {
  if (!iso) return isZh ? "暂无" : "None";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(isZh ? "zh-CN" : "en-US", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatCompactCount(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "0";
  if (n >= 10000) return `${(n / 1000).toFixed(1)}K`;
  return n.toLocaleString("en-US");
}

function formatMaintenanceInterval(
  interval: SopMaintenanceConfig["interval"] | undefined,
  enabled: boolean | undefined,
  isZh: boolean,
): string {
  if (!enabled) return isZh ? "已关闭" : "Off";
  if (interval === "weekly") return isZh ? "每周自动预检" : "Weekly check";
  if (interval === "biweekly") return isZh ? "每两周自动预检" : "Biweekly check";
  if (interval === "monthly") return isZh ? "每月自动预检" : "Monthly check";
  return isZh ? "仅手动触发" : "Manual only";
}

export function SopNeuralLoopView({
  active,
  isZh,
  sopTopologyEnabled,
  refreshSignal = 0,
  room,
  health,
  hub,
  trails,
  onJumpTab,
  onOpenHubSettings,
}: SopNeuralLoopViewProps) {
  const { resolvedTheme } = useAppPreferences();
  const isDark = resolvedTheme === "dark";

  const [selectedPhase, setSelectedPhase] = useState<NeuralLoopPhaseId>("assemble");
  const [hoveredPhase, setHoveredPhase] = useState<NeuralLoopPhaseId | null>(null);
  const [hotContext, setHotContext] = useState<HotContextData | null>(null);
  const [archiveStats, setArchiveStats] = useState<ChatArchiveStats | null>(null);
  const [topology, setTopology] = useState<SopTopologyReport | null>(null);
  const [maintenanceConfig, setMaintenanceConfig] = useState<SopMaintenanceConfig | null>(null);
  const [loading, setLoading] = useState(false);

  const loadTelemetry = useCallback(async () => {
    setLoading(true);
    try {
      const [hotRes, archiveRes, topoRes] = await Promise.all([
        api.getHotContext().catch(() => null),
        api.getArchiveStats().catch(() => null),
        sopTopologyEnabled ? api.getSopTopology().catch(() => null) : Promise.resolve(null),
      ]);
      if (hotRes?.hotContext) setHotContext(hotRes.hotContext);
      if (archiveRes?.stats) setArchiveStats(archiveRes.stats);
      if (topoRes) {
        setTopology(topoRes.report);
        setMaintenanceConfig(topoRes.maintenanceConfig);
      }
    } finally {
      setLoading(false);
    }
  }, [sopTopologyEnabled]);

  useEffect(() => {
    if (!active) return;
    void loadTelemetry();
  }, [active, refreshSignal, loadTelemetry]);

  const activePhase: NeuralLoopPhaseId = hoveredPhase ?? selectedPhase;

  const metrics = useMemo(() => {
    let hard = 0;
    let cooling = 0;
    let notes = 0;
    let positive = 0;
    const hardTargets: string[] = [];
    const coolingTargets: string[] = [];

    for (const t of trails) {
      if (t.sign === "x") {
        hard += 1;
        if (hardTargets.length < 4) hardTargets.push(t.target);
      } else if (t.sign === "~") {
        cooling += 1;
        if (coolingTargets.length < 3) coolingTargets.push(t.target);
      } else if (t.sign === "!" || t.sign === "-") {
        notes += 1;
      } else if (t.sign === "+") {
        positive += 1;
      }
    }

    const activeSegment = room?.segments.find((s) => s.segmentId === room.activeSegmentId);
    const softLimit = health?.kernelConfig.rolloverSoftTokenLimit ?? 60000;
    const segTokens = activeSegment?.estimatedTokens ?? 0;
    const meterPercent = Math.min(100, Math.round((segTokens / Math.max(1, softLimit)) * 100));

    const topoNodes = topology?.nodes ?? [];
    let totalFieldNotes = 0;
    let nodesWithFieldNotes = 0;
    for (const n of topoNodes) {
      if (n.fieldNotesCount > 0) {
        totalFieldNotes += n.fieldNotesCount;
        nodesWithFieldNotes += 1;
      }
    }

    const topFieldNoteNodes = [...topoNodes]
      .filter((n) => n.fieldNotesCount > 0)
      .sort((a, b) => b.fieldNotesCount - a.fieldNotesCount)
      .slice(0, 5);

    const mastersCount = topology?.counts.masters ?? 0;
    const sharedCount = topology?.counts.shared ?? 0;
    const edgesCount = topology?.counts.edges ?? 0;
    const mountsCount = topology?.counts.mounts ?? hub?.mounts.length ?? 0;
    const sopNodeCount = hub?.nodes.length ?? topoNodes.length;
    const reachabilityRate = topology?.diagnostics.aiReachabilityRate ?? null;
    const mountsValidRate = topology?.diagnostics.mountsValidRate ?? null;
    const orphansCount = topology?.diagnostics.orphans.length ?? 0;
    const brokenRefsCount = topology?.diagnostics.brokenRefs.length ?? 0;
    const bloatedCount = topology?.diagnostics.bloatedFieldNotes.length ?? 0;
    const expiredCoolingCount = topology?.diagnostics.trailsHealth.expiredCoolingCount ?? 0;
    const issueCount = topology?.diagnostics.issueCount ?? 0;
    const healthStatus = topology?.diagnostics.healthStatus ?? (hub?.connected ? "healthy" : "disconnected");

    const projects = hotContext?.projects ?? [];
    const scripts = hotContext?.scripts ?? [];
    const decisions = hotContext?.decisions ?? [];

    return {
      hard,
      cooling,
      notes,
      positive,
      hardTargets,
      coolingTargets,
      softLimit,
      segTokens,
      meterPercent,
      totalFieldNotes,
      nodesWithFieldNotes,
      topFieldNoteNodes,
      mastersCount,
      sharedCount,
      edgesCount,
      mountsCount,
      sopNodeCount,
      reachabilityRate,
      mountsValidRate,
      orphansCount,
      brokenRefsCount,
      bloatedCount,
      expiredCoolingCount,
      issueCount,
      healthStatus,
      projects,
      scripts,
      decisions,
    };
  }, [trails, room, health, topology, hub, hotContext]);

  const phaseMeta = useMemo(() => {
    return {
      assemble: {
        num: "1",
        badge: isZh ? "① 开工合体" : "1. Assemble",
        title: isZh ? "开工前合体：SOP 给骨架，记忆给现场" : "Pre-Turn Assembly: SOP Skeleton + Live Memory",
        analogy: isZh
          ? "人脑类比：翻开长期目录索引，同时调取海马体里的短期工作记忆"
          : "Brain analogy: Opening your index while loading working memory from the hippocampus",
        mechanism: isZh
          ? "每次发消息前，内核分层拼装上下文：SOP 层只注入 @mounts 路径和轻量节点目录（正文按需懒加载，既省 Token 又保护 KV Cache）；记忆层同步注入跨房热点 hot-context、本房 Baton 接力摘要和 trails.log 红线，让 AI 一开口就知道「刚干到哪」和「该按什么规矩办」。"
          : "Before every turn, the kernel layers two feeds: SOP contributes lightweight @mounts and a compact node index (bodies stay lazy-loaded to save tokens and preserve KV Cache), while Memory injects cross-room hot-context, the room's Baton handoff, and live guardrail trails.",
        liveItems: [
          {
            label: isZh ? "SOP 轻量目录" : "SOP Index",
            value: hub?.connected
              ? isZh
                ? `${metrics.sopNodeCount} 份节点 · ${metrics.mountsCount} 个 @mounts`
                : `${metrics.sopNodeCount} nodes · ${metrics.mountsCount} @mounts`
              : isZh
                ? "尚未挂载外部中枢"
                : "No external hub mounted",
            tone: "indigo" as const,
          },
          {
            label: isZh ? "当前切段水位" : "Active Segment",
            value: room
              ? `${room.activeSegmentId} · ${metrics.meterPercent}% (${formatCompactCount(metrics.segTokens)}/${formatCompactCount(metrics.softLimit)} tok)`
              : isZh
                ? "待机（未选定房间）"
                : "Standby (no room selected)",
            tone: "sky" as const,
          },
          {
            label: isZh ? "热记忆线索" : "Hot Context",
            value: isZh
              ? `${metrics.projects.length} 个活跃项目 · ${metrics.scripts.length} 个脚本 · ${metrics.decisions.length} 条近期决策`
              : `${metrics.projects.length} projects · ${metrics.scripts.length} scripts · ${metrics.decisions.length} decisions`,
            tone: "emerald" as const,
          },
        ],
        ctaLabel: isZh ? "查看记忆与切段明细" : "Inspect Memory & Segments",
        ctaTab: "memory" as const,
      },
      guard: {
        num: "2",
        badge: isZh ? "② 干活兜底" : "2. Reflex & Pull",
        title: isZh ? "干活时双保险：痛觉快反射先拦，SOP 按需拉全" : "In-Flight Dual Safety: Reflex Block + Lazy Pull",
        analogy: isZh
          ? "人脑类比：手快碰到烫杯子时脊髓先缩手，再由大脑皮层按标准动作处理"
          : "Brain analogy: Pain reflex pulls your hand back before cortex executes the full procedure",
        mechanism: isZh
          ? "执行高危或外部动作前，trails.log 作为前哨痛觉直接拦截 [x] 硬禁区与 [~] 冷却目标，免得踩进已知深坑；同时 AI 借 hot-context 和 @mounts 精准直达目录不盲搜，命中 Master 主干 SOP 后顺着引用边把所有关联 Shared 规范一条线拉齐。"
          : "Before touching external tools or risky targets, trails.log fires an instant reflex against [x] hard blocks and [~] cooldowns. Meanwhile, hot-context and @mounts eliminate blind disk scans so hitting a Master SOP pulls every linked Shared rule in one hop.",
        liveItems: [
          {
            label: isZh ? "痛觉护栏状态" : "Pain Reflex",
            value: isZh
              ? `${metrics.hard} 条 [x] 红线 · ${metrics.cooling} 条 [~] 冷却 · ${metrics.notes} 条 [!/-] 提示`
              : `${metrics.hard} [x] blocks · ${metrics.cooling} [~] cooldowns · ${metrics.notes} notes`,
            tone: metrics.hard > 0 ? ("rose" as const) : ("emerald" as const),
          },
          {
            label: isZh ? "SOP 连通可达" : "SOP Reachability",
            value:
              metrics.reachabilityRate !== null
                ? isZh
                  ? `可达率 ${metrics.reachabilityRate}% · ${metrics.edgesCount} 条引用边`
                  : `${metrics.reachabilityRate}% reachable · ${metrics.edgesCount} edges`
                : isZh
                  ? `${metrics.sopNodeCount} 份已挂载节点`
                  : `${metrics.sopNodeCount} mounted nodes`,
            tone: metrics.reachabilityRate === 100 ? ("emerald" as const) : ("amber" as const),
          },
          {
            label: isZh ? "寻址路径健康" : "@mounts Health",
            value:
              metrics.mountsValidRate !== null
                ? isZh
                  ? `@mounts 有效率 ${metrics.mountsValidRate}%（${metrics.mountsCount} 处）`
                  : `${metrics.mountsValidRate}% valid (${metrics.mountsCount} mounts)`
                : isZh
                  ? `${metrics.mountsCount} 处挂载域`
                  : `${metrics.mountsCount} mounted domains`,
            tone: metrics.mountsValidRate === 100 ? ("emerald" as const) : ("sky" as const),
          },
        ],
        ctaLabel: isZh ? "查看全部避坑护栏" : "Browse Guardrail Trails",
        ctaTab: "memory" as const,
      },
      backprop: {
        num: "3",
        badge: isZh ? "③ 干完反哺" : "3. Backprop",
        title: isZh ? "干完活逆向写回：短期记忆沉淀为长期 SOP" : "Post-Turn Backprop: Short-Term Memory → SOP",
        analogy: isZh
          ? "人脑类比：把白天的关键经历回放并刻进长期皮层，越用越聪明"
          : "Brain analogy: Hippocampal replay etching fresh lessons into long-term neocortex",
        mechanism: isZh
          ? "会话原话 100% 无损存进本地 chat.db；重要拍板自动沉淀进 hot-context 供其他搭档跨房共享；新踩到的坑写入 trails.log 变成全局条件反射；经过实战验证的流程规律，通过 tedcub_sop_backprop 直接写回对应 .sop.md 的 Field Notes——记忆在这一步正式升级为 SOP。"
          : "Every raw message stays lossless in chat.db; key decisions flow into hot-context for cross-room recall; newly discovered pitfalls append to trails.log; and verified workflow lessons write directly back into each .sop.md's Field Notes via backprop — turning memory into durable SOP.",
        liveItems: [
          {
            label: isZh ? "无损记忆底座" : "Lossless Archive",
            value: archiveStats
              ? isZh
                ? `${formatCompactCount(archiveStats.totalMessages)} 条原话 · ${archiveStats.activeRooms} 个活跃房 · ${archiveStats.totalPersonas} 位搭档`
                : `${formatCompactCount(archiveStats.totalMessages)} msgs · ${archiveStats.activeRooms} rooms · ${archiveStats.totalPersonas} partners`
              : isZh
                ? "正在读取归档统计…"
                : "Loading archive stats…",
            tone: "sky" as const,
          },
          {
            label: isZh ? "已反哺 SOP 教训" : "Backpropped Field Notes",
            value: topology?.connected
              ? isZh
                ? `共 ${metrics.totalFieldNotes} 条 Field Notes（分布在 ${metrics.nodesWithFieldNotes} 份 SOP）`
                : `${metrics.totalFieldNotes} Field Notes across ${metrics.nodesWithFieldNotes} SOPs`
              : isZh
                ? "挂载中枢后自动统计"
                : "Tracked once hub is mounted",
            tone: "indigo" as const,
          },
          {
            label: isZh ? "跨房热点同步" : "Cross-Room Sync",
            value: hotContext?.updatedAt
              ? isZh
                ? `${metrics.decisions.length} 条跨房决策 · 更新于 ${formatShortDateTime(hotContext.updatedAt, true)}`
                : `${metrics.decisions.length} decisions · updated ${formatShortDateTime(hotContext.updatedAt, false)}`
              : isZh
                ? "等待首次热记忆沉淀"
                : "Awaiting first hot-context sync",
            tone: "emerald" as const,
          },
        ],
        ctaLabel: isZh ? "打开 SOP 图谱看沉淀分布" : "See Field Notes in SOP Graph",
        ctaTab: sopTopologyEnabled ? ("topology" as const) : ("memory" as const),
      },
      consolidate: {
        num: "4",
        badge: isZh ? "④ 睡眠修剪" : "4. Consolidate",
        title: isZh ? "周期慢整理：零 Token 预检 + 惰性神经修剪" : "Periodic Consolidation: 0-Token Check + Pruning",
        analogy: isZh
          ? "人脑类比：深度睡眠期记忆巩固与突触修剪，把零散笔记炼成精炼骨架"
          : "Brain analogy: Deep-sleep memory consolidation pruning noise into crisp neural pathways",
        mechanism: isZh
          ? "记忆不断反哺后，Field Notes 超过 12 条会变臃肿，trails.log 也会留下过期冷却，新写 SOP 还可能忘记挂入主干变成孤岛。周期自整理先跑纯本地 0-Token 预检：结构全绿直接静默跳过；检出问题时才交由 AI 把零散教训提炼进正式条款、连回孤岛、扫清过期痕量。"
          : "As lessons accumulate, Field Notes exceed 12 items, cooldowns expire, and new SOPs risk becoming orphans. Periodic consolidation runs a zero-token local scan first — skipping silently when green, and only asking AI to distill notes, connect orphans, and sweep stale trails when needed.",
        liveItems: [
          {
            label: isZh ? "当前结构健康度" : "Topology Health",
            value:
              metrics.healthStatus === "healthy"
                ? isZh
                  ? "全绿健康 · 0 孤岛 · 0 断链"
                  : "All green · 0 orphans · 0 broken refs"
                : metrics.healthStatus === "attention"
                  ? isZh
                    ? `检出 ${metrics.issueCount} 项（孤岛 ${metrics.orphansCount} / 超限 ${metrics.bloatedCount} / 断链 ${metrics.brokenRefsCount}）`
                    : `${metrics.issueCount} item(s) (orphans ${metrics.orphansCount} / bloated ${metrics.bloatedCount})`
                  : isZh
                    ? "未挂载中枢"
                    : "Hub disconnected",
            tone:
              metrics.healthStatus === "healthy"
                ? ("emerald" as const)
                : metrics.healthStatus === "attention"
                  ? ("amber" as const)
                  : ("sky" as const),
          },
          {
            label: isZh ? "周期自整理策略" : "Auto-Maintenance",
            value: formatMaintenanceInterval(
              maintenanceConfig?.interval,
              maintenanceConfig?.enabled,
              isZh,
            ),
            tone: "indigo" as const,
          },
          {
            label: isZh ? "上次体检 / 过期冷却" : "Last Check / Expired",
            value: isZh
              ? `${formatShortDateTime(maintenanceConfig?.lastCheckAt, true)} · 过期冷却 ${metrics.expiredCoolingCount} 条`
              : `${formatShortDateTime(maintenanceConfig?.lastCheckAt, false)} · ${metrics.expiredCoolingCount} expired`,
            tone: metrics.expiredCoolingCount > 0 ? ("amber" as const) : ("emerald" as const),
          },
        ],
        ctaLabel: isZh ? "前往图谱执行 0-Token 预检" : "Run 0-Token Check in Graph",
        ctaTab: sopTopologyEnabled ? ("topology" as const) : ("memory" as const),
      },
    };
  }, [isZh, hub, room, metrics, archiveStats, topology, hotContext, maintenanceConfig, sopTopologyEnabled]);

  const currentPhase = phaseMeta[activePhase];
  const currentPhaseIdx = PHASE_ORDER.indexOf(selectedPhase);

  const handleStepPhase = (delta: -1 | 1) => {
    const nextIdx = (currentPhaseIdx + delta + PHASE_ORDER.length) % PHASE_ORDER.length;
    setSelectedPhase(PHASE_ORDER[nextIdx]);
  };

  // SVG palette tuned for crisp light & dark themes
  const svgColors = useMemo(
    () => ({
      canvasBg: isDark ? "#0f172a" : "#f8fafc",
      zoneMemBg: isDark ? "rgba(14, 165, 233, 0.06)" : "rgba(14, 165, 233, 0.04)",
      zoneMemStroke: isDark ? "rgba(56, 189, 248, 0.25)" : "rgba(14, 165, 233, 0.25)",
      zoneSopBg: isDark ? "rgba(99, 102, 241, 0.07)" : "rgba(99, 102, 241, 0.04)",
      zoneSopStroke: isDark ? "rgba(129, 140, 248, 0.25)" : "rgba(99, 102, 241, 0.24)",
      cardBg: isDark ? "#1e293b" : "#ffffff",
      cardBorder: isDark ? "#334155" : "#e2e8f0",
      centerBg: isDark ? "#0f172a" : "#0f172a",
      centerBorder: isDark ? "#2dd4bf" : "#0f172a",
      titleText: isDark ? "#f1f5f9" : "#0f172a",
      subText: isDark ? "#94a3b8" : "#64748b",
      mutedLine: isDark ? "#334155" : "#cbd5e1",
      accentAssemble: isDark ? "#38bdf8" : "#0284c7",
      accentGuard: isDark ? "#fb7185" : "#e11d48",
      accentBackprop: isDark ? "#a78bfa" : "#7c3aed",
      accentConsolidate: isDark ? "#34d399" : "#059669",
      badgeBg: isDark ? "#1e293b" : "#ffffff",
    }),
    [isDark],
  );

  const isPhaseActive = (id: NeuralLoopPhaseId) => activePhase === id;
  const isNodeHighlighted = (node: "m1" | "m2" | "s1" | "s2" | "center") => {
    if (activePhase === "assemble") return node === "m1" || node === "s1" || node === "center";
    if (activePhase === "guard") return node === "m2" || node === "s1" || node === "center";
    if (activePhase === "backprop") return node === "m2" || node === "s2" || node === "center";
    return node === "s2" || node === "s1" || node === "m2";
  };

  const tonePillClass = (tone: "sky" | "indigo" | "emerald" | "amber" | "rose") => {
    if (tone === "rose") return "border-rose-200/80 bg-rose-50/70 text-rose-700";
    if (tone === "amber") return "border-amber-200/80 bg-amber-50/70 text-amber-800";
    if (tone === "emerald") return "border-emerald-200/80 bg-emerald-50/70 text-emerald-700";
    if (tone === "indigo") return "border-indigo-200/80 bg-indigo-50/70 text-indigo-700";
    return "border-sky-200/80 bg-sky-50/70 text-sky-700";
  };

  return (
    <div className="space-y-5">
      {/* 1. Concise Hero Framing Banner */}
      <section className="rounded-xl border border-slate-200/90 bg-white p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-50 px-2.5 py-0.5 text-[11px] font-semibold text-teal-700">
                <Activity className="h-3 w-3" />
                {isZh ? "实时运行原理 · 快慢双层闭环" : "Live Architecture · Fast/Slow Loop"}
              </span>
              {loading && (
                <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  {isZh ? "同步实况…" : "Syncing…"}
                </span>
              )}
            </div>
            <h2 className="text-[14px] font-semibold text-slate-900">
              {isZh
                ? "记忆是「短期现场 + 痛觉神经」，SOP 是「长期骨架 + 行为法典」"
                : "Memory is short-term context & pain reflex; SOP is the long-term procedural cortex"}
            </h2>
            <p className="text-[11.5px] leading-relaxed text-slate-500">
              {isZh
                ? "两者不是并排堆放的两份文档，而是通过「开工合体 → 干活兜底 → 干完反哺 → 睡眠修剪」四条神经通路持续循环。点选下方任意阶段，即可同时看清机制科普与你此刻真实的系统状态。"
                : "They are not two separate folders, but a continuous 4-step nervous loop: Assemble → Reflex & Pull → Backprop → Sleep Consolidation. Click any stage below to inspect both the mechanism and live runtime telemetry."}
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <div className="rounded-lg border border-sky-200 bg-sky-50/70 px-2.5 py-1.5 text-[11px]">
              <div className="text-[10px] text-sky-700">
                {isZh ? "快层 · 活跃记忆" : "Fast · Memory"}
              </div>
              <div className="mt-0.5 font-semibold tabular-nums text-sky-900">
                {metrics.projects.length} {isZh ? "项目" : "proj"} · {trails.length}{" "}
                {isZh ? "痕量" : "trails"}
              </div>
            </div>

            <div className="rounded-lg border border-indigo-200/80 bg-indigo-50/70 px-2.5 py-1.5 text-[11px]">
              <div className="text-[10px] text-indigo-700">
                {isZh ? "慢层 · SOP 骨架" : "Slow · SOP"}
              </div>
              <div className="mt-0.5 font-semibold tabular-nums text-indigo-800">
                {metrics.sopNodeCount} SOP · {metrics.totalFieldNotes} FN
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 2. Interactive Closed-Loop Circuit Diagram + Step Explainer */}
      <section className="rounded-xl border border-slate-200/90 bg-white p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Brain className="h-4 w-4 text-teal-600" />
            <h3 className="text-[13px] font-semibold text-slate-900">
              {isZh ? "记忆 × SOP 实时互动回路图" : "Live Memory × SOP Interaction Loop"}
            </h3>
          </div>
          <span className="text-[11px] text-slate-400">
            {isZh ? "悬停或点击任意节点 / 阶段查看联动" : "Hover or click any node or stage"}
          </span>
        </div>

        {/* Desktop & Tablet Interactive SVG Circuit */}
        <div className="hidden overflow-hidden rounded-xl border border-slate-200/80 md:block">
          <svg
            width="100%"
            viewBox="0 0 880 356"
            className="block h-auto w-full select-none"
            role="img"
            aria-label={isZh ? "记忆与 SOP 互动神经回路图" : "Memory and SOP interaction loop diagram"}
          >
            <defs>
              <marker
                id="nl-arrow-assemble"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="5.5"
                markerHeight="5.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill={svgColors.accentAssemble} />
              </marker>
              <marker
                id="nl-arrow-guard"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="5.5"
                markerHeight="5.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill={svgColors.accentGuard} />
              </marker>
              <marker
                id="nl-arrow-backprop"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="5.5"
                markerHeight="5.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill={svgColors.accentBackprop} />
              </marker>
              <marker
                id="nl-arrow-consolidate"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="5.5"
                markerHeight="5.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill={svgColors.accentConsolidate} />
              </marker>
              <marker
                id="nl-arrow-muted"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="5"
                markerHeight="5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill={svgColors.mutedLine} />
              </marker>
            </defs>

            {/* Canvas Background */}
            <rect x="0" y="0" width="880" height="356" fill={svgColors.canvasBg} />

            {/* Left Zone: Fast Memory Layer */}
            <rect
              x="16"
              y="14"
              width="274"
              height="326"
              rx="14"
              fill={svgColors.zoneMemBg}
              stroke={svgColors.zoneMemStroke}
              strokeDasharray="5 4"
            />
            <text
              x="30"
              y="34"
              fontSize="11"
              fontWeight="600"
              fill={svgColors.accentAssemble}
            >
              {isZh ? "快层 · 动态记忆 Memory" : "FAST · Dynamic Memory"}
            </text>

            {/* Right Zone: Slow SOP Layer */}
            <rect
              x="590"
              y="14"
              width="274"
              height="326"
              rx="14"
              fill={svgColors.zoneSopBg}
              stroke={svgColors.zoneSopStroke}
              strokeDasharray="5 4"
            />
            <text
              x="604"
              y="34"
              fontSize="11"
              fontWeight="600"
              fill={svgColors.accentBackprop}
            >
              {isZh ? "慢层 · SOP 骨架 SOP.md" : "SLOW · Procedural SOP"}
            </text>

            {/* ===== PATH 1: Assemble (M1 -> Center & S1 -> Center) ===== */}
            <g
              className="cursor-pointer"
              onMouseEnter={() => setHoveredPhase("assemble")}
              onMouseLeave={() => setHoveredPhase(null)}
              onClick={() => setSelectedPhase("assemble")}
            >
              <path
                d="M 276 84 C 334 84, 370 96, 398 124"
                fill="none"
                stroke={isPhaseActive("assemble") ? svgColors.accentAssemble : svgColors.mutedLine}
                strokeWidth={isPhaseActive("assemble") ? 2.4 : 1.3}
                strokeDasharray={isPhaseActive("assemble") ? "6 4" : undefined}
                className={isPhaseActive("assemble") ? "tedcub-neural-flow" : undefined}
                opacity={isPhaseActive("assemble") ? 1 : 0.55}
                markerEnd={isPhaseActive("assemble") ? "url(#nl-arrow-assemble)" : "url(#nl-arrow-muted)"}
              />
              <path
                d="M 604 84 C 546 84, 510 96, 482 124"
                fill="none"
                stroke={isPhaseActive("assemble") ? svgColors.accentAssemble : svgColors.mutedLine}
                strokeWidth={isPhaseActive("assemble") ? 2.4 : 1.3}
                strokeDasharray={isPhaseActive("assemble") ? "6 4" : undefined}
                className={isPhaseActive("assemble") ? "tedcub-neural-flow" : undefined}
                opacity={isPhaseActive("assemble") ? 1 : 0.55}
                markerEnd={isPhaseActive("assemble") ? "url(#nl-arrow-assemble)" : "url(#nl-arrow-muted)"}
              />
              <rect
                x="392"
                y="46"
                width="96"
                height="24"
                rx="12"
                fill={isPhaseActive("assemble") ? svgColors.accentAssemble : svgColors.badgeBg}
                stroke={isPhaseActive("assemble") ? svgColors.accentAssemble : svgColors.cardBorder}
                strokeWidth="1.2"
              />
              <text
                x="440"
                y="62"
                textAnchor="middle"
                fontSize="11"
                fontWeight="600"
                fill={isPhaseActive("assemble") ? "#ffffff" : svgColors.titleText}
              >
                {isZh ? "① 开工合体" : "1. Assemble"}
              </text>
            </g>

            {/* ===== PATH 2: Reflex & Pull (M2 -> Center & Center -> S1) ===== */}
            <g
              className="cursor-pointer"
              onMouseEnter={() => setHoveredPhase("guard")}
              onMouseLeave={() => setHoveredPhase(null)}
              onClick={() => setSelectedPhase("guard")}
            >
              <path
                d="M 276 226 C 318 226, 330 198, 358 190"
                fill="none"
                stroke={isPhaseActive("guard") ? svgColors.accentGuard : svgColors.mutedLine}
                strokeWidth={isPhaseActive("guard") ? 2.4 : 1.3}
                strokeDasharray={isPhaseActive("guard") ? "6 4" : undefined}
                className={isPhaseActive("guard") ? "tedcub-neural-flow" : undefined}
                opacity={isPhaseActive("guard") ? 1 : 0.55}
                markerEnd={isPhaseActive("guard") ? "url(#nl-arrow-guard)" : "url(#nl-arrow-muted)"}
              />
              <path
                d="M 522 168 C 556 164, 568 134, 604 134"
                fill="none"
                stroke={isPhaseActive("guard") ? svgColors.accentGuard : svgColors.mutedLine}
                strokeWidth={isPhaseActive("guard") ? 2.4 : 1.3}
                strokeDasharray={isPhaseActive("guard") ? "6 4" : undefined}
                className={isPhaseActive("guard") ? "tedcub-neural-flow" : undefined}
                opacity={isPhaseActive("guard") ? 1 : 0.55}
                markerEnd={isPhaseActive("guard") ? "url(#nl-arrow-guard)" : "url(#nl-arrow-muted)"}
              />
              <rect
                x="292"
                y="150"
                width="60"
                height="22"
                rx="11"
                fill={isPhaseActive("guard") ? svgColors.accentGuard : svgColors.badgeBg}
                stroke={isPhaseActive("guard") ? svgColors.accentGuard : svgColors.cardBorder}
                strokeWidth="1.2"
              />
              <text
                x="322"
                y="165"
                textAnchor="middle"
                fontSize="10.5"
                fontWeight="600"
                fill={isPhaseActive("guard") ? "#ffffff" : svgColors.titleText}
              >
                {isZh ? "② 兜底" : "2. Guard"}
              </text>
            </g>

            {/* ===== PATH 3: Backprop (Center -> M2 & Center -> S2) ===== */}
            <g
              className="cursor-pointer"
              onMouseEnter={() => setHoveredPhase("backprop")}
              onMouseLeave={() => setHoveredPhase(null)}
              onClick={() => setSelectedPhase("backprop")}
            >
              <path
                d="M 402 232 C 378 262, 332 266, 278 266"
                fill="none"
                stroke={isPhaseActive("backprop") ? svgColors.accentBackprop : svgColors.mutedLine}
                strokeWidth={isPhaseActive("backprop") ? 2.4 : 1.3}
                strokeDasharray={isPhaseActive("backprop") ? "6 4" : undefined}
                className={isPhaseActive("backprop") ? "tedcub-neural-flow" : undefined}
                opacity={isPhaseActive("backprop") ? 1 : 0.55}
                markerEnd={isPhaseActive("backprop") ? "url(#nl-arrow-backprop)" : "url(#nl-arrow-muted)"}
              />
              <path
                d="M 478 232 C 504 256, 548 242, 602 242"
                fill="none"
                stroke={isPhaseActive("backprop") ? svgColors.accentBackprop : svgColors.mutedLine}
                strokeWidth={isPhaseActive("backprop") ? 2.4 : 1.3}
                strokeDasharray={isPhaseActive("backprop") ? "6 4" : undefined}
                className={isPhaseActive("backprop") ? "tedcub-neural-flow" : undefined}
                opacity={isPhaseActive("backprop") ? 1 : 0.55}
                markerEnd={isPhaseActive("backprop") ? "url(#nl-arrow-backprop)" : "url(#nl-arrow-muted)"}
              />
              <rect
                x="392"
                y="252"
                width="96"
                height="24"
                rx="12"
                fill={isPhaseActive("backprop") ? svgColors.accentBackprop : svgColors.badgeBg}
                stroke={isPhaseActive("backprop") ? svgColors.accentBackprop : svgColors.cardBorder}
                strokeWidth="1.2"
              />
              <text
                x="440"
                y="268"
                textAnchor="middle"
                fontSize="11"
                fontWeight="600"
                fill={isPhaseActive("backprop") ? "#ffffff" : svgColors.titleText}
              >
                {isZh ? "③ 干完反哺" : "3. Backprop"}
              </text>
            </g>

            {/* ===== PATH 4: Periodic Sleep Consolidation (S2 -> S1 & S2 -> M2) ===== */}
            <g
              className="cursor-pointer"
              onMouseEnter={() => setHoveredPhase("consolidate")}
              onMouseLeave={() => setHoveredPhase(null)}
              onClick={() => setSelectedPhase("consolidate")}
            >
              <path
                d="M 728 196 L 728 168"
                fill="none"
                stroke={isPhaseActive("consolidate") ? svgColors.accentConsolidate : svgColors.mutedLine}
                strokeWidth={isPhaseActive("consolidate") ? 2.4 : 1.3}
                strokeDasharray={isPhaseActive("consolidate") ? "5 3" : undefined}
                className={isPhaseActive("consolidate") ? "tedcub-neural-flow" : undefined}
                opacity={isPhaseActive("consolidate") ? 1 : 0.6}
                markerEnd={
                  isPhaseActive("consolidate") ? "url(#nl-arrow-consolidate)" : "url(#nl-arrow-muted)"
                }
              />
              <path
                d="M 604 294 C 522 332, 358 332, 278 294"
                fill="none"
                stroke={isPhaseActive("consolidate") ? svgColors.accentConsolidate : svgColors.mutedLine}
                strokeWidth={isPhaseActive("consolidate") ? 2.4 : 1.3}
                strokeDasharray={isPhaseActive("consolidate") ? "6 4" : undefined}
                className={isPhaseActive("consolidate") ? "tedcub-neural-flow" : undefined}
                opacity={isPhaseActive("consolidate") ? 1 : 0.55}
                markerEnd={
                  isPhaseActive("consolidate") ? "url(#nl-arrow-consolidate)" : "url(#nl-arrow-muted)"
                }
              />
              <rect
                x="392"
                y="314"
                width="96"
                height="24"
                rx="12"
                fill={isPhaseActive("consolidate") ? svgColors.accentConsolidate : svgColors.badgeBg}
                stroke={isPhaseActive("consolidate") ? svgColors.accentConsolidate : svgColors.cardBorder}
                strokeWidth="1.2"
              />
              <text
                x="440"
                y="330"
                textAnchor="middle"
                fontSize="11"
                fontWeight="600"
                fill={isPhaseActive("consolidate") ? "#ffffff" : svgColors.titleText}
              >
                {isZh ? "④ 睡眠修剪" : "4. Prune"}
              </text>
            </g>

            {/* ===== NODE M1: Working Memory / Hippocampus ===== */}
            <g
              className="cursor-pointer"
              opacity={isNodeHighlighted("m1") ? 1 : 0.45}
              onClick={() => setSelectedPhase("assemble")}
            >
              <rect
                x="30"
                y="48"
                width="246"
                height="116"
                rx="12"
                fill={svgColors.cardBg}
                stroke={
                  isPhaseActive("assemble") ? svgColors.accentAssemble : svgColors.cardBorder
                }
                strokeWidth={isPhaseActive("assemble") ? 1.8 : 1.1}
              />
              <text x="44" y="72" fontSize="12.5" fontWeight="600" fill={svgColors.titleText}>
                {isZh ? "工作记忆 · 海马体" : "Working Memory"}
              </text>
              <text x="44" y="90" fontSize="10" fill={svgColors.subText}>
                hot-context · Baton · chat.db
              </text>
              <text x="44" y="116" fontSize="11" fontWeight="600" fill={svgColors.accentAssemble}>
                {isZh
                  ? `${metrics.projects.length} 热点项目 · ${metrics.decisions.length} 条近期拍板`
                  : `${metrics.projects.length} hot projects · ${metrics.decisions.length} decisions`}
              </text>
              <text x="44" y="136" fontSize="10.5" fill={svgColors.subText}>
                {archiveStats
                  ? isZh
                    ? `${formatCompactCount(archiveStats.totalMessages)} 条无损原话 · 水位 ${metrics.meterPercent}%`
                    : `${formatCompactCount(archiveStats.totalMessages)} msgs · ${metrics.meterPercent}% seg`
                  : isZh
                    ? `当前段水位 ${metrics.meterPercent}%`
                    : `Current segment ${metrics.meterPercent}%`}
              </text>
            </g>

            {/* ===== NODE M2: Pain Reflex / Trails ===== */}
            <g
              className="cursor-pointer"
              opacity={isNodeHighlighted("m2") ? 1 : 0.45}
              onClick={() => setSelectedPhase("guard")}
            >
              <rect
                x="30"
                y="196"
                width="246"
                height="116"
                rx="12"
                fill={svgColors.cardBg}
                stroke={
                  isPhaseActive("guard")
                    ? svgColors.accentGuard
                    : isPhaseActive("backprop")
                      ? svgColors.accentBackprop
                      : svgColors.cardBorder
                }
                strokeWidth={isPhaseActive("guard") || isPhaseActive("backprop") ? 1.8 : 1.1}
              />
              <text x="44" y="220" fontSize="12.5" fontWeight="600" fill={svgColors.titleText}>
                {isZh ? "痛觉神经 · 条件反射" : "Pain Reflex · Trails"}
              </text>
              <text x="44" y="238" fontSize="10" fill={svgColors.subText}>
                {isZh ? "trails.log 全员共享避坑护栏" : "trails.log shared guardrail memory"}
              </text>
              <text x="44" y="264" fontSize="11" fontWeight="600" fill={svgColors.accentGuard}>
                {isZh
                  ? `[x] ${metrics.hard} 硬红线 · [~] ${metrics.cooling} 冷却中`
                  : `[x] ${metrics.hard} blocks · [~] ${metrics.cooling} cooling`}
              </text>
              <text x="44" y="284" fontSize="10.5" fill={svgColors.subText}>
                {isZh
                  ? `[!] ${metrics.notes} 事故提示 · 共 ${trails.length} 条生效`
                  : `[!] ${metrics.notes} incident notes · ${trails.length} total`}
              </text>
            </g>

            {/* ===== CENTER NODE: Active AI Turn ===== */}
            <g
              className="cursor-pointer"
              opacity={isNodeHighlighted("center") ? 1 : 0.6}
              onClick={() => handleStepPhase(1)}
            >
              <rect
                x="358"
                y="126"
                width="164"
                height="104"
                rx="16"
                fill={svgColors.centerBg}
                stroke={svgColors.centerBorder}
                strokeWidth="1.6"
              />
              <circle cx="378" cy="149" r="4" fill="#10b981" />
              <text x="389" y="153" fontSize="12" fontWeight="600" fill="#ffffff">
                {isZh ? "当下 AI 回合" : "Live AI Turn"}
              </text>
              <text x="374" y="176" fontSize="10.5" fill="#94a3b8">
                {room ? `${room.activeSegmentId} · ${metrics.meterPercent}%` : isZh ? "全局热待命" : "Ready"}
              </text>
              <rect x="374" y="190" width="132" height="24" rx="8" fill="rgba(255,255,255,0.09)" />
              <text x="440" y="206" textAnchor="middle" fontSize="10.5" fontWeight="500" fill="#5eead4">
                {isZh ? "护 KV Cache · 按需激活" : "KV Safe · Lazy Load"}
              </text>
            </g>

            {/* ===== NODE S1: Long-Term Cortex / SOP Skeleton ===== */}
            <g
              className="cursor-pointer"
              opacity={isNodeHighlighted("s1") ? 1 : 0.45}
              onClick={() => setSelectedPhase("assemble")}
            >
              <rect
                x="604"
                y="48"
                width="246"
                height="116"
                rx="12"
                fill={svgColors.cardBg}
                stroke={
                  isPhaseActive("assemble")
                    ? svgColors.accentAssemble
                    : isPhaseActive("guard")
                      ? svgColors.accentGuard
                      : svgColors.cardBorder
                }
                strokeWidth={isPhaseActive("assemble") || isPhaseActive("guard") ? 1.8 : 1.1}
              />
              <text x="618" y="72" fontSize="12.5" fontWeight="600" fill={svgColors.titleText}>
                {isZh ? "长期皮层 · 行为法典" : "Procedural Cortex · SOP"}
              </text>
              <text x="618" y="90" fontSize="10" fill={svgColors.subText}>
                {isZh ? "Master → Shared 拓扑 + @mounts" : "Master → Shared graph + @mounts"}
              </text>
              <text x="618" y="116" fontSize="11" fontWeight="600" fill={svgColors.accentBackprop}>
                {topology?.connected
                  ? isZh
                    ? `${metrics.mastersCount} 主干 · ${metrics.sharedCount} 底座 · ${metrics.edgesCount} 连线`
                    : `${metrics.mastersCount} masters · ${metrics.sharedCount} shared · ${metrics.edgesCount} edges`
                  : isZh
                    ? `${metrics.sopNodeCount} 份已挂载 SOP`
                    : `${metrics.sopNodeCount} mounted SOPs`}
              </text>
              <text x="618" y="136" fontSize="10.5" fill={svgColors.subText}>
                {metrics.reachabilityRate !== null
                  ? isZh
                    ? `AI 可达率 ${metrics.reachabilityRate}% · ${metrics.mountsCount} 处 @mounts`
                    : `AI reach ${metrics.reachabilityRate}% · ${metrics.mountsCount} @mounts`
                  : isZh
                    ? `${metrics.mountsCount} 处物理挂载目录`
                    : `${metrics.mountsCount} @mounts paths`}
              </text>
            </g>

            {/* ===== NODE S2: Sleep Consolidation / Periodic Audit ===== */}
            <g
              className="cursor-pointer"
              opacity={isNodeHighlighted("s2") ? 1 : 0.45}
              onClick={() => setSelectedPhase("consolidate")}
            >
              <rect
                x="604"
                y="196"
                width="246"
                height="116"
                rx="12"
                fill={svgColors.cardBg}
                stroke={
                  isPhaseActive("consolidate")
                    ? svgColors.accentConsolidate
                    : isPhaseActive("backprop")
                      ? svgColors.accentBackprop
                      : svgColors.cardBorder
                }
                strokeWidth={isPhaseActive("consolidate") || isPhaseActive("backprop") ? 1.8 : 1.1}
              />
              <text x="618" y="220" fontSize="12.5" fontWeight="600" fill={svgColors.titleText}>
                {isZh ? "睡眠巩固 · 慢黏菌修剪" : "Sleep Consolidation"}
              </text>
              <text x="618" y="238" fontSize="10" fill={svgColors.subText}>
                {isZh ? "Field Notes 反哺池 + 0-Token 周期体检" : "Field Notes pool + 0-Token audit"}
              </text>
              <text x="618" y="264" fontSize="11" fontWeight="600" fill={svgColors.accentConsolidate}>
                {isZh
                  ? `${metrics.totalFieldNotes} 条沉淀教训 · ${metrics.orphansCount} 孤岛`
                  : `${metrics.totalFieldNotes} Field Notes · ${metrics.orphansCount} orphans`}
              </text>
              <text x="618" y="284" fontSize="10.5" fill={svgColors.subText}>
                {formatMaintenanceInterval(
                  maintenanceConfig?.interval,
                  maintenanceConfig?.enabled,
                  isZh,
                )}
              </text>
            </g>
          </svg>
        </div>

        {/* 4-Phase Interactive Step Selector (Works on both Desktop & Mobile) */}
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {PHASE_ORDER.map((id) => {
            const item = phaseMeta[id];
            const selected = activePhase === id;
            const Icon =
              id === "assemble"
                ? Layers
                : id === "guard"
                  ? ShieldAlert
                  : id === "backprop"
                    ? Zap
                    : Moon;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setSelectedPhase(id)}
                onMouseEnter={() => setHoveredPhase(id)}
                onMouseLeave={() => setHoveredPhase(null)}
                className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left transition ${
                  selected
                    ? "border-slate-900 bg-slate-900 text-white shadow-xs"
                    : "border-slate-200/90 bg-slate-50/70 text-slate-700 hover:border-slate-300 hover:bg-slate-100/70"
                }`}
              >
                <Icon className={`h-3.5 w-3.5 shrink-0 ${selected ? "text-teal-300" : "text-slate-400"}`} />
                <span className="truncate text-[11.5px] font-medium">{item.badge}</span>
              </button>
            );
          })}
        </div>

        {/* Selected Phase Explainer + Live Telemetry Card */}
        <div className="mt-3 rounded-xl border border-slate-200/80 bg-slate-50/60 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="text-[13px] font-semibold text-slate-900">{currentPhase.title}</div>
              <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-teal-700">
                <Sparkles className="h-3 w-3 shrink-0" />
                <span>{currentPhase.analogy}</span>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => handleStepPhase(-1)}
                aria-label={isZh ? "上一阶段" : "Previous phase"}
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => handleStepPhase(1)}
                aria-label={isZh ? "下一阶段" : "Next phase"}
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <p className="mt-2 text-[11.5px] leading-relaxed text-slate-600">
            {currentPhase.mechanism}
          </p>

          {/* Live Readouts for This Phase */}
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
            {currentPhase.liveItems.map((item) => (
              <div
                key={item.label}
                className={`rounded-lg border px-3 py-2 ${tonePillClass(item.tone)}`}
              >
                <div className="text-[10px] opacity-80">{item.label}</div>
                <div className="mt-0.5 text-[11.5px] font-semibold leading-snug">{item.value}</div>
              </div>
            ))}
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-2.5">
            <span className="text-[10.5px] text-slate-400">
              {isZh
                ? `第 ${currentPhase.num} / 4 环 · 以上数字均来自本机此刻真实运行状态`
                : `Stage ${currentPhase.num} of 4 · All numbers reflect live local runtime state`}
            </span>
            <button
              type="button"
              onClick={() => onJumpTab(currentPhase.ctaTab)}
              className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 ring-1 ring-slate-200 transition hover:bg-slate-100 hover:text-slate-900"
            >
              <span>{currentPhase.ctaLabel}</span>
              <ArrowRight className="h-3 w-3" />
            </button>
          </div>
        </div>
      </section>

      {/* 3. Live Cross-Layer Telemetry Showcase: Hot Memory × SOP Backprop Side-by-Side */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 lg:items-start">
        {/* Left: Live Hot-Context Working Memory */}
        <section className="space-y-3 rounded-xl border border-slate-200/90 bg-white p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Flame className="h-4 w-4 text-sky-600" />
              <h3 className="text-[13px] font-semibold text-slate-900">
                {isZh ? "此刻工作记忆焦点（hot-context）" : "Live Working Memory (hot-context)"}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => onJumpTab("memory")}
              className="text-[11px] font-medium text-slate-500 transition hover:text-slate-900"
            >
              {isZh ? "全部记忆 →" : "All memory →"}
            </button>
          </div>

          {/* Active Hot Projects */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-slate-500">
              <span>{isZh ? "近期高频活跃项目" : "Recent Active Projects"}</span>
              <span className="tabular-nums text-slate-400">
                {metrics.projects.length} {isZh ? "个项目" : "projects"} · {metrics.scripts.length}{" "}
                {isZh ? "个脚本" : "scripts"}
              </span>
            </div>
            {metrics.projects.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 px-3 py-4 text-center text-[11px] text-slate-400">
                {isZh ? "对话中自然产生的活跃项目会自动浮现于此" : "Active projects appear here automatically as you work"}
              </div>
            ) : (
              <div className="space-y-1.5">
                {metrics.projects.slice(0, 4).map((p) => (
                  <div
                    key={p.id || p.root}
                    className="rounded-lg border border-slate-200/80 bg-slate-50/50 px-3 py-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-semibold text-slate-800">{p.label}</span>
                      <span className="shrink-0 rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-500 ring-1 ring-slate-200/70">
                        {p.keyFiles.length} {isZh ? "核心文件" : "files"}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[10px] text-slate-400">
                      {p.root}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Recent Cross-Room Decisions */}
          <div className="space-y-1.5 border-t border-slate-100 pt-3">
            <div className="flex items-center justify-between text-[11px] text-slate-500">
              <span>{isZh ? "近期跨房拍板决策" : "Recent Cross-Room Decisions"}</span>
              <span className="tabular-nums text-slate-400">{metrics.decisions.length}</span>
            </div>
            {metrics.decisions.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 px-3 py-3 text-center text-[11px] text-slate-400">
                {isZh ? "暂无已沉淀决策" : "No cross-room decisions yet"}
              </div>
            ) : (
              <div className="space-y-1.5">
                {metrics.decisions.slice(0, 3).map((d, idx) => (
                  <div
                    key={`${d.timestamp}-${idx}`}
                    className="rounded-lg border border-slate-200/70 bg-slate-50/40 px-3 py-2 text-[11px]"
                  >
                    <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
                      <span className="truncate font-medium text-slate-600">
                        {d.partner || d.room}
                      </span>
                      <span className="shrink-0 tabular-nums">
                        {formatShortDateTime(d.timestamp, isZh)}
                      </span>
                    </div>
                    <div className="mt-1 line-clamp-2 leading-relaxed text-slate-700">
                      {d.decision}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Right: SOP Field Notes Accumulation + Active Guardrail Reflex */}
        <section className="space-y-3 rounded-xl border border-slate-200/90 bg-white p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <GitBranch className="h-4 w-4 text-indigo-600" />
              <h3 className="text-[13px] font-semibold text-slate-900">
                {isZh ? "经验沉淀进 SOP 的热点（Field Notes）" : "Memory → SOP Distillation (Field Notes)"}
              </h3>
            </div>
            {sopTopologyEnabled && (
              <button
                type="button"
                onClick={() => onJumpTab("topology")}
                className="text-[11px] font-medium text-slate-500 transition hover:text-slate-900"
              >
                {isZh ? "打开图谱 →" : "Open Graph →"}
              </button>
            )}
          </div>

          {!hub?.connected ? (
            <div className="rounded-lg border border-dashed border-slate-200 px-3 py-5 text-center text-[11px] text-slate-500">
              <div>
                {isZh
                  ? "尚未挂载 SOP 中枢，暂无法展示 Field Notes 沉淀热度。"
                  : "Mount an SOP Hub to inspect Field Notes distillation."}
              </div>
              {onOpenHubSettings && (
                <button
                  type="button"
                  onClick={onOpenHubSettings}
                  className="mt-2 inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                >
                  {isZh ? "去配置 SOP 中枢路径" : "Configure SOP Hub"}
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span>
                    {isZh
                      ? "最活跃的反哺节点（超过 12 条触发睡眠整理）"
                      : "Most Backpropped SOPs (consolidation threshold: 12)"}
                  </span>
                  <span className="tabular-nums text-slate-400">
                    {metrics.totalFieldNotes} {isZh ? "条" : "total"}
                  </span>
                </div>

                {metrics.topFieldNoteNodes.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-200 px-3 py-4 text-center text-[11px] text-slate-400">
                    {isZh
                      ? "当前各 SOP 节点非常精炼（0 条未合并 Field Notes）"
                      : "All SOP nodes are clean (0 pending Field Notes)"}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {metrics.topFieldNoteNodes.map((n) => {
                      const pct = Math.min(100, Math.round((n.fieldNotesCount / 12) * 100));
                      return (
                        <div
                          key={n.id}
                          className="rounded-lg border border-slate-200/80 bg-slate-50/50 px-3 py-2"
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="truncate font-mono font-medium text-slate-800">
                              {n.id}
                            </span>
                            <span
                              className={`shrink-0 font-mono text-[10.5px] font-semibold ${
                                n.fieldNotesBloated ? "text-amber-700" : "text-slate-600"
                              }`}
                            >
                              {n.fieldNotesCount} / 12
                            </span>
                          </div>
                          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-200/70">
                            <div
                              className={`h-full rounded-full transition-[width] ${
                                n.fieldNotesBloated ? "bg-amber-500" : "bg-indigo-500"
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Active Pain Reflex Targets */}
              <div className="space-y-2 border-t border-slate-100 pt-3">
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span className="inline-flex items-center gap-1">
                    <Database className="h-3 w-3 text-rose-500" />
                    {isZh ? "生效中的痛觉拦截示例（trails.log）" : "Active Reflex Guardrails (trails.log)"}
                  </span>
                  <span className="tabular-nums text-slate-400">
                    [x] {metrics.hard} · [~] {metrics.cooling}
                  </span>
                </div>

                {metrics.hardTargets.length === 0 && metrics.coolingTargets.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-200 px-3 py-3 text-center text-[11px] text-slate-400">
                    {isZh ? "当前无硬红线或冷却目标" : "No hard-inhibited or cooling targets"}
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {metrics.hardTargets.map((target) => (
                      <span
                        key={`x-${target}`}
                        className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 font-mono text-[10.5px] font-medium text-rose-700"
                      >
                        <span className="font-bold">[x]</span>
                        <span>{target}</span>
                      </span>
                    ))}
                    {metrics.coolingTargets.map((target) => (
                      <span
                        key={`c-${target}`}
                        className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 font-mono text-[10.5px] font-medium text-amber-800"
                      >
                        <span className="font-bold">[~]</span>
                        <span>{target}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          {/* Subtle Manual Telemetry Sync */}
          <div className="flex items-center justify-between border-t border-slate-100 pt-2.5 text-[10.5px] text-slate-400">
            <span>
              {isZh
                ? "零轮询、零 Token 开销，按需实时读取"
                : "Zero polling, zero token cost, loaded on demand"}
            </span>
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadTelemetry()}
              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
              <span>{isZh ? "同步实况" : "Sync"}</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
