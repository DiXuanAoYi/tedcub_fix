import type {
  ComposerHighlightSpan,
  ComposerPluginContext,
  ComposerSuggestion,
  ComposerTriggerMatch,
  ComposerTriggerPlugin,
} from "../types";

function maskCodeSpansPreserveOffsets(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, (m) => " ".repeat(m.length))
    .replace(/`[^`\n]*`/g, (m) => " ".repeat(m.length));
}

interface SlashCmdDef {
  cmd: string;
  labelZh: string;
  labelEn: string;
  descZh: string;
  descEn: string;
  insertText: string;
  /** True when pressing Enter actually executes it (instead of only inserting template text). */
  exec?: boolean;
}

interface NativeCliSlashCmdDef {
  cmd: string;
  descZh: string;
  descEn: string;
  /** True when the command collides with a Tedcub built-in (inserts `//<cmd> ` for passthrough). */
  collidesWithBuiltin?: boolean;
}

const TEDCUB_BUILTIN_SLASH_NAMES = new Set([
  "export",
  "help",
  "model",
  "usage",
  "compact",
  "goal",
  "tree",
  "theme",
  "voice",
  "stop",
  "clear",
]);

const CLI_NATIVE_SLASH_BADGE: Record<string, string> = {
  "claude-cli": "Claude 原生",
  "codex-cli": "Codex 原生",
  "opencode-cli": "OpenCode 原生",
  "deepseek-harness": "DSH 原生",
  "gemini-cli": "Antigravity 原生",
};

const CLI_NATIVE_SLASH_COMMANDS: Record<string, NativeCliSlashCmdDef[]> = {
  "claude-cli": [
    { cmd: "/init", descZh: "初始化项目 CLAUDE.md 上下文指南", descEn: "Initialize project CLAUDE.md" },
    { cmd: "/review", descZh: "请求 Claude Code 审查当前改动或 PR", descEn: "Request code review" },
    { cmd: "/cost", descZh: "查看本次 Claude Code 会话 Token 与费用", descEn: "Show session token & cost usage" },
    { cmd: "/doctor", descZh: "诊断 Claude Code 安装与环境健康度", descEn: "Diagnose Claude Code environment" },
    { cmd: "/fast", descZh: "切换 Claude Code 原生快速模式", descEn: "Toggle Claude Code fast mode" },
    { cmd: "/plan", descZh: "进入 Claude Code 计划模式（先规划再编辑）", descEn: "Enter Claude Code plan mode" },
    { cmd: "/status", descZh: "查看当前 Claude Code 会话与账号状态", descEn: "Show Claude Code session status" },
    { cmd: "/permissions", descZh: "查看或调整 Claude Code 工具权限规则", descEn: "View/manage tool permissions" },
    {
      cmd: "/compact",
      descZh: "透传 Claude Code 原生 /compact（通过 //compact 绕过 Tedcub 本地压缩）",
      descEn: "Forward native /compact to Claude Code via //compact",
      collidesWithBuiltin: true,
    },
  ],
  "codex-cli": [
    { cmd: "/review", descZh: "请求 Codex 对当前工作区变更进行审查", descEn: "Review workspace changes" },
    { cmd: "/diff", descZh: "查看当前 git diff 与未提交变更", descEn: "Inspect git diff" },
    { cmd: "/status", descZh: "查看 Codex 会话、模型与限额状态", descEn: "Show Codex session status" },
    { cmd: "/approvals", descZh: "查看或调整 Codex 审批策略", descEn: "Inspect Codex approval policy" },
    { cmd: "/init", descZh: "在工作区生成 AGENTS.md 项目指南", descEn: "Initialize AGENTS.md" },
    {
      cmd: "/compact",
      descZh: "透传 Codex 原生 /compact（通过 //compact 绕过 Tedcub 本地压缩）",
      descEn: "Forward native /compact to Codex via //compact",
      collidesWithBuiltin: true,
    },
  ],
  "opencode-cli": [
    { cmd: "/init", descZh: "初始化 OpenCode 项目上下文文件", descEn: "Initialize project context" },
    { cmd: "/undo", descZh: "撤销 OpenCode 上一步文件改动", descEn: "Undo last edit" },
    { cmd: "/redo", descZh: "重做已撤销的文件改动", descEn: "Redo last undone edit" },
    { cmd: "/share", descZh: "生成 OpenCode 会话分享链接", descEn: "Share session link" },
    { cmd: "/models", descZh: "列出 OpenCode 可用模型", descEn: "List available models" },
    { cmd: "/status", descZh: "查看 OpenCode 当前会话状态", descEn: "Show session status" },
    {
      cmd: "/compact",
      descZh: "透传 OpenCode 原生 /compact（通过 //compact 绕过 Tedcub 本地压缩）",
      descEn: "Forward native /compact to OpenCode via //compact",
      collidesWithBuiltin: true,
    },
  ],
  "deepseek-harness": [
    { cmd: "/mode", descZh: "查看或切换 DeepSeek Harness 运行模式", descEn: "Inspect or switch DSH mode" },
    { cmd: "/status", descZh: "查看 DeepSeek Harness 会话状态", descEn: "Show DSH session status" },
    {
      cmd: "/clear",
      descZh: "透传 DSH 原生 /clear（通过 //clear 绕过 Tedcub 清空输入框）",
      descEn: "Forward native /clear to DSH via //clear",
      collidesWithBuiltin: true,
    },
  ],
  "gemini-cli": [
    { cmd: "/plan", descZh: "让 Antigravity 先输出结构化计划", descEn: "Plan before editing" },
    { cmd: "/effort", descZh: "查看或调整 Antigravity 思考强度", descEn: "Adjust thinking effort" },
    { cmd: "/status", descZh: "查看 Antigravity 会话状态", descEn: "Show session status" },
    {
      cmd: "/compact",
      descZh: "透传 Antigravity 原生 /compact（通过 //compact 绕过 Tedcub 本地压缩）",
      descEn: "Forward native /compact to Antigravity via //compact",
      collidesWithBuiltin: true,
    },
  ],
};

