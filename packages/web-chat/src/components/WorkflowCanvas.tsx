import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Clock,
  Code2,
  Flag,
  GitBranch,
  GitFork,
  GitMerge,
  Globe,
  Layers,
  Maximize2,
  Plug,
  Repeat,
  Send,
  ShieldCheck,
  StickyNote,
  Wrench,
  Zap,
} from "lucide-react";
import type {
  WorkflowEdge,
  WorkflowEdgeBranch,
  WorkflowEdgeFlowStats,
  WorkflowNode,
  WorkflowNodeKind,
  WorkflowNodeReplayStats,
  WorkflowReplayStep,
  WorkflowValidationIssue,
} from "../api";
import {
  WF_NODE_HEIGHT,
  WF_NODE_WIDTH,
  getNodeDimensions,
  normalizeRect,
  selectNodesInMarquee,
} from "../utils/workflow-canvas-ops";

export const NODE_WIDTH = WF_NODE_WIDTH;
export const NODE_HEIGHT = WF_NODE_HEIGHT;

export interface WorkflowCanvasProps {
  isEn: boolean;
  readOnly?: boolean;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  selectedNodeId: string | null;
  selectedNodeIds?: string[];
  selectedEdgeId: string | null;
  zoom: number;
  connectFromId: string | null;
  issues?: WorkflowValidationIssue[];
  nodeStats?: WorkflowNodeReplayStats[];
  edgeFlow?: WorkflowEdgeFlowStats[];
  activeReplayStep?: WorkflowReplayStep | null;
  dryRunActiveNodeId?: string | null;
  dryRunVisitedNodeIds?: Set<string>;
  focusNodeRequest?: { nodeId: string; seq: number } | null;
  fitViewSeq?: number;
  onSelectNode: (nodeId: string | null) => void;
  onSelectNodes?: (nodeIds: string[]) => void;
  onSelectEdge: (edgeId: string | null) => void;
  onMoveNode: (nodeId: string, x: number, y: number) => void;
  onMoveNodes?: (updates: Array<{ id: string; x: number; y: number }>) => void;
  onZoomChange?: (zoom: number) => void;
  onStartConnect: (sourceNodeId: string | null) => void;
  onCompleteConnect: (sourceId: string, targetId: string) => void;
  onContextAction?: (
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
  ) => void;
}

export function nodeKindMeta(kind: WorkflowNodeKind, isEn: boolean): {
  label: string;
  badgeBg: string;
  badgeText: string;
  borderAccent: string;
  icon: React.ComponentType<{ className?: string }>;
} {
  switch (kind) {
    case "trigger":
      return {
        label: isEn ? "Trigger" : "触发入口",
        badgeBg: "bg-sky-500/15",
        badgeText: "text-sky-600",
        borderAccent: "#0284c7",
        icon: Zap,
      };
    case "persona_step":
      return {
        label: isEn ? "Persona" : "搭档步骤",
        badgeBg: "bg-indigo-500/15",
        badgeText: "text-indigo-600",
        borderAccent: "#4f46e5",
        icon: Bot,
      };
    case "decision":
      return {
        label: isEn ? "Decision" : "条件分支",
        badgeBg: "bg-amber-500/15",
        badgeText: "text-amber-600",
        borderAccent: "#d97706",
        icon: GitBranch,
      };
    case "approval":
      return {
        label: isEn ? "Approval" : "审批门禁",
        badgeBg: "bg-rose-500/15",
        badgeText: "text-rose-600",
        borderAccent: "#e11d48",
        icon: ShieldCheck,
      };
    case "tool_action":
      return {
        label: isEn ? "Tool" : "工具动作",
        badgeBg: "bg-cyan-500/15",
        badgeText: "text-cyan-600",
        borderAccent: "#0891b2",
        icon: Wrench,
      };
    case "parallel_fork":
      return {
        label: isEn ? "Parallel" : "并行分叉",
        badgeBg: "bg-violet-500/15",
        badgeText: "text-violet-600",
        borderAccent: "#7c3aed",
        icon: GitFork,
      };
    case "merge_join":
      return {
        label: isEn ? "Merge" : "汇聚等待",
        badgeBg: "bg-purple-500/15",
        badgeText: "text-purple-600",
        borderAccent: "#9333ea",
        icon: GitMerge,
      };
    case "loop_iterator":
      return {
        label: isEn ? "Loop" : "循环批处理",
        badgeBg: "bg-orange-500/15",
        badgeText: "text-orange-600",
        borderAccent: "#ea580c",
        icon: Repeat,
      };
    case "delay_timer":
      return {
        label: isEn ? "Delay" : "延时等待",
        badgeBg: "bg-slate-500/15",
        badgeText: "text-slate-600",
        borderAccent: "#64748b",
        icon: Clock,
      };
    case "browser_action":
      return {
        label: isEn ? "Browser" : "浏览器动作",
        badgeBg: "bg-blue-500/15",
        badgeText: "text-blue-600",
        borderAccent: "#2563eb",
        icon: Globe,
      };
    case "mcp_tool":
      return {
        label: isEn ? "MCP" : "MCP 工具",
        badgeBg: "bg-teal-500/15",
        badgeText: "text-teal-600",
        borderAccent: "#0d9488",
        icon: Plug,
      };
    case "http_request":
      return {
        label: isEn ? "HTTP" : "HTTP 请求",
        badgeBg: "bg-fuchsia-500/15",
        badgeText: "text-fuchsia-600",
        borderAccent: "#c026d3",
        icon: Send,
      };
    case "code_script":
      return {
        label: isEn ? "Script" : "脚本转换",
        badgeBg: "bg-lime-500/15",
        badgeText: "text-lime-700",
        borderAccent: "#65a30d",
        icon: Code2,
      };
    case "sub_workflow":
      return {
        label: isEn ? "Subflow" : "子剧本",
        badgeBg: "bg-pink-500/15",
        badgeText: "text-pink-600",
        borderAccent: "#db2777",
        icon: Layers,
      };
    case "sticky_note":
      return {
        label: isEn ? "Note" : "分区便签",
        badgeBg: "bg-yellow-500/20",
        badgeText: "text-amber-700",
        borderAccent: "#eab308",
        icon: StickyNote,
      };
    case "output":
    default:
      return {
        label: isEn ? "Output" : "交付汇总",
        badgeBg: "bg-emerald-500/15",
        badgeText: "text-emerald-600",
        borderAccent: "#059669",
        icon: Flag,
      };
  }
}

