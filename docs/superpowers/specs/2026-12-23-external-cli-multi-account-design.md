# Tedcub 本机外接 CLI 多账号与防封安全设计规格

**日期：** 2026-12-23  
**范围：** 全部本机外接 CLI 通道（`gemini-cli` / `agy`、`claude-cli` / `claude`、`codebuddy-cli` / `codebuddy`、`codex-cli` / `codex`、`opencode-cli` / `opencode`、`deepseek-harness` / `dsh`）

---

## 1. 设计目标与防封核心红线（Anti-Ban Redlines）

本机外接 CLI 依赖 Anthropic、OpenAI、Google、Tencent、DeepSeek 等官方账号或订阅额度运行。官方风控系统对“多号套利、并发刷量、凭证异常、跨号串会话”极为敏感，因此本设计把**官方合规与防封风控**作为第一约束：

1. **绝不提取、存储或伪造 OAuth Token**：
   - Tedcub **永远只拉起官方原版 CLI 二进制**，由官方 CLI 自行维护 TLS 指纹、设备标识、Token 刷新与上游交互。
   - **严禁**读取 `~/.claude/.credentials.json`、`~/.codex/auth.json`、系统 Keychain 或桌面端加密存储中的凭证并通过自定义 HTTP 头重放。
   - 账号登录完全通过官方 CLI 的原生交互式登录（如 `claude auth login`、`codex login`、`agy login`、`codebuddy login`、`opencode auth login`）在对应账号的隔离配置目录中完成。

2. **保留宿主机默认账号 + 独立隔离增量账号**：
   - **宿主机默认账号（`host-default`）**：完整保留现有 `~/.gemini`、`~/.claude`、`~/.codex` 等宿主机登录态，零迁移破坏，开箱即用。
   - **新增隔离账号**：每个新增账号在 `~/.tedcub/cli-accounts/<provider>/<accountId>/`（目录权限 `0o700`）拥有完全独立的配置目录，**禁止跨账号软链接任何凭证/账号状态目录**。

3. **禁止无脑轮询 / 并发分流，支持「粘性主账号 + 可选自动故障转移」**：
   - **默认策略 `sticky`（粘性主账号 + 熔断保护）**：始终固定使用当前活跃主账号（或房间显式绑定的账号）。**绝不做按请求/按回合的 Round-Robin 轮询**，避免单人单 IP 下多账号高频交叉请求触发账号关联风控。
   - **可选策略 `auto-failover`（配额/限流熔断后自动切备用账号）**：允许用户显式为某 CLI 开启“主账号限流/耗尽后自动切换备用账号”，但必须同时满足全部防封护栏：
     - **工具零执行边界**：仅当主账号在**尚未执行任何工具前**发生可切换错误（`429` / 配额耗尽 / 限流）时才触发故障转移；一旦本回合已执行工具，绝不跨账号透明重放。
     - **切换防抖冷却（Anti-Ping-Pong Hysteresis）**：同一 CLI 通道两次自动切号之间强制最小间隔（默认 `120s`，可配置 `30s–600s`），且单回合最多自动切换 1 次备用账号，防止“A->B->A”乒乓震荡。
     - **账号封控/鉴权异常隔离**：遇到封号/风控警告（`suspended` / `banned` / `disabled` / `verification required` / 账号级 `403`）直接标记 `blocked` 并永久暂停自动调度，需人工排查后手动解封恢复；遇到 `401` / 登录失效标记 `auth_expired`，提示重新登录，绝不死循环重试。

4. **单账号并发闸门与请求节流（Concurrency Cap & Pacing）**：
   - **单账号最大并发数 `maxConcurrent`（默认 `1`，上限 `3`）**：防止多个群聊/子任务同时在同一账号上拉起大量并发 CLI 进程，被官方判定为自动化脚本或账号共享滥用。
   - **最小请求间隔与随机抖动（`minRequestIntervalMs`，默认 `1500ms` + 0–400ms jitter）**：同一账号连续两次触发之间强制留出人类节奏间隔，杜绝毫秒级连续打点。
   - **多账号并发用法**：若用户需要多个房间并行工作，可通过**按房间绑定不同账号**（如 房间 A 绑定账号 1，房间 B 绑定账号 2）自然实现“一房一号、单号低并发”的安全并行。

