import { isLocalOriginUrl, isNewTabUrl } from "./browser-tabs";

export interface SiteContextAction {
  id: string;
  labelZh: string;
  labelEn: string;
  promptZh: (url: string, title: string) => string;
  promptEn: (url: string, title: string) => string;
}

/** Detect semantic page context and return smart AI quick-actions for BrowserPartnerBar. */
export function detectSiteContextActions(url?: string | null): SiteContextAction[] {
  if (!url || isNewTabUrl(url)) return [];
  const lower = url.toLowerCase();

  // GitHub Pull Request
  if (/^https?:\/\/(?:www\.)?github\.com\/[^/]+\/[^/]+\/pull\/\d+/.test(lower)) {
    return [
      {
        id: "gh_review_pr",
        labelZh: "Review PR",
        labelEn: "Review PR",
        promptZh: (u, t) =>
          `请帮我严格 Review 这个 GitHub Pull Request（重点看逻辑 bug、边界条件、性能与安全隐患）：\n- ${t || "PR"}\n- ${u}`,
        promptEn: (u, t) =>
          `Please review this GitHub Pull Request (focus on logic bugs, edge cases, performance, and security):\n- ${t || "PR"}\n- ${u}`,
      },
    ];
  }

  // GitHub Issue
  if (/^https?:\/\/(?:www\.)?github\.com\/[^/]+\/[^/]+\/issues\/\d+/.test(lower)) {
    return [
      {
        id: "gh_issue_plan",
        labelZh: "排查 Issue",
        labelEn: "Triage Issue",
        promptZh: (u, t) =>
          `请阅读这个 GitHub Issue，结合当前仓库代码定位可能根因并给出最小修复方案：\n- ${t || "Issue"}\n- ${u}`,
        promptEn: (u, t) =>
          `Read this GitHub Issue, locate the likely root cause in this repo, and propose a minimal fix:\n- ${t || "Issue"}\n- ${u}`,
      },
    ];
  }

  // Localhost dev server
  if (isLocalOriginUrl(url)) {
    return [
      {
        id: "local_health",
        labelZh: "本地体检",
        labelEn: "Debug Check",
        promptZh: (u, t) =>
          `我正在本地调试这个页面，请帮我检查可能的渲染/交互/控制台问题并给出优化建议：\n- ${t || u}\n- ${u}`,
        promptEn: (u, t) =>
          `I'm debugging this local page. Check for potential layout, interaction, or console issues and suggest fixes:\n- ${t || u}\n- ${u}`,
      },
    ];
  }

  // StackOverflow / MDN / Docs
  if (
    /stackoverflow\.com\/questions\//.test(lower) ||
    /developer\.mozilla\.org\//.test(lower)
  ) {
    return [
      {
        id: "docs_apply",
        labelZh: "对照仓库",
        labelEn: "Apply to Repo",
        promptZh: (u, t) =>
          `请提炼下面技术文档/问答的核心结论，并结合当前仓库说明是否需要调整：\n- ${t || u}\n- ${u}`,
        promptEn: (u, t) =>
          `Summarize the key takeaway from this doc/Q&A and check how it applies to our current repository:\n- ${t || u}\n- ${u}`,
      },
    ];
  }

  return [];
}
