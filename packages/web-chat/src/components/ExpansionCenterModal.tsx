import React, { useEffect, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Download,
  FlaskConical,
  GitFork,
  Globe,
  Lock,
  Package,
  Play,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  expansionApi,
  type EvalRunSummary,
  type EvalSuiteSummary,
  type HubBundleSummary,
  type StructuredSearchHit,
  type TurnTraceSummary,
} from "../api/expansion-api";
import { PanelCardSkeleton } from "./Skeleton";

export type ExpansionTab = "trace" | "eval" | "hub" | "gateway" | "sync" | "search";

export function ExpansionCenterModal({
  open,
  onClose,
  initialTab = "hub",
  activeRoomId,
  isEn = false,
  onSelectRoom,
}: {
  open: boolean;
  onClose: () => void;
  initialTab?: ExpansionTab;
  activeRoomId?: string | null;
  isEn?: boolean;
  onSelectRoom?: (roomId: string) => void;
}) {
  const [tab, setTab] = useState<ExpansionTab>(initialTab);
  const [loading, setLoading] = useState(false);

  // Trace state
  const [traces, setTraces] = useState<TurnTraceSummary[]>([]);
  // Eval state
  const [suites, setSuites] = useState<EvalSuiteSummary[]>([]);
  const [evalRuns, setEvalRuns] = useState<EvalRunSummary[]>([]);
  const [runningSuiteId, setRunningSuiteId] = useState<string | null>(null);
  // Hub state
  const [bundles, setBundles] = useState<HubBundleSummary[]>([]);
  const [hubQuery, setHubQuery] = useState("");
  // Gateway state
  const [gateway, setGateway] = useState<{
    protocols: string[];
    endpoints: Record<string, string>;
    activeProvider?: string;
    activeModel?: string;
    modelCount: number;
  } | null>(null);
  // Sync state
  const [syncStatus, setSyncStatus] = useState<{
    algorithm: string;
    lastRevision: string | null;
    lastSyncedAt: string | null;
    roomCount: number;
  } | null>(null);
  const [syncPassphrase, setSyncPassphrase] = useState("");
  // Structured search state
  const [searchQuery, setSearchQuery] = useState("has:artifact");
  const [searchHits, setSearchHits] = useState<StructuredSearchHit[]>([]);

  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  const loadTab = async (t: ExpansionTab) => {
    setLoading(true);
    try {
      if (t === "trace" && activeRoomId) {
        const res = await expansionApi.getRoomTraces(activeRoomId);
        setTraces(res.traces || []);
      } else if (t === "eval") {
        const [sRes, rRes] = await Promise.all([
          expansionApi.listEvalSuites(),
          expansionApi.listEvalRuns(),
        ]);
        setSuites(sRes.suites || []);
        setEvalRuns(rRes.runs || []);
      } else if (t === "hub") {
        const res = await expansionApi.listHubCatalog(hubQuery.trim() || undefined);
        setBundles(res.bundles || []);
      } else if (t === "gateway") {
        const res = await expansionApi.getGatewayStatus();
        setGateway(res);
      } else if (t === "sync") {
        const res = await expansionApi.getSyncStatus();
        setSyncStatus(res);
      } else if (t === "search") {
        const res = await expansionApi.searchStructured(searchQuery);
        setSearchHits(res.hits || []);
      }
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    void loadTab(tab);
  }, [open, tab, activeRoomId]);

  if (!open) return null;

  const tabs: Array<{ id: ExpansionTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: "hub", label: isEn ? "Tedcub Hub" : "生态市场", icon: Package },
    { id: "trace", label: isEn ? "Trace & Fork" : "火焰图/分叉", icon: Activity },
    { id: "eval", label: isEn ? "Eval Lab" : "评测工场", icon: FlaskConical },
    { id: "gateway", label: isEn ? "Gateway" : "统一网关", icon: Globe },
    { id: "sync", label: isEn ? "E2EE Sync" : "加密同步", icon: Lock },
    { id: "search", label: isEn ? "Power Search" : "结构化检索", icon: Search },
  ];

  return (
    <div
      className="fixed inset-0 z-[180] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex h-[620px] max-h-[88vh] w-[860px] max-w-[96vw] flex-col overflow-hidden rounded-2xl border shadow-2xl"
        style={{
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-subtle)",
          color: "var(--text-primary)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between border-b px-4 py-3"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold">
              {isEn ? "Tedcub 100x Expansion Center" : "Tedcub 100x 能力扩展中心"}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 opacity-70 transition hover:opacity-100"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tab bar */}
        <div
          className="flex items-center gap-1 overflow-x-auto border-b px-3 py-2"
          style={{ borderColor: "var(--border-subtle)", backgroundColor: "var(--bg-elevated)" }}
        >
          {tabs.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  active ? "bg-blue-600 text-white shadow-sm" : "opacity-80 hover:opacity-100"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4">
          {loading ? (
            <PanelCardSkeleton rows={4} />
          ) : tab === "hub" ? (
            <div className="space-y-3">
              <div className="flex gap-2">
                <input
                  value={hubQuery}
                  onChange={(e) => setHubQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void loadTab("hub");
                  }}
                  placeholder={isEn ? "Search .tedcub bundles..." : "搜索 .tedcub 智能体软件包…"}
                  className="flex-1 rounded-lg border px-3 py-1.5 text-xs outline-none"
                  style={{
                    backgroundColor: "var(--bg-elevated)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-primary)",
                  }}
                />
                <button
                  type="button"
                  onClick={() => void loadTab("hub")}
                  className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
                >
                  {isEn ? "Search" : "搜索"}
                </button>
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {bundles.map((b) => (
                  <div
                    key={b.id}
                    className="flex flex-col justify-between rounded-xl border p-3"
                    style={{ borderColor: "var(--border-subtle)", backgroundColor: "var(--bg-elevated)" }}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold">{b.name}</span>
                        <span className="rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] text-blue-500">
                          v{b.version}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px]" style={{ color: "var(--text-secondary)" }}>
                        {b.description}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-1">
                        {b.tags.map((tg) => (
                          <span
                            key={tg}
                            className="rounded px-1.5 py-0.5 text-[10px]"
                            style={{ backgroundColor: "var(--bg-surface)", color: "var(--text-secondary)" }}
                          >
                            #{tg}
                          </span>
                        ))}
                      </div>
                    </div>
                    <div className="mt-3 flex items-center justify-between">
                      <span className="text-[10px]" style={{ color: "var(--text-secondary)" }}>
                        {b.author}
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const r = await expansionApi.installHubBundle(b.id);
                            toast.success(
                              isEn ? `Installed ${r.name} v${r.version}` : `已安装 ${r.name} v${r.version}`,
                            );
                          } catch (err) {
                            toast.error((err as Error).message);
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-700"
                      >
                        <Download className="h-3 w-3" />
                        {isEn ? "Install" : "一键安装"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : tab === "trace" ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-xs" style={{ color: "var(--text-secondary)" }}>
                  {activeRoomId
                    ? isEn
                      ? `Room traces (${traces.length}) · OpenTelemetry OTLP compatible`
                      : `当前房间火焰图轨迹（${traces.length} 条）· 支持 OTLP 导出与时光机分叉`
                    : isEn
                      ? "Select a room first to inspect Turn Traces."
                      : "请先选择一个房间以查看 Turn Trace 火焰图。"}
                </div>
                {activeRoomId && (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const res = await expansionApi.timeTravelFork(activeRoomId, {});
                        toast.success(
                          isEn
                            ? `Forked room "${res.room.name}"`
                            : `已创建时光机分叉房间「${res.room.name}」`,
                        );
                        onSelectRoom?.(res.room.id);
                        onClose();
                      } catch (err) {
                        toast.error((err as Error).message);
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-indigo-700"
                  >
                    <GitFork className="h-3.5 w-3.5" />
                    {isEn ? "Time-Travel Fork" : "时光机分叉当前房间"}
                  </button>
                )}
              </div>
              {traces.length === 0 ? (
                <div
                  className="rounded-xl border p-6 text-center text-xs"
                  style={{ borderColor: "var(--border-subtle)", color: "var(--text-secondary)" }}
                >
                  {isEn
                    ? "No recorded turn traces for this room yet. Send a message to capture spans."
                    : "该房间暂无火焰图轨迹记录，发送一轮对话后将自动采集各阶段 Span 耗时。"}
                </div>
              ) : (
                traces.map((tr) => (
                  <div
                    key={tr.traceId}
                    className="rounded-xl border p-3"
                    style={{ borderColor: "var(--border-subtle)", backgroundColor: "var(--bg-elevated)" }}
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold">
                        {tr.model || "model"} · {tr.totalDurationMs}ms
                      </span>
                      <a
                        href={`/api/rooms/${encodeURIComponent(tr.roomId)}/traces/${encodeURIComponent(tr.traceId)}/otlp`}
                        className="text-[11px] text-blue-500 underline"
                      >
                        OTLP JSON
                      </a>
                    </div>
                    <div className="mt-2 space-y-1">
                      {tr.spans.map((sp) => {
                        const pct = Math.max(4, Math.min(100, Math.round((sp.durationMs / Math.max(1, tr.totalDurationMs)) * 100)));
                        return (
                          <div key={sp.spanId} className="flex items-center gap-2 text-[11px]">
                            <span className="w-32 truncate" style={{ color: "var(--text-secondary)" }}>
                              {sp.name}
                            </span>
                            <div className="h-3 flex-1 overflow-hidden rounded bg-black/10">
                              <div
                                className={`h-full rounded ${sp.status === "error" ? "bg-rose-500" : "bg-blue-500"}`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <span className="w-14 text-right font-mono text-[10px]">{sp.durationMs}ms</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>
          ) : tab === "eval" ? (
            <div className="space-y-4">
              <div className="space-y-2">
                {suites.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between rounded-xl border p-3"
                    style={{ borderColor: "var(--border-subtle)", backgroundColor: "var(--bg-elevated)" }}
                  >
                    <div>
                      <div className="text-xs font-semibold">{s.name}</div>
                      <div className="text-[11px]" style={{ color: "var(--text-secondary)" }}>
                        {s.description} ({s.cases.length} {isEn ? "cases" : "条用例"})
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={runningSuiteId === s.id}
                      onClick={async () => {
                        setRunningSuiteId(s.id);
                        try {
                          const res = await expansionApi.runEvalSuite(s.id);
                          toast.success(
                            isEn
                              ? `Pass rate: ${Math.round(res.report.passRate * 100)}%`
                              : `评测完成：通过率 ${Math.round(res.report.passRate * 100)}%`,
                          );
                          await loadTab("eval");
                        } catch (err) {
                          toast.error((err as Error).message);
                        } finally {
                          setRunningSuiteId(null);
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                    >
                      {runningSuiteId === s.id ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Play className="h-3.5 w-3.5" />
                      )}
                      {isEn ? "Run Eval" : "运行评测"}
                    </button>
                  </div>
                ))}
              </div>
              {evalRuns.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold">{isEn ? "Recent Eval Runs" : "最近评测记录"}</div>
                  {evalRuns.slice(0, 8).map((r) => (
                    <div
                      key={r.runId}
                      className="flex items-center justify-between rounded-lg border px-3 py-2 text-xs"
                      style={{ borderColor: "var(--border-subtle)" }}
                    >
                      <span>
                        {r.suiteName} · <span className="font-mono text-[11px]">{r.modelLabel}</span>
                      </span>
                      <span className="inline-flex items-center gap-1 font-semibold text-emerald-500">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {r.passedCases}/{r.totalCases} ({Math.round(r.passRate * 100)}%) · {r.avgDurationMs}ms
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : tab === "gateway" ? (
            <div className="space-y-3 text-xs">
              <div
                className="rounded-xl border p-4"
                style={{ borderColor: "var(--border-subtle)", backgroundColor: "var(--bg-elevated)" }}
              >
                <div className="text-sm font-semibold">
                  {isEn ? "Tedcub Universal Local AI Gateway" : "Tedcub 统一本地 AI 算力网关"}
                </div>
                <p className="mt-1 text-[11px]" style={{ color: "var(--text-secondary)" }}>
                  {isEn
                    ? "Point Cursor, VS Code, Cline, or any OpenAI/Anthropic SDK to this local gateway to reuse Tedcub's multi-account anti-ban CLI pool and fallback routing."
                    : "将 Cursor / VS Code / Cline 或任意脚本指向下方本地端点，即可复用 Tedcub 的多账号防封池与自动兜底路由。"}
                </p>
                {gateway && (
                  <div className="mt-3 space-y-1.5 font-mono text-[11px]">
                    <div>OpenAI Chat: POST {window.location.origin}{gateway.endpoints.openaiChatCompletions}</div>
                    <div>Anthropic Messages: POST {window.location.origin}{gateway.endpoints.anthropicMessages}</div>
                    <div>Models List: GET {window.location.origin}{gateway.endpoints.models} ({gateway.modelCount})</div>
                  </div>
                )}
              </div>
            </div>
          ) : tab === "sync" ? (
            <div className="space-y-3 text-xs">
              <div
                className="rounded-xl border p-4"
                style={{ borderColor: "var(--border-subtle)", backgroundColor: "var(--bg-elevated)" }}
              >
                <div className="text-sm font-semibold">
                  {isEn ? "Zero-Plaintext E2EE Multi-Machine Sync" : "零明文端到端加密（E2EE）多机同步"}
                </div>
                <p className="mt-1 text-[11px]" style={{ color: "var(--text-secondary)" }}>
                  {syncStatus
                    ? `AES-256-GCM + scrypt · ${syncStatus.roomCount} rooms · rev=${syncStatus.lastRevision || "none"}`
                    : ""}
                </p>
                <div className="mt-3 flex gap-2">
                  <input
                    type="password"
                    value={syncPassphrase}
                    onChange={(e) => setSyncPassphrase(e.target.value)}
                    placeholder={isEn ? "Enter E2EE passphrase (>= 6 chars)" : "输入端到端加密口令（至少 6 位）"}
                    className="flex-1 rounded-lg border px-3 py-1.5 text-xs outline-none"
                    style={{
                      backgroundColor: "var(--bg-surface)",
                      borderColor: "var(--border-subtle)",
                      color: "var(--text-primary)",
                    }}
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const res = await expansionApi.encryptSyncSnapshot(syncPassphrase);
                        const blob = new Blob([JSON.stringify(res.envelope, null, 2)], { type: "application/json" });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement("a");
                        a.href = url;
                        a.download = `tedcub-sync-${Date.now()}.e2ee.json`;
                        a.click();
                        URL.revokeObjectURL(url);
                        toast.success(isEn ? "Encrypted snapshot exported" : "已导出 E2EE 加密同步包");
                        void loadTab("sync");
                      } catch (err) {
                        toast.error((err as Error).message);
                      }
                    }}
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
                  >
                    {isEn ? "Export Encrypted" : "导出加密包"}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex gap-2">
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void loadTab("search");
                  }}
                  placeholder="from:@agent has:artifact after:2026-12-01 model:claude"
                  className="flex-1 rounded-lg border px-3 py-1.5 font-mono text-xs outline-none"
                  style={{
                    backgroundColor: "var(--bg-elevated)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--text-primary)",
                  }}
                />
                <button
                  type="button"
                  onClick={() => void loadTab("search")}
                  className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
                >
                  {isEn ? "Filter" : "检索"}
                </button>
              </div>
              <div className="space-y-2">
                {searchHits.map((h) => (
                  <button
                    key={`${h.roomId}-${h.messageId}`}
                    type="button"
                    onClick={() => {
                      onSelectRoom?.(h.roomId);
                      onClose();
                    }}
                    className="block w-full rounded-xl border p-2.5 text-left transition hover:border-blue-500/60"
                    style={{ borderColor: "var(--border-subtle)", backgroundColor: "var(--bg-elevated)" }}
                  >
                    <div className="flex items-center justify-between text-[11px]" style={{ color: "var(--text-secondary)" }}>
                      <span className="font-semibold" style={{ color: "var(--text-primary)" }}>
                        {h.roomName} · {h.senderName || h.role}
                      </span>
                      <span>{new Date(h.createdAt).toLocaleString()}</span>
                    </div>
                    <div className="mt-1 line-clamp-2 text-xs">{h.excerpt}</div>
                  </button>
                ))}
                {searchHits.length === 0 && (
                  <div className="py-6 text-center text-xs" style={{ color: "var(--text-secondary)" }}>
                    {isEn ? "No matching messages." : "暂无匹配消息。"}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
