import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Copy,
  EyeOff,
  Palette,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import {
  evolutionProbes,
  type EvolutionCategory,
  type EvolutionProposal,
} from "../utils/evolution-probes";

export interface EvolutionInboxModalProps {
  open: boolean;
  isEn: boolean;
  onClose: () => void;
  onSendToAi?: (prompt: string) => void;
}

const CAT_LABELS: Array<{ id: EvolutionCategory | "all"; zh: string; en: string }> = [
  { id: "all", zh: "全部建议", en: "All" },
  { id: "theme", zh: "主题视觉", en: "Theme/UI" },
  { id: "perf", zh: "性能卡顿", en: "Perf" },
  { id: "error", zh: "运行异常", en: "Errors" },
  { id: "ux", zh: "交互摩擦", en: "UX Friction" },
];

export const EvolutionInboxModal: React.FC<EvolutionInboxModalProps> = ({
  open,
  isEn,
  onClose,
  onSendToAi,
}) => {
  const [proposals, setProposals] = useState<EvolutionProposal[]>(() => evolutionProbes.list());
  const [catFilter, setCatFilter] = useState<EvolutionCategory | "all">("all");
  const [showIgnored, setShowIgnored] = useState(false);

  useEffect(() => {
    return evolutionProbes.subscribe(setProposals);
  }, []);

  const filtered = useMemo(() => {
    return proposals.filter((p) => {
      if (!showIgnored && p.status === "ignored") return false;
      if (catFilter !== "all" && p.category !== catFilter) return false;
      return true;
    });
  }, [catFilter, proposals, showIgnored]);

  const openCount = useMemo(() => proposals.filter((p) => p.status === "open").length, [proposals]);

  if (!open) return null;

  const handleScanNow = () => {
    const found = evolutionProbes.scanCurrentPageThemeAndLayout();
    toast.success(
      found > 0
        ? isEn
          ? `Found ${found} UI/theme issue(s) on current view`
          : `自检完成：发现 ${found} 项当前视图主题/对比度优化建议`
        : isEn
          ? "Current view passed theme & contrast self-check"
          : "当前视图通过主题与对比度自检，未发现异常",
    );
  };

  return (
    <div
      className="fixed inset-0 z-[130] flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="flex h-[min(82vh,720px)] w-[min(860px,95vw)] flex-col overflow-hidden rounded-2xl border shadow-2xl"
        style={{
          backgroundColor: "var(--tc-surface-elevated)",
          borderColor: "var(--tc-border)",
          color: "var(--tc-ink)",
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between gap-2 border-b px-4 py-3"
          style={{ borderColor: "var(--tc-border)" }}
        >
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-500/15 text-blue-500">
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <div className="flex items-center gap-2 text-[14px] font-semibold">
                <span>{isEn ? "Runtime Self-Evolution Inbox" : "运行时自进化建议箱"}</span>
                <span className="rounded-full bg-blue-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-blue-500">
                  {openCount} {isEn ? "open" : "待处理"}
                </span>
              </div>
              <div className="text-[11px]" style={{ color: "var(--tc-ink-muted)" }}>
                {isEn
                  ? "Local zero-token probes detect theme contrast, lag, errors & UX friction. Human approval required before any code change."
                  : "本地零 Token 无感探针自动采集主题对比度、卡顿、异常与交互摩擦；所有改代码建议须经你授权派发。"}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleScanNow}
              className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-[11.5px] font-medium text-white hover:bg-blue-700"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {isEn ? "Scan Current View" : "立即体检当前页"}
            </button>
            <button
              type="button"
              onClick={() => {
                evolutionProbes.clearAll();
                toast.info(isEn ? "Cleared evolution log" : "已清空建议记录");
              }}
              className="rounded-lg border p-1.5 hover:bg-rose-500/10 hover:text-rose-500"
              style={{ borderColor: "var(--tc-border)" }}
              title={isEn ? "Clear all" : "清空记录"}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 opacity-70 hover:opacity-100"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Category Filter Strip */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-[11.5px]"
          style={{ borderColor: "var(--tc-border)", backgroundColor: "var(--tc-surface-subtle)" }}
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {CAT_LABELS.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCatFilter(c.id)}
                className="rounded-lg px-2.5 py-1 font-medium transition"
                style={{
                  backgroundColor: catFilter === c.id ? "var(--tc-accent)" : "transparent",
                  color: catFilter === c.id ? "#ffffff" : "var(--tc-ink-muted)",
                }}
              >
                {isEn ? c.en : c.zh}
              </button>
            ))}
          </div>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px]" style={{ color: "var(--tc-ink-muted)" }}>
            <input
              type="checkbox"
              checked={showIgnored}
              onChange={(e) => setShowIgnored(e.target.checked)}
            />
            {isEn ? "Show ignored" : "显示已忽略"}
          </label>
        </div>

        {/* Proposal List */}
        <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-4">
          {filtered.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 py-12 text-center">
              <CheckCircle2 className="h-9 w-9 text-emerald-500/80" />
              <div className="text-[13px] font-medium">
                {isEn ? "System healthy — no open improvement proposals" : "系统运行健康，暂无待处理的优化建议"}
              </div>
              <div className="max-w-md text-[11.5px]" style={{ color: "var(--tc-ink-muted)" }}>
                {isEn
                  ? "Probes run silently in the background. Click 'Scan Current View' anytime to audit active modals and theme contrast."
                  : "后台探针正在静默运行。你也可以随时点击右上角「立即体检当前页」扫描可见界面与皮肤对比度。"}
              </div>
            </div>
          ) : (
            filtered.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border p-3.5 transition"
                style={{
                  backgroundColor: "var(--tc-surface)",
                  borderColor: "var(--tc-border)",
                  opacity: item.status === "ignored" ? 0.55 : 1,
                }}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                        item.severity === "P0"
                          ? "bg-rose-500/15 text-rose-500"
                          : item.severity === "P1"
                            ? "bg-amber-500/15 text-amber-500"
                            : "bg-sky-500/15 text-sky-500"
                      }`}
                    >
                      {item.severity}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px]" style={{ color: "var(--tc-ink-muted)" }}>
                      {item.category === "theme" ? (
                        <Palette className="h-3 w-3" />
                      ) : item.category === "perf" ? (
                        <Zap className="h-3 w-3" />
                      ) : item.category === "error" ? (
                        <AlertTriangle className="h-3 w-3" />
                      ) : (
                        <Activity className="h-3 w-3" />
                      )}
                      {item.occurrences}x
                    </span>
                    <span className="text-[12.5px] font-semibold">
                      {isEn ? item.titleEn : item.title}
                    </span>
                  </div>
                  <span className="font-mono text-[10px]" style={{ color: "var(--tc-ink-muted)" }}>
                    {new Date(item.updatedAt).toLocaleTimeString()}
                  </span>
                </div>

                <div
                  className="mt-2 rounded-lg border px-2.5 py-1.5 font-mono text-[11px] break-all"
                  style={{
                    backgroundColor: "var(--tc-surface-subtle)",
                    borderColor: "var(--tc-border)",
                    color: "var(--tc-ink-muted)",
                  }}
                >
                  {item.evidence}
                </div>

                <div className="mt-2 text-[11.5px] leading-relaxed">
                  <span className="font-semibold">{isEn ? "Suggested Fix: " : "优化建议："}</span>
                  {isEn ? item.recommendationEn : item.recommendation}
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {onSendToAi && (
                    <button
                      type="button"
                      onClick={() => {
                        evolutionProbes.setStatus(item.id, "dispatched");
                        onSendToAi(item.promptForAi);
                        onClose();
                        toast.success(isEn ? "Dispatched fix brief to AI composer" : "已将诊断与修复指令发送到 AI 输入框");
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-700"
                    >
                      <Send className="h-3 w-3" />
                      {isEn ? "Send to AI to Fix" : "一键交给 AI 修复"}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(item.promptForAi);
                        toast.success(isEn ? "Copied diagnostic prompt" : "已复制诊断单");
                      } catch {
                        toast.error(isEn ? "Copy failed" : "复制失败");
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px]"
                    style={{ borderColor: "var(--tc-border)" }}
                  >
                    <Copy className="h-3 w-3" />
                    {isEn ? "Copy Brief" : "复制诊断单"}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      evolutionProbes.setStatus(item.id, item.status === "ignored" ? "open" : "ignored")
                    }
                    className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px]"
                    style={{ borderColor: "var(--tc-border)", color: "var(--tc-ink-muted)" }}
                  >
                    <EyeOff className="h-3 w-3" />
                    {item.status === "ignored"
                      ? isEn ? "Restore" : "恢复"
                      : isEn ? "Ignore" : "忽略此类"}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
