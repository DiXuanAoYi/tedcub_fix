import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { appConfirm, appPrompt } from "../utils/app-dialog";
import {
  Activity,
  AlarmClock,
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Code2,
  Copy,
  Download,
  Flag,
  FolderInput,
  GitBranch,
  GitFork,
  GitMerge,
  Globe,
  Layers,
  LayoutGrid,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Play,
  Plug,
  Plus,
  RefreshCw,
  Repeat,
  Rocket,
  Save,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  StepForward,
  StickyNote,
  Trash2,
  Undo2,
  Redo2,
  Upload,
  Wrench,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { toast } from "sonner";
import {
  api,
  isConflictError,
  type VirtualRoom,
  type WorkflowEdge,
  type WorkflowEdgeBranch,
  type WorkflowNode,
  type WorkflowNodeErrorPolicy,
  type WorkflowNodeKind,
  type WorkflowPlaybook,
  type WorkflowReplayReport,
  type WorkflowTemplate,
  type WorkflowTemplateCategory,
  type WorkflowValidationResult,
} from "../api";
import { WorkflowCanvas, nodeKindMeta } from "./WorkflowCanvas";
import {
  alignSelectedNodes,
  autoLayoutWorkflowGraph,
  buildDryRunTrace,
  copySubgraph,
  invertNodeSelection,
  pasteSubgraph,
  type AlignMode,
  type DryRunTraceStep,
  type SubgraphClipboard,
} from "../utils/workflow-canvas-ops";
import {
  canRedo,
  canUndo,
  createUndoStack,
  pushUndoSnapshot,
  redoStackStep,
  undoStackStep,
  type UndoStackState,
} from "../utils/undo-stack";
import {
  computeNodeIoDiff,
  computeRetrySubgraph,
  toggleBreakpoint,
} from "../utils/workflow-debugger";
import {
  compileRecordedStepsToWorkflow,
  type RecordedBrowserStep,
} from "../utils/workflow-recorder";

const RECORDED_STEPS_STORAGE_KEY = "tedcub.workflow.recordedSteps.v1";

interface WorkflowStudioSubPanelProps {
  isEn: boolean;
  rooms: VirtualRoom[];
  onInstantiated?: (roomId: string) => Promise<void> | void;
}

type InspectorTab = "props" | "replay" | "meta";

const CATEGORIES: { value: WorkflowTemplateCategory | "all"; zh: string; en: string }[] = [
  { value: "all", zh: "全部", en: "All" },
  { value: "engineering", zh: "工程开发", en: "Engineering" },
  { value: "debugging", zh: "排障修复", en: "Debugging" },
  { value: "audit", zh: "审计评审", en: "Audit" },
  { value: "content", zh: "内容宣发", en: "Content" },
  { value: "research", zh: "调研分析", en: "Research" },
  { value: "custom", zh: "自定义", en: "Custom" },
];

const NODE_PALETTE: Array<{
  kind: WorkflowNodeKind;
  zh: string;
  en: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { kind: "trigger", zh: "触发", en: "Trigger", icon: Zap },
  { kind: "persona_step", zh: "搭档", en: "Persona", icon: Bot },
  { kind: "decision", zh: "分支", en: "Decision", icon: GitBranch },
  { kind: "approval", zh: "审批", en: "Approval", icon: ShieldCheck },
  { kind: "tool_action", zh: "工具", en: "Tool", icon: Wrench },
  { kind: "parallel_fork", zh: "并行", en: "Parallel", icon: GitFork },
  { kind: "merge_join", zh: "汇聚", en: "Merge", icon: GitMerge },
  { kind: "loop_iterator", zh: "循环", en: "Loop", icon: Repeat },
  { kind: "delay_timer", zh: "延时", en: "Delay", icon: Clock },
  { kind: "browser_action", zh: "浏览器", en: "Browser", icon: Globe },
  { kind: "mcp_tool", zh: "MCP", en: "MCP", icon: Plug },
  { kind: "http_request", zh: "HTTP", en: "HTTP", icon: Send },
  { kind: "code_script", zh: "脚本", en: "Script", icon: Code2 },
  { kind: "sub_workflow", zh: "子剧本", en: "Subflow", icon: Layers },
  { kind: "sticky_note", zh: "便签", en: "Note", icon: StickyNote },
  { kind: "output", zh: "汇总", en: "Output", icon: Flag },
];

const DEFAULT_ACCENTS = ["#2563eb", "#059669", "#7c3aed", "#d97706", "#0891b2", "#e11d48"];

function formatUsd(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "$0.00";
  if (n < 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(3)}`;
}

function formatCny(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "¥0.00";
  if (n < 0.01) return `¥${n.toFixed(4)}`;
  return `¥${n.toFixed(2)}`;
}

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0s";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatTimeShort(iso: string, isEn: boolean): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(isEn ? "en-US" : "zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export const WorkflowStudioSubPanel: React.FC<WorkflowStudioSubPanelProps> = ({
  isEn,
  rooms,
  onInstantiated,
}) => {
  const [workflows, setWorkflows] = useState<WorkflowPlaybook[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<WorkflowTemplateCategory | "all">("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Local editable draft + bounded immutable Undo/Redo stack
  const [draft, setDraft] = useState<WorkflowPlaybook | null>(null);
  const [undoStack, setUndoStack] = useState<UndoStackState<WorkflowPlaybook | null>>(() =>
    createUndoStack<WorkflowPlaybook | null>(null, 40),
  );
  const [breakpoints, setBreakpoints] = useState<Set<string>>(() => new Set());
  const [retrySubgraphIds, setRetrySubgraphIds] = useState<string[]>([]);
  const [showIoDiff, setShowIoDiff] = useState(false);
  const [recordedStepCount, setRecordedStepCount] = useState<number>(() => {
    try {
      const raw = window.localStorage.getItem(RECORDED_STEPS_STORAGE_KEY);
      if (!raw) return 0;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.length : 0;
    } catch {
      return 0;
    }
  });
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [validation, setValidation] = useState<WorkflowValidationResult | null>(null);

  // Canvas interaction
  const [zoom, setZoom] = useState(0.95);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [connectFromId, setConnectFromId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("props");
  const [fitViewSeq, setFitViewSeq] = useState(0);
  const [nodeSearchQuery, setNodeSearchQuery] = useState("");
  const [focusNodeRequest, setFocusNodeRequest] = useState<{ nodeId: string; seq: number } | null>(null);
  const clipboardRef = useRef<SubgraphClipboard | null>(null);

  // Collapsible & edge-resizable sidebars (persisted)
  const [leftCollapsed, setLeftCollapsed] = useState<boolean>(() => {
    try { return localStorage.getItem("tedcub.wf.leftCollapsed") === "1"; } catch { return false; }
  });
  const [rightCollapsed, setRightCollapsed] = useState<boolean>(() => {
    try { return localStorage.getItem("tedcub.wf.rightCollapsed") === "1"; } catch { return false; }
  });
  const [leftWidth, setLeftWidth] = useState<number>(() => {
    try {
      const n = Number(localStorage.getItem("tedcub.wf.leftWidth"));
      return Number.isFinite(n) && n >= 180 && n <= 440 ? n : 256;
    } catch { return 256; }
  });
  const [rightWidth, setRightWidth] = useState<number>(() => {
    try {
      const n = Number(localStorage.getItem("tedcub.wf.rightWidth"));
      return Number.isFinite(n) && n >= 240 && n <= 520 ? n : 312;
    } catch { return 312; }
  });
  const [resizingSide, setResizingSide] = useState<"left" | "right" | null>(null);
  const resizeStartRef = useRef<{ x: number; w: number } | null>(null);

  // Zero-token Dry-Run stepper
  const [dryRunActive, setDryRunActive] = useState(false);
  const [dryRunSteps, setDryRunSteps] = useState<DryRunTraceStep[]>([]);
  const [dryRunCursor, setDryRunCursor] = useState(0);

  useEffect(() => {
    try {
      localStorage.setItem("tedcub.wf.leftCollapsed", leftCollapsed ? "1" : "0");
      localStorage.setItem("tedcub.wf.rightCollapsed", rightCollapsed ? "1" : "0");
      localStorage.setItem("tedcub.wf.leftWidth", String(leftWidth));
      localStorage.setItem("tedcub.wf.rightWidth", String(rightWidth));
    } catch {
      // ignore storage errors
    }
  }, [leftCollapsed, rightCollapsed, leftWidth, rightWidth]);

  useEffect(() => {
    if (!resizingSide) return;
    const onMove = (e: PointerEvent) => {
      const start = resizeStartRef.current;
      if (!start) return;
      const dx = e.clientX - start.x;
      if (resizingSide === "left") {
        setLeftWidth(Math.max(180, Math.min(440, Math.round(start.w + dx))));
      } else {
        setRightWidth(Math.max(240, Math.min(520, Math.round(start.w - dx))));
      }
    };
    const onUp = () => {
      setResizingSide(null);
      resizeStartRef.current = null;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [resizingSide]);

  // Replay telemetry state
  const [replayScope, setReplayScope] = useState<"linked" | "room" | "all">("all");
  const [replayRoomId, setReplayRoomId] = useState<string>("");
  const [replayDays, setReplayDays] = useState<number>(30);
  const [replayLoading, setReplayLoading] = useState(false);
  const [replayReport, setReplayReport] = useState<WorkflowReplayReport | null>(null);
  const [replayCursor, setReplayCursor] = useState<number>(-1);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState<1 | 2 | 4>(1);

  // Pickers
  const [pickerMode, setPickerMode] = useState<"template" | "room" | null>(null);
  const [templates, setTemplates] = useState<WorkflowTemplate[]>([]);
  const [loadingTemplates, setLoadingTemplates] = useState(false);
  const [instantiating, setInstantiating] = useState(false);

  const validateTimerRef = useRef<number | null>(null);

  const loadWorkflows = useCallback(async (preferredId?: string) => {
    setLoadingList(true);
    try {
      const res = await api.listWorkflows();
      setWorkflows(res.workflows);
      const nextId =
        preferredId && res.workflows.some((w) => w.id === preferredId)
          ? preferredId
          : selectedId && res.workflows.some((w) => w.id === selectedId)
            ? selectedId
            : res.workflows[0]?.id || null;
      if (nextId) {
        setSelectedId(nextId);
        const target = res.workflows.find((w) => w.id === nextId);
        if (target) {
          setDraft(structuredClone(target));
          setDirty(false);
        }
      }
    } catch (err) {
      toast.error((err as Error).message || (isEn ? "Failed to load workflows" : "加载剧本列表失败"));
    } finally {
      setLoadingList(false);
    }
  }, [isEn, selectedId]);

  useEffect(() => {
    void loadWorkflows();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectWorkflow = useCallback(
    async (wf: WorkflowPlaybook) => {
      if (
        dirty &&
        draft &&
        !draft.builtin &&
        wf.id !== draft.id &&
        !(await appConfirm(
          isEn
            ? `Discard unsaved changes to "${draft.name}"?`
            : `当前剧本「${draft.name}」有未保存修改，确定放弃修改并切换吗？`,
        ))
      ) {
        return;
      }
      setSelectedId(wf.id);
      setDraft(structuredClone(wf));
      setDirty(false);
      setSelectedNodeId(null);
      setSelectedEdgeId(null);
      setConnectFromId(null);
      setReplayPlaying(false);
      setReplayCursor(-1);
      setReplayRoomId("");
      setReplayScope((prev) =>
        prev === "room"
          ? "all"
          : prev === "linked" && !(wf.linkedRoomIds && wf.linkedRoomIds.length > 0)
            ? "all"
            : prev,
      );
    },
    [dirty, draft, isEn],
  );

  // Debounced graph validation whenever draft nodes/edges change
  useEffect(() => {
    if (!draft) {
      setValidation(null);
      return;
    }
    if (validateTimerRef.current) window.clearTimeout(validateTimerRef.current);
    validateTimerRef.current = window.setTimeout(() => {
      void api
        .validateWorkflow(draft.nodes, draft.edges)
        .then((res) => setValidation(res.validation))
        .catch(() => {});
    }, 180);
    return () => {
      if (validateTimerRef.current) window.clearTimeout(validateTimerRef.current);
    };
  }, [draft?.id, draft?.nodes, draft?.edges]);

  const loadReplay = useCallback(async () => {
    if (!selectedId) return;
    setReplayLoading(true);
    try {
      const res = await api.getWorkflowReplay(selectedId, {
        scope: replayScope,
        roomId: replayScope === "room" && replayRoomId ? replayRoomId : undefined,
        days: replayDays,
      });
      setReplayReport(res.report);
      setReplayCursor(res.report.timeline.length > 0 ? 0 : -1);
      setReplayPlaying(false);
    } catch (err) {
      toast.error((err as Error).message || (isEn ? "Replay failed" : "回放数据加载失败"));
    } finally {
      setReplayLoading(false);
    }
  }, [isEn, replayDays, replayRoomId, replayScope, selectedId]);

  useEffect(() => {
    if (!selectedId) return;
    void loadReplay();
  }, [selectedId, replayScope, replayRoomId, replayDays, loadReplay]);

  // Animated step-by-step replay timer
  useEffect(() => {
    if (!replayPlaying || !replayReport || replayReport.timeline.length === 0) return;
    const intervalMs = Math.max(250, Math.round(1400 / replaySpeed));
    const timer = window.setInterval(() => {
      setReplayCursor((prev) => {
        const next = prev + 1;
        if (next >= replayReport.timeline.length) {
          setReplayPlaying(false);
          return replayReport.timeline.length - 1;
        }
        return next;
      });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [replayPlaying, replayReport, replaySpeed]);

  const activeReplayStep =
    replayReport && replayCursor >= 0 && replayCursor < replayReport.timeline.length
      ? replayReport.timeline[replayCursor]
      : null;

  const filteredWorkflows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return workflows.filter((wf) => {
      if (categoryFilter !== "all" && wf.category !== categoryFilter) return false;
      if (q) {
        const hay = `${wf.name} ${wf.nameEn} ${wf.description} ${wf.sopName || ""} ${wf.tags.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [categoryFilter, searchQuery, workflows]);

  const mutateDraft = useCallback((updater: (prev: WorkflowPlaybook) => WorkflowPlaybook) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const next = updater(prev);
      setUndoStack((st) => pushUndoSnapshot(st.present ? st : createUndoStack(structuredClone(prev), 40), structuredClone(next)));
      return next;
    });
    setDirty(true);
  }, []);

  const handleUndo = useCallback(() => {
    setUndoStack((st) => {
      if (!canUndo(st)) return st;
      const stepped = undoStackStep(st);
      if (stepped.present) {
        setDraft(structuredClone(stepped.present));
        setDirty(true);
      }
      return stepped;
    });
  }, []);

  const handleRedo = useCallback(() => {
    setUndoStack((st) => {
      if (!canRedo(st)) return st;
      const stepped = redoStackStep(st);
      if (stepped.present) {
        setDraft(structuredClone(stepped.present));
        setDirty(true);
      }
      return stepped;
    });
  }, []);

  useEffect(() => {
    const syncRecorded = () => {
      try {
        const raw = window.localStorage.getItem(RECORDED_STEPS_STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        setRecordedStepCount(Array.isArray(parsed) ? parsed.length : 0);
      } catch {
        setRecordedStepCount(0);
      }
    };
    window.addEventListener("storage", syncRecorded);
    window.addEventListener("tedcub:browser-workflow-recorded", syncRecorded);
    return () => {
      window.removeEventListener("storage", syncRecorded);
      window.removeEventListener("tedcub:browser-workflow-recorded", syncRecorded);
    };
  }, []);

  const handleImportRecordedWorkflow = useCallback(async () => {
    try {
      const raw = window.localStorage.getItem(RECORDED_STEPS_STORAGE_KEY);
      const parsed: RecordedBrowserStep[] = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed) || parsed.length === 0) {
        toast.info(isEn ? "No recorded browser actions found yet." : "暂无浏览器录制步骤，请先在内置浏览器中点击「录制」。");
        return;
      }
      const name = await appPrompt(
        isEn ? "Name for the recorded browser workflow:" : "为浏览器录制的剧本命名：",
        isEn ? `Recorded Flow (${parsed.length} steps)` : `浏览器录制剧本 (${parsed.length}步)`,
        { title: isEn ? "Import Browser Recording" : "导入浏览器录制剧本" },
      );
      if (!name) return;
      const compiled = compileRecordedStepsToWorkflow(name, parsed);
      const nodes: WorkflowNode[] = compiled.nodes.map((n) => ({
        id: n.id,
        kind: (n.type === "trigger"
          ? "trigger"
          : n.type === "agent"
            ? "agent"
            : n.type === "output"
              ? "end"
              : "tool") as WorkflowNodeKind,
        title: n.label,
        subtitle: typeof n.config.url === "string" && n.config.url ? n.config.url : undefined,
        prompt: typeof n.config.prompt === "string" ? n.config.prompt : undefined,
        toolHint: typeof n.config.actionKind === "string" ? `browser.${n.config.actionKind}` : undefined,
        x: n.x,
        y: n.y,
      }));
      const edges: WorkflowEdge[] = compiled.edges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        label: e.label,
      }));
      const { workflow: created } = await api.createWorkflow({
        name: compiled.name,
        description: compiled.description,
        tags: ["browser-recorded"],
        nodes,
        edges,
      });
      setWorkflows((prev) => [created, ...prev]);
      setSelectedId(created.id);
      setDraft(structuredClone(created));
      setUndoStack(createUndoStack<WorkflowPlaybook | null>(structuredClone(created), 40));
      setDirty(false);
      toast.success(
        isEn
          ? `Imported ${parsed.length} recorded browser steps into "${created.name}"`
          : `已将 ${parsed.length} 个浏览器录制步骤编译为剧本「${created.name}」`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }, [isEn]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key.toLowerCase() === "z" && !e.shiftKey) {
        if (canUndo(undoStack)) {
          e.preventDefault();
          handleUndo();
        }
      } else if ((e.key.toLowerCase() === "z" && e.shiftKey) || e.key.toLowerCase() === "y") {
        if (canRedo(undoStack)) {
          e.preventDefault();
          handleRedo();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handleRedo, handleUndo, undoStack]);

  const handleSave = async () => {
    if (!draft) return;
    if (draft.builtin) {
      toast.info(isEn ? "Built-in playbook is read-only. Duplicating..." : "内置剧本只读，正在为你创建副本…");
      await handleDuplicate();
      return;
    }
    setSaving(true);
    try {
      const res = await api.updateWorkflow(draft.id, {
        name: draft.name,
        nameEn: draft.nameEn,
        description: draft.description,
        descriptionEn: draft.descriptionEn,
        category: draft.category,
        icon: draft.icon,
        tags: draft.tags,
        sopName: draft.sopName,
        sopGoal: draft.sopGoal,
        linkedRoomIds: draft.linkedRoomIds,
        nodes: draft.nodes,
        edges: draft.edges,
        expectedUpdatedAt: draft.updatedAt,
      });
      setDraft(structuredClone(res.workflow));
      setValidation(res.validation);
      setDirty(false);
      setWorkflows((prev) => prev.map((w) => (w.id === res.workflow.id ? res.workflow : w)));
      toast.success(isEn ? "Workflow saved" : "剧本已保存");
    } catch (err) {
      if (isConflictError(err)) {
        toast.error(
          isEn
            ? "Playbook was modified in another window — keeping your draft. Refresh or duplicate to resolve."
            : "该剧本已被其他窗口修改，已保留当前草稿；请刷新版本或另存副本以避免覆盖",
        );
        void api
          .listWorkflows()
          .then((listRes) => setWorkflows(listRes.workflows))
          .catch(() => {});
      } else {
        toast.error((err as Error).message || (isEn ? "Save failed" : "保存失败"));
      }
    } finally {
      setSaving(false);
    }
  };

  const handleCreateNew = async () => {
    if (
      dirty &&
      draft &&
      !draft.builtin &&
      !(await appConfirm(
        isEn
          ? `Discard unsaved changes to "${draft.name}"?`
          : `当前剧本「${draft.name}」有未保存修改，确定放弃修改并新建吗？`,
      ))
    ) {
      return;
    }
    try {
      const res = await api.createWorkflow({
        name: isEn ? "New Workflow Playbook" : "新建可视化剧本",
        description: isEn ? "Custom multi-step SOP playbook" : "自定义多步协作 SOP 剧本",
        category: "custom",
      });
      setWorkflows((prev) => [res.workflow, ...prev]);
      setDirty(false);
      selectWorkflow(res.workflow);
      toast.success(isEn ? "Workflow created" : "已新建剧本");
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleDuplicate = async () => {
    if (!draft) return;
    try {
      const res = await api.duplicateWorkflow(draft.id);
      setWorkflows((prev) => [res.workflow, ...prev]);
      selectWorkflow(res.workflow);
      toast.success(isEn ? "Duplicated as custom playbook" : "已复制为可编辑自定义剧本");
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleDelete = async () => {
    if (!draft || draft.builtin) return;
    if (!(await appConfirm(isEn ? `Delete "${draft.name}"?` : `确认删除剧本「${draft.name}」？`, { danger: true }))) return;
    try {
      await api.deleteWorkflow(draft.id);
      const remaining = workflows.filter((w) => w.id !== draft.id);
      setWorkflows(remaining);
      if (remaining[0]) {
        setDirty(false);
        selectWorkflow(remaining[0]);
      } else {
        setSelectedId(null);
        setDraft(null);
        setDirty(false);
        setSelectedNodeId(null);
        setSelectedEdgeId(null);
        setConnectFromId(null);
        setReplayPlaying(false);
        setReplayCursor(-1);
        setReplayRoomId("");
        setReplayReport(null);
      }
      toast.success(isEn ? "Workflow deleted" : "剧本已删除");
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleAutoLayout = async (direction: "LR" | "TB" = "LR") => {
    if (!draft || draft.builtin) return;
    const laid = autoLayoutWorkflowGraph(draft.nodes, draft.edges, direction);
    mutateDraft((prev) => ({ ...prev, nodes: laid }));
    setFitViewSeq((s) => s + 1);
    toast.success(
      isEn
        ? `Auto-layout (${direction}) applied`
        : direction === "LR"
          ? "已完成横向 DAG 自动排版"
          : "已完成纵向 DAG 自动排版",
    );
  };

  const handleMoveNodes = useCallback(
    (updates: Array<{ id: string; x: number; y: number }>) => {
      const map = new Map(updates.map((u) => [u.id, u]));
      mutateDraft((prev) => ({
        ...prev,
        nodes: prev.nodes.map((n) => {
          const u = map.get(n.id);
          return u ? { ...n, x: u.x, y: u.y } : n;
        }),
      }));
    },
    [mutateDraft],
  );

  const handleSelectNodes = useCallback((ids: string[]) => {
    setSelectedNodeIds(ids);
    setSelectedNodeId(ids[0] || null);
    if (ids.length > 0) setInspectorTab("props");
  }, []);

  const handleAlignSelected = useCallback(
    (mode: AlignMode) => {
      if (!draft || draft.builtin || selectedNodeIds.length < 2) return;
      const nextNodes = alignSelectedNodes(draft.nodes, selectedNodeIds, mode);
      mutateDraft((prev) => ({ ...prev, nodes: nextNodes }));
    },
    [draft, mutateDraft, selectedNodeIds],
  );

  const handleCanvasContextAction = useCallback(
    (
      action:
        | "select_all"
        | "invert_selection"
        | "copy"
        | "paste"
        | "duplicate"
        | "toggle_disable"
        | "disconnect_node"
        | "delete_selected",
      nodeId?: string,
    ) => {
      if (!draft) return;
      const activeIds = selectedNodeIds.length > 0 ? selectedNodeIds : nodeId ? [nodeId] : [];
      if (action === "select_all") {
        handleSelectNodes(draft.nodes.map((n) => n.id));
        return;
      }
      if (action === "invert_selection") {
        handleSelectNodes(invertNodeSelection(draft.nodes, activeIds));
        return;
      }
      if (action === "copy") {
        if (activeIds.length === 0) return;
        clipboardRef.current = copySubgraph(draft.nodes, draft.edges, activeIds);
        toast.success(isEn ? `Copied ${clipboardRef.current.nodes.length} node(s)` : `已复制 ${clipboardRef.current.nodes.length} 个节点`);
        return;
      }
      if (draft.builtin) {
        toast.info(isEn ? "Built-in playbook is read-only. Clone first." : "内置剧本只读，请先点「复制」再编辑");
        return;
      }
      if (action === "paste") {
        if (!clipboardRef.current || clipboardRef.current.nodes.length === 0) {
          toast.info(isEn ? "Clipboard is empty" : "画布剪贴板为空");
          return;
        }
        const existing = new Set(draft.nodes.map((n) => n.id));
        const res = pasteSubgraph(clipboardRef.current, existing);
        mutateDraft((prev) => ({
          ...prev,
          nodes: [...prev.nodes, ...res.nodes],
          edges: [...prev.edges, ...res.edges],
        }));
        handleSelectNodes(res.newIds);
        return;
      }
      if (action === "duplicate") {
        if (activeIds.length === 0) return;
        const clip = copySubgraph(draft.nodes, draft.edges, activeIds);
        const existing = new Set(draft.nodes.map((n) => n.id));
        const res = pasteSubgraph(clip, existing, { x: 32, y: 32 });
        mutateDraft((prev) => ({
          ...prev,
          nodes: [...prev.nodes, ...res.nodes],
          edges: [...prev.edges, ...res.edges],
        }));
        handleSelectNodes(res.newIds);
        return;
      }
      if (action === "toggle_disable") {
        if (activeIds.length === 0) return;
        const set = new Set(activeIds);
        mutateDraft((prev) => ({
          ...prev,
          nodes: prev.nodes.map((n) => (set.has(n.id) ? { ...n, disabled: !n.disabled } : n)),
        }));
        return;
      }
      if (action === "disconnect_node") {
        if (activeIds.length === 0) return;
        const set = new Set(activeIds);
        mutateDraft((prev) => ({
          ...prev,
          edges: prev.edges.filter((e) => !set.has(e.source) && !set.has(e.target)),
        }));
        return;
      }
      if (action === "delete_selected") {
        if (activeIds.length === 0) return;
        const set = new Set(activeIds);
        mutateDraft((prev) => ({
          ...prev,
          nodes: prev.nodes.filter((n) => !set.has(n.id)),
          edges: prev.edges.filter((e) => !set.has(e.source) && !set.has(e.target)),
        }));
        handleSelectNodes([]);
      }
    },
    [draft, handleSelectNodes, isEn, mutateDraft, selectedNodeIds],
  );

  // Canvas keyboard shortcuts (Ctrl+A, Ctrl+Shift+I, Ctrl+C/V/D, Delete, Ctrl+[/])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "a") {
        e.preventDefault();
        handleCanvasContextAction("select_all");
      } else if (mod && e.shiftKey && e.key.toLowerCase() === "i") {
        e.preventDefault();
        handleCanvasContextAction("invert_selection");
      } else if (mod && e.key.toLowerCase() === "c") {
        if (selectedNodeIds.length > 0) {
          e.preventDefault();
          handleCanvasContextAction("copy");
        }
      } else if (mod && e.key.toLowerCase() === "v") {
        if (clipboardRef.current && clipboardRef.current.nodes.length > 0) {
          e.preventDefault();
          handleCanvasContextAction("paste");
        }
      } else if (mod && e.key.toLowerCase() === "d") {
        if (selectedNodeIds.length > 0) {
          e.preventDefault();
          handleCanvasContextAction("duplicate");
        }
      } else if (mod && e.key === "[") {
        e.preventDefault();
        setLeftCollapsed((v) => !v);
      } else if (mod && e.key === "]") {
        e.preventDefault();
        setRightCollapsed((v) => !v);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (selectedNodeIds.length > 0 && draft && !draft.builtin) {
          e.preventDefault();
          handleCanvasContextAction("delete_selected");
        } else if (selectedEdgeId && draft && !draft.builtin) {
          e.preventDefault();
          mutateDraft((prev) => ({
            ...prev,
            edges: prev.edges.filter((ed) => ed.id !== selectedEdgeId),
          }));
          setSelectedEdgeId(null);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [draft, handleCanvasContextAction, mutateDraft, selectedEdgeId, selectedNodeIds.length]);

  const handleToggleDryRun = () => {
    if (!draft) return;
    if (dryRunActive) {
      setDryRunActive(false);
      setDryRunSteps([]);
      setDryRunCursor(0);
      return;
    }
    const steps = buildDryRunTrace(draft.nodes, draft.edges);
    if (steps.length === 0) {
      toast.info(isEn ? "No executable nodes to simulate" : "没有可演练的执行节点");
      return;
    }
    setDryRunSteps(steps);
    setDryRunCursor(0);
    setDryRunActive(true);
    setFocusNodeRequest({ nodeId: steps[0].nodeId, seq: Date.now() });
    toast.success(isEn ? `Dry-Run ready (${steps.length} steps)` : `仿真演练已启动（共 ${steps.length} 步，零 Token）`);
  };

  const handleExportJson = () => {
    if (!draft) return;
    const blob = new Blob([JSON.stringify(draft, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(draft.name || draft.id).replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]/g, "_")}.playbook.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(isEn ? "Exported playbook JSON" : "已导出剧本 JSON");
  };

  const handleImportJson = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<WorkflowPlaybook>;
      if (!Array.isArray(parsed.nodes)) {
        throw new Error(isEn ? "Invalid playbook JSON: missing nodes[]" : "无效剧本 JSON：缺少 nodes 数组");
      }
      const res = await api.createWorkflow({
        name: parsed.name || file.name.replace(/\.json$/i, ""),
        nameEn: parsed.nameEn,
        description: parsed.description || "",
        descriptionEn: parsed.descriptionEn,
        category: parsed.category || "custom",
        icon: parsed.icon || "🔀",
        tags: parsed.tags || [],
        sopGoal: parsed.sopGoal || "",
        nodes: parsed.nodes,
        edges: Array.isArray(parsed.edges) ? parsed.edges : [],
      });
      setWorkflows((prev) => [res.workflow, ...prev]);
      selectWorkflow(res.workflow);
      toast.success(isEn ? "Imported playbook JSON" : "已导入自定义剧本");
    } catch (err) {
      toast.error((err as Error).message || (isEn ? "Import failed" : "导入失败"));
    }
  };

  const handleAddNode = (kind: WorkflowNodeKind) => {
    if (!draft || draft.builtin) return;
    const id = `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
    const maxX = draft.nodes.reduce((m, n) => Math.max(m, n.x), 40);
    const meta = nodeKindMeta(kind, isEn);
    const newNode: WorkflowNode = {
      id,
      kind,
      title: meta.label,
      subtitle:
        kind === "decision"
          ? isEn
            ? "Branch check"
            : "结果分支判断"
          : kind === "approval"
            ? isEn
              ? "Human gate"
              : "人工确认"
            : kind === "tool_action"
              ? isEn
                ? "Command / MCP"
                : "工具/命令"
              : "",
      x: Math.min(1800, maxX + 120),
      y: 120 + (draft.nodes.length % 4) * 116,
      ...(kind === "persona_step"
        ? {
            personaName: isEn ? "Partner" : "协作搭档",
            personaAvatar: "🤖",
            accentColor: DEFAULT_ACCENTS[draft.nodes.length % DEFAULT_ACCENTS.length],
            prompt: "",
          }
        : {}),
    };
    mutateDraft((prev) => ({ ...prev, nodes: [...prev.nodes, newNode] }));
    setSelectedNodeId(id);
    setSelectedEdgeId(null);
    setInspectorTab("props");
  };

  const handleMoveNode = useCallback(
    (nodeId: string, x: number, y: number) => {
      mutateDraft((prev) => ({
        ...prev,
        nodes: prev.nodes.map((n) => (n.id === nodeId ? { ...n, x, y } : n)),
      }));
    },
    [mutateDraft],
  );

  const handleCompleteConnect = useCallback(
    (sourceId: string, targetId: string) => {
      if (!draft || draft.builtin || sourceId === targetId) return;
      if (draft.edges.some((e) => e.source === sourceId && e.target === targetId)) {
        toast.info(isEn ? "Edge already exists" : "连线已存在");
        return;
      }
      const edgeId = `e_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
      mutateDraft((prev) => ({
        ...prev,
        edges: [
          ...prev.edges,
          { id: edgeId, source: sourceId, target: targetId, branch: "default" },
        ],
      }));
      setSelectedEdgeId(edgeId);
      setSelectedNodeId(null);
      setInspectorTab("props");
    },
    [draft, isEn, mutateDraft],
  );

  const handleInstantiate = async () => {
    if (!draft) return;
    setInstantiating(true);
    try {
      const res = await api.instantiateWorkflow(draft.id);
      toast.success(
        isEn
          ? `Launched room "${res.room.name}"`
          : `已启动会话「${res.room.name}」`,
      );
      if (res.kickoffPrompt) {
        try {
          await navigator.clipboard.writeText(res.kickoffPrompt);
          toast.info(isEn ? "Kickoff prompt copied" : "开场指令已复制至剪贴板");
        } catch {
          // ignore clipboard error
        }
      }
      await onInstantiated?.(res.room.id);
    } catch (err) {
      toast.error((err as Error).message || (isEn ? "Launch failed" : "启动会话失败"));
    } finally {
      setInstantiating(false);
    }
  };

  const openTemplatePicker = async () => {
    setPickerMode("template");
    setLoadingTemplates(true);
    try {
      const res = await api.listTemplates();
      setTemplates(res.templates);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setLoadingTemplates(false);
    }
  };

  const handleImportTemplate = async (templateId: string) => {
    try {
      const res = await api.createWorkflowFromTemplate(templateId);
      setWorkflows((prev) => [res.workflow, ...prev]);
      selectWorkflow(res.workflow);
      setPickerMode(null);
      toast.success(isEn ? "Imported from template" : "已从模板生成可视化剧本");
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleImportRoom = async (roomId: string) => {
    try {
      const res = await api.createWorkflowFromRoom(roomId);
      setWorkflows((prev) => [res.workflow, ...prev]);
      selectWorkflow(res.workflow);
      setPickerMode(null);
      toast.success(isEn ? "Extracted from room" : "已从会话提取可视化剧本");
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const selectedNode = draft?.nodes.find((n) => n.id === selectedNodeId) || null;
  const selectedEdge = draft?.edges.find((e) => e.id === selectedEdgeId) || null;
  const isReadOnly = Boolean(draft?.builtin);

  const errorCount = validation?.issues.filter((i) => i.level === "error").length || 0;
  const warnCount = validation?.issues.filter((i) => i.level === "warning").length || 0;

  return (
    <div className="mx-auto flex h-[calc(100vh-148px)] min-h-[580px] max-w-[1600px] flex-col gap-3">
      {/* Main 3-Pane Studio */}
      <div className="flex min-h-0 flex-1 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
        {/* Left Playbook Rail (Collapsible + Right-Edge Resizable) */}
        {leftCollapsed ? (
          <div className="flex w-10 shrink-0 flex-col items-center border-r border-slate-200 bg-slate-50/70 py-2.5 gap-2">
            <button
              type="button"
              onClick={() => setLeftCollapsed(false)}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200/60 hover:text-slate-900"
              title={isEn ? "Expand Playbooks (Ctrl+[)" : "展开剧本库 (Ctrl+[)"}
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
            <span className="[writing-mode:vertical-rl] text-[10.5px] font-medium tracking-wider text-slate-400">
              {isEn ? "PLAYBOOKS" : "剧本库"}
            </span>
          </div>
        ) : (
          <>
            <aside
              style={{ width: leftWidth }}
              className="flex shrink-0 flex-col border-r border-slate-200 bg-slate-50/70"
            >
              <div className="border-b border-slate-200/80 p-3 space-y-2">
                <div className="flex items-center justify-between gap-1">
                  <div className="text-[12.5px] font-semibold text-slate-900">
                    {isEn ? "Playbooks" : "剧本库"}
                    <span className="ml-1.5 text-[11px] font-normal text-slate-400">
                      {workflows.length}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={handleCreateNew}
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2 py-1 text-[11px] font-medium text-white transition hover:bg-slate-800"
                    >
                <Plus className="h-3 w-3" />
                {isEn ? "New" : "新建"}
              </button>
                    <button
                      type="button"
                      onClick={() => setLeftCollapsed(true)}
                      className="rounded-lg p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                      title={isEn ? "Collapse Playbooks (Ctrl+[)" : "收起剧本库 (Ctrl+[)"}
                    >
                      <PanelLeftClose className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={openTemplatePicker}
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
              >
                <Sparkles className="h-3 w-3 text-indigo-500" />
                {isEn ? "Template" : "从模板"}
              </button>
              <button
                type="button"
                onClick={() => setPickerMode("room")}
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
              >
                <FolderInput className="h-3 w-3 text-emerald-600" />
                {isEn ? "From Room" : "从会话"}
              </button>
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={isEn ? "Search playbooks…" : "搜索剧本…"}
                className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pr-2.5 pl-8 text-[12px] text-slate-800 outline-none focus:border-slate-400"
              />
            </div>
            <div className="flex flex-wrap gap-1">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat.value}
                  type="button"
                  onClick={() => setCategoryFilter(cat.value)}
                  className={`rounded-md px-2 py-0.5 text-[10.5px] font-medium transition ${
                    categoryFilter === cat.value
                      ? "bg-slate-900 text-white"
                      : "bg-white text-slate-600 hover:bg-slate-200/70"
                  }`}
                >
                  {isEn ? cat.en : cat.zh}
                </button>
              ))}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-2 space-y-1">
            {loadingList ? (
              <div className="flex items-center justify-center py-8 text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin" />
              </div>
            ) : filteredWorkflows.length === 0 ? (
              <div className="py-8 text-center text-[11.5px] text-slate-400">
                {isEn ? "No matching playbooks" : "无匹配剧本"}
              </div>
            ) : (
              filteredWorkflows.map((wf) => {
                const active = wf.id === selectedId;
                return (
                  <button
                    key={wf.id}
                    type="button"
                    onClick={() => selectWorkflow(wf)}
                    className={`w-full rounded-xl border px-2.5 py-2 text-left transition ${
                      active
                        ? "border-slate-900 bg-white shadow-xs"
                        : "border-transparent bg-transparent hover:border-slate-200 hover:bg-white/70"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="text-[13px]">{wf.icon || "🔀"}</span>
                        <span className="truncate text-[12px] font-semibold text-slate-900">
                          {isEn ? wf.nameEn || wf.name : wf.name}
                        </span>
                      </div>
                      <span
                        className={`shrink-0 rounded px-1 py-0.2 text-[9.5px] font-medium ${
                          wf.builtin
                            ? "bg-slate-100 text-slate-500"
                            : "bg-indigo-50 text-indigo-600"
                        }`}
                      >
                        {wf.builtin ? (isEn ? "Builtin" : "内置") : isEn ? "Custom" : "自定义"}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[10.5px] text-slate-500">
                      <span className="truncate">
                        {wf.nodes.length} {isEn ? "nodes" : "节点"} · {wf.edges.length}{" "}
                        {isEn ? "edges" : "连线"}
                      </span>
                      {wf.linkedRoomIds.length > 0 && (
                        <span className="text-emerald-600">
                          {wf.linkedRoomIds.length} {isEn ? "rm" : "会话"}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>
            {/* Left Sidebar Right-Edge Resize Handle */}
            <div
              role="separator"
              aria-orientation="vertical"
              title={isEn ? "Drag to resize left panel (double-click to reset)" : "拖拽调整左栏宽度（双击恢复默认）"}
              onPointerDown={(e) => {
                e.preventDefault();
                resizeStartRef.current = { x: e.clientX, w: leftWidth };
                setResizingSide("left");
              }}
              onDoubleClick={() => setLeftWidth(256)}
              className={`w-1 shrink-0 cursor-col-resize transition-colors hover:bg-blue-500/60 ${
                resizingSide === "left" ? "bg-blue-500" : "bg-transparent"
              }`}
            />
          </>
        )}

        {/* Center Canvas Column */}
        <section className="flex min-w-0 flex-1 flex-col">
          {/* Canvas Header Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="text-[16px]">{draft?.icon || "🔀"}</span>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-[13.5px] font-semibold text-slate-900">
                    {draft ? (isEn ? draft.nameEn || draft.name : draft.name) : "—"}
                  </span>
                  {draft?.builtin && (
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                      {isEn ? "Read-only" : "只读内置"}
                    </span>
                  )}
                  {dirty && !draft?.builtin && (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                      {isEn ? "Unsaved" : "未保存"}
                    </span>
                  )}
                </div>
              </div>
              {validation && (
                <button
                  type="button"
                  onClick={() => setInspectorTab("meta")}
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                    errorCount > 0
                      ? "bg-rose-50 text-rose-700"
                      : warnCount > 0
                        ? "bg-amber-50 text-amber-700"
                        : "bg-emerald-50 text-emerald-700"
                  }`}
                >
                  {errorCount > 0 ? (
                    <AlertTriangle className="h-3 w-3" />
                  ) : (
                    <CheckCircle2 className="h-3 w-3" />
                  )}
                  {errorCount > 0
                    ? `${errorCount} ${isEn ? "err" : "错误"}`
                    : warnCount > 0
                      ? `${warnCount} ${isEn ? "warn" : "提醒"}`
                      : isEn
                        ? "DAG OK"
                        : "拓扑正常"}
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {draft && (
                <>
                  <button
                    type="button"
                    onClick={handleDuplicate}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11.5px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    {isEn ? "Clone" : "复制"}
                  </button>
                  {!isReadOnly && (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleAutoLayout("LR")}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11.5px] font-medium text-slate-700 hover:bg-slate-50"
                        title={isEn ? "Auto-layout Left-to-Right" : "横向 DAG 自动排版"}
                      >
                        <LayoutGrid className="h-3.5 w-3.5" />
                        {isEn ? "Layout LR" : "横向排版"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleAutoLayout("TB")}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11.5px] font-medium text-slate-700 hover:bg-slate-50"
                        title={isEn ? "Auto-layout Top-to-Bottom" : "纵向 DAG 自动排版"}
                      >
                        {isEn ? "TB" : "纵向"}
                      </button>
                      <button
                        type="button"
                        onClick={handleSave}
                        disabled={saving || !dirty}
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-[11.5px] font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                      >
                        {saving ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Save className="h-3.5 w-3.5" />
                        )}
                        {isEn ? "Save" : "保存"}
                      </button>
                      <button
                        type="button"
                        onClick={handleDelete}
                        className="inline-flex items-center rounded-lg border border-slate-200 p-1 text-slate-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                        title={isEn ? "Delete" : "删除"}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={handleToggleDryRun}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11.5px] font-medium transition ${
                      dryRunActive
                        ? "border-emerald-500 bg-emerald-500/15 text-emerald-600"
                        : "border-slate-200 text-slate-700 hover:bg-slate-50"
                    }`}
                    title={isEn ? "Zero-token Dry-Run step debugger" : "零 Token 本地仿真步进演练"}
                  >
                    <StepForward className="h-3.5 w-3.5" />
                    {dryRunActive ? (isEn ? "Stop Dry-Run" : "退出仿真") : isEn ? "Dry-Run" : "仿真演练"}
                  </button>
                  <button
                    type="button"
                    onClick={handleExportJson}
                    className="inline-flex items-center rounded-lg border border-slate-200 p-1 text-slate-600 hover:bg-slate-50"
                    title={isEn ? "Export Playbook JSON" : "导出剧本 JSON"}
                  >
                    <Download className="h-3.5 w-3.5" />
                  </button>
                  <label
                    className="inline-flex cursor-pointer items-center rounded-lg border border-slate-200 p-1 text-slate-600 hover:bg-slate-50"
                    title={isEn ? "Import Playbook JSON" : "导入剧本 JSON"}
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <input
                      type="file"
                      accept=".json,application/json"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleImportJson(f);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!draft) return;
                      const cronInput = await appPrompt(
                        isEn
                          ? `Schedule "${draft.name}" — enter 5-field cron expression (e.g. "0 9 * * *" for daily 9:00 AM):`
                          : `为剧本「${draft.name}」创建定时自动运行任务，请输入 5 段 Cron 表达式（例如每天 09:00 为 "0 9 * * *"）：`,
                        "0 9 * * *",
                        { title: isEn ? "Schedule Playbook" : "定时运行剧本" },
                      );
                      if (!cronInput || !cronInput.trim()) return;
                      try {
                        const res = await api.scheduleWorkflow(draft.id, {
                          kind: "cron",
                          cronExpr: cronInput.trim(),
                        });
                        toast.success(
                          isEn
                            ? `Scheduled playbook "${draft.name}" (${cronInput.trim()})`
                            : `已为「${draft.name}」创建定时任务（${cronInput.trim()}），下次运行：${res.task.nextRunAt || "即将开始"}`,
                        );
                      } catch (err) {
                        toast.error((err as Error).message || (isEn ? "Schedule failed" : "创建定时任务失败"));
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50/70 px-2.5 py-1 text-[11.5px] font-medium text-indigo-700 hover:bg-indigo-100"
                    title={isEn ? "Schedule recurring execution of this playbook" : "一键将此剧本绑定为定时自动巡检任务"}
                  >
                    <AlarmClock className="h-3.5 w-3.5" />
                    {isEn ? "Schedule" : "定时运行"}
                  </button>
                  <button
                    type="button"
                    onClick={handleInstantiate}
                    disabled={instantiating}
                    className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-[11.5px] font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    {instantiating ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Rocket className="h-3.5 w-3.5" />
                    )}
                    {isEn ? "Launch" : "启动会话"}
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Node Add Palette + Zoom Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/80 px-3 py-1.5">
            <div className="flex flex-wrap items-center gap-1">
              {!isReadOnly ? (
                <>
                  <span className="mr-1 text-[10.5px] font-medium text-slate-400">
                    {isEn ? "Add:" : "添加节点:"}
                  </span>
                  {NODE_PALETTE.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.kind}
                        type="button"
                        onClick={() => handleAddNode(item.kind)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:border-slate-400 hover:bg-slate-50"
                      >
                        <Icon className="h-3 w-3" />
                        {isEn ? item.en : item.zh}
                      </button>
                    );
                  })}
                  {connectFromId && (
                    <span className="ml-2 rounded-full bg-blue-100 px-2 py-0.5 text-[10.5px] font-medium text-blue-700">
                      {isEn
                        ? "Click a target node to connect…"
                        : "请点击目标节点完成连线（点空白取消）"}
                    </span>
                  )}
                </>
              ) : (
                <span className="text-[11px] text-slate-500">
                  {isEn
                    ? "Click Clone to edit nodes, branches, or layout."
                    : "点击右上角「复制」即可自由编辑节点、分支与排版。"}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void handleImportRecordedWorkflow()}
                title={
                  isEn
                    ? "Compile recorded browser actions into a workflow"
                    : "将内置浏览器录制的操作步骤一键编译为可视化剧本"
                }
                className="mr-1 inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium transition hover:opacity-90"
                style={{
                  borderColor: recordedStepCount > 0 ? "var(--tc-accent)" : "var(--tc-border)",
                  color: recordedStepCount > 0 ? "var(--tc-accent)" : "var(--tc-ink-muted)",
                  backgroundColor: "var(--tc-surface-subtle)",
                }}
              >
                <Globe className="h-3 w-3" />
                {isEn
                  ? `Import Rec${recordedStepCount > 0 ? ` (${recordedStepCount})` : ""}`
                  : `导入录制${recordedStepCount > 0 ? ` (${recordedStepCount})` : ""}`}
              </button>
              <button
                type="button"
                disabled={!canUndo(undoStack)}
                onClick={handleUndo}
                title={isEn ? "Undo (Ctrl+Z)" : "撤销 (Ctrl+Z)"}
                className="rounded border px-1.5 py-1 disabled:opacity-35"
                style={{ borderColor: "var(--tc-border)", color: "var(--tc-ink)" }}
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={!canRedo(undoStack)}
                onClick={handleRedo}
                title={isEn ? "Redo (Ctrl+Shift+Z)" : "重做 (Ctrl+Shift+Z)"}
                className="mr-1 rounded border px-1.5 py-1 disabled:opacity-35"
                style={{ borderColor: "var(--tc-border)", color: "var(--tc-ink)" }}
              >
                <Redo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.25, Math.round((z - 0.1) * 100) / 100))}
                className="rounded border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-100"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <span className="w-10 text-center font-mono text-[11px] text-slate-600">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.0, Math.round((z + 0.1) * 100) / 100))}
                className="rounded border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-100"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Selection, Search & Dry-Run Strip */}
          {draft && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-white px-3 py-1 text-[11px]">
              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={() => handleCanvasContextAction("select_all")}
                  className="rounded border border-slate-200 px-1.5 py-0.5 text-slate-600 hover:bg-slate-100"
                  title="Ctrl+A"
                >
                  {isEn ? "Select All" : "全选"}
                </button>
                <button
                  type="button"
                  onClick={() => handleCanvasContextAction("invert_selection")}
                  className="rounded border border-slate-200 px-1.5 py-0.5 text-slate-600 hover:bg-slate-100"
                  title="Ctrl+Shift+I"
                >
                  {isEn ? "Invert" : "反选"}
                </button>
                {selectedNodeIds.length >= 2 && !isReadOnly && (
                  <>
                    <span className="mx-1 text-slate-300">|</span>
                    <span className="font-medium text-blue-600">
                      {isEn ? `${selectedNodeIds.length} sel:` : `已选 ${selectedNodeIds.length}:`}
                    </span>
                    {(
                      [
                        { m: "left", zh: "左齐", en: "L" },
                        { m: "centerX", zh: "水平中", en: "CX" },
                        { m: "right", zh: "右齐", en: "R" },
                        { m: "top", zh: "顶齐", en: "T" },
                        { m: "bottom", zh: "底齐", en: "B" },
                        { m: "distributeH", zh: "横均分", en: "DistH" },
                        { m: "distributeV", zh: "纵均分", en: "DistV" },
                      ] as const
                    ).map((a) => (
                      <button
                        key={a.m}
                        type="button"
                        onClick={() => handleAlignSelected(a.m)}
                        className="rounded border border-slate-200 px-1.5 py-0.5 text-[10.5px] text-slate-600 hover:bg-slate-100"
                      >
                        {isEn ? a.en : a.zh}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => handleCanvasContextAction("duplicate")}
                      className="rounded border border-slate-200 px-1.5 py-0.5 text-[10.5px] text-slate-600 hover:bg-slate-100"
                    >
                      {isEn ? "Dup" : "克隆"}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCanvasContextAction("delete_selected")}
                      className="rounded border border-rose-200 px-1.5 py-0.5 text-[10.5px] text-rose-600 hover:bg-rose-50"
                    >
                      {isEn ? "Del" : "删除"}
                    </button>
                  </>
                )}
              </div>

              <div className="flex items-center gap-2">
                {selectedNodeId && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        const next = toggleBreakpoint(breakpoints, selectedNodeId);
                        setBreakpoints(next);
                        toast.info(
                          next.has(selectedNodeId)
                            ? isEn
                              ? "Breakpoint set on selected node"
                              : "已在选中节点设置调试断点"
                            : isEn
                              ? "Breakpoint removed"
                              : "已取消该节点断点",
                        );
                      }}
                      className={`rounded border px-1.5 py-0.5 text-[10.5px] transition ${
                        breakpoints.has(selectedNodeId)
                          ? "border-rose-500/50 bg-rose-500/15 text-rose-600"
                          : "border-slate-200 text-slate-600 hover:bg-slate-100"
                      }`}
                    >
                      {breakpoints.has(selectedNodeId)
                        ? isEn
                          ? "● Breakpoint"
                          : "● 已设断点"
                        : isEn
                          ? "○ Breakpoint"
                          : "○ 设断点"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const sub = computeRetrySubgraph(
                          draft.nodes.map((n) => n.id),
                          draft.edges.map((e) => ({ source: e.source, target: e.target })),
                          selectedNodeId,
                        );
                        setRetrySubgraphIds(sub);
                        handleSelectNodes(sub);
                        toast.info(
                          isEn
                            ? `Retry subgraph from here: ${sub.length} node(s) selected`
                            : `已定位从当前节点起的重试子图（共 ${sub.length} 个下游节点）`,
                        );
                      }}
                      className="rounded border border-slate-200 px-1.5 py-0.5 text-[10.5px] text-slate-600 hover:bg-slate-100"
                      title={
                        isEn
                          ? "Select downstream subgraph for partial retry"
                          : "选中从当前节点出发的全部下游重试子图"
                      }
                    >
                      {isEn
                        ? `Retry Subgraph${retrySubgraphIds.length > 0 ? ` (${retrySubgraphIds.length})` : ""}`
                        : `重试子图${retrySubgraphIds.length > 0 ? ` (${retrySubgraphIds.length})` : ""}`}
                    </button>
                  </div>
                )}
                {dryRunActive && dryRunSteps.length > 0 && (
                  <div className="relative flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-0.5 text-[10.5px] text-emerald-700">
                    {breakpoints.has(dryRunSteps[dryRunCursor]?.nodeId || "") && (
                      <span className="rounded bg-rose-500/20 px-1 text-[9.5px] font-bold text-rose-600">
                        BP
                      </span>
                    )}
                    <span className="font-semibold">
                      {isEn ? "Dry-Run" : "仿真"} {dryRunCursor + 1}/{dryRunSteps.length}:
                    </span>
                    <span className="max-w-[160px] truncate">{dryRunSteps[dryRunCursor]?.title}</span>
                    <span className="opacity-70">({dryRunSteps[dryRunCursor]?.note})</span>
                    <button
                      type="button"
                      onClick={() => setShowIoDiff((v) => !v)}
                      className="rounded border border-emerald-500/30 px-1 text-[9.5px] hover:bg-emerald-500/20"
                    >
                      IO Diff
                    </button>
                    {showIoDiff && (() => {
                      const prevStep = dryRunSteps[Math.max(0, dryRunCursor - 1)];
                      const curStep = dryRunSteps[dryRunCursor];
                      const lines = computeNodeIoDiff(
                        prevStep ? `${prevStep.title}\n${prevStep.note}` : "",
                        curStep ? `${curStep.title}\n${curStep.note}` : "",
                      );
                      return (
                        <div
                          className="absolute top-7 right-0 z-30 w-64 rounded-lg border p-2 text-[10px] shadow-lg"
                          style={{
                            backgroundColor: "var(--tc-surface-elevated)",
                            borderColor: "var(--tc-border-strong)",
                            color: "var(--tc-ink)",
                          }}
                        >
                          <div className="mb-1 flex items-center justify-between font-semibold">
                            <span>{isEn ? "Step I/O Diff" : "节点输入输出对比"}</span>
                            <button type="button" onClick={() => setShowIoDiff(false)}>×</button>
                          </div>
                          <div className="space-y-0.5 font-mono">
                            {lines.map((l, idx) => (
                              <div
                                key={idx}
                                className={
                                  l.kind === "added"
                                    ? "text-emerald-500"
                                    : l.kind === "removed"
                                      ? "text-rose-500"
                                      : "opacity-75"
                                }
                              >
                                {l.kind === "added" ? "+ " : l.kind === "removed" ? "- " : "  "}
                                {l.text}
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })()}
                    <button
                      type="button"
                      onClick={() => {
                        const prev = Math.max(0, dryRunCursor - 1);
                        setDryRunCursor(prev);
                        setFocusNodeRequest({ nodeId: dryRunSteps[prev].nodeId, seq: Date.now() });
                      }}
                      className="rounded px-1 hover:bg-emerald-500/20"
                    >
                      ◀
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const next = Math.min(dryRunSteps.length - 1, dryRunCursor + 1);
                        setDryRunCursor(next);
                        setFocusNodeRequest({ nodeId: dryRunSteps[next].nodeId, seq: Date.now() });
                      }}
                      className="rounded px-1 hover:bg-emerald-500/20"
                    >
                      ▶
                    </button>
                  </div>
                )}

                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-2 h-3 w-3 -translate-y-1/2 text-slate-400" />
                  <input
                    value={nodeSearchQuery}
                    onChange={(e) => {
                      const q = e.target.value;
                      setNodeSearchQuery(q);
                      const clean = q.trim().toLowerCase();
                      if (!clean) return;
                      const hit = draft.nodes.find(
                        (n) =>
                          n.title.toLowerCase().includes(clean) ||
                          (n.subtitle || "").toLowerCase().includes(clean) ||
                          (n.toolHint || "").toLowerCase().includes(clean) ||
                          n.kind.toLowerCase().includes(clean),
                      );
                      if (hit) {
                        handleSelectNodes([hit.id]);
                        setFocusNodeRequest({ nodeId: hit.id, seq: Date.now() });
                      }
                    }}
                    placeholder={isEn ? "Jump to node…" : "搜索并定位节点…"}
                    className="w-36 rounded-md border border-slate-200 bg-white py-0.5 pr-2 pl-6 text-[11px] text-slate-800 outline-none focus:border-slate-400"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Interactive SVG + Node Canvas */}
          <div className="min-h-0 flex-1">
            {draft ? (
              <WorkflowCanvas
                key={draft.id}
                isEn={isEn}
                readOnly={isReadOnly}
                nodes={draft.nodes}
                edges={draft.edges}
                selectedNodeId={selectedNodeId}
                selectedNodeIds={selectedNodeIds}
                selectedEdgeId={selectedEdgeId}
                zoom={zoom}
                connectFromId={connectFromId}
                issues={validation?.issues}
                nodeStats={replayReport?.nodeStats}
                edgeFlow={replayReport?.edgeFlow}
                activeReplayStep={activeReplayStep}
                dryRunActiveNodeId={dryRunActive ? dryRunSteps[dryRunCursor]?.nodeId || null : null}
                dryRunVisitedNodeIds={
                  dryRunActive
                    ? new Set(dryRunSteps.slice(0, dryRunCursor + 1).map((s) => s.nodeId))
                    : undefined
                }
                focusNodeRequest={focusNodeRequest}
                fitViewSeq={fitViewSeq}
                onSelectNode={(id) => {
                  setSelectedNodeId(id);
                  setSelectedNodeIds(id ? [id] : []);
                  if (id) setInspectorTab("props");
                }}
                onSelectNodes={handleSelectNodes}
                onSelectEdge={(id) => {
                  setSelectedEdgeId(id);
                  if (id) setInspectorTab("props");
                }}
                onMoveNode={handleMoveNode}
                onMoveNodes={handleMoveNodes}
                onZoomChange={setZoom}
                onStartConnect={setConnectFromId}
                onCompleteConnect={handleCompleteConnect}
                onContextAction={handleCanvasContextAction}
              />
            ) : (
              <div className="flex h-full items-center justify-center text-[12.5px] text-slate-400">
                {isEn ? "Select or create a workflow playbook" : "请选择或新建一个可视化剧本"}
              </div>
            )}
          </div>

          {/* Bottom Live Replay & Cost Bar */}
          <div className="border-t border-slate-200 bg-slate-50/95 px-3 py-2 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {/* Scrubber Controls */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    if (!replayReport || replayReport.timeline.length === 0) return;
                    if (replayCursor >= replayReport.timeline.length - 1) setReplayCursor(0);
                    setReplayPlaying((p) => !p);
                    setInspectorTab("replay");
                  }}
                  disabled={!replayReport || replayReport.timeline.length === 0}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-40"
                >
                  {replayPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => setReplayCursor((c) => Math.max(0, c - 1))}
                  disabled={!replayReport || replayCursor <= 0}
                  className="rounded border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-100 disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setReplayCursor((c) =>
                      replayReport ? Math.min(replayReport.timeline.length - 1, c + 1) : -1,
                    )
                  }
                  disabled={
                    !replayReport ||
                    replayReport.timeline.length === 0 ||
                    replayCursor >= replayReport.timeline.length - 1
                  }
                  className="rounded border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-100 disabled:opacity-40"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0, (replayReport?.timeline.length || 1) - 1)}
                  value={Math.max(0, replayCursor)}
                  disabled={!replayReport || replayReport.timeline.length === 0}
                  onChange={(e) => {
                    setReplayPlaying(false);
                    setReplayCursor(Number(e.target.value));
                  }}
                  className="w-28 accent-blue-600 sm:w-40"
                />
                <span className="font-mono text-[11px] text-slate-600">
                  {replayReport && replayReport.timeline.length > 0
                    ? `${Math.max(1, replayCursor + 1)}/${replayReport.timeline.length}`
                    : "0/0"}
                </span>
                <button
                  type="button"
                  onClick={() => setReplaySpeed((s) => (s === 1 ? 2 : s === 2 ? 4 : 1))}
                  className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  {replaySpeed}x
                </button>
              </div>

              {/* Scope & Window Filters */}
              <div className="flex flex-wrap items-center gap-1.5">
                <select
                  value={replayScope}
                  onChange={(e) => setReplayScope(e.target.value as "linked" | "room" | "all")}
                  className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700 outline-none"
                >
                  <option value="all">{isEn ? "All Rooms" : "全部会话回放"}</option>
                  <option value="linked">{isEn ? "Linked Rooms" : "关联会话"}</option>
                  <option value="room">{isEn ? "Single Room" : "指定会话"}</option>
                </select>
                {replayScope === "room" && (
                  <select
                    value={replayRoomId}
                    onChange={(e) => setReplayRoomId(e.target.value)}
                    className="max-w-[150px] rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700 outline-none"
                  >
                    <option value="">{isEn ? "Pick room…" : "选择会话…"}</option>
                    {(replayReport?.roomCandidates || []).map((rc) => (
                      <option key={rc.roomId} value={rc.roomId}>
                        {rc.name} ({rc.runs})
                      </option>
                    ))}
                  </select>
                )}
                <select
                  value={replayDays}
                  onChange={(e) => setReplayDays(Number(e.target.value))}
                  className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700 outline-none"
                >
                  <option value={7}>7d</option>
                  <option value={30}>30d</option>
                  <option value={90}>90d</option>
                  <option value={0}>{isEn ? "All" : "全部"}</option>
                </select>
                <button
                  type="button"
                  onClick={() => void loadReplay()}
                  className="rounded-md border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-100"
                  title={isEn ? "Refresh replay" : "刷新回放"}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${replayLoading ? "animate-spin" : ""}`} />
                </button>
              </div>
            </div>

            {/* Inline KPI Strip */}
            {replayReport && (
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-0.5 border border-slate-200 text-slate-700">
                  <Activity className="h-3 w-3 text-slate-400" />
                  <b>{replayReport.summary.totalRuns}</b> {isEn ? "runs" : "回合"}
                </span>
                <span
                  className={`rounded-md px-2 py-0.5 font-medium ${
                    replayReport.summary.successRate >= 0.9
                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                      : replayReport.summary.successRate >= 0.7
                        ? "bg-amber-50 text-amber-700 border border-amber-200"
                        : "bg-rose-50 text-rose-700 border border-rose-200"
                  }`}
                >
                  {isEn ? "Success" : "成功率"}{" "}
                  <b>{Math.round(replayReport.summary.successRate * 100)}%</b>
                </span>
                <span className="rounded-md bg-white px-2 py-0.5 border border-slate-200 text-slate-700">
                  {isEn ? "Cost" : "成本"}{" "}
                  <b className="font-mono">{formatUsd(replayReport.summary.totalUsd)}</b>{" "}
                  <span className="text-slate-400">({formatCny(replayReport.summary.totalCny)})</span>
                </span>
                <span className="rounded-md bg-white px-2 py-0.5 border border-slate-200 text-slate-700">
                  {isEn ? "Cache Hit" : "缓存命中"}{" "}
                  <b>{Math.round(replayReport.summary.cacheHitRate * 100)}%</b>
                </span>
                <span className="rounded-md bg-white px-2 py-0.5 border border-slate-200 text-slate-700">
                  {isEn ? "Avg Latency" : "均耗"}{" "}
                  <b className="font-mono">{formatDuration(replayReport.summary.avgDurationMs)}</b>
                </span>
                {replayReport.summary.totalToolCalls > 0 && (
                  <span className="rounded-md bg-white px-2 py-0.5 border border-slate-200 text-slate-700">
                    {isEn ? "Tool Err" : "工具失败"}{" "}
                    <b>
                      {replayReport.summary.toolErrorCount}/{replayReport.summary.totalToolCalls}
                    </b>
                  </span>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Right Inspector Drawer (Collapsible + Left-Edge Resizable) */}
        {rightCollapsed ? (
          <div className="flex w-10 shrink-0 flex-col items-center border-l border-slate-200 bg-slate-50/70 py-2.5 gap-2">
            <button
              type="button"
              onClick={() => setRightCollapsed(false)}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200/60 hover:text-slate-900"
              title={isEn ? "Expand Inspector (Ctrl+])" : "展开属性与校验面板 (Ctrl+])"}
            >
              <PanelRightOpen className="h-4 w-4" />
            </button>
            <span className="[writing-mode:vertical-rl] text-[10.5px] font-medium tracking-wider text-slate-400">
              {isEn ? "INSPECTOR" : "属性面板"}
            </span>
          </div>
        ) : (
          <>
            {/* Right Sidebar Left-Edge Resize Handle */}
            <div
              role="separator"
              aria-orientation="vertical"
              title={isEn ? "Drag to resize right panel (double-click to reset)" : "拖拽调整右栏宽度（双击恢复默认）"}
              onPointerDown={(e) => {
                e.preventDefault();
                resizeStartRef.current = { x: e.clientX, w: rightWidth };
                setResizingSide("right");
              }}
              onDoubleClick={() => setRightWidth(312)}
              className={`w-1 shrink-0 cursor-col-resize transition-colors hover:bg-blue-500/60 ${
                resizingSide === "right" ? "bg-blue-500" : "bg-transparent"
              }`}
            />
            <aside
              style={{ width: rightWidth }}
              className="flex shrink-0 flex-col border-l border-slate-200 bg-white"
            >
              <div className="flex items-center border-b border-slate-200 text-[11.5px] font-medium">
                <div className="grid flex-1 grid-cols-3">
                  {(
                    [
                      { id: "props", zh: "属性", en: "Props" },
                      { id: "replay", zh: "回放流", en: "Timeline" },
                      { id: "meta", zh: "校验/信息", en: "Graph" },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setInspectorTab(t.id)}
                      className={`border-b-2 py-2.5 transition ${
                        inspectorTab === t.id
                          ? "border-slate-900 text-slate-900"
                          : "border-transparent text-slate-500 hover:text-slate-800"
                      }`}
                    >
                      {isEn ? t.en : t.zh}
                      {t.id === "meta" && errorCount > 0 && (
                        <span className="ml-1 rounded-full bg-rose-100 px-1 text-[9.5px] text-rose-700">
                          {errorCount}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setRightCollapsed(true)}
                  className="mr-1.5 rounded-lg p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                  title={isEn ? "Collapse Inspector (Ctrl+])" : "收起属性面板 (Ctrl+])"}
                >
                  <PanelRightClose className="h-3.5 w-3.5" />
                </button>
              </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-3 text-[12px]">
            {inspectorTab === "props" ? (
              selectedNode && draft ? (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">
                      {isEn ? "Node Properties" : "节点属性"}
                    </span>
                    {!isReadOnly && (
                      <button
                        type="button"
                        onClick={() => {
                          mutateDraft((prev) => ({
                            ...prev,
                            nodes: prev.nodes.filter((n) => n.id !== selectedNode.id),
                            edges: prev.edges.filter(
                              (e) => e.source !== selectedNode.id && e.target !== selectedNode.id,
                            ),
                          }));
                          setSelectedNodeId(null);
                        }}
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-rose-600 hover:bg-rose-50"
                      >
                        <Trash2 className="h-3 w-3" />
                        {isEn ? "Remove" : "删除"}
                      </button>
                    )}
                  </div>

                  <label className="block space-y-1">
                    <span className="text-[11px] text-slate-500">{isEn ? "Kind" : "类型"}</span>
                    <select
                      disabled={isReadOnly}
                      value={selectedNode.kind}
                      onChange={(e) => {
                        const kind = e.target.value as WorkflowNodeKind;
                        mutateDraft((prev) => ({
                          ...prev,
                          nodes: prev.nodes.map((n) =>
                            n.id === selectedNode.id ? { ...n, kind } : n,
                          ),
                        }));
                      }}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] text-slate-900 focus:border-slate-400 focus:outline-none disabled:bg-slate-50 disabled:text-slate-700"
                    >
                      {NODE_PALETTE.map((p) => (
                        <option key={p.kind} value={p.kind}>
                          {isEn ? p.en : p.zh}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-[11px] text-slate-500">{isEn ? "Title" : "标题"}</span>
                    <input
                      disabled={isReadOnly}
                      value={selectedNode.title}
                      onChange={(e) => {
                        const title = e.target.value;
                        mutateDraft((prev) => ({
                          ...prev,
                          nodes: prev.nodes.map((n) =>
                            n.id === selectedNode.id ? { ...n, title } : n,
                          ),
                        }));
                      }}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:outline-none disabled:bg-slate-50 disabled:text-slate-700"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-[11px] text-slate-500">{isEn ? "Subtitle" : "副标题"}</span>
                    <input
                      disabled={isReadOnly}
                      value={selectedNode.subtitle || ""}
                      onChange={(e) => {
                        const subtitle = e.target.value;
                        mutateDraft((prev) => ({
                          ...prev,
                          nodes: prev.nodes.map((n) =>
                            n.id === selectedNode.id ? { ...n, subtitle } : n,
                          ),
                        }));
                      }}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:outline-none disabled:bg-slate-50 disabled:text-slate-700"
                    />
                  </label>

                  {selectedNode.kind === "persona_step" && (
                    <div className="grid grid-cols-3 gap-2">
                      <label className="col-span-2 block space-y-1">
                        <span className="text-[11px] text-slate-500">
                          {isEn ? "Persona" : "搭档名"}
                        </span>
                        <input
                          disabled={isReadOnly}
                          value={selectedNode.personaName || ""}
                          onChange={(e) => {
                            const personaName = e.target.value;
                            mutateDraft((prev) => ({
                              ...prev,
                              nodes: prev.nodes.map((n) =>
                                n.id === selectedNode.id ? { ...n, personaName } : n,
                              ),
                            }));
                          }}
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[12px] text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:outline-none disabled:bg-slate-50 disabled:text-slate-700"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[11px] text-slate-500">{isEn ? "Icon" : "头像"}</span>
                        <input
                          disabled={isReadOnly}
                          value={selectedNode.personaAvatar || ""}
                          onChange={(e) => {
                            const personaAvatar = e.target.value;
                            mutateDraft((prev) => ({
                              ...prev,
                              nodes: prev.nodes.map((n) =>
                                n.id === selectedNode.id ? { ...n, personaAvatar } : n,
                              ),
                            }));
                          }}
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-center text-[12px] text-slate-900 focus:border-slate-400 focus:outline-none disabled:bg-slate-50 disabled:text-slate-700"
                        />
                      </label>
                    </div>
                  )}

                  {selectedNode.kind === "decision" && (
                    <label className="block space-y-1">
                      <span className="text-[11px] text-slate-500">
                        {isEn ? "Condition" : "判断条件"}
                      </span>
                      <input
                        disabled={isReadOnly}
                        value={selectedNode.condition || ""}
                        onChange={(e) => {
                          const condition = e.target.value;
                          mutateDraft((prev) => ({
                            ...prev,
                            nodes: prev.nodes.map((n) =>
                              n.id === selectedNode.id ? { ...n, condition } : n,
                            ),
                          }));
                        }}
                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:outline-none disabled:bg-slate-50 disabled:text-slate-700"
                      />
                    </label>
                  )}

                  {selectedNode.kind === "tool_action" && (
                    <label className="block space-y-1">
                      <span className="text-[11px] text-slate-500">
                        {isEn ? "Tool / Command Hint" : "工具/命令提示"}
                      </span>
                      <input
                        disabled={isReadOnly}
                        value={selectedNode.toolHint || ""}
                        onChange={(e) => {
                          const toolHint = e.target.value;
                          mutateDraft((prev) => ({
                            ...prev,
                            nodes: prev.nodes.map((n) =>
                              n.id === selectedNode.id ? { ...n, toolHint } : n,
                            ),
                          }));
                        }}
                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:outline-none disabled:bg-slate-50 disabled:text-slate-700"
                      />
                    </label>
                  )}

                  <label className="block space-y-1">
                    <span className="text-[11px] text-slate-500">
                      {isEn ? "Model Hint" : "模型提示"}
                    </span>
                    <input
                      disabled={isReadOnly}
                      value={selectedNode.model || ""}
                      placeholder="e.g. claude-sonnet-4-5"
                      onChange={(e) => {
                        const model = e.target.value;
                        mutateDraft((prev) => ({
                          ...prev,
                          nodes: prev.nodes.map((n) =>
                            n.id === selectedNode.id ? { ...n, model } : n,
                          ),
                        }));
                      }}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11.5px] text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:outline-none disabled:bg-slate-50 disabled:text-slate-700"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-[11px] text-slate-500">
                      {isEn ? "Node Prompt / Instruction" : "节点提示词 / 执行指令"}
                    </span>
                    <textarea
                      rows={4}
                      disabled={isReadOnly}
                      value={selectedNode.prompt || ""}
                      onChange={(e) => {
                        const prompt = e.target.value;
                        mutateDraft((prev) => ({
                          ...prev,
                          nodes: prev.nodes.map((n) =>
                            n.id === selectedNode.id ? { ...n, prompt } : n,
                          ),
                        }));
                      }}
                      className="w-full resize-none rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:outline-none disabled:bg-slate-50 disabled:text-slate-700"
                    />
                  </label>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="block space-y-1">
                      <span className="text-[10.5px] text-slate-500">Est. In Tok</span>
                      <input
                        type="number"
                        disabled={isReadOnly}
                        value={selectedNode.estimatedInputTokens ?? ""}
                        onChange={(e) => {
                          const v = e.target.value === "" ? undefined : Number(e.target.value);
                          mutateDraft((prev) => ({
                            ...prev,
                            nodes: prev.nodes.map((n) =>
                              n.id === selectedNode.id ? { ...n, estimatedInputTokens: v } : n,
                            ),
                          }));
                        }}
                        className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono text-[11.5px] text-slate-900 focus:border-slate-400 focus:outline-none disabled:bg-slate-50 disabled:text-slate-700"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[10.5px] text-slate-500">Est. Out Tok</span>
                      <input
                        type="number"
                        disabled={isReadOnly}
                        value={selectedNode.estimatedOutputTokens ?? ""}
                        onChange={(e) => {
                          const v = e.target.value === "" ? undefined : Number(e.target.value);
                          mutateDraft((prev) => ({
                            ...prev,
                            nodes: prev.nodes.map((n) =>
                              n.id === selectedNode.id ? { ...n, estimatedOutputTokens: v } : n,
                            ),
                          }));
                        }}
                        className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono text-[11.5px] text-slate-900 focus:border-slate-400 focus:outline-none disabled:bg-slate-50 disabled:text-slate-700"
                      />
                    </label>
                  </div>

                  {/* Specialized Node Type Config */}
                  {selectedNode.kind === "http_request" && (
                    <div className="space-y-2 rounded-xl border border-slate-200 p-2.5">
                      <div className="text-[11px] font-semibold text-slate-700">HTTP / Webhook</div>
                      <div className="grid grid-cols-3 gap-1.5">
                        <select
                          disabled={isReadOnly}
                          value={selectedNode.httpMethod || "GET"}
                          onChange={(e) => {
                            const httpMethod = e.target.value as WorkflowNode["httpMethod"];
                            mutateDraft((prev) => ({
                              ...prev,
                              nodes: prev.nodes.map((n) => (n.id === selectedNode.id ? { ...n, httpMethod } : n)),
                            }));
                          }}
                          className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11.5px]"
                        >
                          {(["GET", "POST", "PUT", "PATCH", "DELETE"] as const).map((m) => (
                            <option key={m} value={m}>{m}</option>
                          ))}
                        </select>
                        <input
                          disabled={isReadOnly}
                          value={selectedNode.httpUrl || ""}
                          placeholder="https://api.example.com/..."
                          onChange={(e) => {
                            const httpUrl = e.target.value;
                            mutateDraft((prev) => ({
                              ...prev,
                              nodes: prev.nodes.map((n) => (n.id === selectedNode.id ? { ...n, httpUrl } : n)),
                            }));
                          }}
                          className="col-span-2 rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono text-[11px]"
                        />
                      </div>
                    </div>
                  )}

                  {selectedNode.kind === "browser_action" && (
                    <div className="space-y-2 rounded-xl border border-slate-200 p-2.5">
                      <div className="text-[11px] font-semibold text-slate-700">
                        {isEn ? "Built-in Browser Action" : "内置浏览器动作"}
                      </div>
                      <select
                        disabled={isReadOnly}
                        value={selectedNode.browserAction || "navigate"}
                        onChange={(e) => {
                          const browserAction = e.target.value as WorkflowNode["browserAction"];
                          mutateDraft((prev) => ({
                            ...prev,
                            nodes: prev.nodes.map((n) => (n.id === selectedNode.id ? { ...n, browserAction } : n)),
                          }));
                        }}
                        className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11.5px]"
                      >
                        <option value="navigate">{isEn ? "Navigate URL" : "打开网页 (navigate)"}</option>
                        <option value="extract_markdown">{isEn ? "Extract Markdown" : "提取正文 Markdown"}</option>
                        <option value="click">{isEn ? "Click Selector" : "点击元素 (click)"}</option>
                        <option value="screenshot">{isEn ? "Capture Screenshot" : "截取网页画面"}</option>
                        <option value="eval">{isEn ? "Evaluate Script" : "执行页面脚本 (eval)"}</option>
                      </select>
                      <input
                        disabled={isReadOnly}
                        value={selectedNode.toolHint || ""}
                        placeholder={isEn ? "Target URL / CSS selector" : "目标 URL 或 CSS 选择器"}
                        onChange={(e) => {
                          const toolHint = e.target.value;
                          mutateDraft((prev) => ({
                            ...prev,
                            nodes: prev.nodes.map((n) => (n.id === selectedNode.id ? { ...n, toolHint } : n)),
                          }));
                        }}
                        className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono text-[11px]"
                      />
                    </div>
                  )}

                  {selectedNode.kind === "mcp_tool" && (
                    <div className="space-y-1.5 rounded-xl border border-slate-200 p-2.5">
                      <div className="text-[11px] font-semibold text-slate-700">MCP Tool</div>
                      <input
                        disabled={isReadOnly}
                        value={selectedNode.mcpServer || ""}
                        placeholder={isEn ? "MCP Server name" : "MCP 服务名称"}
                        onChange={(e) => {
                          const mcpServer = e.target.value;
                          mutateDraft((prev) => ({
                            ...prev,
                            nodes: prev.nodes.map((n) => (n.id === selectedNode.id ? { ...n, mcpServer } : n)),
                          }));
                        }}
                        className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono text-[11px]"
                      />
                      <input
                        disabled={isReadOnly}
                        value={selectedNode.toolHint || ""}
                        placeholder={isEn ? "Tool name (e.g. browser_snapshot)" : "工具名（如 browser_snapshot）"}
                        onChange={(e) => {
                          const toolHint = e.target.value;
                          mutateDraft((prev) => ({
                            ...prev,
                            nodes: prev.nodes.map((n) => (n.id === selectedNode.id ? { ...n, toolHint } : n)),
                          }));
                        }}
                        className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono text-[11px]"
                      />
                    </div>
                  )}

                  {selectedNode.kind === "code_script" && (
                    <label className="block space-y-1">
                      <span className="text-[11px] text-slate-500">{isEn ? "Script Language" : "脚本语言"}</span>
                      <select
                        disabled={isReadOnly}
                        value={selectedNode.scriptLang || "js"}
                        onChange={(e) => {
                          const scriptLang = e.target.value as WorkflowNode["scriptLang"];
                          mutateDraft((prev) => ({
                            ...prev,
                            nodes: prev.nodes.map((n) => (n.id === selectedNode.id ? { ...n, scriptLang } : n)),
                          }));
                        }}
                        className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11.5px]"
                      >
                        <option value="js">JavaScript</option>
                        <option value="ts">TypeScript</option>
                        <option value="python">Python</option>
                        <option value="powershell">PowerShell</option>
                      </select>
                    </label>
                  )}

                  {selectedNode.kind === "delay_timer" && (
                    <label className="block space-y-1">
                      <span className="text-[11px] text-slate-500">{isEn ? "Delay (seconds)" : "延时等待（秒）"}</span>
                      <input
                        type="number"
                        min={0}
                        disabled={isReadOnly}
                        value={selectedNode.delaySec ?? 5}
                        onChange={(e) => {
                          const delaySec = Math.max(0, Number(e.target.value) || 0);
                          mutateDraft((prev) => ({
                            ...prev,
                            nodes: prev.nodes.map((n) => (n.id === selectedNode.id ? { ...n, delaySec } : n)),
                          }));
                        }}
                        className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono text-[11.5px]"
                      />
                    </label>
                  )}

                  {selectedNode.kind === "loop_iterator" && (
                    <label className="block space-y-1">
                      <span className="text-[11px] text-slate-500">{isEn ? "Loop Source Expression" : "循环迭代源表达式"}</span>
                      <input
                        disabled={isReadOnly}
                        value={selectedNode.loopExpr || ""}
                        placeholder="{{prev.items}}"
                        onChange={(e) => {
                          const loopExpr = e.target.value;
                          mutateDraft((prev) => ({
                            ...prev,
                            nodes: prev.nodes.map((n) => (n.id === selectedNode.id ? { ...n, loopExpr } : n)),
                          }));
                        }}
                        className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono text-[11.5px]"
                      />
                    </label>
                  )}

                  {selectedNode.kind === "sub_workflow" && (
                    <label className="block space-y-1">
                      <span className="text-[11px] text-slate-500">{isEn ? "Target Sub-Playbook" : "引用子剧本"}</span>
                      <select
                        disabled={isReadOnly}
                        value={selectedNode.subWorkflowId || ""}
                        onChange={(e) => {
                          const subWorkflowId = e.target.value || undefined;
                          mutateDraft((prev) => ({
                            ...prev,
                            nodes: prev.nodes.map((n) => (n.id === selectedNode.id ? { ...n, subWorkflowId } : n)),
                          }));
                        }}
                        className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11.5px]"
                      >
                        <option value="">{isEn ? "Select a playbook..." : "选择要引用的子剧本…"}</option>
                        {workflows
                          .filter((w) => w.id !== draft.id)
                          .map((w) => (
                            <option key={w.id} value={w.id}>
                              {isEn ? w.nameEn || w.name : w.name}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}

                  {selectedNode.kind === "sticky_note" && (
                    <div className="space-y-2">
                      <label className="block space-y-1">
                        <span className="text-[11px] text-slate-500">{isEn ? "Note Content" : "便签注释内容"}</span>
                        <textarea
                          rows={4}
                          disabled={isReadOnly}
                          value={selectedNode.notes || ""}
                          onChange={(e) => {
                            const notes = e.target.value;
                            mutateDraft((prev) => ({
                              ...prev,
                              nodes: prev.nodes.map((n) => (n.id === selectedNode.id ? { ...n, notes } : n)),
                            }));
                          }}
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11.5px]"
                        />
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="block space-y-1">
                          <span className="text-[10.5px] text-slate-500">{isEn ? "Width" : "宽度"}</span>
                          <input
                            type="number"
                            min={180}
                            max={1000}
                            disabled={isReadOnly}
                            value={selectedNode.width ?? 280}
                            onChange={(e) => {
                              const width = Math.max(180, Number(e.target.value) || 280);
                              mutateDraft((prev) => ({
                                ...prev,
                                nodes: prev.nodes.map((n) => (n.id === selectedNode.id ? { ...n, width } : n)),
                              }));
                            }}
                            className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono text-[11px]"
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className="text-[10.5px] text-slate-500">{isEn ? "Height" : "高度"}</span>
                          <input
                            type="number"
                            min={96}
                            max={800}
                            disabled={isReadOnly}
                            value={selectedNode.height ?? 160}
                            onChange={(e) => {
                              const height = Math.max(96, Number(e.target.value) || 160);
                              mutateDraft((prev) => ({
                                ...prev,
                                nodes: prev.nodes.map((n) => (n.id === selectedNode.id ? { ...n, height } : n)),
                              }));
                            }}
                            className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono text-[11px]"
                          />
                        </label>
                      </div>
                    </div>
                  )}

                  {/* Universal Resilience & Data Mapping */}
                  {selectedNode.kind !== "sticky_note" && (
                    <div className="space-y-2 rounded-xl border border-slate-200 p-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-slate-700">
                          {isEn ? "Resilience & Data Flow" : "韧性策略与数据映射"}
                        </span>
                        <label className="inline-flex items-center gap-1 text-[10.5px] text-slate-500">
                          <input
                            type="checkbox"
                            disabled={isReadOnly}
                            checked={Boolean(selectedNode.disabled)}
                            onChange={(e) => {
                              const disabled = e.target.checked || undefined;
                              mutateDraft((prev) => ({
                                ...prev,
                                nodes: prev.nodes.map((n) => (n.id === selectedNode.id ? { ...n, disabled } : n)),
                              }));
                            }}
                          />
                          {isEn ? "Disabled" : "禁用"}
                        </label>
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        <label className="block space-y-0.5">
                          <span className="text-[10px] text-slate-500">{isEn ? "Timeout(s)" : "超时(秒)"}</span>
                          <input
                            type="number"
                            min={0}
                            disabled={isReadOnly}
                            value={selectedNode.timeoutSec ?? ""}
                            placeholder="120"
                            onChange={(e) => {
                              const timeoutSec = e.target.value === "" ? undefined : Number(e.target.value);
                              mutateDraft((prev) => ({
                                ...prev,
                                nodes: prev.nodes.map((n) => (n.id === selectedNode.id ? { ...n, timeoutSec } : n)),
                              }));
                            }}
                            className="w-full rounded-lg border border-slate-200 bg-white px-1.5 py-1 font-mono text-[11px]"
                          />
                        </label>
                        <label className="block space-y-0.5">
                          <span className="text-[10px] text-slate-500">{isEn ? "Retries" : "重试次数"}</span>
                          <input
                            type="number"
                            min={0}
                            max={10}
                            disabled={isReadOnly}
                            value={selectedNode.retryCount ?? ""}
                            placeholder="0"
                            onChange={(e) => {
                              const retryCount = e.target.value === "" ? undefined : Number(e.target.value);
                              mutateDraft((prev) => ({
                                ...prev,
                                nodes: prev.nodes.map((n) => (n.id === selectedNode.id ? { ...n, retryCount } : n)),
                              }));
                            }}
                            className="w-full rounded-lg border border-slate-200 bg-white px-1.5 py-1 font-mono text-[11px]"
                          />
                        </label>
                        <label className="block space-y-0.5">
                          <span className="text-[10px] text-slate-500">{isEn ? "On Error" : "失败策略"}</span>
                          <select
                            disabled={isReadOnly}
                            value={selectedNode.onError || "stop"}
                            onChange={(e) => {
                              const onError = e.target.value as WorkflowNodeErrorPolicy;
                              mutateDraft((prev) => ({
                                ...prev,
                                nodes: prev.nodes.map((n) => (n.id === selectedNode.id ? { ...n, onError } : n)),
                              }));
                            }}
                            className="w-full rounded-lg border border-slate-200 bg-white px-1 py-1 text-[11px]"
                          >
                            <option value="stop">{isEn ? "Stop" : "终止"}</option>
                            <option value="continue">{isEn ? "Continue" : "跳过继续"}</option>
                            <option value="fallback">{isEn ? "Fallback" : "走兜底"}</option>
                          </select>
                        </label>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <label className="block space-y-0.5">
                          <span className="text-[10px] text-slate-500">{isEn ? "Input Mapping" : "输入映射"}</span>
                          <input
                            disabled={isReadOnly}
                            value={selectedNode.inputMapping || ""}
                            placeholder="{{prev.output}}"
                            onChange={(e) => {
                              const inputMapping = e.target.value;
                              mutateDraft((prev) => ({
                                ...prev,
                                nodes: prev.nodes.map((n) => (n.id === selectedNode.id ? { ...n, inputMapping } : n)),
                              }));
                            }}
                            className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono text-[11px]"
                          />
                        </label>
                        <label className="block space-y-0.5">
                          <span className="text-[10px] text-slate-500">{isEn ? "Output Key" : "输出变量名"}</span>
                          <input
                            disabled={isReadOnly}
                            value={selectedNode.outputKey || ""}
                            placeholder="step_result"
                            onChange={(e) => {
                              const outputKey = e.target.value;
                              mutateDraft((prev) => ({
                                ...prev,
                                nodes: prev.nodes.map((n) => (n.id === selectedNode.id ? { ...n, outputKey } : n)),
                              }));
                            }}
                            className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono text-[11px]"
                          />
                        </label>
                      </div>
                      <label className="block space-y-0.5">
                        <span className="text-[10px] text-slate-500">
                          {isEn ? "CLI Account / Browser Profile" : "绑定 CLI 账号槽位 / 浏览器 Profile"}
                        </span>
                        <input
                          disabled={isReadOnly}
                          value={selectedNode.accountId || ""}
                          placeholder="host-default / work-profile"
                          onChange={(e) => {
                            const accountId = e.target.value;
                            mutateDraft((prev) => ({
                              ...prev,
                              nodes: prev.nodes.map((n) => (n.id === selectedNode.id ? { ...n, accountId } : n)),
                            }));
                          }}
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono text-[11px]"
                        />
                      </label>
                    </div>
                  )}
                </div>
              ) : selectedEdge && draft ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">
                      {isEn ? "Edge Properties" : "连线属性"}
                    </span>
                    {!isReadOnly && (
                      <button
                        type="button"
                        onClick={() => {
                          mutateDraft((prev) => ({
                            ...prev,
                            edges: prev.edges.filter((e) => e.id !== selectedEdge.id),
                          }));
                          setSelectedEdgeId(null);
                        }}
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-rose-600 hover:bg-rose-50"
                      >
                        <Trash2 className="h-3 w-3" />
                        {isEn ? "Remove" : "删除"}
                      </button>
                    )}
                  </div>
                  <div className="rounded-lg bg-slate-50 px-2.5 py-2 text-[11px] text-slate-600">
                    {draft.nodes.find((n) => n.id === selectedEdge.source)?.title || selectedEdge.source}
                    {" → "}
                    {draft.nodes.find((n) => n.id === selectedEdge.target)?.title || selectedEdge.target}
                  </div>
                  <label className="block space-y-1">
                    <span className="text-[11px] text-slate-500">
                      {isEn ? "Branch Type" : "分支语义"}
                    </span>
                    <select
                      disabled={isReadOnly}
                      value={selectedEdge.branch || "default"}
                      onChange={(e) => {
                        const branch = e.target.value as WorkflowEdgeBranch;
                        mutateDraft((prev) => ({
                          ...prev,
                          edges: prev.edges.map((ed) =>
                            ed.id === selectedEdge.id ? { ...ed, branch } : ed,
                          ),
                        }));
                      }}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] text-slate-900 focus:border-slate-400 focus:outline-none disabled:bg-slate-50 disabled:text-slate-700"
                    >
                      <option value="default">{isEn ? "Default" : "默认流转"}</option>
                      <option value="true">{isEn ? "True / Pass (YES)" : "条件通过 (YES)"}</option>
                      <option value="false">{isEn ? "False / Reject (NO)" : "未通过 / 回退 (NO)"}</option>
                      <option value="fallback">{isEn ? "Fallback" : "兜底分支 (FALLBACK)"}</option>
                    </select>
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] text-slate-500">
                      {isEn ? "Label" : "连线标签"}
                    </span>
                    <input
                      disabled={isReadOnly}
                      value={selectedEdge.label || ""}
                      onChange={(e) => {
                        const label = e.target.value;
                        mutateDraft((prev) => ({
                          ...prev,
                          edges: prev.edges.map((ed) =>
                            ed.id === selectedEdge.id ? { ...ed, label } : ed,
                          ),
                        }));
                      }}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:outline-none disabled:bg-slate-50 disabled:text-slate-700"
                    />
                  </label>
                </div>
              ) : (
                <div className="py-12 text-center text-[11.5px] text-slate-400">
                  {isEn
                    ? "Select a node or edge on the canvas to inspect or edit."
                    : "点击画布中的节点或连线查看与编辑属性；悬停节点右侧圆点即可连线。"}
                </div>
              )
            ) : inspectorTab === "replay" ? (
              <div className="space-y-2">
                {!replayReport || replayReport.timeline.length === 0 ? (
                  <div className="py-10 text-center text-[11.5px] text-slate-400">
                    {isEn
                      ? "No TurnTrace records match this filter."
                      : "当前筛选条件下暂无真实回合回放记录。可切换为「全部会话回放」。"}
                  </div>
                ) : (
                  replayReport.timeline.map((step, idx) => {
                    const active = idx === replayCursor;
                    const mappedNode = draft?.nodes.find((n) => n.id === step.mappedNodeId);
                    return (
                      <button
                        key={step.traceId}
                        type="button"
                        onClick={() => {
                          setReplayPlaying(false);
                          setReplayCursor(idx);
                          if (step.mappedNodeId) setSelectedNodeId(step.mappedNodeId);
                        }}
                        className={`w-full rounded-xl border p-2.5 text-left transition ${
                          active
                            ? "border-blue-500 bg-blue-50/70 shadow-xs"
                            : "border-slate-200 bg-white hover:border-slate-300"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-mono text-[10.5px] text-slate-400">
                            #{step.stepIndex} · {formatTimeShort(step.timestamp, isEn)}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.2 text-[10px] font-semibold uppercase ${
                              step.status === "error"
                                ? "bg-rose-100 text-rose-700"
                                : step.status === "slow"
                                  ? "bg-amber-100 text-amber-700"
                                  : "bg-emerald-50 text-emerald-700"
                            }`}
                          >
                            {step.status}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center justify-between gap-1.5">
                          <span className="truncate font-semibold text-slate-900">
                            {step.personaName || step.roomName}
                          </span>
                          <span className="shrink-0 font-mono text-[10.5px] text-slate-600">
                            {formatUsd(step.costUsd)}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-[10.5px] text-slate-500">
                          → {mappedNode?.title || step.mappedNodeId || "—"}{" "}
                          <span className="text-slate-400">({step.matchReason})</span>
                        </div>
                        <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400">
                          <span className="truncate font-mono">{step.model}</span>
                          <span>
                            {formatDuration(step.durationMs)} · {step.toolCalls} tool
                          </span>
                        </div>
                        {step.bottleneckHint && (
                          <div className="mt-1 truncate text-[10px] text-amber-700">
                            {step.bottleneckHint}
                          </div>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            ) : draft ? (
              <div className="space-y-3">
                <label className="block space-y-1">
                  <span className="text-[11px] text-slate-500">{isEn ? "Name" : "剧本名称"}</span>
                  <input
                    disabled={isReadOnly}
                    value={draft.name}
                    onChange={(e) => mutateDraft((p) => ({ ...p, name: e.target.value }))}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:outline-none disabled:bg-slate-50 disabled:text-slate-700"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-slate-500">
                    {isEn ? "Description" : "说明"}
                  </span>
                  <textarea
                    rows={2}
                    disabled={isReadOnly}
                    value={draft.description}
                    onChange={(e) => mutateDraft((p) => ({ ...p, description: e.target.value }))}
                    className="w-full resize-none rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:outline-none disabled:bg-slate-50 disabled:text-slate-700"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-slate-500">{isEn ? "SOP Goal" : "目标"}</span>
                  <input
                    disabled={isReadOnly}
                    value={draft.sopGoal}
                    onChange={(e) => mutateDraft((p) => ({ ...p, sopGoal: e.target.value }))}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:outline-none disabled:bg-slate-50 disabled:text-slate-700"
                  />
                </label>

                {validation && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 space-y-2">
                    <div className="flex items-center justify-between text-[11px] font-semibold text-slate-800">
                      <span>{isEn ? "Static Validation" : "拓扑校验与预估"}</span>
                      <span className="font-mono text-slate-600">
                        ~{formatUsd(validation.estimatedCostUsd)}
                      </span>
                    </div>
                    <div className="text-[10.5px] text-slate-500">
                      {validation.nodeCount} {isEn ? "nodes" : "节点"} · {validation.edgeCount}{" "}
                      {isEn ? "edges" : "连线"} ·{" "}
                      {validation.hasCycle
                        ? isEn
                          ? "Cycle detected!"
                          : "存在环路"
                        : isEn
                          ? "Acyclic DAG"
                          : "无环 DAG"}
                    </div>
                    {validation.issues.length === 0 ? (
                      <div className="flex items-center gap-1.5 text-[11px] text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {isEn ? "All structural checks passed" : "全部结构校验通过"}
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {validation.issues.map((issue, idx) => (
                          <button
                            key={`${issue.code}-${idx}`}
                            type="button"
                            onClick={() => {
                              if (issue.nodeId) {
                                setSelectedNodeId(issue.nodeId);
                                setInspectorTab("props");
                              }
                            }}
                            className={`w-full rounded-lg px-2 py-1.5 text-left text-[11px] ${
                              issue.level === "error"
                                ? "bg-rose-50 text-rose-700"
                                : "bg-amber-50 text-amber-800"
                            }`}
                          >
                            {isEn ? issue.messageEn : issue.message}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : null}
          </div>
            </aside>
          </>
        )}
      </div>

      {/* Template / Room Import Modal */}
      {pickerMode && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]"
          onClick={() => setPickerMode(null)}
        >
          <div
            className="flex max-h-[80vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <div className="text-[14px] font-semibold text-slate-900">
                {pickerMode === "template"
                  ? isEn
                    ? "Import Playbook from Template"
                    : "从模板导入可视化剧本"
                  : isEn
                    ? "Extract Playbook from Room"
                    : "从现有会话提取剧本"}
              </div>
              <button
                type="button"
                onClick={() => setPickerMode(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-3 space-y-2">
              {pickerMode === "template" ? (
                loadingTemplates ? (
                  <div className="flex items-center justify-center py-8 text-slate-400">
                    <Loader2 className="h-5 w-5 animate-spin" />
                  </div>
                ) : (
                  templates.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => void handleImportTemplate(tpl.id)}
                      className="flex w-full items-center justify-between rounded-xl border border-slate-200 px-3 py-2.5 text-left transition hover:border-slate-900 hover:bg-slate-50"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 font-semibold text-[12.5px] text-slate-900">
                          <span>{tpl.icon || "📋"}</span>
                          <span className="truncate">{isEn ? tpl.nameEn || tpl.name : tpl.name}</span>
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-slate-500">
                          {tpl.personas.length} {isEn ? "personas" : "位搭档"} ·{" "}
                          {isEn ? tpl.descriptionEn || tpl.description : tpl.description}
                        </div>
                      </div>
                      <Plus className="h-4 w-4 shrink-0 text-slate-400" />
                    </button>
                  ))
                )
              ) : rooms.length === 0 ? (
                <div className="py-8 text-center text-[12px] text-slate-400">
                  {isEn ? "No rooms available" : "暂无可提取的会话"}
                </div>
              ) : (
                rooms.map((rm) => (
                  <button
                    key={rm.id}
                    type="button"
                    onClick={() => void handleImportRoom(rm.id)}
                    className="flex w-full items-center justify-between rounded-xl border border-slate-200 px-3 py-2.5 text-left transition hover:border-slate-900 hover:bg-slate-50"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-semibold text-[12.5px] text-slate-900">
                        <span>{rm.icon || "💬"}</span>
                        <span className="truncate">{rm.name}</span>
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-slate-500">
                        {rm.personas?.length || 0} {isEn ? "personas" : "位搭档"} ·{" "}
                        {rm.runState?.steps?.length || 0} {isEn ? "steps" : "步骤"}
                      </div>
                    </div>
                    <Plus className="h-4 w-4 shrink-0 text-slate-400" />
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