5. **会话与常驻进程严格按账号隔离（防止服务端会话关联）**：
   - **Segment 会话隔离**：`SegmentMeta` 新增 `cliSessionAccountId?: string`。若活跃账号切换（手动切换、房间绑定变更或故障转移），`cliSessionAccountId !== targetAccountId` 时**强制放弃 `--resume` / `session/resume`**，改为新开干净 CLI 会话并由 Tedcub 无损携带近几轮原文滑窗接力。绝不把账号 A 的 `sessionId` 发送给账号 B 的 Token。
   - **ACP Daemon 隔离（`agy` / `dsh`）**：`WarmAgyAcpDaemon` 的 `scopeKey` 必须包含 `accountId`（`...::acct:<accountId>`），确保不同账号绝不复用同一个常驻子进程；禁用、删除或重登账号时立即销毁其关联 Daemon。

---

## 2. 各外接 CLI 的官方目录隔离方案

为避免破坏工作区内 `git`、`ssh`、`npm` 等开发者全局配置，**绝不粗暴覆盖 `HOME` / `USERPROFILE`**，而是精确使用各官方 CLI 原生的配置目录参数/环境变量：

| CLI 模块 | `host-default` 默认行为 | 独立隔离账号环境变量 / 启动参数 | 凭证隔离要点 |
| --- | --- | --- | --- |
| `gemini-cli` (`agy`) | 现有 `~/.tedcub/agy-gemini`（屏蔽宿主 `GEMINI.md` 规则文件，软链 `~/.gemini` 登录态） | `--gemini-dir <accountDir>/gemini-dir`（内含隔离的 `GEMINI.md`，**严禁**从 `~/.gemini` 软链 `antigravity-cli` / `oauth*` / `accounts*` / `credentials*`） | 每个账号在独立 `gemini-dir` 下执行 `agy login` |
| `claude-cli` (`claude`) | 使用宿主 `~/.claude` | `CLAUDE_CONFIG_DIR=<accountDir>/claude-config` | Claude Code 原生支持 `CLAUDE_CONFIG_DIR` 隔离会话、配置与凭据 |
| `codebuddy-cli` (`codebuddy`) | 使用宿主 `~/.codebuddy` | `CODEBUDDY_CONFIG_DIR=<accountDir>/codebuddy-config` | 源码已验证支持 `CODEBUDDY_CONFIG_DIR` |
| `codex-cli` (`codex`) | 使用宿主 `~/.codex` | `CODEX_HOME=<accountDir>/codex-home` | Codex 原生支持 `CODEX_HOME` 隔离 `auth.json` 与 `sessions/` |
| `opencode-cli` (`opencode`) | 使用宿主 XDG 目录 | `XDG_CONFIG_HOME` / `XDG_DATA_HOME` / `XDG_STATE_HOME` / `XDG_CACHE_HOME` 分别指向 `<accountDir>/xdg/{config,data,state,cache}` | OpenCode 将 `auth.json` 与配置存入 XDG 目录 |
| `deepseek-harness` (`dsh`) | 使用宿主默认配置 | `DSH_HOME=<accountDir>/dsh-home` + `XDG_*` 指向 `<accountDir>/xdg/*` | 独立配置、凭据与 ACP 会话目录 |

---

## 3. 数据模型与持久化设计

### 3.1 账号与路由策略配置（`@chat-sop/provider-plugins` & `tedcub-llm-config.json`）

```ts
export type CliRoutingPolicy = "sticky" | "auto-failover";

export interface CliAccountConfig {
  id: string; // e.g. "host-default" or "acct_<hex>"
  provider: ExternalCliPluginId;
  label: string; // 用户可读备注，如 "主力 Pro 号" / "备用工作号"
  enabled: boolean;
  isDefaultHost?: boolean; // true 表示宿主机默认账号（不可删除，仅可启用/停用或设为主账号）
  priority: number; // 备用排序（升序）
  createdAt: string;
}

export interface CliProviderAccountSettings {
  activeAccountId: string; // 默认 "host-default"
  routingPolicy: CliRoutingPolicy; // 默认 "sticky"
  maxConcurrentPerAccount: number; // 默认 1 (允许范围 1..3)
  minSwitchIntervalSec: number; // 默认 120 (允许范围 30..600)
  minRequestGapMs: number; // 默认 1500 (允许范围 0..10000)
  accounts: CliAccountConfig[];
}
```

