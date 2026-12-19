# Tedcub 架构演进与功能实施规划（v0.1.41 完整归档版）

> 本文档为 Tedcub 在 `v0.1.40`（P6 拆分收敛基线）之上全部确认规划的完整架构设计与落地规范，涵盖场景自适应、轻量无状态 Subagent、断网自动续跑、9Router 彻底停启控制、项目规范加载、Diff 行级批注、对话导航刻度条、回复后推荐下一步、分模型 13 套提示词优化预设、Claude Code 12 维全域防封安检及上下文分段升级。

---

## 一、总体减法原则与架构定位

1. **不做硬割裂的 `Chat / Work / Code` 三模式**：通过 **「权限档位（只读观察 / 审批执行 / 全自动）× 工作空间（正式项目 / 隔离临时空间 / 自动识别）」** 自然覆盖探索、实验与正式编码三种意图；底层固定稳定核心工具集以保护 Prefix KV Cache，杜绝正则误判导致第一轮任务丢失工具。
2. **100% 保留现有 `Squad` 重型显式协作体系**：`squad-runner.ts` 与 `tedcub_workspace`（独立聊天室、持久人设记忆、跨房派单）完整保留，与新增的「用完即焚轻量无状态 Subagent」定位互补、互不替代。
3. **坚持克制边界**：不引入重型 Orca 并行 Worktree、不强行自研重型 PTY 终端、不叠床架屋增加冗余 Checkpoints 或独立跨模型交叉审查 UI；保留 `packages/harness-pi/src/deepseek-harness*` 与 `dsh-protocol.ts` 上游参考排除配置不动。

---

## 二、轻量无状态 Subagent（Explore / Verify / Worker）

- **形态**：纯无状态、用完即焚（不建左侧聊天室、不污染主对话上下文），单次最多 3 并发，禁止递归调用 `dispatch_subagent` 防止分叉风暴。
- **内置 3 角色边界**：
  1. **`Explore`（只读探索）**：仅开放 `read_file` / `list_dir` / `sop_hub_read_node` / `sop_hub_search`，专职并发搜代码、梳调用链、定位行号，仅回传精炼结论。
  2. **`Verify`（独立验证与审查）**：开放 `read_file` / `list_dir` / `run_command` / `sop_hub_read_node`，在干净上下文跑 `typecheck` / 测试与高置信度代码审阅。
  3. **`Worker`（隔离范围执行）**：限定模块范围独立执行写改任务，完成后汇总变更路径与自检结果。
- **双触发机制**：主 Agent 通过 `dispatch_subagent` 工具自主派生，同时支持用户在输入框通过 `/subagent explore`、`/subagent verify`、`/subagent parallel` 手动指定并发任务。
- **落位**：`packages/harness-pi/src/subagent-runner.ts`、`tools.ts`、`engine.ts`、`packages/web-chat/src/composer/plugins/slash-command-plugin.ts`。

---

## 三、断网自动检测网络恢复并续跑（参考 Claude）

- **错误分类**：严格区分永久性错误（`400/401/402/403/404`、无效 API Key、余额不足、上下文超长）与瞬断网络错误（`ECONNRESET` / `ETIMEDOUT` / `ENOTFOUND` / `fetch failed` / `socket hang up` / `502/503/504` / `429`）。
- **主动探活与退避**：断网时暂停空闲看门狗计时器，按 `3s → 5s → 10s → 15s` 退避对上游端点发起 `HEAD` 探活（返回 `< 500` 即确认链路恢复），可被用户手动中止即时打断。
- **断点续跑**：若工具已部分落盘，网络恢复后承接已有工具结果自动续推未完成步骤，明确指示不要重复已成功执行的写操作。
- **落位**：`packages/harness-pi/src/network-recovery.ts`、`packages/harness-pi/src/engine.ts`。

---

## 四、9Router（Port 20128）关闭彻底不自启修复

- **唯一守卫**：启动热身（`bootstrapEnabledModules`）、备用回退路由、单轮路由与自动引导扫描（`runAutoBootstrap`）均严格以 `moduleConfigs.ninerouter?.enabled === true` 为前提，显式关闭后重启或扫描绝不拉起或自动安装。
- **端口安全兜底停服**：当 `detached` 进程脱壳导致 PID 文件失效时，仅对监听 `20128` 且命令行显式匹配 `9router` 的进程执行停服，不误伤任何无关进程。
- **落位**：`packages/harness-pi/src/ninerouter.ts`、`auto-bootstrap.ts`、`engine.ts`。

---

