export interface DiffLineItem {
  type: "context" | "added" | "removed";
  oldLine?: number;
  newLine?: number;
  text: string;
}

export interface DiffRangeBounds {
  start: number;
  end: number;
}

export interface DiffLineAnnotation {
  id: string;
  filePath: string;
  side: "old" | "new" | "mixed";
  lineNumber: number;
  endLineNumber?: number;
  startIdx?: number;
  endIdx?: number;
  lineCount?: number;
  rangeLabel?: string;
  lineText: string;
  contextSnippet: string;
  comment: string;
  diffSignature: string;
  createdAt: number;
}

export interface DiffSelectionSummary {
  side: "old" | "new" | "mixed";
  startLine: number;
  endLine: number;
  lineCount: number;
  rangeLabel: string;
  diffSnippet: string;
  previewText: string;
}

export function getBaseFileName(filePath: string): string {
  return filePath.replace(/\\/g, "/").split("/").pop() || filePath;
}

export function computeDiffSignature(lines: DiffLineItem[]): string {
  let h = 2166136261;
  for (let i = 0; i < lines.length; i += 1) {
    const s = `${lines[i].type}:${lines[i].oldLine ?? ""}:${lines[i].newLine ?? ""}:${lines[i].text}`;
    for (let j = 0; j < s.length; j += 1) {
      h ^= s.charCodeAt(j);
      h = Math.imul(h, 16777619);
    }
  }
  return `${lines.length}_${(h >>> 0).toString(16)}`;
}

export function formatDiffLine(item: DiffLineItem): string {
  const sign = item.type === "added" ? "+" : item.type === "removed" ? "-" : " ";
  return `${sign} ${item.text}`;
}

export function buildContextSnippet(lines: DiffLineItem[], idx: number): string {
  const start = Math.max(0, idx - 2);
  const end = Math.min(lines.length - 1, idx + 2);
  const out: string[] = [];
  for (let i = start; i <= end; i += 1) {
    const it = lines[i];
    const sign = it.type === "added" ? "+" : it.type === "removed" ? "-" : " ";
    const marker = i === idx ? ">>" : "  ";
    out.push(`${marker}${sign} ${it.text}`);
  }
  return out.join("\n");
}

export function summarizeDiffRange(
  lines: DiffLineItem[],
  bounds: DiffRangeBounds,
): DiffSelectionSummary | null {
  const start = Math.max(0, Math.min(bounds.start, bounds.end));
  const end = Math.min(lines.length - 1, Math.max(bounds.start, bounds.end));
  if (lines.length === 0 || start > end) return null;

  const selected = lines.slice(start, end + 1);
  if (selected.length === 0) return null;

  const hasRemoved = selected.some((it) => it.type === "removed");
  const hasNewSide = selected.some((it) => it.type !== "removed");
  const newNos = selected
    .map((it) => it.newLine)
    .filter((n): n is number => typeof n === "number");
  const oldNos = selected
    .map((it) => it.oldLine)
    .filter((n): n is number => typeof n === "number");

  let side: "old" | "new" | "mixed";
  if (hasRemoved && hasNewSide) {
    side = "mixed";
  } else if (hasRemoved) {
    side = "old";
  } else {
    side = "new";
  }

  let startLine: number;
  let endLine: number;
  let rangeLabel: string;

  if (side === "old") {
    startLine = oldNos.length > 0 ? Math.min(...oldNos) : start + 1;
    endLine = oldNos.length > 0 ? Math.max(...oldNos) : end + 1;
    rangeLabel = startLine === endLine ? `OLD L${startLine}` : `OLD L${startLine}–L${endLine}`;
  } else if (newNos.length > 0) {
    startLine = Math.min(...newNos);
    endLine = Math.max(...newNos);
    rangeLabel = startLine === endLine ? `L${startLine}` : `L${startLine}–L${endLine}`;
  } else if (oldNos.length > 0) {
    startLine = Math.min(...oldNos);
    endLine = Math.max(...oldNos);
    rangeLabel = startLine === endLine ? `OLD L${startLine}` : `OLD L${startLine}–L${endLine}`;
  } else {
    startLine = start + 1;
    endLine = end + 1;
    rangeLabel = startLine === endLine ? `L${startLine}` : `L${startLine}–L${endLine}`;
  }

  const diffSnippet = selected.map(formatDiffLine).join("\n");
  const previewText = selected.map((it) => it.text).join("\n");

  return {
    side,
    startLine,
    endLine,
    lineCount: selected.length,
    rangeLabel,
    diffSnippet,
    previewText,
  };
}