持久化位置：`tedcub-llm-config.json` 的 `cliAccounts?: Partial<Record<ExternalCliPluginId, CliProviderAccountSettings>>`。
- 兼容迁移：若配置中尚未存在某 CLI 的 `cliAccounts`，自动投影为一个隐式/默认的 `host-default`（宿主机默认账号），现有用户零感知无缝升级。
- **备份与导出安全**：`/api/settings/backup*` 仅可导出/恢复非密钥结构元数据（label、routingPolicy、限流参数），**绝不打包 `~/.tedcub/cli-accounts/` 目录下的任何登录态文件**。

### 3.2 运行时健康与熔断状态（内存中追踪，公开投影）

```ts
export type CliAccountHealthStatus =
  | "ready"        // 正常可用
  | "cooling"      // 限流/配额冷却中（带 cooldownUntil 与原因）
  | "auth_expired" // 未登录或登录态失效
  | "blocked";     // 疑似官方风控/封禁隔离，禁止自动调度

export interface CliAccountPublicState extends CliAccountConfig {
  isActive: boolean;
  profileDir: string; // 仅返回隔离路径展示（或标记 "宿主机默认目录"），绝不读取文件内容
  authConfigured: boolean | null; // 基于官方状态命令或目录存在性探测
  authSummary?: string;
  healthStatus: CliAccountHealthStatus;
  activeRequests: number;
  cooldownUntil: string | null;
  cooldownRemainingSec: number;
  consecutiveFailures: number;
  lastUsedAt: string | null;
  lastErrorMessage: string | null;
  loginCommand: string; // 带有安全环境前缀提示或内置终端登录动作
}
```

### 3.3 房间级账号绑定（`@chat-sop/sop-kernel`）

- `VirtualRoom.preferredLlm` 扩展为 `{ mode: string; model: string; accountId?: string }`。
- `SegmentMeta` 新增 `cliSessionAccountId?: string`，与 `cliSessionProvider` 共同校验会话归属。

---

## 4. 运行时调度与熔断流程

1. **解析目标账号**：
   - 优先检查 `room.preferredLlm.accountId`（仅当 `room.preferredLlm.mode === cliProviderMode` 且该账号存在并已启用）；否则使用 `cliAccounts[provider].activeAccountId`。
   - 若指定账号处于 `blocked` 或 `auth_expired`：
     - `sticky` 模式：立即 fail-closed，返回明确引导（提示去设置切号、解封或重新登录）。
     - `auto-failover` 模式：检查是否有其他 `enabled`、非 `blocked`、非 `auth_expired`、非 `cooling` 的健康备用账号（并遵守 `minSwitchIntervalSec` 防抖）。
2. **获取账号租约（Concurrency + Pacing Gate）**：
   - 申请账号并发槽位（`activeRequests < maxConcurrentPerAccount`）：若当前账号并发已满，短时排队等待释放（或超时报错提示“当前账号正在执行任务，为防并发风控已限流排队”）；**绝不**为了提速把同一任务悄悄分流到另一个账号并发执行。
   - 遵守 `minRequestGapMs` + 随机抖动，保证同一账号请求节奏平稳。
3. **注入隔离环境并拉起官方 CLI**：
   - 获取该账号对应的 `cliEnv`（如 `CLAUDE_CONFIG_DIR` / `CODEX_HOME` / `CODEBUDDY_CONFIG_DIR` / `XDG_*`）与 `geminiDir`（仅 `agy`）。
   - 子进程退出后释放租约，根据返回结果更新账号健康态：
     - 成功：清零连续失败与退避计数。
     - 封控/禁用关键词（`account suspended/banned/disabled/terminated/violation`）：立即置为 `blocked`，停止一切自动调度。
     - 鉴权失效（`401` / `not logged in` / `login required` / `token expired` / `invalid_grant`）：置为 `auth_expired`。
     - 限流/配额（`429` / `rate limit` / `usage limit` / `quota exceeded`）：置为 `cooling`（优先解析 `Retry-After`，否则指数退避 `5m -> 15m -> 30m -> 60m`）。
