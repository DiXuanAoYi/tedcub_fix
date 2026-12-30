export interface MultiTabPackSource {
  id: string;
  title: string;
  url: string;
  excerpt?: string;
}

export function buildMultiTabResearchPrompt(
  sources: MultiTabPackSource[],
  options?: { isEn?: boolean; goal?: string },
): string {
  const isEn = Boolean(options?.isEn);
  const valid = sources.filter(
    (s) => s.url && /^https?:\/\//i.test(s.url.trim()),
  );
  if (valid.length === 0) return "";

  const header = isEn
    ? `I have packed ${valid.length} browser tab(s) as multi-source research context. Please cross-compare them, extract key facts, highlight consensus vs. conflicts, and provide an actionable synthesis:`
    : `我已将内置浏览器中选中的 ${valid.length} 个标签页打包为多源研究上下文。请你对这些页面进行跨页对比分析，提炼核心事实、异同点与可执行结论：`;

  const blocks = valid.map((src, idx) => {
    const title = (src.title || src.url).trim();
    const lines = [`### [${idx + 1}] ${title}`, `- URL: ${src.url.trim()}`];
    if (src.excerpt && src.excerpt.trim()) {
      const clipped = src.excerpt.trim().slice(0, 1800);
      lines.push(`- ${isEn ? "Excerpt" : "正文摘录"}:\n> ${clipped.replace(/\r?\n/g, "\n> ")}`);
    }
    return lines.join("\n");
  });

  const footer = options?.goal?.trim()
    ? `\n\n${isEn ? "Additional focus:" : "补充分析重点："}${options.goal.trim()}`
    : "";

  return `${header}\n\n${blocks.join("\n\n")}${footer}`;
}
