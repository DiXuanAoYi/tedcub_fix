import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Edit3,
  FolderCheck,
  FolderOpen,
  GitBranch,
  Link2Off,
  Loader2,
  Maximize2,
  Minimize2,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { sopHubOpsApi, type SopBackpropOutcome } from "../api/sop-ops";
import {
  api,
  type Persona,
  type SopMaintenanceConfig,
  type SopMaintenanceDeliveryMode,
  type SopMaintenanceInterval,
  type SopTopologyNode,
  type SopTopologyReport,
} from "../api";
import { useAppPreferences } from "../preferences";
import { shellBridge } from "../shell-bridge";
import { appPrompt } from "../utils/app-dialog";
import { ProgressiveListFooter } from "./ProgressiveListFooter";

export interface SopTopologyTabProps {
  active: boolean;
  isZh: boolean;
  variant?: "embedded" | "fullscreen";
  refreshSignal?: number;
  onStartAiGuide?: (prompt: string, title?: string, targetPersonaId?: string | null) => void;
  onNotify?: (msg: string, ok: boolean) => void;
  onOpenFullscreen?: () => void;
}

function truncateLabel(text: string, maxUnits: number): string {
  const s = text.trim();
  const limit = Math.max(6, maxUnits);
  let used = 0;
  let cutIdx = s.length;
  for (let i = 0; i < s.length; i += 1) {
    const code = s.charCodeAt(i);
    const w = code > 0x2e80 ? 1.85 : 1;
    if (used + w > limit) {
      cutIdx = i;
      break;
    }
    used += w;
  }
  if (cutIdx >= s.length) return s;
  return `${s.slice(0, Math.max(3, cutIdx - 1))}…`;
}

