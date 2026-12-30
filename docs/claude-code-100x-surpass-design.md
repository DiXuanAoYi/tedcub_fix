# Tedcub 100X 超越 Claude Code v2.1.88 六大核心支柱设计蓝图

> **设计定位**：不是把 Claude Code v2.1.88 泄露源码里的 6 个功能「抄一遍」，而是利用 Tedcub 原生具备的 **桌面图形工作台 + SOP.md 防投毒内核 + 内置浏览器 + 多模型路由 + 运行时自进化建议箱** 优势，把这 6 项能力整合成一套互相咬合的 **Autonomous Agent OS Kernel**，在**可控性、可视化、Token 成本、安全边界与真实好用度**上全面拉高 100X。

---

## 0. 前置剖析：为什么 Claude Code v2.1.88 显得这么聪明且好用？

对 Claude Code v2.1.88（约 512k LOC TypeScript 源码架构）进行系统拆解后，它「聪明、连贯、省心」的真正原因**并不是模型单点魔法**，而是 7 层紧密咬合的工程系统：

1. **OS 级 Query Engine（统一循环内核）**：所有工具调用、流式输出、Token 预算、错误恢复、权限拦截都收口在单一状态机里，而非零散的脚本拼装。
2. **40+ 权限门控工具 + YOLO 风险分类器 + Permission Explainer**：日常只读与低风险操作丝滑放行，高危操作给出人话解释而非冰冷 JSON；用户不被审批弹窗折磨，但关键红线绝不失守。
3. **autoDream 三层记忆自愈（跨会话不断进化）**：定期在后台合并重复笔记、清理过时事实、消解矛盾，让长期记忆保持紧凑高信噪比，避免越用越乱。
4. **Protected Dotfiles 静态敏感文件防线**：硬保护 `.bashrc`、`.zshrc`、`.gitconfig`、`.ssh/*`、`.mcp.json` 等宿主配置，防止 Agent 在排查环境时顺手改坏宿主或泄露凭据。
5. **Coordinator 多智能体蜂群 + Git Worktree 物理隔离**：并行子任务各自跑在独立 worktree，配原子文件认领，彻底避免多 Agent 同时改同一工作区互相覆盖。
6. **原生 LSP 语义工具（Definition / References / Hover / Diagnostics）**：不靠暴力 `grep` 和整文件通读来猜代码结构，大幅降低大仓库探索的 Token 消耗与幻觉率。
7. **KAIROS 心跳巡检 + Frustration 挫败感遥测**：后台持续监听环境变化，同时检测用户是否陷入反复纠正的挫败循环。

### Tedcub 已有优势 vs 原本缺口 vs 明确不抄的糟粕

| 分类 | 具体项 |
| :--- | :--- |
| **Tedcub 已具备且领先的底座** | 桌面图形工作台、内置真实浏览器与扩展生态、多模型网关/降级路由、SOP.md 6 层防投毒内核（`trail-governance.ts`）、文件前置快照回滚（`file-rewind.ts`）、三层房间权限隔离（`room-access.ts`）、Squad 多智能体编排、运行时自进化建议箱、零 Token 预检调度器 |
| **本次 100X 补齐的 6 大缺口** | ① `DreamEngine` 记忆自愈与 Diff 收件箱 ② `Guardian Engine` 混合风控与人话风险卡 ③ `Worktree Swarm Sandbox` 托管隔离蜂群 ④ `Protected Dotfiles & Host Vault` 全平台硬金库 ⑤ `Semantic Code Graph (LSP+)` 语义代码图谱 ⑥ `KAIROS Sentinel` 零 Token 传感网 & 挫败感熔断自救器 |
| **明确不抄的噱头/糟粕** | `BUDDY` 电子宠物彩蛋、187 条随机 Spinner 骚话文案、`Undercover Mode`（隐藏 AI 署名绕过仓库审计规范） |

---

## 1. 全局闭环架构：为什么不是 6 个孤立功能？

Claude Code 受限于纯终端 CLI 形态，它的 `autoDream`、`YOLO Classifier`、`Coordinator`、`LSP`、`KAIROS` 和 `Dotfiles Guard` 本质上是 6 个松耦合模块，用户看不见过程、改不了策略、难回滚。