4. **首轮零工具失败的可控故障转移（仅限 `auto-failover`）**：
   - 若主账号在**未执行任何工具**前因 `cooling` / `auth_expired` / `blocked` 失败，且 `routingPolicy === "auto-failover"`、未超过 `minSwitchIntervalSec` 防抖且存在健康备用账号：
     - 清除当前段 `cliSessionId`，切换至备用账号重开干净会话（最多切换 1 次/回合），并在对话步骤流中显式提示用户“主账号受限已安全切换至备用账号 X”。

---

## 5. HTTP API 与前端交互设计

### 5.1 后端接口（`packages/server/src/routes/llm-config-routes.ts`）

- `GET /api/config/llm/cli-accounts?provider=<id>`：获取全部或指定 CLI 的多账号列表、策略及实时健康/并发/冷却状态。
- `POST /api/config/llm/cli-accounts/:provider`：新增隔离账号（仅创建 `label`、`enabled`、`priority` 与 `0o700` 目录）。
- `PUT /api/config/llm/cli-accounts/:provider/:accountId`：更新账号备注、启停、优先级。
- `DELETE /api/config/llm/cli-accounts/:provider/:accountId`：删除隔离账号（`host-default` 不可删），自动销毁对应 ACP Daemon，支持可选清理本地配置目录。
- `POST /api/config/llm/cli-accounts/:provider/:accountId/activate`：切换全局活跃主账号（同时校验冷却/封控状态并在变更时销毁旧 Daemon）。
- `POST /api/config/llm/cli-accounts/:provider/:accountId/probe`：只读探测登录状态（零 Token 消耗）。
- `POST /api/config/llm/cli-accounts/:provider/:accountId/reset-health`：解除冷却 / 人工确认解除 `blocked` 隔离状态。
- `PUT /api/config/llm/cli-accounts/:provider/policy`：更新 `routingPolicy`（`sticky` / `auto-failover`）、`maxConcurrentPerAccount`、`minSwitchIntervalSec`、`minRequestGapMs`。

### 5.2 前端 UI（`packages/web-chat`）

- **外接 CLI 模块卡片内嵌「多账号与防封管理」面板（`CliAccountsManagerPanel.tsx`）**：
  - 展示所有账号卡片（`host-default` 宿主机默认 + 自定义隔离账号）：状态徽标（就绪 / 冷却倒计时 / 需登录 / 风控隔离）、活跃并发数、设为当前主账号、终端登录指引（一键复制带隔离环境变量的登录命令 + 一键唤起内置终端执行登录）、状态探测、重置冷却/解除隔离、删除。
  - **调度与防封护栏设置区**：
    - 调度模式切换：`粘性主账号（推荐，零跨号风险）` vs `自动故障转移（限流/耗尽切备用）`。
    - 安全参数调节：单账号并发上限（默认 1）、最小切号冷却间隔（默认 120s）、最小请求间隔（默认 1500ms）。
    - 醒目的官方防封提示：明确说明绝不提取/转发 OAuth Token，严禁同号高并发或高频轮询。
- **房间级账号绑定**：在对话输入栏 / 房间模型选择器中，当选用外接 CLI 时支持为当前房间绑定指定账号（实现多房间安全分号并行）。

---

## 6. 验证计划

1. `npm run typecheck` 全仓零错误。
2. 新增单元测试覆盖：
   - 6 种外接 CLI 的环境变量与 `--gemini-dir` 隔离生成（验证不覆盖宿主 `HOME`，且 `gemini-cli` 自定义账号绝不软链宿主凭证目录）。
   - 调度器防封红线：并发上限门禁、最小请求间隔、错误分类（`429` 退避冷却、`401` 标记 `auth_expired`、`suspended/banned` 标记 `blocked`）、`sticky` 不自动切号、`auto-failover` 防抖与单回合上限。
   - `SegmentMeta.cliSessionAccountId` 会话隔离与 `WarmAgyAcpDaemon` 按账号 `scopeKey` 隔离。
   - HTTP API CRUD、权限校验（绝不回传敏感文件/凭证内容）与状态投影。
3. 跑通 `npm test`、`npm run test:clis`、`npm run build:server`、`npm run build:web`。