function formatShortTime(iso: string | null | undefined, isZh: boolean): string {
  if (!iso) return isZh ? "尚未体检" : "Never";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(isZh ? "zh-CN" : "en-US", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function SopTopologyTab({
  active,
  isZh,
  variant = "embedded",
  refreshSignal = 0,
  onStartAiGuide,
  onNotify,
  onOpenFullscreen,
}: SopTopologyTabProps) {
  const isFullscreen = variant === "fullscreen";
  const { resolvedTheme } = useAppPreferences();
  const isDark = resolvedTheme === "dark";
  const [report, setReport] = useState<SopTopologyReport | null>(null);
  const [config, setConfig] = useState<SopMaintenanceConfig | null>(null);
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [loading, setLoading] = useState(false);
  const [hubActionBusy, setHubActionBusy] = useState(false);
  const [defaultHubDir, setDefaultHubDir] = useState("");
  const [checking, setChecking] = useState(false);
  const [dispatchingAi, setDispatchingAi] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inlineMsg, setInlineMsg] = useState<string | null>(null);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [editingNodePath, setEditingNodePath] = useState<string | null>(null);
  const [editorContent, setEditorContent] = useState("");
  const [editorLoading, setEditorLoading] = useState(false);
  const [editorSaving, setEditorSaving] = useState(false);
  const [backpropNote, setBackpropNote] = useState("");
  const [backpropOutcome, setBackpropOutcome] = useState<SopBackpropOutcome>("lesson");
  const [backpropBusy, setBackpropBusy] = useState(false);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [showMounts, setShowMounts] = useState(false);
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [fitToViewport, setFitToViewport] = useState(false);
  const [nodeFilter, setNodeFilter] = useState("");
  const deferredNodeFilter = useDeferredValue(nodeFilter);
  const initialSharedLimit = isFullscreen ? 24 : 18;
  const [sharedLimit, setSharedLimit] = useState<number>(initialSharedLimit);

  useEffect(() => {
    setSharedLimit(initialSharedLimit);
  }, [initialSharedLimit, onlyIssues, deferredNodeFilter]);

  // Container-adaptive SVG width tracking via ResizeObserver
  const graphContainerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(isFullscreen ? 980 : 620);

  useEffect(() => {
    const el = graphContainerRef.current;
    if (!el) return;
    const measure = () => {
      const next = Math.floor(el.clientWidth);
      if (next > 160) {
        setContainerWidth((prev) => (Math.abs(prev - next) >= 4 ? next : prev));
      }
    };
    measure();
    const rafId =
      typeof requestAnimationFrame === "function" ? requestAnimationFrame(measure) : 0;
    if (typeof ResizeObserver === "undefined") {
      return () => {
        if (rafId && typeof cancelAnimationFrame === "function") cancelAnimationFrame(rafId);
      };
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      if (rafId && typeof cancelAnimationFrame === "function") cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [active, report?.connected, onlyIssues, selectedNodeId, isFullscreen]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [topoRes, personaRes] = await Promise.all([
        api.getSopTopology(),
        api.listPersonas().catch(() => ({ personas: [] as Persona[] })),
      ]);
      setReport(topoRes.report);
      setConfig(topoRes.maintenanceConfig);
      if (topoRes.defaultHubDir) setDefaultHubDir(topoRes.defaultHubDir);
      const sortedPersonas = [...(personaRes.personas || [])].sort((a, b) => {
        const ac = a.inContacts ? 0 : 1;
        const bc = b.inContacts ? 0 : 1;
        if (ac !== bc) return ac - bc;
        return a.name.localeCompare(b.name);
      });
      setPersonas(sortedPersonas);
    } catch (err) {
      setError((err as Error).message || (isZh ? "加载 SOP 图谱失败" : "Failed to load SOP graph"));
    } finally {
      setLoading(false);
    }
  }, [isZh]);

  // Strictly lazy: only fetches when the user actually views this tab (or hits refresh)
  useEffect(() => {
    if (!active) return;
    setInlineMsg(null);
    void loadData();
  }, [active, refreshSignal, loadData]);

  const handleInitBuiltinHub = async () => {
    setHubActionBusy(true);
    setError(null);
    try {
      const res = await api.initSopHub();
      setReport(res.report);
      setConfig(res.maintenanceConfig);
      const msg = isZh
        ? `已初始化并挂载标准 SOP 中枢：${res.hubDir}（新建 ${res.createdFiles.length} 个文件，保留 ${res.skippedFiles.length} 个已有文件）`
        : `Initialized & mounted standard SOP hub: ${res.hubDir} (${res.createdFiles.length} created, ${res.skippedFiles.length} kept)`;
      setInlineMsg(msg);
      onNotify?.(msg, true);
    } catch (err) {
      const msg = (err as Error).message || (isZh ? "初始化内置中枢失败" : "Failed to initialize SOP hub");
      setError(msg);
      onNotify?.(msg, false);
    } finally {
      setHubActionBusy(false);
    }
  };

  const handleSwitchHubDir = async () => {
    setHubActionBusy(true);
    setError(null);
    try {
      let picked: string | null = null;
      if (shellBridge.pickDirectory) {
        picked = await shellBridge.pickDirectory(
          isZh ? "选择 SOP 中枢目录（含 sop-workspace.yaml 或 SOP.md）" : "Select SOP Hub Directory",
        );
      } else {
        picked = await appPrompt(
          isZh
            ? "请输入包含 sop-workspace.yaml 或 SOP.md 的本机目录路径："
            : "Enter local directory path containing sop-workspace.yaml or SOP.md:",
          report?.hubDir || defaultHubDir || "",
          {
            title: isZh ? "切换 SOP 中枢目录" : "Switch SOP Hub Directory",
            placeholder: defaultHubDir || "~/Projects/sop-hub",
          },
        );
      }
      const trimmed = (picked || "").trim();
      if (!trimmed) return;
      await api.updateContextConfig({ sopHubDir: trimmed });
      await loadData();
      const msg = isZh ? `已切换 SOP 中枢目录：${trimmed}` : `Switched SOP hub directory: ${trimmed}`;
      setInlineMsg(msg);
      onNotify?.(msg, true);
    } catch (err) {
      const msg = (err as Error).message || (isZh ? "切换中枢目录失败" : "Failed to switch SOP hub directory");
      setError(msg);
      onNotify?.(msg, false);
    } finally {
      setHubActionBusy(false);
    }
  };

  const handleOpenNodeEditor = async (relPath: string) => {
    setEditorLoading(true);
    setError(null);
    try {
      const res = await sopHubOpsApi.readFile(relPath);
      setEditingNodePath(res.file.path);
      setEditorContent(res.file.content);
    } catch (err) {
      setError((err as Error).message || (isZh ? "读取 SOP 文件失败" : "Failed to read SOP file"));
    } finally {
      setEditorLoading(false);
    }
  };

  const handleSaveNodeEditor = async () => {
    if (!editingNodePath) return;
    setEditorSaving(true);
    setError(null);
    try {
      const res = await sopHubOpsApi.saveFile(editingNodePath, editorContent);
      if (res.report) setReport(res.report);
      const msg = isZh ? `已保存 ${editingNodePath} 并完成图谱重检` : `Saved ${editingNodePath} & re-audited graph`;
      setInlineMsg(msg);
      onNotify?.(msg, true);
    } catch (err) {
      setError((err as Error).message || (isZh ? "保存 SOP 文件失败" : "Failed to save SOP file"));
    } finally {
      setEditorSaving(false);
    }
  };

  const handleBackpropFieldNote = async (node: SopTopologyNode) => {
    const clean = backpropNote.trim();
    if (!clean) return;
    setBackpropBusy(true);
    setError(null);
    try {
      const res = await sopHubOpsApi.appendFieldNote({
        path: node.relPath,
        note: clean,
        outcome: backpropOutcome,
        target: node.id,
      });
      if (res.report) setReport(res.report);
      setBackpropNote("");
      if (editingNodePath === node.relPath) {
        const refreshed = await sopHubOpsApi.readFile(node.relPath);
        setEditorContent(refreshed.file.content);
      }
      const msg = isZh
        ? `已将经验反传至 ${node.relPath}（并写入 trails.log）`
        : `Backpropagated Field Note to ${node.relPath} (+ trails.log)`;
      setInlineMsg(msg);
      onNotify?.(msg, true);
    } catch (err) {
      setError((err as Error).message || (isZh ? "反传经验失败" : "Failed to append Field Note"));
    } finally {
      setBackpropBusy(false);
    }
  };

  const handleCreateSopNode = async (kind: "master" | "shared") => {
    const slug = await appPrompt(
      isZh
        ? `输入新 ${kind === "master" ? "主流程 (Master)" : "共用底座 (Shared)"} 的英文 slug（小写字母/数字/连字符，如 release-check）：`
        : `Enter slug for new ${kind} SOP node (lowercase letters/digits/hyphens):`,
      "",
      {
        title: isZh
          ? kind === "master"
            ? "新建主流程 (Master SOP)"
            : "新建共用技能底座 (Shared SOP)"
          : `Create New ${kind.toUpperCase()} Node`,
        placeholder: kind === "master" ? "daily-audit" : "code-review-gate",
      },
    );
    if (!slug?.trim()) return;
    const title = await appPrompt(
      isZh ? "输入节点显示标题：" : "Enter display title:",
      slug.trim(),
      {
        title: isZh ? "节点标题" : "Node Title",
      },
    );
    if (!title?.trim()) return;
    setHubActionBusy(true);
    setError(null);
    try {
      const sharedIds = (report?.nodes || [])
        .filter((n) => n.kind === "shared")
        .slice(0, 1)
        .map((n) => n.id.replace(/^shared\//, "").replace(/\/SHARED\.md$/i, ""));
      const res = await sopHubOpsApi.createNode({
        kind,
        slug: slug.trim().toLowerCase(),
        title: title.trim(),
        sharedDeps: kind === "master" ? sharedIds : undefined,
      });
      if (res.report) setReport(res.report);
      const msg = isZh
        ? `已创建 ${res.relativePath} 并注册到 sop-workspace.yaml`
        : `Created ${res.relativePath} & registered in sop-workspace.yaml`;
      setInlineMsg(msg);
      onNotify?.(msg, true);
    } catch (err) {
      setError((err as Error).message || (isZh ? "创建节点失败" : "Failed to create node"));
    } finally {
      setHubActionBusy(false);
    }
  };

  const handleRunNodeInChat = (node: SopTopologyNode) => {
    const prompt = isZh
      ? `请按 SOP 中枢节点「${node.title}」（${node.relPath}）的标准流程执行本次任务。先读取该 SOP 文件及其引用的共享规范，再逐步推进并在结束后总结可反传的 Field Notes。`
      : `Execute this task following SOP Hub node "${node.title}" (${node.relPath}). Read the SOP and its referenced shared units first, then proceed step-by-step and summarize any Field Notes to backpropagate.`;
    if (onStartAiGuide) {
      onStartAiGuide(prompt, node.title, config?.targetPersonaId ?? null);
    } else {
      window.dispatchEvent(
        new CustomEvent("tedcub:run-sop-prompt", {
          detail: { prompt, title: node.title, relPath: node.relPath },
        }),
      );
    }
    onNotify?.(
      isZh ? `已在聊天室启动 SOP 流程「${node.title}」` : `Launched SOP "${node.title}" in chat`,
      true,
    );
  };

  const handleUpdateConfig = async (
    patch: Partial<
      Pick<SopMaintenanceConfig, "enabled" | "interval" | "deliveryMode" | "targetPersonaId">
    >,
  ) => {
    setSavingConfig(true);
    setError(null);
    try {
      const res = await api.updateSopMaintenanceConfig(patch);
      setConfig(res.config);
    } catch (err) {
      setError((err as Error).message || (isZh ? "保存配置失败" : "Failed to save config"));
    } finally {
      setSavingConfig(false);
    }
  };

  const handleZeroTokenPreFlight = async () => {
    setChecking(true);
    setError(null);
    setInlineMsg(null);
    try {
      const outcome = await api.runSopMaintenanceCheck({
        allowDispatch: false,
        locale: isZh ? "zh-CN" : "en",
      });
      setReport(outcome.report);
      setConfig(outcome.config);
      const summary = outcome.report.diagnostics.needsMaintenance
        ? isZh
          ? `零 Token 预检完成（${outcome.report.auditDurationMs}ms）：检出 ${outcome.report.diagnostics.issueCount} 项待整理，可点击「立即让 AI 整理」。`
          : `Zero-token check (${outcome.report.auditDurationMs}ms): found ${outcome.report.diagnostics.issueCount} item(s).`
        : isZh
          ? `零 Token 预检全绿（${outcome.report.auditDurationMs}ms）：0 孤岛、0 断链，无需消耗模型 Token。`
          : `All green (${outcome.report.auditDurationMs}ms): 0 orphans, 0 broken refs, 0 tokens spent.`;
      setInlineMsg(summary);
      onNotify?.(summary, !outcome.report.diagnostics.needsMaintenance);
    } catch (err) {
      setError((err as Error).message || (isZh ? "预检失败" : "Check failed"));
    } finally {
      setChecking(false);
    }
  };

  const handleLaunchAiConsolidation = async () => {
    if (!onStartAiGuide) return;
    setDispatchingAi(true);
    setError(null);
    try {
      const outcome = await api.runSopMaintenanceCheck({
        allowDispatch: false,
        locale: isZh ? "zh-CN" : "en",
      });
      setReport(outcome.report);
      setConfig(outcome.config);
      onStartAiGuide(
        outcome.prompt,
        isZh ? "SOP 慢黏菌拓扑整理" : "SOP Slow-Consolidation Audit",
        config?.targetPersonaId ?? null,
      );
    } catch (err) {
      setError((err as Error).message || (isZh ? "生成整理工单失败" : "Failed to build audit brief"));
    } finally {
      setDispatchingAi(false);
    }
  };

  // Responsive SVG geometry derived from actual container width
  const graphLayout = useMemo(() => {
    const safeWidth = Math.max(320, containerWidth);
    const isCompact = safeWidth < 520;
    const isWide = safeWidth >= 820;

    const padX = isCompact ? 10 : isWide ? 22 : 14;
    const padY = 28;
    const nodeH = isFullscreen ? 34 : isCompact ? 28 : 30;
    const rowGap = isFullscreen ? 8 : isCompact ? 5 : 6;
    const fontSize = isCompact ? 10 : isWide ? 11.5 : 10.5;
    const innerW = Math.max(296, safeWidth - padX * 2);
    const colGap = isWide
      ? Math.round(Math.min(250, Math.max(130, innerW * 0.24)))
      : isCompact
        ? Math.round(Math.max(44, innerW * 0.14))
        : Math.round(Math.min(116, Math.max(68, innerW * 0.17)));
    const nodeW = Math.max(120, Math.floor((innerW - colGap) / 2));
    const svgWidth = padX * 2 + nodeW * 2 + colGap;

    const badgeReserve = isCompact ? 34 : 46;
    const maxLabelChars = Math.max(11, Math.floor((nodeW - 18 - badgeReserve) / (fontSize * 0.62)));

    if (!report || !report.connected) {
      return {
        masters: [] as Array<SopTopologyNode & { x: number; y: number }>,
        shared: [] as Array<SopTopologyNode & { x: number; y: number }>,
        totalSharedCount: 0,
        hiddenSharedCount: 0,
        nodePos: new Map<string, { x: number; y: number; node: SopTopologyNode }>(),
        edges: [] as SopTopologyReport["edges"],
        svgWidth,
        svgHeight: 160,
        nodeW,
        nodeH,
        padX,
        colGap,
        fontSize,
        maxLabelChars,
      };
    }

    const mastersRaw = report.nodes.filter((n) => n.kind === "master");
    const sharedRaw = report.nodes.filter((n) => n.kind !== "master");
    const query = deferredNodeFilter.trim().toLowerCase();

    const matchesQuery = (n: SopTopologyNode) =>
      n.id.toLowerCase().includes(query) ||
      (n.title || "").toLowerCase().includes(query) ||
      n.relPath.toLowerCase().includes(query);

    let sharedFiltered = onlyIssues
      ? sharedRaw.filter((n) => n.kind === "orphan" || n.kind === "missing" || n.fieldNotesBloated)
      : sharedRaw;
    let mastersFiltered = onlyIssues
      ? mastersRaw.filter(
          (m) =>
            !m.exists ||
            m.fieldNotesBloated ||
            report.diagnostics.brokenRefs.some((b) => b.fromId === m.id) ||
            m.references.some((refId) => sharedFiltered.some((s) => s.id === refId)),
        )
      : mastersRaw;

    if (query) {
      const matchedMasterIds = new Set(mastersFiltered.filter(matchesQuery).map((m) => m.id));
      const matchedSharedIds = new Set(sharedFiltered.filter(matchesQuery).map((s) => s.id));
      const relatedMasterIds = new Set(matchedMasterIds);
      const relatedSharedIds = new Set(matchedSharedIds);
      for (const e of report.edges) {
        if (matchedMasterIds.has(e.from)) relatedSharedIds.add(e.to);
        if (matchedSharedIds.has(e.to)) relatedMasterIds.add(e.from);
      }
      mastersFiltered = mastersFiltered.filter((m) => relatedMasterIds.has(m.id));
      sharedFiltered = sharedFiltered.filter((s) => relatedSharedIds.has(s.id));
    }

    const totalSharedCount = sharedFiltered.length;

    // Progressive windowing for Shared nodes (keeps graph compact when hub grows to 80-200+ SOPs),
    // while guaranteeing any currently selected node and its direct targets remain visible.
    let sharedVisible = sharedFiltered;
    if (!onlyIssues && !query && sharedFiltered.length > sharedLimit) {
      const requiredIds = new Set<string>();
      if (selectedNodeId) {
        requiredIds.add(selectedNodeId);
        for (const e of report.edges) {
          if (e.from === selectedNodeId) requiredIds.add(e.to);
          if (e.to === selectedNodeId) requiredIds.add(e.from);
        }
      }
      const head = sharedFiltered.slice(0, sharedLimit);
      const headIds = new Set(head.map((n) => n.id));
      const extras = sharedFiltered.filter((n) => requiredIds.has(n.id) && !headIds.has(n.id));
      sharedVisible = [...head, ...extras];
    }

    const hiddenSharedCount = Math.max(0, totalSharedCount - sharedVisible.length);

    const mastersBlockH =
      mastersFiltered.length > 0
        ? mastersFiltered.length * (nodeH + rowGap) - rowGap
        : nodeH;
    const sharedBlockH =
      sharedVisible.length > 0
        ? sharedVisible.length * (nodeH + rowGap) - rowGap
        : nodeH;
    const maxBlockH = Math.max(mastersBlockH, sharedBlockH, nodeH);

    // Top-align both columns directly under their column headers to eliminate large top-left blank voids
    const mastersStartY = padY;
    const sharedStartY = padY;
    const rightX = padX + nodeW + colGap;

    const masters = mastersFiltered.map((n, idx) => ({
      ...n,
      x: padX,
      y: mastersStartY + idx * (nodeH + rowGap),
    }));
    const shared = sharedVisible.map((n, idx) => ({
      ...n,
      x: rightX,
      y: sharedStartY + idx * (nodeH + rowGap),
    }));

    const nodePos = new Map<string, { x: number; y: number; node: SopTopologyNode }>();
    for (const m of masters) nodePos.set(m.id, { x: m.x, y: m.y, node: m });
    for (const s of shared) nodePos.set(s.id, { x: s.x, y: s.y, node: s });

    const visibleEdges = report.edges.filter(
      (e) => nodePos.has(e.from) && nodePos.has(e.to),
    );

    const svgHeight = Math.max(140, padY + maxBlockH + 18);

    return {
      masters,
      shared,
      totalSharedCount,
      hiddenSharedCount,
      nodePos,
      edges: visibleEdges,
      svgWidth,
      svgHeight,
      nodeW,
      nodeH,
      padX,
      colGap,
      fontSize,
      maxLabelChars,
    };
  }, [report, onlyIssues, deferredNodeFilter, sharedLimit, selectedNodeId, containerWidth, isFullscreen]);

  const focusNodeId = hoveredNodeId || selectedNodeId;
  const focusNeighbors = useMemo(() => {
    if (!focusNodeId || !report) return new Set<string>();
    const set = new Set<string>([focusNodeId]);
    for (const e of report.edges) {
      if (e.from === focusNodeId) set.add(e.to);
      if (e.to === focusNodeId) set.add(e.from);
    }
    return set;
  }, [focusNodeId, report]);

  const selectedNode = useMemo(() => {
    if (!selectedNodeId || !report) return null;
    return report.nodes.find((n) => n.id === selectedNodeId) ?? null;
  }, [selectedNodeId, report]);

  if (loading && !report) {
    return (
      <div className="flex items-center justify-center gap-2 py-12 text-slate-500">
        <Loader2 className="h-4 w-4 animate-spin" />
        <span>{isZh ? "正在惰性解析 SOP 拓扑图谱…" : "Auditing SOP topology…"}</span>
      </div>
    );
  }

  const diag = report?.diagnostics;

  const renderNodeDetailCard = (node: SopTopologyNode) => (
    <div
      className="rounded-xl border p-3.5 text-[11.5px]"
      style={{
        borderColor: "var(--tc-border)",
        backgroundColor: "var(--tc-surface-subtle)",
        color: "var(--tc-ink)",
      }}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-semibold" style={{ color: "var(--tc-ink)" }}>{node.title}</div>
          <div className="mt-0.5 break-all font-mono text-[10.5px]" style={{ color: "var(--tc-ink-muted)" }}>
            {node.uri}
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            setSelectedNodeId(null);
            setEditingNodePath(null);
          }}
          className="rounded-md px-1.5 py-0.5 text-[10.5px] opacity-75 hover:opacity-100"
          style={{ color: "var(--tc-ink-muted)" }}
        >
          {isZh ? "关闭" : "Close"}
        </button>
      </div>
      <div className="mt-1.5 break-all font-mono text-[10.5px]" style={{ color: "var(--tc-ink-muted)" }}>
        {node.relPath}
      </div>

      {/* Interactive Closed-Loop Actions */}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => handleRunNodeInChat(node)}
          className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition hover:opacity-90"
          style={{ backgroundColor: "var(--tc-accent-bg)", color: "var(--tc-accent-ink)", border: "1px solid var(--tc-accent-border)" }}
        >
          <Play className="h-3 w-3" />
          {isZh ? "一键在聊天室运行" : "Run in Chat"}
        </button>
        <button
          type="button"
          disabled={editorLoading}
          onClick={() => {
            if (editingNodePath === node.relPath) {
              setEditingNodePath(null);
            } else {
              void handleOpenNodeEditor(node.relPath);
            }
          }}
          className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition hover:opacity-90 disabled:opacity-50"
          style={{
            borderColor: "var(--tc-border)",
            backgroundColor: "var(--tc-surface)",
            color: "var(--tc-ink)",
          }}
        >
          {editorLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Edit3 className="h-3 w-3" />}
          {editingNodePath === node.relPath
            ? isZh
              ? "收起编辑器"
              : "Hide Editor"
            : isZh
              ? "在线编辑 SOP"
              : "Edit SOP"}
        </button>
      </div>

      {/* Inline SOP Markdown Editor */}
      {editingNodePath === node.relPath && (
        <div
          className="mt-2.5 space-y-2 rounded-lg border p-2.5"
          style={{
            borderColor: "var(--tc-border)",
            backgroundColor: "var(--tc-surface)",
          }}
        >
          <textarea
            value={editorContent}
            onChange={(e) => setEditorContent(e.target.value)}
            rows={10}
            className="w-full resize-y rounded-md border p-2 font-mono text-[11px] leading-relaxed outline-none"
            style={{
              borderColor: "var(--tc-border)",
              backgroundColor: "var(--tc-surface-subtle)",
              color: "var(--tc-ink)",
            }}
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditingNodePath(null)}
              className="rounded-md border px-2.5 py-1 text-[11px]"
              style={{ borderColor: "var(--tc-border)", color: "var(--tc-ink-muted)" }}
            >
              {isZh ? "取消" : "Cancel"}
            </button>
            <button
              type="button"
              disabled={editorSaving}
              onClick={() => void handleSaveNodeEditor()}
              className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
              style={{ backgroundColor: "var(--tc-accent-bg)", color: "var(--tc-accent-ink)", border: "1px solid var(--tc-accent-border)" }}
            >
              {editorSaving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />}
              {isZh ? "保存并重检图谱" : "Save & Re-audit"}
            </button>
          </div>
        </div>
      )}

      {/* Quick Backprop Field Note */}
      <div
        className="mt-2.5 rounded-lg border p-2"
        style={{
          borderColor: "var(--tc-border)",
          backgroundColor: "var(--tc-surface)",
        }}
      >
        <div className="mb-1 text-[10.5px] font-medium" style={{ color: "var(--tc-ink-muted)" }}>
          {isZh ? "经验反传（追加到 ## Field Notes + trails.log）" : "Backprop Field Note (+ trails.log)"}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <select
            value={backpropOutcome}
            onChange={(e) => setBackpropOutcome(e.target.value as SopBackpropOutcome)}
            className="rounded-md border px-1.5 py-1 text-[10.5px] outline-none"
            style={{
              borderColor: "var(--tc-border)",
              backgroundColor: "var(--tc-surface-subtle)",
              color: "var(--tc-ink)",
            }}
          >
            <option value="lesson">{isZh ? "经验" : "Lesson"}</option>
            <option value="success">{isZh ? "成功" : "Success"}</option>
            <option value="partial">{isZh ? "部分" : "Partial"}</option>
            <option value="failed">{isZh ? "踩坑" : "Failed"}</option>
          </select>
          <input
            type="text"
            value={backpropNote}
            onChange={(e) => setBackpropNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void handleBackpropFieldNote(node);
              }
            }}
            placeholder={isZh ? "记录本次踩坑/最佳实践，回车一键写入…" : "Record a lesson or pitfall and press Enter…"}
            className="min-w-[160px] flex-1 rounded-md border px-2 py-1 text-[11px] outline-none"
            style={{
              borderColor: "var(--tc-border)",
              backgroundColor: "var(--tc-surface-subtle)",
              color: "var(--tc-ink)",
            }}
          />
          <button
            type="button"
            disabled={backpropBusy || !backpropNote.trim()}
            onClick={() => void handleBackpropFieldNote(node)}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10.5px] font-semibold disabled:opacity-45"
            style={{ backgroundColor: "var(--tc-accent-bg)", color: "var(--tc-accent-ink)", border: "1px solid var(--tc-accent-border)" }}
          >
            {backpropBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
            {isZh ? "反传" : "Append"}
          </button>
        </div>
      </div>

      <div className="mt-2.5 flex flex-wrap gap-3 text-[11px]" style={{ color: "var(--tc-ink-muted)" }}>
        <span>
          {isZh ? "入度" : "In"}: <b>{node.inDegree}</b>
        </span>
        <span>
          {isZh ? "出度" : "Out"}: <b>{node.outDegree}</b>
        </span>
        <span className={node.fieldNotesBloated ? "font-medium text-amber-700" : ""}>
          Field Notes: <b>{node.fieldNotesCount}</b>
          {node.fieldNotesBloated ? (isZh ? "（>12 建议合并）" : " (>12)") : ""}
        </span>
      </div>
      {node.referencedBy.length > 0 && (
        <div className="mt-2 space-y-1 text-[11px] text-slate-600">
          <div className="text-[10.5px] text-slate-400">{isZh ? "被引用自：" : "Used by:"}</div>
          <div className="flex flex-wrap gap-1">
            {node.referencedBy.map((refId) => (
              <button
                key={refId}
                type="button"
                onClick={() => setSelectedNodeId(refId)}
                className="rounded-md bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-700 ring-1 ring-slate-200 transition hover:bg-slate-100"
              >
                {refId}
              </button>
            ))}
          </div>
        </div>
      )}
      {node.references.length > 0 && (
        <div className="mt-2 space-y-1 text-[11px] text-slate-600">
          <div className="text-[10.5px] text-slate-400">{isZh ? "引用底座：" : "Uses:"}</div>
          <div className="flex flex-wrap gap-1">
            {node.references.map((refId) => (
              <button
                key={refId}
                type="button"
                onClick={() => setSelectedNodeId(refId)}
                className="rounded-md bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-700 ring-1 ring-slate-200 transition hover:bg-slate-100"
              >
                {refId}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className={isFullscreen ? "space-y-5" : "space-y-4"}>
      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[11.5px] text-rose-700">
          {error}
        </div>
      )}

      {inlineMsg && (
        <div
          role="status"
          className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-[11.5px] leading-relaxed text-slate-700"
        >
          {inlineMsg}
        </div>
      )}

      {/* 1. Compact Header & AI Efficacy Summary */}
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <GitBranch className="h-4 w-4 shrink-0 text-slate-700" />
            <span className="text-[13px] font-semibold text-slate-900">
              {isZh ? "SOP 中枢神经图谱" : "SOP Nervous System Graph"}
            </span>
            {report?.connected && (
              <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[10.5px] text-slate-600">
                {report.hubName} · {report.auditDurationMs}ms
              </span>
            )}
            {diag && (
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                  diag.healthStatus === "healthy"
                    ? "bg-emerald-50 text-emerald-700"
                    : diag.healthStatus === "attention"
                      ? "bg-amber-50 text-amber-800"
                      : "bg-slate-100 text-slate-600"
                }`}
              >
                {diag.healthStatus === "healthy" ? (
                  <>
                    <CheckCircle2 className="h-3 w-3" />
                    {isZh ? "结构全绿" : "Healthy"}
                  </>
                ) : diag.healthStatus === "attention" ? (
                  <>
                    <AlertTriangle className="h-3 w-3" />
                    {isZh ? `待整理 ${diag.issueCount} 项` : `${diag.issueCount} issue(s)`}
                  </>
                ) : (
                  <>{isZh ? "未挂载中枢" : "Disconnected"}</>
                )}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {!report?.connected && (
              <button
                type="button"
                disabled={hubActionBusy || loading}
                onClick={() => void handleInitBuiltinHub()}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-slate-800 disabled:opacity-50"
              >
                {hubActionBusy ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Sparkles className="h-3 w-3" />
                )}
                <span>{isZh ? "一键初始化内置中枢" : "Init Built-in Hub"}</span>
              </button>
            )}
            {report?.connected && (
              <>
                <button
                  type="button"
                  disabled={hubActionBusy || loading}
                  onClick={() => void handleCreateSopNode("master")}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50"
                >
                  <Plus className="h-3 w-3" />
                  <span>{isZh ? "新建主流程" : "New Master"}</span>
                </button>
                <button
                  type="button"
                  disabled={hubActionBusy || loading}
                  onClick={() => void handleCreateSopNode("shared")}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50"
                >
                  <Plus className="h-3 w-3" />
                  <span>{isZh ? "新建共用底座" : "New Shared"}</span>
                </button>
              </>
            )}
            <button
              type="button"
              disabled={hubActionBusy || loading}
              onClick={() => void handleSwitchHubDir()}
              title={report?.hubDir || defaultHubDir || undefined}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50"
            >
              <FolderOpen className="h-3 w-3" />
              <span>{isZh ? "切换中枢目录" : "Switch Hub"}</span>
            </button>
            {!isFullscreen && onOpenFullscreen && (
              <button
                type="button"
                onClick={onOpenFullscreen}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-100 hover:text-slate-900"
              >
                <Maximize2 className="h-3 w-3" />
                <span>{isZh ? "全屏查看" : "Fullscreen"}</span>
              </button>
            )}
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadData()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
              <span>{isZh ? "重新扫描" : "Rescan"}</span>
            </button>
          </div>
        </div>

        <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">
          {isZh
            ? "平时对话 0 Token、0 扫描开销；仅点开此页或周期预检时按需解析。消灭孤岛与断链可确保 AI 按主干精准拉齐全部共享规范与文件路径。"
            : "Zero per-turn overhead. Parsed lazily on demand. Keeping shared SOPs connected and mounts valid lets AI reach rules and files without blind scans."}
        </p>

        {report?.connected && diag && (
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 px-3 py-2">
              <div className="text-[10.5px] text-slate-500">
                {isZh ? "AI 共享可达率" : "AI Reachability"}
              </div>
              <div className="mt-0.5 flex items-baseline gap-1.5">
                <span
                  className={`text-[15px] font-semibold ${
                    diag.aiReachabilityRate === 100 ? "text-emerald-700" : "text-amber-700"
                  }`}
                >
                  {diag.aiReachabilityRate}%
                </span>
                <span className="text-[10.5px] text-slate-400">
                  {report.counts.shared - report.counts.orphans}/{report.counts.shared}
                </span>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 px-3 py-2">
              <div className="text-[10.5px] text-slate-500">
                {isZh ? "挂载路径有效率" : "Valid @mounts"}
              </div>
              <div className="mt-0.5 flex items-baseline gap-1.5">
                <span
                  className={`text-[15px] font-semibold ${
                    diag.mountsValidRate === 100 ? "text-emerald-700" : "text-rose-700"
                  }`}
                >
                  {diag.mountsValidRate}%
                </span>
                <span className="text-[10.5px] text-slate-400">
                  {report.counts.mounts - diag.brokenMounts.length}/{report.counts.mounts}
                </span>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 px-3 py-2">
              <div className="text-[10.5px] text-slate-500">
                {isZh ? "主干 / 引用边" : "Masters / Edges"}
              </div>
              <div className="mt-0.5 text-[15px] font-semibold text-slate-800">
                {report.counts.masters}{" "}
                <span className="text-[11px] font-normal text-slate-400">
                  / {report.counts.edges}
                </span>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 px-3 py-2">
              <div className="text-[10.5px] text-slate-500">
                {isZh ? "孤岛 / 超限教训" : "Orphans / Bloated"}
              </div>
              <div className="mt-0.5 flex items-baseline gap-1.5">
                <span
                  className={`text-[15px] font-semibold ${
                    diag.orphans.length + diag.bloatedFieldNotes.length === 0
                      ? "text-emerald-700"
                      : "text-amber-700"
                  }`}
                >
                  {diag.orphans.length} / {diag.bloatedFieldNotes.length}
                </span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 2. Interactive Responsive Pure SVG Topology Graph */}
      {report?.connected ? (
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-slate-900" />
                {isZh ? "Master 主干" : "Master"}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm border border-slate-300 bg-white" />
                {isZh ? "Shared 底座" : "Shared"}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm border border-dashed border-amber-500 bg-amber-50" />
                {isZh ? "孤岛节点" : "Orphan"}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {(report.counts.masters + report.counts.shared) > 14 && (
                <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50/80 px-2 py-1 focus-within:border-slate-400 focus-within:bg-white">
                  <Search className="h-3 w-3 shrink-0 text-slate-400" />
                  <input
                    type="text"
                    value={nodeFilter}
                    onChange={(e) => setNodeFilter(e.target.value)}
                    placeholder={isZh ? "筛选节点…" : "Filter nodes…"}
                    className="w-28 bg-transparent text-[11px] text-slate-800 outline-none placeholder:text-slate-400 sm:w-36"
                  />
                </div>
              )}

              <button
                type="button"
                onClick={() => setFitToViewport((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
                  fitToViewport
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                {fitToViewport ? (
                  <Maximize2 className="h-3 w-3" />
                ) : (
                  <Minimize2 className="h-3 w-3" />
                )}
                <span>
                  {fitToViewport
                    ? isZh
                      ? "恢复标准展开"
                      : "Expand 1:1"
                    : isZh
                      ? "一屏全览"
                      : "Fit View"}
                </span>
              </button>

              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-600">
                <input
                  type="checkbox"
                  checked={onlyIssues}
                  onChange={(e) => setOnlyIssues(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300"
                />
                <span>{isZh ? "仅看问题节点" : "Issues only"}</span>
              </label>
            </div>
          </div>

          {graphLayout.masters.length === 0 && graphLayout.shared.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/60 py-8 text-center text-[11.5px] text-slate-500">
              {onlyIssues
                ? isZh
                  ? "当前没有孤岛、断链或超限节点。"
                  : "No orphaned, broken, or bloated nodes."
                : isZh
                  ? "中枢内暂无可展示节点。"
                  : "No SOP nodes found in this hub."}
            </div>
          ) : (
            <div
              className={
                isFullscreen && selectedNode
                  ? "grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_300px] xl:items-start"
                  : ""
              }
            >
              <div
                ref={graphContainerRef}
                className={`w-full overflow-hidden rounded-lg border border-slate-100 bg-slate-50/50 ${
                  fitToViewport
                    ? isFullscreen
                      ? "h-[min(68vh,680px)] min-h-[380px] p-2"
                      : "h-[430px] p-1.5"
                    : "py-2"
                }`}
              >
                <svg
                  width="100%"
                  height={fitToViewport ? "100%" : graphLayout.svgHeight}
                  viewBox={`0 0 ${graphLayout.svgWidth} ${graphLayout.svgHeight}`}
                  preserveAspectRatio="xMidYMid meet"
                  className="block select-none"
                  role="img"
                  aria-label={isZh ? "SOP 主干与共享节点拓扑图" : "SOP topology graph"}
                >
                  {/* Column headers */}
                  <text
                    x={graphLayout.padX}
                    y={16}
                    fontSize={10.5}
                    fontWeight={600}
                    fill={isDark ? "#94a3b8" : "#64748b"}
                  >
                    {isZh
                      ? `主干流程 Master (${graphLayout.masters.length})`
                      : `Masters (${graphLayout.masters.length})`}
                  </text>
                  <text
                    x={graphLayout.padX + graphLayout.nodeW + graphLayout.colGap}
                    y={16}
                    fontSize={10.5}
                    fontWeight={600}
                    fill={isDark ? "#94a3b8" : "#64748b"}
                  >
                    {isZh
                      ? graphLayout.hiddenSharedCount > 0
                        ? `共享底座 Shared (${graphLayout.shared.length}/${graphLayout.totalSharedCount})`
                        : `共享底座 Shared (${graphLayout.totalSharedCount})`
                      : graphLayout.hiddenSharedCount > 0
                        ? `Shared Units (${graphLayout.shared.length}/${graphLayout.totalSharedCount})`
                        : `Shared Units (${graphLayout.totalSharedCount})`}
                  </text>

                  {/* Directed Bezier Edges */}
                  {graphLayout.edges.map((edge) => {
                    const fromPos = graphLayout.nodePos.get(edge.from);
                    const toPos = graphLayout.nodePos.get(edge.to);
                    if (!fromPos || !toPos) return null;
                    const sameCol = fromPos.x === toPos.x;
                    const x1 = fromPos.x + graphLayout.nodeW;
                    const y1 = fromPos.y + graphLayout.nodeH / 2;
                    const x2 = sameCol ? toPos.x + graphLayout.nodeW : toPos.x;
                    const y2 = toPos.y + graphLayout.nodeH / 2;

                    const isHighlighted =
                      focusNodeId !== null &&
                      (edge.from === focusNodeId || edge.to === focusNodeId);
                    const isDimmed = focusNodeId !== null && !isHighlighted;

                    const d = sameCol
                      ? `M ${x1} ${y1} C ${x1 + 32} ${y1}, ${x2 + 32} ${y2}, ${x2} ${y2}`
                      : `M ${x1} ${y1} C ${x1 + graphLayout.colGap * 0.46} ${y1}, ${x2 - graphLayout.colGap * 0.46} ${y2}, ${x2} ${y2}`;

                    return (
                      <path
                        key={`${edge.from}=>${edge.to}`}
                        d={d}
                        fill="none"
                        stroke={
                          isHighlighted
                            ? isDark
                              ? "#2dd4bf"
                              : "#0f766e"
                            : isDark
                              ? "#475569"
                              : "#cbd5e1"
                        }
                        strokeWidth={isHighlighted ? 2 : 1.1}
                        strokeOpacity={isDimmed ? 0.14 : isHighlighted ? 0.95 : 0.72}
                      />
                    );
                  })}

                  {/* Master Nodes */}
                  {graphLayout.masters.map((node) => {
                    const isSelected = selectedNodeId === node.id;
                    const isRelated = !focusNodeId || focusNeighbors.has(node.id);
                    const labelY = Math.round(graphLayout.nodeH / 2 + graphLayout.fontSize * 0.36);
                    return (
                      <g
                        key={node.id}
                        transform={`translate(${node.x}, ${node.y})`}
                        className="cursor-pointer"
                        opacity={isRelated ? 1 : 0.32}
                        onMouseEnter={() => setHoveredNodeId(node.id)}
                        onMouseLeave={() => setHoveredNodeId(null)}
                        onClick={() =>
                          setSelectedNodeId((prev) => (prev === node.id ? null : node.id))
                        }
                      >
                        <title>{`${node.id}${node.title ? ` — ${node.title}` : ""}`}</title>
                        <rect
                          width={graphLayout.nodeW}
                          height={graphLayout.nodeH}
                          rx={8}
                          fill={isSelected ? "#0f766e" : isDark ? "#1e293b" : "#0f172a"}
                          stroke={
                            node.fieldNotesBloated
                              ? "#f59e0b"
                              : isSelected
                                ? "#14b8a6"
                                : isDark
                                  ? "#334155"
                                  : "#1e293b"
                          }
                          strokeWidth={isSelected || node.fieldNotesBloated ? 1.8 : 1}
                        />
                        <text
                          x={10}
                          y={labelY}
                          fontSize={graphLayout.fontSize}
                          fontWeight={500}
                          fill="#ffffff"
                        >
                          {truncateLabel(
                            node.id.replace(/^master\//, ""),
                            graphLayout.maxLabelChars,
                          )}
                        </text>
                        <text
                          x={graphLayout.nodeW - 8}
                          y={labelY}
                          textAnchor="end"
                          fontSize={Math.max(9.5, graphLayout.fontSize - 1)}
                          fill="#94a3b8"
                        >
                          →{node.outDegree}
                        </text>
                      </g>
                    );
                  })}

                  {/* Shared & Orphan Nodes */}
                  {graphLayout.shared.map((node) => {
                    const isSelected = selectedNodeId === node.id;
                    const isOrphan = node.kind === "orphan";
                    const isMissing = node.kind === "missing";
                    const isRelated = !focusNodeId || focusNeighbors.has(node.id);
                    const labelY = Math.round(graphLayout.nodeH / 2 + graphLayout.fontSize * 0.36);

                    const fill = isMissing
                      ? isDark
                        ? "#3f1d27"
                        : "#fff1f2"
                      : isOrphan
                        ? isDark
                          ? "#3b280d"
                          : "#fffbeb"
                        : isSelected
                          ? isDark
                            ? "#134e4a"
                            : "#f0fdfa"
                          : isDark
                            ? "#1e293b"
                            : "#ffffff";
                    const stroke = isMissing
                      ? "#e11d48"
                      : isOrphan
                        ? "#f59e0b"
                        : isSelected
                          ? "#14b8a6"
                          : node.fieldNotesBloated
                            ? "#f59e0b"
                            : isDark
                              ? "#334155"
                              : "#cbd5e1";
                    const labelFill = isMissing
                      ? isDark
                        ? "#fda4af"
                        : "#be123c"
                      : isOrphan
                        ? isDark
                          ? "#fcd34d"
                          : "#92400e"
                        : isDark
                          ? "#e2e8f0"
                          : "#1e293b";

                    return (
                      <g
                        key={node.id}
                        transform={`translate(${node.x}, ${node.y})`}
                        className="cursor-pointer"
                        opacity={isRelated ? 1 : 0.32}
                        onMouseEnter={() => setHoveredNodeId(node.id)}
                        onMouseLeave={() => setHoveredNodeId(null)}
                        onClick={() =>
                          setSelectedNodeId((prev) => (prev === node.id ? null : node.id))
                        }
                      >
                        <title>{`${node.id}${node.title ? ` — ${node.title}` : ""}`}</title>
                        <rect
                          width={graphLayout.nodeW}
                          height={graphLayout.nodeH}
                          rx={8}
                          fill={fill}
                          stroke={stroke}
                          strokeWidth={isSelected || isOrphan || node.fieldNotesBloated ? 1.5 : 1}
                          strokeDasharray={isOrphan ? "4 3" : undefined}
                        />
                        <text
                          x={10}
                          y={labelY}
                          fontSize={graphLayout.fontSize}
                          fontWeight={500}
                          fill={labelFill}
                        >
                          {truncateLabel(
                            node.id.replace(/^global\//, ""),
                            graphLayout.maxLabelChars,
                          )}
                        </text>
                        {node.fieldNotesBloated ? (
                          <text
                            x={graphLayout.nodeW - 8}
                            y={labelY}
                            textAnchor="end"
                            fontSize={9.5}
                            fontWeight={600}
                            fill={isDark ? "#fbbf24" : "#d97706"}
                          >
                            FN {node.fieldNotesCount}
                          </text>
                        ) : (
                          <text
                            x={graphLayout.nodeW - 8}
                            y={labelY}
                            textAnchor="end"
                            fontSize={Math.max(9.5, graphLayout.fontSize - 1)}
                            fill={isOrphan ? (isDark ? "#fcd34d" : "#b45309") : "#94a3b8"}
                          >
                            {isOrphan ? (isZh ? "孤岛" : "orphan") : `←${node.inDegree}`}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>
              </div>

              {/* Selected Node Detail beside graph in Fullscreen Desktop */}
              {isFullscreen && selectedNode && (
                <div className="xl:sticky xl:top-4">{renderNodeDetailCard(selectedNode)}</div>
              )}
            </div>
          )}

          {/* Progressive Shared Nodes Footer (keeps graph compact as SOP Hub grows) */}
          {!onlyIssues && !deferredNodeFilter.trim() && (graphLayout.hiddenSharedCount > 0 || sharedLimit > initialSharedLimit) && (
            <ProgressiveListFooter
              visibleCount={graphLayout.shared.length}
              totalCount={graphLayout.totalSharedCount}
              hiddenCount={graphLayout.hiddenSharedCount}
              nextStepCount={Math.min(graphLayout.hiddenSharedCount, 20)}
              isExpanded={sharedLimit > initialSharedLimit}
              isZh={isZh}
              onShowMore={() => setSharedLimit((prev) => prev + 20)}
              onShowAll={() => setSharedLimit(Math.max(initialSharedLimit, graphLayout.totalSharedCount))}
              onCollapse={() => setSharedLimit(initialSharedLimit)}
              compact={!isFullscreen}
              className="mt-3"
            />
          )}

          {/* Selected Node Detail below graph in Embedded mode */}
          {!isFullscreen && selectedNode && (
            <div className="mt-3">{renderNodeDetailCard(selectedNode)}</div>
          )}

          {/* Diagnostics & Mounts Foldout */}
          {diag && diag.needsMaintenance && (
            <div className="mt-3 space-y-1.5 rounded-lg border border-amber-200/80 bg-amber-50/50 p-3 text-[11px] text-amber-900">
              <div className="font-medium">
                {isZh ? "检出的待整理项（已生成确定性工单）" : "Detected Maintenance Items"}
              </div>
              {diag.orphans.length > 0 && (
                <div>
                  • {isZh ? `孤岛节点 (${diag.orphans.length})` : `Orphans (${diag.orphans.length})`}:{" "}
                  {diag.orphans.map((o) => o.id).join(", ")}
                </div>
              )}
              {diag.brokenRefs.length > 0 && (
                <div className="flex items-start gap-1">
                  <Link2Off className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                  <span>
                    {isZh ? `失效断链 (${diag.brokenRefs.length})` : `Broken refs (${diag.brokenRefs.length})`}:{" "}
                    {diag.brokenRefs.map((b) => `${b.fromId} → ${b.rawRef}`).join(" ; ")}
                  </span>
                </div>
              )}
              {diag.brokenMounts.length > 0 && (
                <div>
                  • {isZh ? `失效 @mounts (${diag.brokenMounts.length})` : `Broken @mounts (${diag.brokenMounts.length})`}:{" "}
                  {diag.brokenMounts.map((m) => `@${m.name}`).join(", ")}
                </div>
              )}
              {diag.bloatedFieldNotes.length > 0 && (
                <div>
                  • {isZh ? "Field Notes 超 12 条" : "Bloated Field Notes (>12)"}:{" "}
                  {diag.bloatedFieldNotes.map((f) => `${f.id} (${f.count})`).join(", ")}
                </div>
              )}
              {(diag.trailsHealth.exceedsSoftLimit || diag.trailsHealth.expiredCoolingCount > 0) && (
                <div>
                  • trails.log: {diag.trailsHealth.activeCount}/{diag.trailsHealth.softLimit}
                  {diag.trailsHealth.expiredCoolingCount > 0
                    ? isZh
                      ? `，${diag.trailsHealth.expiredCoolingCount} 条已过期冷却`
                      : `, ${diag.trailsHealth.expiredCoolingCount} expired cooldown(s)`
                    : ""}
                </div>
              )}
            </div>
          )}

          {report.mounts.length > 0 && (
            <div className="mt-3 border-t border-slate-100 pt-2.5">
              <button
                type="button"
                onClick={() => setShowMounts((v) => !v)}
                className="flex w-full items-center justify-between text-left text-[11px] font-medium text-slate-600 hover:text-slate-900"
              >
                <span className="inline-flex items-center gap-1.5">
                  <FolderCheck className="h-3.5 w-3.5 text-slate-500" />
                  {isZh
                    ? `挂载域映射 @mounts (${report.mounts.length})`
                    : `Declared @mounts (${report.mounts.length})`}
                </span>
                {showMounts ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
              </button>
              {showMounts && (
                <div className="mt-2 space-y-1">
                  {report.mounts.map((m) => (
                    <div
                      key={m.name}
                      className="flex items-center justify-between gap-2 rounded-md bg-slate-50 px-2.5 py-1 text-[10.5px]"
                    >
                      <span className="font-mono font-medium text-slate-700">@{m.name}</span>
                      <span className="min-w-0 flex-1 truncate font-mono text-slate-400">
                        {m.absPath}
                      </span>
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                          m.exists
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-rose-50 text-rose-700"
                        }`}
                      >
                        {m.exists ? (isZh ? "有效" : "OK") : isZh ? "缺失" : "Missing"}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-5 text-center text-[11.5px] text-slate-500">
          <div>
            {isZh
              ? "当前未挂载外部 SOP 中枢目录。可一键初始化标准内置中枢，或手动选择已有中枢目录。"
              : "No SOP hub connected. Initialize the standard built-in hub in one click or select an existing hub directory."}
          </div>
          {defaultHubDir && (
            <div className="mt-1.5 font-mono text-[10.5px] text-slate-400">
              {isZh ? "默认中枢路径：" : "Default hub path: "}
              {defaultHubDir}
            </div>
          )}
          <div className="mt-3.5 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              disabled={hubActionBusy || loading}
              onClick={() => void handleInitBuiltinHub()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-[11.5px] font-medium text-white transition hover:bg-slate-800 disabled:opacity-50"
            >
              {hubActionBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              <span>{isZh ? "一键初始化内置中枢" : "Init Built-in Hub"}</span>
            </button>
            {report?.connected && (
              <>
                <button
                  type="button"
                  disabled={hubActionBusy || loading}
                  onClick={() => void handleCreateSopNode("master")}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50"
                >
                  <Plus className="h-3 w-3" />
                  <span>{isZh ? "新建主流程" : "New Master"}</span>
                </button>
                <button
                  type="button"
                  disabled={hubActionBusy || loading}
                  onClick={() => void handleCreateSopNode("shared")}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50"
                >
                  <Plus className="h-3 w-3" />
                  <span>{isZh ? "新建共用底座" : "New Shared"}</span>
                </button>
              </>
            )}
            <button
              type="button"
              disabled={hubActionBusy || loading}
              onClick={() => void handleSwitchHubDir()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11.5px] font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span>{isZh ? "选择已有中枢目录" : "Select Hub Directory"}</span>
            </button>
          </div>
        </div>
      )}

      {/* 3. Auto-Save Style Periodic Slow-Consolidation Maintenance Card */}
      {config && (
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-slate-700" />
              <span className="text-[13px] font-semibold text-slate-900">
                {isZh ? "中枢周期自整理（惰性神经修剪）" : "Periodic Self-Consolidation"}
              </span>
            </div>

            <label className="inline-flex cursor-pointer items-center gap-2 text-[11.5px] font-medium text-slate-700">
              <span>{config.enabled ? (isZh ? "已开启" : "Enabled") : isZh ? "已关闭" : "Off"}</span>
              <input
                type="checkbox"
                disabled={savingConfig}
                checked={config.enabled}
                onChange={(e) => void handleUpdateConfig({ enabled: e.target.checked })}
                className="h-4 w-4 rounded border-slate-300"
              />
            </label>
          </div>

          <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
            {isZh
              ? "像自动保存一样低存在感运行：到周期先做纯本地零 Token 预检，结构全绿静默跳过不花一分钱；仅检出孤岛、断链或超限时才提醒或派给绑定搭档拟方案。"
              : "Runs like auto-save: executes a zero-token local pre-flight check when due. Skips silently if all-green; only notifies or dispatches your bound partner when issues appear."}
          </p>

          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-600">
                {isZh ? "体检周期" : "Schedule"}
              </label>
              <select
                disabled={!config.enabled || savingConfig}
                value={config.interval}
                onChange={(e) =>
                  void handleUpdateConfig({
                    interval: e.target.value as SopMaintenanceInterval,
                  })
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px] text-slate-800 disabled:opacity-50"
              >
                <option value="weekly">{isZh ? "每周一次（推荐）" : "Weekly (Recommended)"}</option>
                <option value="biweekly">{isZh ? "每两周一次" : "Every 2 weeks"}</option>
                <option value="monthly">{isZh ? "每月一次" : "Monthly"}</option>
                <option value="manual">{isZh ? "仅手动触发" : "Manual only"}</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-600">
                {isZh ? "检出问题时" : "When Issues Found"}
              </label>
              <select
                disabled={!config.enabled || savingConfig}
                value={config.deliveryMode}
                onChange={(e) =>
                  void handleUpdateConfig({
                    deliveryMode: e.target.value as SopMaintenanceDeliveryMode,
                  })
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px] text-slate-800 disabled:opacity-50"
              >
                <option value="notify_only">
                  {isZh ? "仅仪表盘提示（零打扰）" : "Dashboard badge only"}
                </option>
                <option value="dispatch_partner">
                  {isZh ? "空闲时派给绑定搭档拟方案" : "Dispatch bound partner when idle"}
                </option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-600">
                {isZh ? "绑定整理搭档" : "Assigned AI Partner"}
              </label>
              <select
                disabled={savingConfig}
                value={config.targetPersonaId ?? ""}
                onChange={(e) =>
                  void handleUpdateConfig({
                    targetPersonaId: e.target.value || null,
                  })
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px] text-slate-800 disabled:opacity-50"
              >
                <option value="">
                  {isZh ? "未绑定（手动时新开对话）" : "Unbound (start new chat)"}
                </option>
                {personas.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.role ? ` · ${p.role}` : ""}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-slate-500">
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3 w-3" />
                {isZh ? "上次预检：" : "Last check: "}
                {formatShortTime(config.lastCheckAt, isZh)}
              </span>
              {config.enabled && config.interval !== "manual" && config.nextDueAt && (
                <span>
                  {isZh ? "下次周期：" : "Next: "}
                  {formatShortTime(config.nextDueAt, isZh)}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={checking || !report?.connected}
                onClick={() => void handleZeroTokenPreFlight()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11.5px] font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              >
                {checking ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                <span>{isZh ? "零 Token 预检" : "0-Token Check"}</span>
              </button>

              {onStartAiGuide && (
                <button
                  type="button"
                  disabled={dispatchingAi || !report?.connected}
                  onClick={() => void handleLaunchAiConsolidation()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-[11.5px] font-medium text-white transition hover:bg-slate-800 disabled:opacity-50"
                >
                  {dispatchingAi ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  <span>{isZh ? "立即让 AI 整理" : "Consolidate with AI"}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