Tedcub 把 6 大支柱打通为一个**可观测、可回滚、微预算可控**的统一闭环：

```mermaid
flowchart TB
    subgraph Sensing["支柱 6：KAIROS 零 Token 传感网 & 挫败感熔断器"]
        S1["零 Token 传感器: Git / CI / FS / 进程 / 网页变更"]
        S2["挫败感与死循环遥测: 撤销频次 / 报错复读 / 负反馈"]
    end

    subgraph Guard["支柱 2 & 4：Guardian 混合风控引擎 & Dotfiles 硬金库"]
        G1["Dotfiles / 系统内核硬保护表 (不可静默绕过)"]
        G2["三级风险分类器: Shell AST 毫秒规则 + 租约 + 可选微 Token 语义校验"]
        G3["人话影响预览卡: 变更树 / 影响半径 / 4 档作用域租约"]
    end

    subgraph Execution["支柱 3 & 5：Worktree 隔离蜂群 & 语义代码图谱"]
        E1["Git Worktree 隔离沙箱 + TTL 租约制原子文件认领"]
        E2["LSP 持久化引擎池 + TS Compiler API 兜底 + 一跳 SymbolCard"]
    end

    subgraph Memory["支柱 1：DreamEngine 记忆自愈与知识蒸馏"]
        M1["0-Token 预检: 熵增探针 + OS 路径/脚本/冷却实证探活"]
        M2["微预算语义蒸馏 + 6 层防投毒二次校验 + 原子快照回滚"]
        M3["可视化 Dream Diff 收件箱 + 运行时自进化建议箱"]
    end

    S1 -->|"仅状态真实变化才唤醒"| Guard
    S2 -->|"触发自动刹车/切策略"| M3
    Guard -->|"放行/作用域授权"| Execution
    E2 -->|"精准语义上下文 (-70% 探索 Token)"| E1
    E1 -->|"执行证据 + Diff + 验收结果"| Memory
    M2 -->|"更新干净的 trails / hot-context / Field Notes"| Guard
    M2 -->|"反哺 SOP 规则"| Sensing
```

---

## 2. 批准的「微预算协同 Token 策略」（0-Token 底座 + 3 个高 ROI 微 Token 增强点）

为了同时达到 **「极低成本不乱烧钱」** 与 **「语义理解远超纯正则」**，全系统采用 **0-Token 确定性底座 + 统一后台微预算护栏（`SidecarBudget`）**：

- **统一日预算硬上限**：`dailyBackgroundTokenBudget`，默认 **`50,000 tokens/天`**（可在「设置 → 权限与安全」自由调节；设为 `0` 即进入**纯 0-Token 确定性模式**）。
- **优雅降级铁律**：一旦当日后台预算耗尽或未配置轻量模型，系统**自动无缝退回 0-Token 确定性引擎**，零报错、零中断、安全防线不降级。

### 3 个「花小钱办大事」的微 Token 增强点

| 位置 | 触发门禁（先 0-Token 过滤） | 单次 Token 上限 | 带来的 100X 质变 |
| :--- | :--- | :--- | :--- |
| **1. `DreamEngine` 语义蒸馏** | 仅当 Stage 0 熵增超阈值且 Stage 1 发现冲突簇/高频临时经验时触发 | `≤ 1,500 tokens/次` | 识别同义重复、裁决 `[+]` 与 `[x]` 语义冲突、提炼高质量 `Field Notes`（仍强过 6 层防投毒门禁） |
| **2. `Guardian` L2/L3 意图对齐解释** | 先 `<1ms` 返回确定性规则风险卡；仅 L2/L3 异步追加意图校验 | `200–400 tokens/次` | 结合当前对话目标判断命令是否「声东击西」（例如说修 CSS 却改 CI 脚本），生成一句精准人话风险提示 |
| **3. `KAIROS` 增量摘要 & `Frustration` 脱困假设** | 仅传感器确认真实 Delta，或挫败分 `≥ 70` 时触发 | `300–800 tokens/次` | 把 200 行 CI/Git 报错压缩为 3 行定位摘要；在死循环时给出 2 个反向根因假设供一键切策略 |

