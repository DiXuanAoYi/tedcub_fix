import React from "react";
import { AlertTriangle, Check, Copy, RefreshCw, RotateCcw } from "lucide-react";
import { attemptChunkAutoReload, isDynamicImportChunkError } from "../utils/chunk-recovery";
import { evolutionProbes } from "../utils/evolution-probes";

const PANE_CRASH_LOG_KEY = "tedcub_last_pane_crashes_v1";

interface PaneErrorBoundaryProps {
  /** Human-readable panel name shown in fallback card. */
  paneLabel: string;
  /** Optional key that resets the error state when changed (e.g. active tab id or room id). */
  resetKey?: string | number | null;
  isEn?: boolean;
  compact?: boolean;
  children: React.ReactNode;
}

interface PaneErrorBoundaryState {
  hasError: boolean;
  isChunkError: boolean;
  autoReloading: boolean;
  message: string;
  stack: string;
  showDetails: boolean;
  copied: boolean;
  retryEpoch: number;
}

function recordPaneCrashLocally(entry: {
  at: string;
  paneLabel: string;
  message: string;
  stack: string;
}): void {
  try {
    const raw = window.localStorage.getItem(PANE_CRASH_LOG_KEY);
    const prev = raw ? (JSON.parse(raw) as unknown[]) : [];
    const list = Array.isArray(prev) ? prev : [];
    list.unshift(entry);
    window.localStorage.setItem(PANE_CRASH_LOG_KEY, JSON.stringify(list.slice(0, 10)));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Isolated error boundary for right-pane tabs, drawers, and secondary panels
 * so a single widget crash never whites out or resets the entire desktop window.
 */
export class PaneErrorBoundary extends React.Component<
  PaneErrorBoundaryProps,
  PaneErrorBoundaryState
> {
  state: PaneErrorBoundaryState = {
    hasError: false,
    isChunkError: false,
    autoReloading: false,
    message: "",
    stack: "",
    showDetails: false,
    copied: false,
    retryEpoch: 0,
  };

  static getDerivedStateFromError(error: Error): Partial<PaneErrorBoundaryState> {
    const isChunk = isDynamicImportChunkError(error);
    return {
      hasError: true,
      isChunkError: isChunk,
      message: error?.message || "Unexpected rendering error",
      stack: error?.stack || "",
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    const fullStack = [error?.stack || "", info?.componentStack || ""].filter(Boolean).join("\n").trim();
    console.error(`[Tedcub:PaneErrorBoundary:${this.props.paneLabel}]`, error, info?.componentStack);

    if (isDynamicImportChunkError(error)) {
      const triggered = attemptChunkAutoReload(`pane:${this.props.paneLabel}`);
      if (triggered) {
        this.setState({ isChunkError: true, autoReloading: true });
        return;
      }
      this.setState({
        isChunkError: true,
        autoReloading: false,
        stack: fullStack || this.state.stack,
      });
      return;
    }

    if (info?.componentStack && !this.state.stack.includes(info.componentStack)) {
      this.setState({ stack: fullStack });
    }

    const msg = error?.message || "Unexpected rendering error";
    recordPaneCrashLocally({
      at: new Date().toISOString(),
      paneLabel: this.props.paneLabel,
      message: msg,
      stack: fullStack.slice(0, 2500),
    });

    try {
      const shortSig = msg.replace(/\s+/g, " ").trim().slice(0, 72);
      evolutionProbes.record({
        fingerprint: `pane-crash:${this.props.paneLabel}:${shortSig}`,
        source: "frontend_probe",
        category: "error",
        severity: "P1",
        title: `面板渲染异常 (${this.props.paneLabel})`,
        titleEn: `Pane render error (${this.props.paneLabel})`,
        evidence: `pane=${this.props.paneLabel}, message=${msg}`,
        stack: fullStack.slice(0, 2500),
        recommendation: `检查「${this.props.paneLabel}」面板组件的空值防御、Hook 顺序与状态同步逻辑。`,
        recommendationEn: `Inspect null guards, hook ordering, and state sync inside "${this.props.paneLabel}".`,
        promptForAi: `「${this.props.paneLabel}」面板发生渲染异常：${msg}。请根据错误堆栈定位并修复根因。`,
      });
    } catch {
      // never throw from error reporting
    }
  }

  componentDidUpdate(prevProps: PaneErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState((s) => ({
        hasError: false,
        isChunkError: false,
        autoReloading: false,
        message: "",
        stack: "",
        showDetails: false,
        copied: false,
        retryEpoch: s.retryEpoch + 1,
      }));
    }
  }

  private handleReset = (): void => {
    if (this.state.isChunkError) {
      window.location.reload();
      return;
    }
    this.setState((s) => ({
      hasError: false,
      isChunkError: false,
      autoReloading: false,
      message: "",
      stack: "",
      showDetails: false,
      copied: false,
      retryEpoch: s.retryEpoch + 1,
    }));
  };

  private handleCopyError = (): void => {
    const payload = `[Pane: ${this.props.paneLabel}]\n${this.state.message}\n\n${this.state.stack}`.trim();
    try {
      void navigator.clipboard?.writeText(payload);
      this.setState({ copied: true });
      window.setTimeout(() => {
        this.setState({ copied: false });
      }, 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return <React.Fragment key={this.state.retryEpoch}>{this.props.children}</React.Fragment>;
    }
    const { isEn = false, paneLabel, compact = false } = this.props;
    const { isChunkError, autoReloading } = this.state;

    return (
      <div
        role="alert"
        className={`flex h-full w-full flex-col items-center justify-center text-center ${
          compact ? "p-4" : "p-6"
        }`}
        style={{ background: "var(--tc-surface-subtle, rgba(248,250,252,0.7))" }}
      >
        <div
          className="flex max-w-md flex-col items-center rounded-2xl border px-5 py-4 shadow-sm"
          style={{
            background: "var(--tc-surface, #ffffff)",
            borderColor: "var(--tc-border, rgba(251,191,36,0.5))",
            color: "var(--tc-ink, #0f172a)",
          }}
        >
          <div className="mb-2.5 flex h-9 w-9 items-center justify-center rounded-full bg-amber-500/15 text-amber-500">
            {autoReloading ? (
              <RefreshCw className="h-4.5 w-4.5 animate-spin" />
            ) : (
              <AlertTriangle className="h-4.5 w-4.5" />
            )}
          </div>
          <h3 className="text-[13px] font-semibold">
            {autoReloading
              ? isEn
                ? "Refreshing updated resources…"
                : "检测到前端资源已更新，正在自动刷新…"
              : isChunkError
                ? isEn
                  ? `${paneLabel} needs a page refresh`
                  : `「${paneLabel}」需要刷新以加载最新版本`
                : isEn
                  ? `${paneLabel} ran into an error`
                  : `「${paneLabel}」面板发生异常`}
          </h3>
          <p
            className="mt-1 text-[11.5px] leading-relaxed"
            style={{ color: "var(--tc-ink-muted, #64748b)" }}
          >
            {autoReloading
              ? isEn
                ? "The app bundle was updated in the background. Reloading cleanly now."
                : "本地资源已完成热更新，正在重新加载最新界面。"
              : isChunkError
                ? isEn
                  ? "A background update replaced this panel's script bundle. Reload the window to restore it."
                  : "后台热更新或版本切换替换了旧的面板脚本，点击「刷新页面」即可恢复正常。"
                : isEn
                  ? "Other panels and chats remain unaffected. You can retry mounting this panel."
                  : "其他面板与对话不受影响，可点击下方按钮尝试重新加载本面板。"}
          </p>
          {this.state.message && !autoReloading && (
            <p
              className="mt-2 max-w-full break-all rounded-md px-2.5 py-1 font-mono text-[10.5px]"
              style={{
                background: "var(--tc-surface-subtle, rgba(148,163,184,0.12))",
                color: "var(--tc-ink-muted, #475569)",
              }}
            >
              {this.state.message}
            </p>
          )}
          {!autoReloading && (
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              {isChunkError ? (
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[11.5px] font-medium transition"
                  style={{
                    background: "var(--tc-accent-bg, #0f172a)",
                    color: "var(--tc-accent-ink, #ffffff)",
                    borderColor: "var(--tc-accent-border, transparent)",
                  }}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>{isEn ? "Reload Page" : "刷新页面"}</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={this.handleReset}
                    className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[11.5px] font-medium transition"
                    style={{
                      background: "var(--tc-accent-bg, #0f172a)",
                      color: "var(--tc-accent-ink, #ffffff)",
                      borderColor: "var(--tc-accent-border, transparent)",
                    }}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>{isEn ? "Retry" : "重试挂载"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                    className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11.5px] transition hover:opacity-80"
                    style={{
                      background: "var(--tc-surface-subtle, transparent)",
                      borderColor: "var(--tc-border, #e2e8f0)",
                      color: "var(--tc-ink, #334155)",
                    }}
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>{isEn ? "Reload" : "刷新页面"}</span>
                  </button>
                </>
              )}
              {this.state.stack && (
                <>
                  <button
                    type="button"
                    onClick={() => this.setState((s) => ({ showDetails: !s.showDetails }))}
                    className="rounded-lg border px-2.5 py-1.5 text-[11.5px] transition hover:opacity-80"
                    style={{
                      background: "var(--tc-surface-subtle, transparent)",
                      borderColor: "var(--tc-border, #e2e8f0)",
                      color: "var(--tc-ink-muted, #475569)",
                    }}
                  >
                    {this.state.showDetails
                      ? isEn
                        ? "Hide details"
                        : "收起详情"
                      : isEn
                        ? "Details"
                        : "查看详情"}
                  </button>
                  <button
                    type="button"
                    onClick={this.handleCopyError}
                    className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11.5px] transition hover:opacity-80"
                    style={{
                      background: "var(--tc-surface-subtle, transparent)",
                      borderColor: "var(--tc-border, #e2e8f0)",
                      color: "var(--tc-ink-muted, #475569)",
                    }}
                  >
                    {this.state.copied ? (
                      <Check className="h-3 w-3 text-emerald-500" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    <span>
                      {this.state.copied
                        ? isEn
                          ? "Copied"
                          : "已复制"
                        : isEn
                          ? "Copy"
                          : "复制报错"}
                    </span>
                  </button>
                </>
              )}
            </div>
          )}
          {this.state.showDetails && this.state.stack && !autoReloading && (
            <pre
              className="mt-3 max-h-40 w-full overflow-auto rounded-lg border p-2 text-left font-mono text-[10px] leading-relaxed"
              style={{
                background: "var(--tc-surface-subtle, #f8fafc)",
                borderColor: "var(--tc-border, #e2e8f0)",
                color: "var(--tc-ink-muted, #475569)",
              }}
            >
              {this.state.stack}
            </pre>
          )}
        </div>
      </div>
    );
  }
}
