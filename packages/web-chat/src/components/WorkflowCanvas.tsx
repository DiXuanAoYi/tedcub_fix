import React, { useCallback, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Flag,
  GitBranch,
  ShieldCheck,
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

export const NODE_WIDTH = 216;
export const NODE_HEIGHT = 96;

export interface WorkflowCanvasProps {
  isEn: boolean;
  readOnly?: boolean;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  zoom: number;
  connectFromId: string | null;
  issues?: WorkflowValidationIssue[];
  nodeStats?: WorkflowNodeReplayStats[];
  edgeFlow?: WorkflowEdgeFlowStats[];
  activeReplayStep?: WorkflowReplayStep | null;
  onSelectNode: (nodeId: string | null) => void;
  onSelectEdge: (edgeId: string | null) => void;
  onMoveNode: (nodeId: string, x: number, y: number) => void;
  onStartConnect: (sourceNodeId: string | null) => void;
  onCompleteConnect: (sourceId: string, targetId: string) => void;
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
        badgeBg: "bg-sky-100",
        badgeText: "text-sky-700",
        borderAccent: "#0284c7",
        icon: Zap,
      };
    case "persona_step":
      return {
        label: isEn ? "Persona" : "搭档步骤",
        badgeBg: "bg-indigo-100",
        badgeText: "text-indigo-700",
        borderAccent: "#4f46e5",
        icon: Bot,
      };
    case "decision":
      return {
        label: isEn ? "Decision" : "条件分支",
        badgeBg: "bg-amber-100",
        badgeText: "text-amber-700",
        borderAccent: "#d97706",
        icon: GitBranch,
      };
    case "approval":
      return {
        label: isEn ? "Approval" : "审批门禁",
        badgeBg: "bg-rose-100",
        badgeText: "text-rose-700",
        borderAccent: "#e11d48",
        icon: ShieldCheck,
      };
    case "tool_action":
      return {
        label: isEn ? "Tool" : "工具动作",
        badgeBg: "bg-cyan-100",
        badgeText: "text-cyan-700",
        borderAccent: "#0891b2",
        icon: Wrench,
      };
    case "output":
    default:
      return {
        label: isEn ? "Output" : "交付汇总",
        badgeBg: "bg-emerald-100",
        badgeText: "text-emerald-700",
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
  // Approximate midpoint t = 0.5 on cubic Bezier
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
  selectedEdgeId,
  zoom,
  connectFromId,
  issues,
  nodeStats,
  edgeFlow,
  activeReplayStep,
  onSelectNode,
  onSelectEdge,
  onMoveNode,
  onStartConnect,
  onCompleteConnect,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState<{
    nodeId: string;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const [cursorWorld, setCursorWorld] = useState<{ x: number; y: number } | null>(null);

  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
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
    let maxX = 960;
    let maxY = 520;
    for (const n of nodes) {
      maxX = Math.max(maxX, n.x + NODE_WIDTH + 180);
      maxY = Math.max(maxY, n.y + NODE_HEIGHT + 180);
    }
    return { width: maxX, height: maxY };
  }, [nodes]);

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (dragging && !readOnly) {
        const dx = (e.clientX - dragging.startClientX) / zoom;
        const dy = (e.clientY - dragging.startClientY) / zoom;
        const nextX = Math.max(12, Math.round((dragging.originX + dx) / 8) * 8);
        const nextY = Math.max(12, Math.round((dragging.originY + dy) / 8) * 8);
        onMoveNode(dragging.nodeId, nextX, nextY);
      }
      if (connectFromId && scrollRef.current) {
        const rect = scrollRef.current.getBoundingClientRect();
        const wx = (e.clientX - rect.left + scrollRef.current.scrollLeft) / zoom;
        const wy = (e.clientY - rect.top + scrollRef.current.scrollTop) / zoom;
        setCursorWorld({ x: wx, y: wy });
      }
    },
    [connectFromId, dragging, onMoveNode, readOnly, zoom],
  );

  const handlePointerUp = useCallback(() => {
    if (dragging) setDragging(null);
  }, [dragging]);

  const connectSourceNode = connectFromId ? nodeMap.get(connectFromId) || null : null;

  return (
    <div
      ref={scrollRef}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerUp}
      onClick={() => {
        onSelectNode(null);
        onSelectEdge(null);
        if (connectFromId) {
          onStartConnect(null);
          setCursorWorld(null);
        }
      }}
      className="relative h-full w-full overflow-auto bg-[#f8fafc] select-none"
      style={{
        backgroundImage: "radial-gradient(#cbd5e1 1px, transparent 1px)",
        backgroundSize: `${Math.max(12, Math.round(20 * zoom))}px ${Math.max(12, Math.round(20 * zoom))}px`,
      }}
    >
      <div
        className="relative origin-top-left"
        style={{
          width: canvasSize.width * zoom,
          height: canvasSize.height * zoom,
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
              const x1 = src.x + NODE_WIDTH;
              const y1 = src.y + NODE_HEIGHT / 2;
              const x2 = dst.x;
              const y2 = dst.y + NODE_HEIGHT / 2;
              const { d, mx, my } = bezierPath(x1, y1, x2, y2);
              const selected = selectedEdgeId === edge.id;
              const flowCount = flowMap.get(edge.id) || 0;
              const isReplayActive =
                activeReplayStep &&
                activeReplayStep.prevNodeId === edge.source &&
                activeReplayStep.mappedNodeId === edge.target;
              const stroke = isReplayActive
                ? "#2563eb"
                : selected
                  ? "#0f172a"
                  : branchStroke(edge.branch);
              const markerKey = isReplayActive
                ? "active"
                : edge.branch && edge.branch !== "default"
                  ? edge.branch
                  : "default";
              const label = branchBadgeLabel(edge.branch, edge.label);
              const pillText = flowCount > 0 ? (label ? `${label} · ${flowCount}x` : `${flowCount}x`) : label;

              return (
                <g key={edge.id}>
                  {/* Invisible wider hit path */}
                  <path
                    d={d}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={16}
                    className="pointer-events-auto cursor-pointer"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectNode(null);
                      onSelectEdge(edge.id);
                    }}
                  />
                  {/* Main bezier edge */}
                  <path
                    d={d}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={isReplayActive ? 3.5 : selected ? 3 : flowCount > 0 ? 2.5 : 1.75}
                    strokeDasharray={isReplayActive ? "7 5" : undefined}
                    markerEnd={`url(#wf-arrow-${markerKey})`}
                    opacity={isReplayActive || selected || flowCount > 0 ? 1 : 0.72}
                    style={
                      isReplayActive
                        ? { animation: "wfDash 0.8s linear infinite" }
                        : undefined
                    }
                  />
                  {pillText && (
                    <g
                      className="pointer-events-auto cursor-pointer"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectNode(null);
                        onSelectEdge(edge.id);
                      }}
                    >
                      <rect
                        x={mx - Math.max(22, pillText.length * 4 + 8)}
                        y={my - 10}
                        width={Math.max(44, pillText.length * 8 + 16)}
                        height={20}
                        rx={10}
                        fill={isReplayActive ? "#2563eb" : selected ? "#0f172a" : "#ffffff"}
                        stroke={isReplayActive ? "#2563eb" : selected ? "#0f172a" : "#cbd5e1"}
                        strokeWidth={1}
                      />
                      <text
                        x={mx}
                        y={my + 3.5}
                        textAnchor="middle"
                        fontSize={10}
                        fontWeight={600}
                        fill={isReplayActive || selected ? "#ffffff" : "#334155"}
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
                    connectSourceNode.x + NODE_WIDTH,
                    connectSourceNode.y + NODE_HEIGHT / 2,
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
          {nodes.map((node) => {
            const meta = nodeKindMeta(node.kind, isEn);
            const Icon = meta.icon;
            const selected = selectedNodeId === node.id;
            const issueLevel = issueLevelByNode.get(node.id);
            const stat = statMap.get(node.id);
            const isReplayHit = activeReplayStep?.mappedNodeId === node.id;
            const isConnectSource = connectFromId === node.id;
            const accent = node.accentColor || meta.borderAccent;

            const ringClass = isReplayHit
              ? activeReplayStep?.status === "error"
                ? "ring-2 ring-rose-500 border-rose-500 shadow-lg shadow-rose-200/70"
                : "ring-2 ring-blue-500 border-blue-500 shadow-lg shadow-blue-200/70"
              : selected
                ? "ring-2 ring-slate-900 border-slate-900 shadow-md"
                : issueLevel === "error"
                  ? "border-rose-400 ring-1 ring-rose-200"
                  : issueLevel === "warning"
                    ? "border-amber-400"
                    : isConnectSource
                      ? "border-blue-500 ring-2 ring-blue-200"
                      : "border-slate-200 hover:border-slate-300 shadow-xs";

            return (
              <div
                key={node.id}
                style={{
                  left: node.x,
                  top: node.y,
                  width: NODE_WIDTH,
                  height: NODE_HEIGHT,
                }}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  if (connectFromId) return;
                  e.stopPropagation();
                  onSelectEdge(null);
                  onSelectNode(node.id);
                  if (!readOnly) {
                    setDragging({
                      nodeId: node.id,
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      originX: node.x,
                      originY: node.y,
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
                  onSelectEdge(null);
                  onSelectNode(node.id);
                }}
                className={`group absolute flex flex-col justify-between rounded-xl border bg-white px-3 py-2.5 transition-shadow ${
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
                    onPointerDown={(e) => e.stopPropagation()}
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
                  <div className="truncate text-[11px] text-slate-500">
                    {node.subtitle || node.personaName || node.condition || node.toolHint || "—"}
                  </div>
                </div>

                {/* Replay Telemetry Footer */}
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
                      {node.model
                        ? node.model
                        : node.estimatedInputTokens || node.estimatedOutputTokens
                          ? `~${Math.round(((node.estimatedInputTokens || 0) + (node.estimatedOutputTokens || 0)) / 1000 * 10) / 10}k tok`
                          : isEn
                            ? "No replay hits"
                            : "暂无回放命中"}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Keyframe helper for animated replay edge */}
      <style>{`@keyframes wfDash { to { stroke-dashoffset: -24; } }`}</style>
    </div>
  );
};