function branchStroke(branch?: WorkflowEdgeBranch): string {
  switch (branch) {
    case "true":
      return "#059669";
    case "false":
      return "#e11d48";
    case "fallback":
      return "#d97706";
    default:
      return "#64748b";
  }
}

function branchBadgeLabel(branch?: WorkflowEdgeBranch, customLabel?: string): string {
  if (customLabel && customLabel.trim()) return customLabel.trim();
  if (branch === "true") return "YES";
  if (branch === "false") return "NO";
  if (branch === "fallback") return "FALLBACK";
  return "";
}

function formatUsdShort(usd: number): string {
  if (!usd || usd <= 0) return "$0";
  if (usd < 0.001) return `<$0.001`;
  if (usd < 0.1) return `$${usd.toFixed(4)}`;
  return `$${usd.toFixed(2)}`;
}

function formatDurationShort(ms: number): string {
  if (!ms || ms <= 0) return "0s";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function bezierPath(x1: number, y1: number, x2: number, y2: number): { d: string; mx: number; my: number } {
  const dx = x2 - x1;
  const curve = Math.max(56, Math.min(180, Math.abs(dx) * 0.52));
  const c1x = dx >= 0 ? x1 + curve : x1 + 88;
  const c2x = dx >= 0 ? x2 - curve : x2 - 88;
  const d = `M ${x1} ${y1} C ${c1x} ${y1}, ${c2x} ${y2}, ${x2} ${y2}`;
  const mx = 0.125 * x1 + 0.375 * c1x + 0.375 * c2x + 0.125 * x2;
  const my = 0.125 * y1 + 0.375 * y1 + 0.375 * y2 + 0.125 * y2;
  return { d, mx, my };
}

export const WorkflowCanvas: React.FC<WorkflowCanvasProps> = ({
  isEn,
  readOnly,
  nodes,
  edges,
  selectedNodeId,
  selectedNodeIds,
  selectedEdgeId,
  zoom,
  connectFromId,
  issues,
  nodeStats,
  edgeFlow,
  activeReplayStep,
  dryRunActiveNodeId,
  dryRunVisitedNodeIds,
  focusNodeRequest,
  fitViewSeq,
  onSelectNode,
  onSelectNodes,
  onSelectEdge,
  onMoveNode,
  onMoveNodes,
  onZoomChange,
  onStartConnect,
  onCompleteConnect,
  onContextAction,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const panRef = useRef(pan);
  panRef.current = pan;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  const [spacePressed, setSpacePressed] = useState(false);
  const [panning, setPanning] = useState<{
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
  } | null>(null);

  // Multi-node drag state
  const [dragging, setDragging] = useState<{
    anchorId: string;
    startClientX: number;
    startClientY: number;
    origins: Array<{ id: string; x: number; y: number }>;
  } | null>(null);
  const [dragPreviews, setDragPreviews] = useState<Map<string, { x: number; y: number }> | null>(null);
  const dragPreviewsRef = useRef<Map<string, { x: number; y: number }> | null>(null);
  dragPreviewsRef.current = dragPreviews;

  // Marquee box-select state (world coordinates)
  const [marquee, setMarquee] = useState<{
    startWorld: { x: number; y: number };
    curWorld: { x: number; y: number };
    additive: boolean;
    baseIds: string[];
  } | null>(null);
  const marqueeJustEndedRef = useRef(false);

  // Context menu
  const [ctxMenu, setCtxMenu] = useState<{
    clientX: number;
    clientY: number;
    nodeId?: string;
  } | null>(null);

  const [cursorWorld, setCursorWorld] = useState<{ x: number; y: number } | null>(null);
  const [showMinimap, setShowMinimap] = useState(true);

  const selectedSet = useMemo(() => {
    const s = new Set<string>(selectedNodeIds || []);
    if (selectedNodeId) s.add(selectedNodeId);
    return s;
  }, [selectedNodeId, selectedNodeIds]);

  const setSelection = useCallback(
    (ids: string[]) => {
      const unique = Array.from(new Set(ids));
      if (onSelectNodes) {
        onSelectNodes(unique);
      } else {
        onSelectNode(unique[0] || null);
      }
    },
    [onSelectNode, onSelectNodes],
  );

  // Spacebar hand pan
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== "Space") return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      setSpacePressed(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpacePressed(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, []);

  // Close context menu on outside click
  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [ctxMenu]);

  // Cursor-centered wheel zoom (non-passive so browser never scrolls/zooms parent)
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !onZoomChange) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const cursorX = e.clientX - rect.left + el.scrollLeft;
      const cursorY = e.clientY - rect.top + el.scrollTop;
      const oldZoom = zoomRef.current;
      const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
      const nextZoom = Math.max(0.25, Math.min(2.0, Math.round(oldZoom * factor * 100) / 100));
      if (nextZoom === oldZoom) return;

      const curPan = panRef.current;
      const worldX = (cursorX - curPan.x) / oldZoom;
      const worldY = (cursorY - curPan.y) / oldZoom;
      const nextPanX = Math.round(cursorX - worldX * nextZoom);
      const nextPanY = Math.round(cursorY - worldY * nextZoom);

      setPan({ x: nextPanX, y: nextPanY });
      onZoomChange(nextZoom);
    };
    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => el.removeEventListener("wheel", handleWheel);
  }, [onZoomChange]);

  // Multi-node drag effect
  useEffect(() => {
    if (!dragging || readOnly) return;
    const handleWindowMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - dragging.startClientX) / zoomRef.current;
      const dy = (ev.clientY - dragging.startClientY) / zoomRef.current;
      const next = new Map<string, { x: number; y: number }>();
      for (const orig of dragging.origins) {
        next.set(orig.id, {
          x: Math.max(12, Math.round((orig.x + dx) / 8) * 8),
          y: Math.max(12, Math.round((orig.y + dy) / 8) * 8),
        });
      }
      dragPreviewsRef.current = next;
      setDragPreviews(next);
    };
    const commitAndEnd = () => {
      const previews = dragPreviewsRef.current;
      if (previews && previews.size > 0) {
        const changed: Array<{ id: string; x: number; y: number }> = [];
        for (const orig of dragging.origins) {
          const p = previews.get(orig.id);
          if (p && (p.x !== orig.x || p.y !== orig.y)) {
            changed.push({ id: orig.id, x: p.x, y: p.y });
          }
        }
        if (changed.length > 0) {
          if (onMoveNodes && changed.length > 1) {
            onMoveNodes(changed);
          } else {
            for (const item of changed) {
              onMoveNode(item.id, item.x, item.y);
            }
          }
        }
      }
      dragPreviewsRef.current = null;
      setDragPreviews(null);
      setDragging(null);
    };
    window.addEventListener("pointermove", handleWindowMove);
    window.addEventListener("pointerup", commitAndEnd);
    window.addEventListener("pointercancel", commitAndEnd);
    window.addEventListener("blur", commitAndEnd);
    return () => {
      window.removeEventListener("pointermove", handleWindowMove);
      window.removeEventListener("pointerup", commitAndEnd);
      window.removeEventListener("pointercancel", commitAndEnd);
      window.removeEventListener("blur", commitAndEnd);
    };
  }, [dragging, onMoveNode, onMoveNodes, readOnly]);

  // Panning effect
  useEffect(() => {
    if (!panning) return;
    const handleWindowMove = (ev: PointerEvent) => {
      const dx = ev.clientX - panning.startClientX;
      const dy = ev.clientY - panning.startClientY;
      setPan({
        x: Math.round(panning.originX + dx),
        y: Math.round(panning.originY + dy),
      });
    };
    const handleWindowUp = () => setPanning(null);
    window.addEventListener("pointermove", handleWindowMove);
    window.addEventListener("pointerup", handleWindowUp);
    window.addEventListener("pointercancel", handleWindowUp);
    window.addEventListener("blur", handleWindowUp);
    return () => {
      window.removeEventListener("pointermove", handleWindowMove);
      window.removeEventListener("pointerup", handleWindowUp);
      window.removeEventListener("pointercancel", handleWindowUp);
      window.removeEventListener("blur", handleWindowUp);
    };
  }, [panning]);

  const toWorldPoint = useCallback((clientX: number, clientY: number) => {
    const el = scrollRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    return {
      x: (clientX - rect.left + el.scrollLeft - panRef.current.x) / zoomRef.current,
      y: (clientY - rect.top + el.scrollTop - panRef.current.y) / zoomRef.current,
    };
  }, []);

  // Marquee box-select window listeners
  useEffect(() => {
    if (!marquee) return;
    const handleMove = (ev: PointerEvent) => {
      const curWorld = toWorldPoint(ev.clientX, ev.clientY);
      setMarquee((prev) => (prev ? { ...prev, curWorld } : null));
    };
    const handleUp = (ev: PointerEvent) => {
      const curWorld = toWorldPoint(ev.clientX, ev.clientY);
      const rect = normalizeRect(marquee.startWorld, curWorld);
      const dx = Math.abs(rect.x2 - rect.x1);
      const dy = Math.abs(rect.y2 - rect.y1);
      if (dx > 6 || dy > 6) {
        const hit = selectNodesInMarquee(nodes, rect);
        const merged = marquee.additive ? Array.from(new Set([...marquee.baseIds, ...hit])) : hit;
        setSelection(merged);
        onSelectEdge(null);
        marqueeJustEndedRef.current = true;
        window.setTimeout(() => {
          marqueeJustEndedRef.current = false;
        }, 40);
      }
      setMarquee(null);
    };
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleUp);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleUp);
    };
  }, [marquee, nodes, onSelectEdge, setSelection, toWorldPoint]);

  const effectiveNodes = useMemo(() => {
    if (!dragPreviews || dragPreviews.size === 0) return nodes;
    return nodes.map((n) => {
      const p = dragPreviews.get(n.id);
      return p ? { ...n, x: p.x, y: p.y } : n;
    });
  }, [dragPreviews, nodes]);

  const nodeMap = useMemo(() => new Map(effectiveNodes.map((n) => [n.id, n])), [effectiveNodes]);
  const statMap = useMemo(() => new Map((nodeStats || []).map((s) => [s.nodeId, s])), [nodeStats]);
  const flowMap = useMemo(() => new Map((edgeFlow || []).map((f) => [f.edgeId, f.count])), [edgeFlow]);

  const issueLevelByNode = useMemo(() => {
    const map = new Map<string, "error" | "warning">();
    for (const issue of issues || []) {
      if (!issue.nodeId) continue;
      if (issue.level === "error") {
        map.set(issue.nodeId, "error");
      } else if (!map.has(issue.nodeId)) {
        map.set(issue.nodeId, "warning");
      }
    }
    return map;
  }, [issues]);

  const canvasSize = useMemo(() => {
    let maxX = 1120;
    let maxY = 620;
    for (const n of effectiveNodes) {
      const dim = getNodeDimensions(n);
      maxX = Math.max(maxX, n.x + dim.width + 220);
      maxY = Math.max(maxY, n.y + dim.height + 220);
    }
    return { width: maxX, height: maxY };
  }, [effectiveNodes]);

  const fitView = useCallback(() => {
    const el = scrollRef.current;
    if (!el || nodes.length === 0) {
      setPan({ x: 0, y: 0 });
      onZoomChange?.(0.95);
      return;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of nodes) {
      const dim = getNodeDimensions(n);
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + dim.width);
      maxY = Math.max(maxY, n.y + dim.height);
    }
    const contentW = Math.max(240, maxX - minX + 96);
    const contentH = Math.max(180, maxY - minY + 96);
    const viewW = el.clientWidth || 800;
    const viewH = el.clientHeight || 500;
    const targetZoom = Math.max(0.35, Math.min(1.25, Math.floor(Math.min(viewW / contentW, viewH / contentH) * 100) / 100));
    const panX = Math.round((viewW - (maxX - minX) * targetZoom) / 2 - minX * targetZoom);
    const panY = Math.round((viewH - (maxY - minY) * targetZoom) / 2 - minY * targetZoom);
    el.scrollLeft = 0;
    el.scrollTop = 0;
    setPan({ x: panX, y: panY });
    onZoomChange?.(targetZoom);
  }, [nodes, onZoomChange]);

  useEffect(() => {
    if (fitViewSeq && fitViewSeq > 0) {
      fitView();
    }
  }, [fitViewSeq, fitView]);

  // Focus specific node (from search or diagnostics click)
  useEffect(() => {
    if (!focusNodeRequest || !scrollRef.current) return;
    const target = nodes.find((n) => n.id === focusNodeRequest.nodeId);
    if (!target) return;
    const el = scrollRef.current;
    const dim = getNodeDimensions(target);
    const viewW = el.clientWidth || 800;
    const viewH = el.clientHeight || 500;
    el.scrollLeft = 0;
    el.scrollTop = 0;
    setPan({
      x: Math.round(viewW / 2 - (target.x + dim.width / 2) * zoomRef.current),
      y: Math.round(viewH / 2 - (target.y + dim.height / 2) * zoomRef.current),
    });
  }, [focusNodeRequest, nodes]);

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (connectFromId && scrollRef.current) {
        setCursorWorld(toWorldPoint(e.clientX, e.clientY));
      }
    },
    [connectFromId, toWorldPoint],
  );

  const connectSourceNode = connectFromId ? nodeMap.get(connectFromId) || null : null;
  const marqueeBox = marquee ? normalizeRect(marquee.startWorld, marquee.curWorld) : null;

  // Render sticky notes behind executable nodes
  const sortedNodes = useMemo(() => {
    return [...effectiveNodes].sort((a, b) => {
      if (a.kind === "sticky_note" && b.kind !== "sticky_note") return -1;
      if (a.kind !== "sticky_note" && b.kind === "sticky_note") return 1;
      return 0;
    });
  }, [effectiveNodes]);

  // Minimap metrics
  const minimapW = 168;
  const minimapH = 104;
  const miniScale = Math.min(minimapW / Math.max(1, canvasSize.width), minimapH / Math.max(1, canvasSize.height));

  return (
    <div
      ref={scrollRef}
      onMouseDown={(e) => {
        if (e.button === 1) e.preventDefault();
      }}
      onAuxClick={(e) => {
        if (e.button === 1) e.preventDefault();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        setCtxMenu({ clientX: e.clientX, clientY: e.clientY });
      }}
      onPointerDown={(e) => {
        if (e.button === 1 || (e.button === 0 && spacePressed)) {
          e.preventDefault();
          e.stopPropagation();
          setDragging(null);
          setPanning({
            startClientX: e.clientX,
            startClientY: e.clientY,
            originX: pan.x,
            originY: pan.y,
          });
          return;
        }
        if (e.button === 0 && !connectFromId) {
          const startWorld = toWorldPoint(e.clientX, e.clientY);
          setMarquee({
            startWorld,
            curWorld: startWorld,
            additive: e.shiftKey,
            baseIds: Array.from(selectedSet),
          });
        }
      }}
      onPointerMove={handlePointerMove}
      onClick={() => {
        if (marqueeJustEndedRef.current) return;
        setSelection([]);
        onSelectEdge(null);
        if (connectFromId) {
          onStartConnect(null);
          setCursorWorld(null);
        }
      }}
      className={`tedcub-wf-canvas relative h-full w-full overflow-hidden select-none ${
        panning ? "cursor-grabbing" : spacePressed ? "cursor-grab" : "cursor-default"
      }`}
      style={{
        backgroundPosition: `${pan.x}px ${pan.y}px`,
        backgroundSize: `${Math.max(12, Math.round(20 * zoom))}px ${Math.max(12, Math.round(20 * zoom))}px`,
      }}
    >
      {/* Floating Top-Right Reset/Fit Controls */}
      <div
        className="pointer-events-auto absolute top-2.5 right-2.5 z-20 flex items-center gap-1.5"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        {selectedSet.size > 0 && (
          <span
            className="rounded-full border px-2.5 py-1 text-[10.5px] font-semibold shadow-xs backdrop-blur-xs"
            style={{
              backgroundColor: "var(--tc-surface-elevated)",
              borderColor: "var(--tc-border)",
              color: "var(--tc-accent)",
            }}
          >
            {isEn ? `${selectedSet.size} selected` : `已选 ${selectedSet.size} 项`}
          </span>
        )}
        <button
          type="button"
          onClick={fitView}
          className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10.5px] font-medium shadow-xs backdrop-blur-xs transition"
          style={{
            backgroundColor: "var(--tc-surface-elevated)",
            borderColor: "var(--tc-border)",
            color: "var(--tc-ink)",
          }}
          title={isEn ? "Fit all nodes in view" : "一键适配全图视角"}
        >
          <Maximize2 className="h-3 w-3" />
          <span>{isEn ? "Fit" : "适配全图"}</span>
        </button>
        {(pan.x !== 0 || pan.y !== 0) && (
          <button
            type="button"
            onClick={() => setPan({ x: 0, y: 0 })}
            className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10.5px] font-medium shadow-xs backdrop-blur-xs transition"
            style={{
              backgroundColor: "var(--tc-surface-elevated)",
              borderColor: "var(--tc-border)",
              color: "var(--tc-ink-muted)",
            }}
            title={isEn ? "Reset pan offset" : "重置画布偏移"}
          >
            <span>{isEn ? "Origin" : "归零"}</span>
            <span className="font-mono text-[10px]">
              {pan.x >= 0 ? `+${pan.x}` : pan.x},{pan.y >= 0 ? `+${pan.y}` : pan.y}
            </span>
          </button>
        )}
      </div>

      {/* Main World Transform Layer */}
      <div
        className="relative origin-top-left"
        style={{
          width: canvasSize.width * zoom,
          height: canvasSize.height * zoom,
          transform: `translate3d(${pan.x}px, ${pan.y}px, 0)`,
        }}
      >
        <div
          className="relative origin-top-left"
          style={{
            width: canvasSize.width,
            height: canvasSize.height,
            transform: `scale(${zoom})`,
          }}
        >
          {/* SVG Edges Layer */}
          <svg
            width={canvasSize.width}
            height={canvasSize.height}
            className="pointer-events-none absolute inset-0 overflow-visible"
          >
            <defs>
              {(["default", "true", "false", "fallback", "active"] as const).map((key) => {
                const color =
                  key === "active"
                    ? "#2563eb"
                    : key === "default"
                      ? "#64748b"
                      : branchStroke(key);
                return (
                  <marker
                    key={key}
                    id={`wf-arrow-${key}`}
                    viewBox="0 0 10 10"
                    refX="9"
                    refY="5"
                    markerWidth="6.5"
                    markerHeight="6.5"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1 L 10 5 L 0 9 z" fill={color} />
                  </marker>
                );
              })}
            </defs>

            {edges.map((edge) => {
              const src = nodeMap.get(edge.source);
              const dst = nodeMap.get(edge.target);
              if (!src || !dst) return null;
              const srcDim = getNodeDimensions(src);
              const dstDim = getNodeDimensions(dst);
              const x1 = src.x + srcDim.width;
              const y1 = src.y + srcDim.height / 2;
              const x2 = dst.x;
              const y2 = dst.y + dstDim.height / 2;
              const { d, mx, my } = bezierPath(x1, y1, x2, y2);
              const selected = selectedEdgeId === edge.id;
              const flowCount = flowMap.get(edge.id) || 0;
              const isReplayActive =
                activeReplayStep &&
                activeReplayStep.prevNodeId === edge.source &&
                activeReplayStep.mappedNodeId === edge.target;
              const isDryVisited =
                Boolean(dryRunVisitedNodeIds?.has(edge.source) && dryRunVisitedNodeIds?.has(edge.target));
              const stroke = isReplayActive || isDryVisited
                ? "#2563eb"
                : selected
                  ? "#0f172a"
                  : branchStroke(edge.branch);
              const markerKey = isReplayActive || isDryVisited
                ? "active"
                : edge.branch && edge.branch !== "default"
                  ? edge.branch
                  : "default";
              const label = branchBadgeLabel(edge.branch, edge.label);
              const pillText = flowCount > 0 ? (label ? `${label} · ${flowCount}x` : `${flowCount}x`) : label;

              return (
                <g key={edge.id}>
                  <path
                    d={d}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={16}
                    className="pointer-events-auto cursor-pointer"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelection([]);
                      onSelectEdge(edge.id);
                    }}
                  />
                  <path
                    d={d}
                    fill="none"
                    stroke={selected ? undefined : stroke}
                    strokeWidth={isReplayActive ? 3.5 : selected ? 3 : isDryVisited || flowCount > 0 ? 2.5 : 1.75}
                    strokeDasharray={isReplayActive || isDryVisited ? "7 5" : undefined}
                    markerEnd={`url(#wf-arrow-${markerKey})`}
                    opacity={isReplayActive || isDryVisited || selected || flowCount > 0 ? 1 : 0.72}
                    className={!isReplayActive && selected ? "tedcub-wf-edge--selected" : undefined}
                    style={
                      isReplayActive || isDryVisited
                        ? { animation: "wfDash 0.8s linear infinite" }
                        : undefined
                    }
                  />
                  {pillText && (
                    <g
                      className="pointer-events-auto cursor-pointer"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelection([]);
                        onSelectEdge(edge.id);
                      }}
                    >
                      <rect
                        x={mx - Math.max(22, pillText.length * 4 + 8)}
                        y={my - 10}
                        width={Math.max(44, pillText.length * 8 + 16)}
                        height={20}
                        rx={10}
                        className={
                          isReplayActive
                            ? "tedcub-wf-pill-bg tedcub-wf-pill-bg--active"
                            : selected
                              ? "tedcub-wf-pill-bg tedcub-wf-pill-bg--selected"
                              : "tedcub-wf-pill-bg"
                        }
                        strokeWidth={1}
                      />
                      <text
                        x={mx}
                        y={my + 3.5}
                        textAnchor="middle"
                        fontSize={10}
                        fontWeight={600}
                        className={
                          isReplayActive || selected
                            ? "tedcub-wf-pill-text tedcub-wf-pill-text--active"
                            : "tedcub-wf-pill-text"
                        }
                      >
                        {pillText}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}

            {/* Live draft connection line */}
            {connectSourceNode && cursorWorld && (
              <path
                d={
                  bezierPath(
                    connectSourceNode.x + getNodeDimensions(connectSourceNode).width,
                    connectSourceNode.y + getNodeDimensions(connectSourceNode).height / 2,
                    cursorWorld.x,
                    cursorWorld.y,
                  ).d
                }
                fill="none"
                stroke="#2563eb"
                strokeWidth={2}
                strokeDasharray="6 4"
                markerEnd="url(#wf-arrow-active)"
              />
            )}
          </svg>

          {/* Nodes Layer */}
          {sortedNodes.map((node) => {
            const meta = nodeKindMeta(node.kind, isEn);
            const Icon = meta.icon;
            const dim = getNodeDimensions(node);
            const selected = selectedSet.has(node.id);
            const issueLevel = issueLevelByNode.get(node.id);
            const stat = statMap.get(node.id);
            const isReplayHit = activeReplayStep?.mappedNodeId === node.id;
            const isDryActive = dryRunActiveNodeId === node.id;
            const isDryVisited = Boolean(dryRunVisitedNodeIds?.has(node.id));
            const isConnectSource = connectFromId === node.id;
            const accent = node.accentColor || meta.borderAccent;

            if (node.kind === "sticky_note") {
              return (
                <div
                  key={node.id}
                  style={{
                    left: node.x,
                    top: node.y,
                    width: dim.width,
                    height: dim.height,
                    borderColor: selected ? "var(--tc-accent)" : "rgba(234, 179, 8, 0.45)",
                    backgroundColor: "rgba(250, 204, 21, 0.11)",
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (!selectedSet.has(node.id)) setSelection([node.id]);
                    setCtxMenu({ clientX: e.clientX, clientY: e.clientY, nodeId: node.id });
                  }}
                  onPointerDown={(e) => {
                    if (e.button !== 0 || spacePressed || connectFromId) return;
                    e.stopPropagation();
                    onSelectEdge(null);
                    const nextSel = e.shiftKey
                      ? selectedSet.has(node.id)
                        ? Array.from(selectedSet).filter((id) => id !== node.id)
                        : [...Array.from(selectedSet), node.id]
                      : selectedSet.has(node.id)
                        ? Array.from(selectedSet)
                        : [node.id];
                    setSelection(nextSel);
                    if (!readOnly) {
                      const dragIds = nextSel.includes(node.id) ? nextSel : [node.id];
                      setDragging({
                        anchorId: node.id,
                        startClientX: e.clientX,
                        startClientY: e.clientY,
                        origins: dragIds
                          .map((id) => nodeMap.get(id))
                          .filter((n): n is WorkflowNode => Boolean(n))
                          .map((n) => ({ id: n.id, x: n.x, y: n.y })),
                      });
                    }
                  }}
                  onClick={(e) => e.stopPropagation()}
                  className={`absolute flex flex-col rounded-xl border border-dashed p-3 backdrop-blur-[1px] ${
                    readOnly ? "cursor-pointer" : "cursor-grab active:cursor-grabbing"
                  } ${selected ? "ring-2 ring-amber-400" : ""}`}
                >
                  <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-amber-600">
                    <StickyNote className="h-3.5 w-3.5" />
                    <span className="truncate">{node.title}</span>
                  </div>
                  <div
                    className="line-clamp-5 whitespace-pre-wrap text-[11px] leading-relaxed"
                    style={{ color: "var(--tc-ink-muted)" }}
                  >
                    {node.notes || node.subtitle || (isEn ? "Group note / annotation..." : "画布分组说明 / 注释便签...")}
                  </div>
                </div>
              );
            }

            const ringClass = isDryActive
              ? "ring-2 ring-emerald-500 border-emerald-500 shadow-lg shadow-emerald-500/20"
              : isReplayHit
                ? activeReplayStep?.status === "error"
                  ? "ring-2 ring-rose-500 border-rose-500 shadow-lg shadow-rose-200/70"
                  : "ring-2 ring-blue-500 border-blue-500 shadow-lg shadow-blue-200/70"
                : selected
                  ? "tedcub-wf-node--selected ring-2 ring-blue-500/70 shadow-md"
                  : isDryVisited
                    ? "border-blue-400/80 ring-1 ring-blue-400/40"
                    : issueLevel === "error"
                      ? "border-rose-400 ring-1 ring-rose-200"
                      : issueLevel === "warning"
                        ? "border-amber-400"
                        : isConnectSource
                          ? "border-blue-500 ring-2 ring-blue-200"
                          : "border-slate-200 hover:border-slate-300 shadow-xs";

            const subtitlePreview =
              node.subtitle ||
              (node.kind === "http_request" && node.httpUrl ? `${node.httpMethod || "GET"} ${node.httpUrl}` : "") ||
              (node.kind === "browser_action" && node.browserAction ? `${node.browserAction}${node.toolHint ? ` · ${node.toolHint}` : ""}` : "") ||
              (node.kind === "mcp_tool" && node.mcpServer ? `${node.mcpServer}${node.toolHint ? ` / ${node.toolHint}` : ""}` : "") ||
              (node.kind === "delay_timer" && node.delaySec ? `${node.delaySec}s` : "") ||
              (node.kind === "loop_iterator" && node.loopExpr ? node.loopExpr : "") ||
              node.personaName ||
              node.condition ||
              node.toolHint ||
              "—";

            return (
              <div
                key={node.id}
                style={{
                  left: node.x,
                  top: node.y,
                  width: dim.width,
                  height: dim.height,
                  opacity: node.disabled ? 0.55 : 1,
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (!selectedSet.has(node.id)) setSelection([node.id]);
                  setCtxMenu({ clientX: e.clientX, clientY: e.clientY, nodeId: node.id });
                }}
                onPointerDown={(e) => {
                  if (e.button !== 0 || spacePressed) return;
                  if (connectFromId) return;
                  e.stopPropagation();
                  onSelectEdge(null);
                  const nextSel = e.shiftKey
                    ? selectedSet.has(node.id)
                      ? Array.from(selectedSet).filter((id) => id !== node.id)
                      : [...Array.from(selectedSet), node.id]
                    : selectedSet.has(node.id)
                      ? Array.from(selectedSet)
                      : [node.id];
                  setSelection(nextSel);
                  if (!readOnly) {
                    const dragIds = nextSel.includes(node.id) ? nextSel : [node.id];
                    setDragging({
                      anchorId: node.id,
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      origins: dragIds
                        .map((id) => nodeMap.get(id))
                        .filter((n): n is WorkflowNode => Boolean(n))
                        .map((n) => ({ id: n.id, x: n.x, y: n.y })),
                    });
                  }
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (connectFromId && connectFromId !== node.id) {
                    onCompleteConnect(connectFromId, node.id);
                    onStartConnect(null);
                    setCursorWorld(null);
                    return;
                  }
                }}
                className={`group absolute flex flex-col justify-between rounded-xl border bg-white px-3 py-2 transition-shadow ${
                  readOnly ? "cursor-pointer" : "cursor-grab active:cursor-grabbing"
                } ${ringClass}`}
              >
                {/* Left accent bar */}
                <span
                  className="absolute top-2.5 bottom-2.5 left-0 w-1 rounded-r-full"
                  style={{ backgroundColor: accent }}
                />

                {/* Input Port */}
                {!readOnly && node.kind !== "trigger" && (
                  <button
                    type="button"
                    title={isEn ? "Connect target" : "接入目标"}
                    onPointerDown={(e) => {
                      if (e.button === 0) e.stopPropagation();
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (connectFromId && connectFromId !== node.id) {
                        onCompleteConnect(connectFromId, node.id);
                        onStartConnect(null);
                        setCursorWorld(null);
                      }
                    }}
                    className={`absolute top-1/2 -left-2 h-4 w-4 -translate-y-1/2 rounded-full border-2 bg-white transition ${
                      connectFromId && connectFromId !== node.id
                        ? "scale-110 border-blue-500 bg-blue-50"
                        : "border-slate-300 opacity-0 group-hover:opacity-100"
                    }`}
                  />
                )}

                {/* Output Port */}
                {!readOnly && node.kind !== "output" && (
                  <button
                    type="button"
                    title={isEn ? "Draw edge from this node" : "从该节点连线"}
                    onPointerDown={(e) => {
                      if (e.button === 0) e.stopPropagation();
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (connectFromId === node.id) {
                        onStartConnect(null);
                        setCursorWorld(null);
                      } else {
                        onStartConnect(node.id);
                      }
                    }}
                    className={`absolute top-1/2 -right-2 h-4 w-4 -translate-y-1/2 rounded-full border-2 transition ${
                      isConnectSource
                        ? "scale-125 border-blue-600 bg-blue-500"
                        : "border-slate-400 bg-white opacity-0 hover:border-blue-600 hover:bg-blue-50 group-hover:opacity-100"
                    }`}
                  />
                )}

                {/* Header Row */}
                <div className="flex items-center justify-between gap-1.5 pl-1">
                  <span
                    className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${meta.badgeBg} ${meta.badgeText}`}
                  >
                    <Icon className="h-3 w-3" />
                    {meta.label}
                  </span>
                  <div className="flex items-center gap-1">
                    {node.disabled && (
                      <span className="rounded bg-slate-500/20 px-1 py-0.2 text-[9px] font-semibold text-slate-500">
                        {isEn ? "OFF" : "禁用"}
                      </span>
                    )}
                    {node.retryCount ? (
                      <span className="rounded bg-amber-500/15 px-1 py-0.2 font-mono text-[9px] text-amber-600">
                        ↻{node.retryCount}
                      </span>
                    ) : null}
                    {node.timeoutSec ? (
                      <span className="rounded bg-sky-500/15 px-1 py-0.2 font-mono text-[9px] text-sky-600">
                        {node.timeoutSec}s
                      </span>
                    ) : null}
                    {issueLevel && (
                      <AlertTriangle
                        className={`h-3.5 w-3.5 ${
                          issueLevel === "error" ? "text-rose-500" : "text-amber-500"
                        }`}
                      />
                    )}
                    {node.personaAvatar && (
                      <span className="text-[13px] leading-none">{node.personaAvatar}</span>
                    )}
                  </div>
                </div>

                {/* Title & Subtitle */}
                <div className="min-w-0 pl-1">
                  <div className="truncate text-[12.5px] font-semibold text-slate-900">
                    {node.title}
                  </div>
                  <div className="truncate text-[11px] text-slate-500">{subtitlePreview}</div>
                </div>

                {/* Replay Telemetry / Meta Footer */}
                <div className="flex items-center justify-between gap-1 border-t border-slate-100 pt-1 pl-1 text-[10px]">
                  {stat && stat.hits > 0 ? (
                    <>
                      <span
                        className={`rounded px-1.5 py-0.2 font-semibold ${
                          stat.successRate >= 0.9
                            ? "bg-emerald-50 text-emerald-700"
                            : stat.successRate >= 0.65
                              ? "bg-amber-50 text-amber-700"
                              : "bg-rose-50 text-rose-700"
                        }`}
                      >
                        {Math.round(stat.successRate * 100)}% · {stat.hits}x
                      </span>
                      <span className="truncate font-mono text-slate-500">
                        {formatUsdShort(stat.totalUsd)} · {formatDurationShort(stat.avgDurationMs)}
                      </span>
                    </>
                  ) : (
                    <span className="truncate text-slate-400">
                      {node.outputKey
                        ? `→ ${node.outputKey}`
                        : node.accountId
                          ? `@${node.accountId}`
                          : node.model
                            ? node.model
                            : node.estimatedInputTokens || node.estimatedOutputTokens
                              ? `~${Math.round((((node.estimatedInputTokens || 0) + (node.estimatedOutputTokens || 0)) / 1000) * 10) / 10}k tok`
                              : isEn
                                ? "Ready"
                                : "就绪"}
                    </span>
                  )}
                </div>
              </div>
            );
          })}

          {/* Marquee Selection Rectangle */}
          {marqueeBox && (
            <div
              className="pointer-events-none absolute z-30 rounded border border-blue-500 bg-blue-500/15"
              style={{
                left: marqueeBox.x1,
                top: marqueeBox.y1,
                width: Math.max(2, marqueeBox.x2 - marqueeBox.x1),
                height: Math.max(2, marqueeBox.y2 - marqueeBox.y1),
              }}
            />
          )}
        </div>
      </div>

      {/* Bottom-Left Hint Pill */}
      <div
        className="pointer-events-none absolute bottom-2.5 left-2.5 z-20 rounded-full border px-2.5 py-1 text-[10px] backdrop-blur-xs"
        style={{
          backgroundColor: "var(--tc-surface-elevated)",
          borderColor: "var(--tc-border)",
          color: "var(--tc-ink-muted)",
        }}
      >
        {isEn
          ? "Drag empty: Box-Select · Wheel: Zoom · Middle-drag / Space: Pan · Right-click: Menu"
          : "空白拖拽：框选 · 滚轮：缩放 · 中键/空格拖动：平移 · 右键：菜单"}
      </div>

      {/* Bottom-Right Interactive Minimap */}
      {showMinimap && effectiveNodes.length > 0 && (
        <div
          className="pointer-events-auto absolute right-2.5 bottom-2.5 z-20 overflow-hidden rounded-xl border shadow-md backdrop-blur-xs"
          style={{
            width: minimapW,
            height: minimapH,
            backgroundColor: "var(--tc-surface-elevated)",
            borderColor: "var(--tc-border)",
          }}
          onPointerDown={(e) => {
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            const mx = (e.clientX - rect.left) / miniScale;
            const my = (e.clientY - rect.top) / miniScale;
            const el = scrollRef.current;
            if (!el) return;
            setPan({
              x: Math.round(el.clientWidth / 2 - mx * zoom),
              y: Math.round(el.clientHeight / 2 - my * zoom),
            });
          }}
          onClick={(e) => e.stopPropagation()}
          title={isEn ? "Click minimap to jump" : "点击小地图快速跳转视角"}
        >
          <svg width={minimapW} height={minimapH} className="block">
            {effectiveNodes.map((n) => {
              const dim = getNodeDimensions(n);
              const meta = nodeKindMeta(n.kind, isEn);
              const isSel = selectedSet.has(n.id);
              return (
                <rect
                  key={n.id}
                  x={n.x * miniScale}
                  y={n.y * miniScale}
                  width={Math.max(4, dim.width * miniScale)}
                  height={Math.max(3, dim.height * miniScale)}
                  rx={1.5}
                  fill={isSel ? "#2563eb" : n.accentColor || meta.borderAccent}
                  opacity={isSel ? 1 : 0.72}
                />
              );
            })}
            {scrollRef.current && (
              <rect
                x={(-pan.x / zoom) * miniScale}
                y={(-pan.y / zoom) * miniScale}
                width={(scrollRef.current.clientWidth / zoom) * miniScale}
                height={(scrollRef.current.clientHeight / zoom) * miniScale}
                fill="rgba(59,130,246,0.12)"
                stroke="#3b82f6"
                strokeWidth={1}
              />
            )}
          </svg>
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              setShowMinimap(false);
            }}
            className="absolute top-0.5 right-1 text-[10px] opacity-60 hover:opacity-100"
            style={{ color: "var(--tc-ink)" }}
            title={isEn ? "Hide minimap" : "隐藏小地图"}
          >
            ×
          </button>
        </div>
      )}

      {!showMinimap && (
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            setShowMinimap(true);
          }}
          className="pointer-events-auto absolute right-2.5 bottom-2.5 z-20 rounded-full border px-2 py-0.5 text-[10px]"
          style={{
            backgroundColor: "var(--tc-surface-elevated)",
            borderColor: "var(--tc-border)",
            color: "var(--tc-ink-muted)",
          }}
        >
          {isEn ? "Map" : "小地图"}
        </button>
      )}

      {/* Canvas / Node Context Menu */}
      {ctxMenu && onContextAction && (
        <div
          className="fixed z-[160] min-w-[168px] rounded-xl border p-1 text-[11.5px] shadow-xl"
          style={{
            left: Math.min(ctxMenu.clientX, window.innerWidth - 190),
            top: Math.min(ctxMenu.clientY, window.innerHeight - 240),
            backgroundColor: "var(--tc-surface-elevated)",
            borderColor: "var(--tc-border)",
            color: "var(--tc-ink)",
          }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {ctxMenu.nodeId ? (
            <>
              <button
                type="button"
                onClick={() => {
                  onContextAction("copy", ctxMenu.nodeId);
                  setCtxMenu(null);
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-blue-500/10"
              >
                <span>{isEn ? "Copy Selected" : "复制选中节点"}</span>
                <span className="font-mono text-[10px] opacity-60">Ctrl+C</span>
              </button>
              {!readOnly && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      onContextAction("duplicate", ctxMenu.nodeId);
                      setCtxMenu(null);
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-blue-500/10"
                  >
                    <span>{isEn ? "Duplicate" : "原地克隆"}</span>
                    <span className="font-mono text-[10px] opacity-60">Ctrl+D</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onContextAction("toggle_disable", ctxMenu.nodeId);
                      setCtxMenu(null);
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-blue-500/10"
                  >
                    <span>{isEn ? "Toggle Disable" : "禁用 / 启用节点"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onContextAction("disconnect_node", ctxMenu.nodeId);
                      setCtxMenu(null);
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-blue-500/10"
                  >
                    <span>{isEn ? "Disconnect Edges" : "断开全部连线"}</span>
                  </button>
                  <div className="my-1 border-t" style={{ borderColor: "var(--tc-border)" }} />
                  <button
                    type="button"
                    onClick={() => {
                      onContextAction("delete_selected", ctxMenu.nodeId);
                      setCtxMenu(null);
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-rose-500 hover:bg-rose-500/10"
                  >
                    <span>{isEn ? "Delete Selected" : "删除选中项"}</span>
                    <span className="font-mono text-[10px] opacity-70">Del</span>
                  </button>
                </>
              )}
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  onContextAction("select_all");
                  setCtxMenu(null);
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-blue-500/10"
              >
                <span>{isEn ? "Select All" : "全选节点"}</span>
                <span className="font-mono text-[10px] opacity-60">Ctrl+A</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onContextAction("invert_selection");
                  setCtxMenu(null);
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-blue-500/10"
              >
                <span>{isEn ? "Invert Selection" : "反选节点"}</span>
                <span className="font-mono text-[10px] opacity-60">Ctrl+Shift+I</span>
              </button>
              {!readOnly && (
                <button
                  type="button"
                  onClick={() => {
                    onContextAction("paste");
                    setCtxMenu(null);
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-blue-500/10"
                >
                  <span>{isEn ? "Paste Subgraph" : "粘贴子图"}</span>
                  <span className="font-mono text-[10px] opacity-60">Ctrl+V</span>
                </button>
              )}
              <div className="my-1 border-t" style={{ borderColor: "var(--tc-border)" }} />
              <button
                type="button"
                onClick={() => {
                  fitView();
                  setCtxMenu(null);
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-blue-500/10"
              >
                <span>{isEn ? "Fit View" : "一键适配全图"}</span>
              </button>
            </>
          )}
        </div>
      )}

      <style>{`@keyframes wfDash { to { stroke-dashoffset: -24; } }`}</style>
    </div>
  );
};