export function getAnnotationRangeLabel(ann: DiffLineAnnotation): string {
  if (ann.rangeLabel) return ann.rangeLabel;
  const prefix = ann.side === "old" ? "OLD " : "";
  if (ann.endLineNumber && ann.endLineNumber !== ann.lineNumber) {
    return `${prefix}L${ann.lineNumber}–L${ann.endLineNumber}`;
  }
  return `${prefix}L${ann.lineNumber}`;
}

export function isMultiLineAnnotation(ann: DiffLineAnnotation): boolean {
  if (typeof ann.lineCount === "number" && ann.lineCount > 1) return true;
  if (typeof ann.startIdx === "number" && typeof ann.endIdx === "number" && ann.endIdx > ann.startIdx) {
    return true;
  }
  if (typeof ann.endLineNumber === "number" && ann.endLineNumber > ann.lineNumber) return true;
  return false;
}

export function formatSingleLineQuote(filePath: string, item: DiffLineItem, isEn = false): string {
  const baseName = getBaseFileName(filePath);
  const isRemoved = item.type === "removed";
  const ln = isRemoved ? (item.oldLine ?? 1) : (item.newLine ?? item.oldLine ?? 1);
  const label = isRemoved ? `OLD L${ln}` : `L${ln}`;
  const header = isEn ? `Regarding \`${baseName}:${label}\`:` : `关于 \`${baseName}:${label}\`：`;
  return `${header}\n\`\`\`diff\n${formatDiffLine(item)}\n\`\`\`\n`;
}

export function formatRangeQuote(
  filePath: string,
  lines: DiffLineItem[],
  bounds: DiffRangeBounds,
  isEn = false,
): string | null {
  const summary = summarizeDiffRange(lines, bounds);
  if (!summary) return null;
  const baseName = getBaseFileName(filePath);
  const countSuffix =
    summary.lineCount > 1
      ? isEn
        ? ` (${summary.lineCount} lines)`
        : `（共 ${summary.lineCount} 行）`
      : "";
  const header = isEn
    ? `Regarding \`${baseName}:${summary.rangeLabel}\`${countSuffix}:`
    : `关于 \`${baseName}:${summary.rangeLabel}\`${countSuffix}：`;
  return `${header}\n\`\`\`diff\n${summary.diffSnippet}\n\`\`\`\n`;
}

export function formatRangeEditInstruction(
  filePath: string,
  lines: DiffLineItem[],
  bounds: DiffRangeBounds,
  comment: string,
  isEn = false,
): string | null {
  const trimmed = comment.trim();
  if (!trimmed) return null;
  const summary = summarizeDiffRange(lines, bounds);
  if (!summary) return null;
  const header = isEn
    ? `Only change \`${filePath}\` ${summary.rangeLabel} (${summary.lineCount} line${summary.lineCount > 1 ? "s" : ""} selected); leave everything else untouched.`
    : `请只修改 \`${filePath}\` 的 ${summary.rangeLabel}（选区共 ${summary.lineCount} 行），其余代码保持不动。`;
  return `${header}\n\n**${isEn ? "Requested change" : "修改意见"}**：${trimmed}\n\n\`\`\`diff\n${summary.diffSnippet}\n\`\`\`\n`;
}