### 3 个「绝对严格 0-Token」的硬边界

1. **`Protected Dotfiles & Host Vault`**：100% 确定性物理路径 + Shell AST 拦截，免疫任何 Prompt Injection。
2. **`Semantic Code Graph (LSP+)`**：纯确定性 LSP 守护池 + 内置 TypeScript Compiler API 兜底，不仅自身 0 Token，还帮主模型省下 **70%+** 探索 Token。
3. **`Worktree Swarm Sandbox` 生命周期**：创建、租约认领、隔离验收、孤儿 GC 严格 0 Token（仅在真正合并冲突且用户手动点击「AI 辅助解冲突」时才消耗模型 Token）。

---

## 支柱 1：`DreamEngine` — 100X 超越 Claude Code `autoDream`

### 对比差距：Claude Code 原版 vs Tedcub 100X

| 维度 | Claude Code `autoDream` | Tedcub `DreamEngine`（100X 升维） |
| :--- | :--- | :--- |
| **触发机制** | 单纯按时间（24h）或会话数盲跑，容易空耗 Token | **三态零 Token 预检**（空闲时长 + 熵增评分 + 变更量），无实质熵增严格 **0 Token** |
| **过时判断** | 靠大模型「猜」旧笔记是否过时，易误删 | **OS 实证探活（Reality Prober）**：直接检查笔记里引用的文件路径、npm script、分支、端口、环境变量是否仍真实存在 |
| **防幻觉与安全** | 直接覆写 `MEMORY.md`，无写回防投毒门禁 | 每一条蒸馏结果强制过 [trail-governance.ts](file:///c:/Users/13727/Downloads/tedcub_fix-upgraded-v7/packages/sop-kernel/src/trail-governance.ts) 的 **6 层防投毒校验** |
| **可观测与回滚** | 后台黑盒改写，用户不知道删了什么 | **原子快照 + Dream Diff 收件箱**：保留前后 Diff、置信度、实证依据，支持一键回滚或逐条采纳 |
| **跨源整合** | 只管 `MEMORY.md` | 统一整理 `trails.log` + `hot-context.yaml` + `## Field Notes` + 过期冷却项 + 自进化建议箱 |

### 4 阶段核心流水线（挂接在 [sop-maintenance.ts](file:///c:/Users/13727/Downloads/tedcub_fix-upgraded-v7/packages/server/src/sop-maintenance.ts)）

1. **Stage 0 · 零 Token 熵增探针（<20ms，0 Token）**
   - 计算记忆熵分数 `entropyScore`：重复条目率 + 过期 `until:` 冷却数 + 超软上限 Field Notes 数 + 同 target 存在 `[+]` 与 `[x]`/`[-]` 冲突数。
   - 若 `entropyScore < threshold` 且距上次整理 < 冷却窗，直接返回 `skippedZeroToken: true`。
2. **Stage 1 · 确定性实证探活（0 Token）**
   - 自动抽取记忆文本中的相对路径、`@mount`、`npm run <script>`、端口/URL，执行本地只读探测：
     - 路径已删除 → 标记 `STALE_PATH`
     - `package.json` 已无此 script → 标记 `STALE_COMMAND`
     - `until:YYYY-MM-DD` 已过期 → 标记 `EXPIRED_COOLDOWN`
     - Jaccard / 规范化指纹相似度 > 0.88 → 标记 `DUPLICATE_CLUSTER`
3. **Stage 2 · 微预算语义蒸馏（Bounded Token，≤1,500 tokens，受 `SidecarBudget` 门控）**
   - 仅把 Stage 1 筛出的**冲突簇 / 过时候选 / 高频临时经验**喂给轻量快速模型（无预算或无模型时自动退化为纯确定性 Patch），输出结构化 JSON Patch（`merge` / `prune` / `promote` / `resolve_conflict`），严禁整文件重写。
   - 每条 Patch 必须附带 `evidence` 与 `confidence (0..1)`，并通过 `validateTrailCandidate` / `validateBackpropCandidate` + `scanTextForPoison` 二次门禁。
4. **Stage 3 · 原子事务提交 + Dream Diff 收件箱（已确认默认模式：半自动人机共驾）**
   - 纯确定性清理（过期冷却、完全重复、已删除失效路径）→ 自动保存 `dream-snapshot-<id>.json` 并自动执行（支持一键时光倒流）。
   - 语义改写/规则提升/冲突裁决 → 进入前端 **Dream Diff 收件箱**，支持「全部采纳 / 逐条勾选 / 拒绝并锁定（Pin） / 回滚快照」。

---

## 支柱 2：`Guardian Engine` — 100X 超越 Claude Code `YOLO Classifier` + `Permission Explainer`

### 对比差距：Claude Code 原版 vs Tedcub 100X

| 维度 | Claude Code 原版 | Tedcub `Guardian Engine`（100X 升维） |
| :--- | :--- | :--- |
| **分级机制** | 单层 ML 分类器，存在延迟和误判黑盒 | **三级漏斗（<1ms Shell AST 确定性规则 → 作用域租约匹配 → 异步微 Token 意图对齐校验）**，90% 常见操作 0 延迟 |
| **审批体验** | 终端文字一段话 + `y/n/always` | **结构化影响预览卡**：风险徽章（绿/黄/橙/红）+ 一句话人话后果 + 影响文件数/外部域名/可逆性标记（可回滚 vs 不可逆） |
| **授权粒度** | 粗糙的「允许一次 / 总是允许某工具」 | **4 档作用域租约（Scoped Capability Lease）**：① 仅本次（`once`）② 当前目录 15 分钟有效（`dir_ttl_15m`）③ 仅只读子命令（`readonly_subcmd`）④ 拒绝并记住红线（`deny_rule`） |
| **Shell 命令理解** | 正则匹配易被管道/子壳绕过 | **Shell AST 拆解器**：拆解 `&&` / `;` / `|` / `$(...)` / 重定向 `>`，对链条中**最高风险子命令**定级（杜绝 `echo ok && rm -rf /` 绕过） |
| **安全审计** | 仅本地日志 | 与现有 [audit-webhooks.ts](file:///c:/Users/13727/Downloads/tedcub_fix-upgraded-v7/packages/server/src/audit-webhooks.ts) 和会话追踪联动，每次自动放行与人工审批全链路留痕 |

### 风险分级矩阵（4 级，已确认 `L1` 默认自动放行）

- **`L0 · SAFE_AUTO`（零感放行）**：纯只读文件/Git 查询、LSP 查询、项目内测试运行、白名单无副作用命令。
- **`L1 · REVERSIBLE_AUTO`（默认自动放行 + 前置 `file-rewind` 快照）**：工作区内普通源码编辑，执行前自动捕获 pre-image 快照，随时一键撤回；用户亦可在设置里切回人工确认。
- **`L2 · CONFIRM_WITH_EXPLAIN`（人话解释弹窗 + 异步微 Token 意图校验）**：修改依赖/配置、写工作区外路径、对外发请求、非破坏性 Git push、批量修改 >10 文件。
- **`L3 · HARD_GATE`（红色强门禁，禁止自动批准）**：命中支柱 4 Dotfiles 硬保护清单、破坏性删除/强推（`git push -f` / `reset --hard` / `rm -rf`）、提权/系统服务改动、混淆执行（`base64 -d | sh`、`eval`、`iex`）、跨房间越权访问。

---

## 支柱 3：`Worktree Swarm Sandbox` — 100X 超越 Claude Code `Coordinator Worktrees`

### 对比差距：Claude Code 原版 vs Tedcub 100X

| 维度 | Claude Code 原版 | Tedcub `Worktree Swarm Sandbox`（100X 升维） |
| :--- | :--- | :--- |
| **隔离粒度** | 基础 `git worktree add`，容易残留孤儿目录和分支 | **托管 Worktree 池（Managed Pool）**：自动前缀 `tedcub/wt/<runId>/<member>`，异常崩溃/重启后自动垃圾回收（GC）孤儿 worktree |
| **文件冲突预防** | 简单原子文件认领 | **带 TTL 心跳续约的文件/目录租约表（Lease Registry）**：防止 Worker 死掉后死锁；支持 `shared-read` 与 `exclusive-write` 读写锁分离 |
| **依赖加速** | 每个 worktree 单独 `npm install` 慢且占盘 | **共享 `node_modules` 符号/Junction 链接（按 lockfile 哈希校验）**，创建新 worktree 从 30 秒降到 **<300ms** |
| **合并与验收** | 命令行手动解决冲突或直接覆盖 | **Squad 看板可视化 3-Way 合并预览与一键应用**：展示每个 Worker 的独立 Diff、自动冲突检测、一键「合并回主分支 / 丢弃」 |
| **未提交改动保护** | 主工作区脏数据时易失败 | 创建 Worktree 前自动快照主工作区未提交变更（`git stash create` 无副作用树对象），绝不污染用户手头改动 |

---

## 支柱 4：`Protected Dotfiles & Host Vault` — 100X 超越 Claude Code 静态敏感文件表

### 对比差距：Claude Code 原版 vs Tedcub 100X

| 维度 | Claude Code 原版 | Tedcub `Protected Host Vault`（100X 升维） |
| :--- | :--- | :--- |
| **覆盖范围** | 仅列举少量 Unix dotfiles | **全平台 5 大敏感域**：① Shell/Git/SSH（`.bashrc`、`.zshrc`、`$PROFILE`、`.gitconfig`、`.ssh/*`）② 包管理凭据（`.npmrc`、`.pypirc`、`.docker/config.json`、`.aws/*`）③ AI/IDE 配置（`.mcp.json`、`.claude/*`、`.cursor/*`、Tedcub 自身 `tedcub-llm-config.json`）④ CI/钩子持久化点（`.git/hooks/*`、`.github/workflows/*`）⑤ 密钥文件（`.env*`、`*.pem`、`*.key`、`*.p12`） |
| **绕过防御** | 简单字符串路径比对，易被软链接/大小写/相对路径绕过 | **Canonical 物理路径解析**：`fs.realpathSync` 解析符号链接 + Windows 大小写归一化 + 拦截 UNC/设备路径 + 同时拦截**文件工具**与 **Shell 重定向/cp/mv/sed -i** |
| **策略灵活性** | 硬编码写死，用户无法扩展 | **内核不可降级基线 + 用户自定义追加规则**（支持在「设置 → 权限与安全」可视化管理，内核红线只允许加强、不允许关闭） |
| **读写分权** | 一刀切拦截 | 区分 **禁止读取（如私钥/密钥明文，防外泄进 Prompt）** 与 **禁止静默写入（如 `.gitconfig`/`.github/workflows`，允许读、改写必须 L3 审批）** |

---

## 支柱 5：`Semantic Code Graph (LSP+)` — 100X 超越 Claude Code 原生 LSP 工具

### 对比差距：Claude Code 原版 vs Tedcub 100X

| 维度 | Claude Code 原版 | Tedcub `Semantic Code Graph (LSP+)`（100X 升维） |
| :--- | :--- | :--- |
| **调用效率** | 原子工具分散，查一个函数需要依次调 `hover` + `definition` + `references` + `diagnostics`（4 轮 LLM 往返） | **一跳复合工具 `code_symbol_card`**：单次调用并行拉取 **签名 + 定义源码片段 + 调用方拓扑（Top-N Callers） + 当前文件诊断报错**，把 4 轮探索压成 **1 轮** |
| **无 LSP 环境兜底** | 没装 language server 就报错失效 | **双引擎自动降级**：优先复用持久化 LSP 守护池（`typescript-language-server` / `pyright` / `rust-analyzer` / `gopls`）；未安装时自动无缝降级到 **内置 TypeScript Compiler API（零安装）+ 结构化 AST 索引** |
| **冷启动速度** | 每次任务重启 LSP 慢 | **按项目根 LRU 持久化索引/LSP 缓存池**（空闲自动休眠释放内存），热查询 **<50ms** |
| **增量改前体检** | 改完跑全量 `tsc` 等几十秒 | **`code_diagnostics(paths)` 毫秒级局部类型体检**：Agent 刚改完文件即可拿到精确到行列的语义报错，立即自修 |

### 暴露给 Agent 的 4 个极简高能工具
1. `code_symbol_card({ file, symbolOrLine })`：一跳获取完整语义名片（定义 + 类型 + 引用分布 + 诊断）。
2. `code_references({ file, line, column, limit })`：精准跨文件调用链，按调用目录聚类去噪。
3. `code_diagnostics({ paths?, severity? })`：毫秒级语义/类型诊断，替代反复全量 `tsc`。
4. `code_outline({ file })`：返回文件 AST 符号骨架（类/函数/导出及行号），无需 `read_file` 读完 3000 行。

---

## 支柱 6：`KAIROS Sentinel` + `Frustration Circuit Breaker` — 100X 超越 Claude Code 心跳与挫败遥测

### 对比差距：Claude Code 原版 vs Tedcub 100X

| 维度 | Claude Code 原版 | Tedcub 100X 升维方案 |
| :--- | :--- | :--- |
| **KAIROS 巡检成本** | 靠定时注入 `<tick>` 唤醒模型判断「要不要干活」，空转也烧 Token | **零 Token 传感器先行（Delta-Only Wakeup）**：内置 5 类纯本地传感器（Git 状态、目录/文件哈希变动、本地端口/进程健康、网页内容 Diff、定时 SOP 节点），**只有传感器确认发生实质 Delta 才唤醒 AI** |
| **防骚扰与预算控制** | 缺少细粒度配额与静默窗 | **夜间免打扰窗 + 每日后台 Token 硬上限 + 15 分钟事件去重折叠** |
| **挫败感检测（Frustration）** | 仅做后端遥测统计（给厂商看），**不帮当前用户脱离死循环** | **实时闭环「挫败感熔断与自救器」**：本地 0-Token 实时计算会话挫败指数（用户短句纠正/重来/撤销回滚频次 + 同一工具连续报错 + 重复编辑同一行），触发阈值后**自动介入自救** |
| **与自进化联动** | 孤立遥测 | 挫败事件与成功脱困路径自动沉淀为候选条目，推送到 Tedcub 现有的 **【运行时自进化建议箱】**，越用越聪明 |

### 挫败感熔断器的 3 级自救动作
- **Level 1（轻度卡壳，分数 ≥ 40）**：向下一轮系统上下文注入**冷静反思指令**（「禁止重复刚才失败的改法，先列 2 个根因假设并读真实日志验证」）。
- **Level 2（中度死循环，分数 ≥ 70）**：UI 顶部弹出**无打扰自救胶囊**，一键提供 3 个动作：① 回滚到卡壳前快照（`file-rewind`）② 切换更强推理模型/开启独立审查视角 ③ 总结交接开干净新段（Baton）。
- **Level 3（严重死循环，分数 ≥ 90）**：自动熔断当前循环工具调用，生成结构化根因诊断卡片，并写入【运行时自进化建议箱】供复盘。

---

## 7. 核心不变量与最终拍板配置

1. **实施节奏**：6 大支柱一次性端到端全部落地（零占位符、零 mock、全套单元测试 + 前后端闭环 + 编译验收）。
2. **Guardian 默认值**：`L1（工作区内普通源码修改，前置自动快照）` 默认自动放行（`REVERSIBLE_AUTO`），随时可一键撤回或在设置里切换。
3. **DreamEngine 默认模式**：纯确定性清理自动执行并保留原子快照 + 语义改写进入 **Dream Diff 收件箱** 人工确认（半自动人机共驾）。
4. **Sidecar 微预算默认值**：`50,000 tokens/天` 硬上限（可调，`0` = 纯 0-Token 确定性模式），耗尽自动平滑降级。
5. **跨平台一等公民**：Windows（大小写归一化、UNC/设备路径拦截、Junction 链接）与 macOS/Linux（符号链接 `realpathSync`、Symlink）双端兼容。
