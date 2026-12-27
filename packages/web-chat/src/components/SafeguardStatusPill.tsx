import React from "react";
import { Shield, ShieldAlert, ShieldCheck } from "lucide-react";

export function SafeguardStatusPill({
  activeFamilyLabel = "通用",
  isScopedActive = true,
  enabled,
  riskScore,
  onClick,
}: {
  activeFamilyLabel?: string;
  isScopedActive?: boolean;
  enabled: boolean;
  riskScore: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={
        isScopedActive
          ? `检验：${activeFamilyLabel} 13 维防封安检预警与配置（通用/DeepSeek/Codex/Claude/Gemini/Grok）`
          : "检验：多模型防封安检 / 支付体检 / 网络环境 / 审计（当前设为仅 Claude 通道生效）"
      }
      className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-full border px-2.5 text-[11.5px] font-medium transition ${
        !isScopedActive
          ? "border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800"
          : !enabled
            ? "border-amber-200 bg-amber-50 text-amber-700"
            : riskScore >= 40
              ? "border-red-300 bg-red-50 text-red-700"
              : riskScore > 0
                ? "border-amber-300 bg-amber-50 text-amber-800"
                : "border-emerald-200 bg-emerald-50/80 text-emerald-700 hover:bg-emerald-100/70"
      }`}
    >
      {isScopedActive && enabled ? (
        riskScore >= 40 ? (
          <ShieldAlert className="h-3.5 w-3.5" />
        ) : (
          <ShieldCheck className="h-3.5 w-3.5" />
        )
      ) : (
        <Shield className="h-3.5 w-3.5" />
      )}
      <span>{riskScore > 0 ? `检验:${riskScore}` : "检验"}</span>
    </button>
  );
}