export function formatAnnotationBatchPayload(
  filePath: string,
  annotations: DiffLineAnnotation[],
  isEn = false,
): string {
  const baseName = getBaseFileName(filePath);
  const header = isEn
    ? `Please address the following ${annotations.length} Diff review comment(s) on \`${filePath}\`:`
    : `请按以下 ${annotations.length} 条 Diff 审查批注修改 \`${filePath}\`：`;

  const body = annotations
    .map((ann, i) => {
      const rangeLabel = getAnnotationRangeLabel(ann);
      const multi = isMultiLineAnnotation(ann);
      const sideTag =
        ann.side === "old"
          ? isEn
            ? multi
              ? `removed lines, ${ann.lineCount ?? 2} lines`
              : "removed line"
            : multi
              ? `原删除行，共 ${ann.lineCount ?? 2} 行`
              : "原删除行"
          : ann.side === "mixed"
            ? isEn
              ? `diff range, ${ann.lineCount ?? 2} lines`
              : `多行变更选区，共 ${ann.lineCount ?? 2} 行`
            : isEn
              ? multi
                ? `new lines, ${ann.lineCount ?? 2} lines`
                : "new line"
              : multi
                ? `当前代码，共 ${ann.lineCount ?? 2} 行`
                : "当前行";
      const fenceLang = multi ? "diff" : "";
      return [
        `${i + 1}. \`${baseName}:${rangeLabel}\`（${sideTag}）`,
        `   - **${isEn ? "Requested change" : "修改意见"}**：${ann.comment}`,
        `   - **${isEn ? "Anchored code" : "锚定代码"}**：`,
        `\`\`\`${fenceLang}`,
        ann.contextSnippet || ann.lineText,
        "```",
      ].join("\n");
    })
    .join("\n\n");

  return `${header}\n\n${body}\n`;
}

export function formatSingleAnnotationQuote(ann: DiffLineAnnotation, isEn = false): string {
  return formatAnnotationBatchPayload(ann.filePath, [ann], isEn);
}

export function createRangeAnnotation(params: {
  filePath: string;
  lines: DiffLineItem[];
  bounds: DiffRangeBounds;
  comment: string;
  diffSignature: string;
  id?: string;
  createdAt?: number;
}): DiffLineAnnotation | null {
  const trimmed = params.comment.trim();
  if (!trimmed) return null;
  const startIdx = Math.max(0, Math.min(params.bounds.start, params.bounds.end));
  const endIdx = Math.min(params.lines.length - 1, Math.max(params.bounds.start, params.bounds.end));
  const summary = summarizeDiffRange(params.lines, { start: startIdx, end: endIdx });
  if (!summary) return null;

  const isSingle = startIdx === endIdx;
  return {
    id: params.id ?? `ann_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    filePath: params.filePath,
    side: summary.side,
    lineNumber: summary.startLine,
    endLineNumber: summary.endLine !== summary.startLine ? summary.endLine : undefined,
    startIdx,
    endIdx,
    lineCount: summary.lineCount,
    rangeLabel: summary.rangeLabel,
    lineText: summary.previewText,
    contextSnippet: isSingle ? buildContextSnippet(params.lines, startIdx) : summary.diffSnippet,
    comment: trimmed,
    diffSignature: params.diffSignature,
    createdAt: params.createdAt ?? Date.now(),
  };
}

export function matchAnnotationsForRow(
  annotations: DiffLineAnnotation[],
  idx: number,
  side: "old" | "new",
  lineNumber: number | undefined,
  diffSignature: string,
): DiffLineAnnotation[] {
  return annotations.filter((ann) => {
    const signatureMatches = !ann.diffSignature || !diffSignature || ann.diffSignature === diffSignature;
    if (typeof ann.endIdx === "number" && signatureMatches) {
      if (ann.endIdx !== idx) return false;
      if (ann.side === "mixed") return side === "new";
      return ann.side === side;
    }
    // Fallback for legacy single-line annotations or when diff changed (stale)
    if (!lineNumber) return false;
    const anchorLine = ann.endLineNumber ?? ann.lineNumber;
    const effectiveSide = ann.side === "mixed" ? "new" : ann.side;
    return effectiveSide === side && anchorLine === lineNumber;
  });
}