/** Returns native CLI slash command suggestions for the active external CLI mode. */
export function getNativeCliSlashCommands(llmMode?: string): ComposerSuggestion[] {
  if (!llmMode) return [];
  const defs = CLI_NATIVE_SLASH_COMMANDS[llmMode];
  const badge = CLI_NATIVE_SLASH_BADGE[llmMode];
  if (!defs || !badge) return [];
  return defs.map((item) => {
    const bare = item.cmd.replace(/^\/+/, "");
    const collides = item.collidesWithBuiltin || TEDCUB_BUILTIN_SLASH_NAMES.has(bare.toLowerCase());
    const insertText = collides ? `//${bare} ` : `${item.cmd} `;
    const displayCmd = collides ? `//${bare} → ${item.cmd}` : item.cmd;
    return {
      id: `cli-slash:${llmMode}:${item.cmd}`,
      label: `${displayCmd} · ${item.descZh}`,
      sublabel: collides
        ? `${badge}透传命令（发送时自动去掉前缀 / 并直达 CLI）`
        : `${item.descZh}（回车直达 ${badge.replace(" 原生", "")}）`,
      avatar: "⌘",
      badge,
      insertText,
      searchText: `${item.cmd} //${bare} ${item.descZh} ${item.descEn} ${badge}`,
      actionLabel: "透传",
      actionLabelEn: "Pass",
    };
  });
}

