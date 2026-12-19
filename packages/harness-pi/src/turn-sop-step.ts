/**
 * P6-C: SOP activation step view assembly (pure).
 *
 * Extracted from ChatSopEngine.sendMessage so the activation banner text (title / detail /
 * outputPreview) can be unit-tested without constructing an engine.
 */
import path from "node:path";
import type { SopActivationSummary } from "@chat-sop/sop-kernel";

export interface SopActivationStepView {
  title: string;
  detail: string;
  outputPreview?: string;
}

export function buildSopDetail(sopActivation: SopActivationSummary, isZhUi: boolean): string {
  return sopActivation.mode === "fast_path"
    ? isZhUi
      ? `单文件快车道直达（0ms · 保留 ${sopActivation.inhibitedCount} 条 [x] 硬护栏）`
      : `Single-file Fast-Path (0ms · ${sopActivation.inhibitedCount} [x] guards active)`
    : sopActivation.mode === "matched"
      ? isZhUi
        ? `命中 ${sopActivation.matchedMasterId} (score ${sopActivation.matchScore ?? "-"} · ${sopActivation.unitsCount} 单元 · ${sopActivation.fieldNotesCount} 条经验)`
        : `Matched ${sopActivation.matchedMasterId} (score ${sopActivation.matchScore ?? "-"} · ${sopActivation.unitsCount} units · ${sopActivation.fieldNotesCount} notes)`
      : sopActivation.mode === "catalog"
        ? isZhUi
          ? `护栏就绪（${sopActivation.inhibitedCount} 条硬抑制 · ${sopActivation.coolingCount} 条冷却 · v${sopActivation.coreVersion || "0.3"}）`
          : `Guardrails ready (${sopActivation.inhibitedCount} inhibited · ${sopActivation.coolingCount} cooling · v${sopActivation.coreVersion || "0.3"})`
        : isZhUi
          ? `本地沙盒护栏（${sopActivation.inhibitedCount} 条硬抑制）`
          : `Local sandbox guardrails (${sopActivation.inhibitedCount} inhibited)`;
}

export function buildSopPreviewLines(sopActivation: SopActivationSummary, isZhUi: boolean): string[] {
  const sopPreviewLines: string[] = [];
  if (sopActivation.matchedMasterTitle) {
    sopPreviewLines.push(`Master: ${sopActivation.matchedMasterTitle} [gate=${sopActivation.gate || "auto"}]`);
  }
  if (sopActivation.units && sopActivation.units.length > 0) {
    sopPreviewLines.push(`Units: ${sopActivation.units.map((u) => u.ref).join(", ")}`);
  }
  if (sopActivation.inhibitedTargets && sopActivation.inhibitedTargets.length > 0) {
    sopPreviewLines.push(`${isZhUi ? "硬抑制" : "Inhibited"} [x]: ${sopActivation.inhibitedTargets.join(", ")}`);
  }
  if (sopActivation.coolingTargets && sopActivation.coolingTargets.length > 0) {
    sopPreviewLines.push(`${isZhUi ? "冷却中" : "Cooling"} [~]: ${sopActivation.coolingTargets.slice(0, 4).join(" / ")}`);
  }
  if (sopActivation.checkReqTargets && sopActivation.checkReqTargets.length > 0) {
    sopPreviewLines.push(`${isZhUi ? "前置门控" : "Check-req"} [!]: ${sopActivation.checkReqTargets.slice(0, 4).join(" / ")}`);
  }
  return sopPreviewLines;
}

export function buildSopActivationStepView(sopActivation: SopActivationSummary, isZhUi: boolean): SopActivationStepView {
  const sopPreviewLines = buildSopPreviewLines(sopActivation, isZhUi);
  return {
    title:
      sopActivation.mode === "fast_path"
        ? `${isZhUi ? "单文件快车道" : "Single-file Fast-Path"} · ${path.basename(sopActivation.fastPathTarget || "file")}`
        : sopActivation.mode === "matched"
          ? `${isZhUi ? "SOP 稀疏激活" : "SOP Activated"} · ${sopActivation.matchedMasterId}`
          : isZhUi
            ? "SOP 避坑护栏嗅探"
            : "SOP guardrail check",
    detail: buildSopDetail(sopActivation, isZhUi),
    outputPreview: sopPreviewLines.join("\n") || undefined,
  };
}