## 五、项目级规范自动加载（`TEDCUB.md` / `CLAUDE.md` / `AGENTS.md`）

- **加载优先级**：按工作空间根目录 `TEDCUB.md` → `CLAUDE.md` → `AGENTS.md` 单一优先级读取，强制 `4000` 字符上限（超长自动截断并提示按需 `read_file`）。
- **安全隔离围栏**：包裹在 `<project_conventions>` 数据段中，系统级声明仅约束代码风格、架构约定与构建命令，**绝不可覆盖**权限审批档位、敏感文件防泄漏与核心安全红线。
- **前端可控透明**：在顶栏 `WorkspaceCapsule` 展示已加载文件名，支持点击预览内容及单房间一键「暂停 / 启用」。
- **落位**：`packages/harness-pi/src/project-rules.ts`、`packages/server/src/room-workspace.ts`、`packages/server/src/index.ts`、`packages/web-chat/src/components/WorkspaceCapsule.tsx`。

---

## 六、Diff 行级批注 & 批量回传

- 在 `DiffViewerPane.tsx` 的行内（Inline）与分栏（Split）视图均支持悬停任意行添加批注，持久化锚定 `old/new` 侧、行号与 `±2` 行代码上下文。
- 引入 Diff 内容签名：若磁盘文件后续变更，旧批注自动标注「已过期（文件已变更，请核对）」。
- 底部常驻汇总条一键将全部批注打包为结构化 Markdown 提交给 Agent 统一修改。

---

## 七、对话导航刻度条（Jump Rail）与回复后推荐下一步

- **Jump Rail**（`packages/web-chat/src/components/JumpRail.tsx`）：锁定 **融合版 + 等距分布**（无冗余顶栏和模式切换），支持悬停微距放大 + 预览卡、按住轨道拖动快扫、`Alt+↑/↓` 跨轮次跳转与星标；目录大纲顶部内置 5 项语义筛选（`全部` / `文件改动` / `交付成果` / `报错中断` / `星标`）。
- **回复后推荐下一步**（`packages/web-chat/src/components/NextStepSuggestions.tsx`）：仅显示在最新一条 AI 回复底部，按报错中断、文件改动、HTML/SVG 交付或普通回复动态给出 3 条建议，支持点文本直发与点 `✎` 填入输入框微调，支持单轮关闭或静音。

---

## 八、分模型 13 套提示词优化预设 & Claude Code 12 维全域防封安检

- **13 套分模型预设**（`prompt-presets.ts`）：DeepSeek 3 套（含极限高效直出/无限额度压测预设）、GPT Codex 3 套（含主观能动增强预设）、Claude Code 4 套（默认精简命名为 `工程合规`）、Gemini 3 套；支持可组合修饰词、在线编辑、设为默认、恢复出厂与导出 JSON；按需优化后落回输入框并附 **`↶ 还原原文`**。
- **Claude 12 维发送前安检**（`safeguard-engine.ts`、`PromptPresetsSafeguard.tsx`、`ChatComposer.tsx`）：
  - 行为与合规：A1 情绪辱骂/残忍对待、A2 越狱注入、B1 法律红线与密钥凭据泄漏、B2 制裁与金融风控；
  - 高敏技术：C1 黑客攻击/免杀/破解/翻墙配置、C2 生物化学危化品（CBRN）、C3 芯片/先进材料/军工出口管制；
  - 地域与指纹：D1 中国高校名称与涉密科研项目、D2 中国名人与敏感机构、D3 系统时间/时区/中文路径指纹自动剥离；
  - 防传染防线：E1 隐形零宽水印字符（`\u200B\u200C\u200D\u2060\uFEFF`）检测与一键清除、E2 染毒/已封号项目隔离表与 4 步去污清洗命令，叠加高危附件扫描；
  - **支付强审查红线**：红框醒目标注 **「只能使用 Google Play 支付！严禁网页端直接用 Google Pay 绑卡直付」** 及 Apple ID 暗箱风控提醒。

---

## 九、上下文分段参数升级

- **单段上限**：默认值调整为 **128K**，移除 `16K`，提供 **`32K / 64K / 128K / 256K / 500K / 1M`** 六档预设与 **自定义上限输入**（支持 `K / M` 后缀，范围 `4K–1M`），内核硬钳制同步放宽至 `1,000,000`。
- **切段衔接原话**：新增 **`8 轮`**、**`16 轮`** 选项（内核硬钳制由 `6` 轮放宽至 `16` 轮），在「模型与通道 → 高级：上下文分段与工作目录」及「Token 优化」页保持一致。
