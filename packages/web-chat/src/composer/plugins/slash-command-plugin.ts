import type {
  ComposerPluginContext,
  ComposerSuggestion,
  ComposerTriggerMatch,
  ComposerTriggerPlugin,
} from "../types";

interface SlashCmdDef {
  cmd: string;
  labelZh: string;
  labelEn: string;
  descZh: string;
  descEn: string;
  insertText: string;
}

const SLASH_COMMANDS: SlashCmdDef[] = [
  {
    cmd: "/compact",
    labelZh: "/compact · 安全边界压缩上下文",
    labelEn: "/compact · Safe-boundary context compaction",
    descZh: "在当前安全子任务边界执行接力压缩，释放上下文窗口",
    descEn: "Compact context cleanly at safe subtask boundary",
    insertText: "/compact ",
  },
  {
    cmd: "/think high",
    labelZh: "/think high · 开启高强度深度思考",
    labelEn: "/think high · High reasoning effort",
    descZh: "仅当前房间临时切为高思考强度",
    descEn: "Set room-only reasoning effort to high",
    insertText: "/think high ",
  },
  {
    cmd: "/think off",
    labelZh: "/think off · 关闭思考（快速响应）",
    labelEn: "/think off · Disable reasoning",
    descZh: "仅当前房间临时关闭思考",
    descEn: "Set room-only reasoning effort to off",
    insertText: "/think off ",
  },
  {
    cmd: "/export",
    labelZh: "/export · 导出当前会话为 Markdown",
    labelEn: "/export · Export chat as Markdown",
    descZh: "一键下载当前对话记录为整洁的 .md 文档",
    descEn: "Download this conversation as clean Markdown",
    insertText: "/export ",
  },
  {
    cmd: "/preset review",
    labelZh: "/preset review · 代码深度审阅模板",
    labelEn: "/preset review · Code review preset",
    descZh: "插入结构化代码 Bug 与安全审计提示词",
    descEn: "Insert structured code review prompt",
    insertText: "请对当前改动做深度代码审查：1) 排查边界 Bug 与竞态；2) 检查性能与安全风险；3) 给出可直接落地的精简修改方案。\n",
  },
  {
    cmd: "/preset plan",
    labelZh: "/preset plan · 方案拆解模板",
    labelEn: "/preset plan · Architecture plan preset",
    descZh: "先给分步计划与关键权衡，确认后再动代码",
    descEn: "Draft a step-by-step plan before editing",
    insertText: "先不动代码，请分析需求边界、潜在风险并列出分阶段执行方案，等我确认后再实施：\n",
  },
  {
    cmd: "/subagent explore",
    labelZh: "/subagent explore · 派只读探索子代理并发查仓库",
    labelEn: "/subagent explore · Spawn read-only Explore subagent",
    descZh: "调用无状态 Explore 子代理搜代码/调用链/日志，不污染主上下文",
    descEn: "Dispatch ephemeral read-only Explore subagent",
    insertText: "请调用 dispatch_subagent 派生只读 Explore 子代理并行探索并只回传精简结论与行号：",
  },
  {
    cmd: "/subagent verify",
    labelZh: "/subagent verify · 派独立验证子代理跑检与审阅",
    labelEn: "/subagent verify · Spawn Verify subagent",
    descZh: "干净上下文独立跑 typecheck/测试并审查高置信度 Bug",
    descEn: "Independent verification and review in a clean context",
    insertText: "请调用 dispatch_subagent 派生 Verify 子代理独立运行检查并审查本次改动的潜在 Bug 与边界风险：",
  },
  {
    cmd: "/subagent parallel",
    labelZh: "/subagent parallel · 手动指定多子代理并发任务",
    labelEn: "/subagent parallel · Dispatch parallel subagents",
    descZh: "一次并行派生 2–3 个轻量无状态子代理（Explore/Verify/Worker）",
    descEn: "Dispatch 2–3 concurrent stateless subagents",
    insertText: "请调用 dispatch_subagent 并行派生多个子代理分别处理以下子任务，汇总结果后向我汇报：\n1. [explore] \n2. [verify] ",
  },
];

export const slashCommandPlugin: ComposerTriggerPlugin = {
  id: "slash-command",
  trigger: "/",
  headerText: "斜杠命令 · 上下文与模板快捷操作",
  headerTextEn: "Slash commands · context & prompt shortcuts",
  multiSelect: false,
  emptyText: (query) =>
    query ? `未找到匹配「/${query}」的斜杠命令` : "输入 / 选择斜杠命令",
  match(beforeCaret: string, caretIndex: number): ComposerTriggerMatch | null {
    // Only match `/` at line start or start of input
    const m = /(?:^|\n)(\/[a-zA-Z0-9 _-]{0,24})$/.exec(beforeCaret);
    if (!m) return null;
    const token = m[1];
    const startIndex = caretIndex - token.length;
    return {
      pluginId: this.id,
      trigger: "/",
      startIndex,
      query: token.slice(1).trim().toLowerCase(),
    };
  },
  getSuggestions(query: string, _ctx: ComposerPluginContext): ComposerSuggestion[] {
    const q = query.trim().toLowerCase();
    return SLASH_COMMANDS.filter(
      (item) =>
        !q ||
        item.cmd.toLowerCase().includes(q) ||
        item.labelZh.toLowerCase().includes(q) ||
        item.descZh.toLowerCase().includes(q),
    ).map((item) => ({
      id: `slash:${item.cmd}`,
      label: item.labelZh,
      sublabel: item.descZh,
      avatar: "⚡",
      insertText: item.insertText,
    }));
  },
};
