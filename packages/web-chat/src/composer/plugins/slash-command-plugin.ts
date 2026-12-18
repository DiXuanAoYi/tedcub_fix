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
];

export const slashCommandPlugin: ComposerTriggerPlugin = {
  id: "slash-command",
  trigger: "/",
  headerText: "快捷命令 · 输入筛选，Tab / Enter 插入",
  headerTextEn: "Quick commands · type to filter, Tab / Enter to insert",
  multiSelect: false,
  emptyText: (query) =>
    query
      ? `未找到命令「/${query}」，可输入 / 查看全部命令`
      : "输入 / 查看可用命令",

  match(textBeforeCaret: string, caretIndex: number): ComposerTriggerMatch | null {
    // Only match `/` at line start or start of input.
    const m = /(?:^|\n)(\/[a-zA-Z0-9 _-]{0,24})$/.exec(textBeforeCaret);
    if (!m) return null;
    const token = m[1];
    return {
      pluginId: this.id,
      trigger: "/",
      startIndex: caretIndex - token.length,
      query: token.slice(1).trim().toLowerCase(),
    };
  },

  getSuggestions(query: string, ctx: ComposerPluginContext): ComposerSuggestion[] {
    const q = query.trim().toLowerCase();
    const isEn = ctx.language === "en";
    return SLASH_COMMANDS.filter(
      (item) =>
        !q ||
        item.cmd.toLowerCase().includes(q) ||
        item.labelZh.toLowerCase().includes(q) ||
        item.labelEn.toLowerCase().includes(q) ||
        item.descZh.toLowerCase().includes(q) ||
        item.descEn.toLowerCase().includes(q),
    ).map((item) => ({
      id: `slash:${item.cmd.replace(/\s+/g, "_")}`,
      label: isEn ? item.labelEn : item.labelZh,
      insertText: item.insertText,
      sublabel: isEn ? item.descEn : item.descZh,
      avatar: "/",
      badge: isEn ? "Command" : "命令",
      searchText: `${item.cmd} ${item.labelEn} ${item.descZh}`,
    }));
  },
};
