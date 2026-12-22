import React from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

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
  message: string;
  stack: string;
  showDetails: boolean;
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
    message: "",
    stack: "",
    showDetails: false,
  };

  static getDerivedStateFromError(error: Error): Partial<PaneErrorBoundaryState> {
    return {
      hasError: true,
      message: error?.message || "Unexpected rendering error",
      stack: error?.stack || "",
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error(`[Tedcub:PaneErrorBoundary:${this.props.paneLabel}]`, error, info?.componentStack);
    if (info?.componentStack && !this.state.stack.includes(info.componentStack)) {
      this.setState({ stack: `${error?.stack || ""}\n${info.componentStack}`.trim() });
    }
  }

  componentDidUpdate(prevProps: PaneErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, message: "", stack: "", showDetails: false });
    }
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, message: "", stack: "", showDetails: false });
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }
    const { isEn = false, paneLabel, compact = false } = this.props;
    return (
      <div
        role="alert"
        className={`flex h-full w-full flex-col items-center justify-center bg-slate-50/70 text-center ${
          compact ? "p-4" : "p-6"
        }`}
      >
        <div className="flex max-w-sm flex-col items-center rounded-2xl border border-amber-200/80 bg-white px-5 py-4 shadow-xs">
          <div className="mb-2.5 flex h-9 w-9 items-center justify-center rounded-full bg-amber-50 text-amber-600">
            <AlertTriangle className="h-4.5 w-4.5" />
          </div>
          <h3 className="text-[13px] font-semibold text-slate-900">
            {isEn ? `${paneLabel} ran into an error` : `「${paneLabel}」面板发生异常`}
          </h3>
          <p className="mt-1 text-[11.5px] leading-relaxed text-slate-500">
            {isEn
              ? "Other panels and chats remain unaffected. You can retry mounting this panel."
              : "其他面板与对话不受影响，可点击下方按钮尝试重新加载本面板。"}
          </p>
          {this.state.message && (
            <p className="mt-2 max-w-full truncate rounded-md bg-slate-100 px-2 py-1 font-mono text-[10.5px] text-slate-600">
              {this.state.message}
            </p>
          )}
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={this.handleReset}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-[11.5px] font-medium text-white transition hover:bg-slate-800"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{isEn ? "Retry" : "重试挂载"}</span>
            </button>
            {this.state.stack && (
              <button
                type="button"
                onClick={() => this.setState((s) => ({ showDetails: !s.showDetails }))}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px] text-slate-600 transition hover:bg-slate-50"
              >
                {this.state.showDetails
                  ? isEn
                    ? "Hide details"
                    : "收起详情"
                  : isEn
                    ? "Details"
                    : "查看详情"}
              </button>
            )}
          </div>
          {this.state.showDetails && this.state.stack && (
            <pre className="mt-3 max-h-40 w-full overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-2 text-left font-mono text-[10px] leading-relaxed text-slate-600">
              {this.state.stack}
            </pre>
          )}
        </div>
      </div>
    );
  }
}