const SLASH_COMMANDS: SlashCmdDef[] = [
  {
    cmd: "/export",
    labelZh: "/export · 导出当前会话为 Markdown",
    labelEn: "/export · Export chat as Markdown",
    descZh: "一键下载当前对话记录为整洁的 .md 文档",
    descEn: "Download this conversation as clean Markdown",
    insertText: "/export ",
    exec: true,
  },
  {
    cmd: "/help",
    labelZh: "/help · 打开命令面板",
    labelEn: "/help · Open command palette",
    descZh: "搜索全部操作与快捷命令（等同 Ctrl/⌘+K）",
    descEn: "Search every action & command (same as Ctrl/⌘+K)",
    insertText: "/help ",
    exec: true,
  },
  {
    cmd: "/model",
    labelZh: "/model · 切换模型",
    labelEn: "/model · Switch model",
    descZh: "直接弹出输入框旁的模型选择面板",
    descEn: "Open the inline model picker",
    insertText: "/model ",
    exec: true,
  },
  {
    cmd: "/usage",
    labelZh: "/usage · 查看上下文用量",
    labelEn: "/usage · Context usage",
    descZh: "展开上下文用量条：本段估算 / 软上限 / 模型窗口",
    descEn: "Expand the context usage meter",
    insertText: "/usage ",
    exec: true,
  },
  {
    cmd: "/compact",
    labelZh: "/compact · 安全边界压缩上下文",
    labelEn: "/compact · Safe-boundary context compaction",
    descZh: "在当前安全子任务边界执行接力压缩，释放上下文窗口",
    descEn: "Compact context cleanly at safe subtask boundary",
    insertText: "/compact ",
    exec: true,
  },
  {
    cmd: "/goal",
    labelZh: "/goal · 长程目标自动续跑控制",
    labelEn: "/goal · Long-horizon auto-continue control",
    descZh: "用法：/goal <目标描述> 立即开启并运行；或 /goal status|pause|off|reset|10",
    descEn: "Usage: /goal <objective> to start; or /goal status|pause|off|reset|10",
    insertText: "/goal ",
    exec: true,
  },
  {
    cmd: "/tree",
    labelZh: "/tree · 打开右栏文件树",
    labelEn: "/tree · Open file tree",
    descZh: "在右侧栏打开工作区文件树",
    descEn: "Open the workspace file tree in the right pane",
    insertText: "/tree ",
    exec: true,
  },
  {
    cmd: "/theme",
    labelZh: "/theme dark|light|system · 切换主题",
    labelEn: "/theme dark|light|system · Switch theme",
    descZh: "例：/theme dark 切到深色；不带参数则浅/深互换",
    descEn: "e.g. /theme dark; no arg toggles light/dark",
    insertText: "/theme dark ",
    exec: true,
  },
  {
    cmd: "/voice",
    labelZh: "/voice · 语音输入开关",
    labelEn: "/voice · Toggle voice input",
    descZh: "开始/结束实时语音输入（等同 Alt+V）",
    descEn: "Start / stop live voice input (same as Alt+V)",
    insertText: "/voice ",
    exec: true,
  },
  {
    cmd: "/stop",
    labelZh: "/stop · 停止当前生成",
    labelEn: "/stop · Stop generation",
    descZh: "中断正在运行的回合（等同 Esc）",
    descEn: "Abort the running turn (same as Esc)",
    insertText: "/stop ",
    exec: true,
  },
  {
    cmd: "/clear",
    labelZh: "/clear · 清空输入框",
    labelEn: "/clear · Clear composer",
    descZh: "清掉当前草稿与附件，不发送",
    descEn: "Clear the draft and attachments without sending",
    insertText: "/clear ",
    exec: true,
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
  headerText: "斜杠命令 · 回车直接执行（「执行」）/ 插入模板（「模板」）",
  headerTextEn: "Slash commands · Enter runs「Run」items / inserts templates",
  multiSelect: false,
  menuItem: {
    label: "长任务目标",
    labelEn: "Durable Goal",
    description: "插入 /goal，后面文字即成为长任务目标",
    descriptionEn: "Insert /goal; trailing text becomes the goal",
    shortcutHint: "/goal",
    insertToken: "/goal ",
    icon: "target",
    openSuggestionsAfterInsert: false,
    order: 20,
  },
  emptyText: (query) =>
    query ? `未找到匹配「/${query}」的斜杠命令` : "输入 / 选择斜杠命令",
  match(beforeCaret: string, caretIndex: number): ComposerTriggerMatch | null {
    // 1. Line/input start `/` or double-slash `//` passthrough
    const m = /(?:^|\n)(\/\/?[a-zA-Z0-9 _-]{0,24})$/.exec(beforeCaret);
    if (m) {
      const token = m[1];
      const isDoubleSlash = token.startsWith("//");
      const query = token.slice(isDoubleSlash ? 2 : 1).trim().toLowerCase();
      // Never block freeform English objectives after `/goal `
      if (
        !isDoubleSlash &&
        query.startsWith("goal ") &&
        !/^(?:status|events|audit|log|pause|resume|stop|off|on|reset)/i.test(query.slice(5))
      ) {
        return null;
      }
      return {
        pluginId: this.id,
        trigger: "/",
        startIndex: caretIndex - token.length,
        query: isDoubleSlash ? `/${query}` : query,
      };
    }
    // 2. Mid-sentence after whitespace specifically for `/g`..`/goal`
    const mid = /(?:^|\s)(\/(g|go|goa|goal(?:\s+[a-zA-Z]*)?))$/i.exec(beforeCaret);
    if (mid) {
      const token = mid[1];
      const query = (mid[2] || "").trim().toLowerCase();
      if (query.startsWith("goal ")) return null;
      return {
        pluginId: this.id,
        trigger: "/",
        startIndex: beforeCaret.length - token.length,
        query,
      };
    }
    return null;
  },
  getSuggestions(query: string, ctx: ComposerPluginContext): ComposerSuggestion[] {
    const rawQ = query.trim().toLowerCase();
    const isDoubleSlashQuery = rawQ.startsWith("/");
    const q = isDoubleSlashQuery ? rawQ.slice(1) : rawQ;

    const nativeItems = getNativeCliSlashCommands(ctx.llmMode).filter((item) => {
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        item.sublabel.toLowerCase().includes(q) ||
        (item.searchText ? item.searchText.toLowerCase().includes(q) : false)
      );
    });

    // When user explicitly typed `//...`, prioritize CLI-native passthrough commands only
    if (isDoubleSlashQuery) {
      return nativeItems;
    }

    const builtinItems = SLASH_COMMANDS.filter(
      (item) =>
        !q ||
        item.cmd.toLowerCase().includes(q) ||
        item.labelZh.toLowerCase().includes(q) ||
        item.labelEn.toLowerCase().includes(q) ||
        item.descZh.toLowerCase().includes(q) ||
        item.descEn.toLowerCase().includes(q),
    ).map((item) => ({
      id: `slash:${item.cmd}`,
      label: item.labelZh,
      sublabel: item.descZh,
      avatar: item.exec ? "⚡" : "🧩",
      badge: item.exec ? "执行" : "模板",
      insertText: item.insertText,
      actionLabel: item.exec ? "执行" : "填入",
      actionLabelEn: item.exec ? "Run" : "Insert",
    }));

    return [...builtinItems, ...nativeItems];
  },
  findActiveHighlights(text: string): ComposerHighlightSpan[] {
    if (!text || !/\/goal/i.test(text)) return [];
    const masked = maskCodeSpansPreserveOffsets(text);
    const startMatch = masked.match(
      /^(\s*)(\/goal(?:\s+(?:status|events|audit|log|pause|resume|stop|off|on|reset))?)(?=\s|$)/i,
    );
    if (startMatch) {
      const start = startMatch[1].length;
      const end = start + startMatch[2].length;
      return [{ pluginId: this.id, start, end, text: text.slice(start, end) }];
    }
    const midMatch = masked.match(/(?:^|\s)(\/goal)(?=\s|$)/i);
    if (!midMatch || typeof midMatch.index !== "number") return [];
    const start = midMatch.index + midMatch[0].length - midMatch[1].length;
    const end = start + midMatch[1].length;
    return [{ pluginId: this.id, start, end, text: text.slice(start, end) }];
  },
};

export type ParsedGoalSlashAction =
  | { kind: "status" }
  | { kind: "off" }
  | { kind: "pause" }
  | { kind: "on" }
  | { kind: "reset" }
  | { kind: "maxHops"; maxHops: number }
  | { kind: "invalidMaxHops"; value: number }
  | { kind: "objective"; objective: string };

/** Parse arguments after `/goal` into a structured control action or objective prompt. */
export function parseGoalSlashArgs(rawArgs: string): ParsedGoalSlashAction {
  const trimmed = String(rawArgs || "").trim();
  const lower = trimmed.toLowerCase();
  if (!trimmed || lower === "status") {
    return { kind: "status" };
  }
  if (lower === "off" || lower === "stop") {
    return { kind: "off" };
  }
  if (lower === "pause") {
    return { kind: "pause" };
  }
  if (lower === "on" || lower === "resume") {
    return { kind: "on" };
  }
  if (lower === "reset") {
    return { kind: "reset" };
  }
  if (/^\d+$/.test(trimmed)) {
    const n = Number(trimmed);
    if (n >= 1 && n <= 20) {
      return { kind: "maxHops", maxHops: n };
    }
    return { kind: "invalidMaxHops", value: n };
  }
  return { kind: "objective", objective: trimmed };
}
