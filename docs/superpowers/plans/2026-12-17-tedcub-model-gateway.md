# Tedcub Model Gateway Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在现有 Tedcub 仓库内完成安全止血、独立模型 API 四协议/模型发现/兼容请求头、用量与设置修正、清理与依赖迁移。

**Architecture:** 扩展现有 `openai-compatible` 模块为单一连接配置，新增纯逻辑协议描述器、模型发现器与用量归约器；引擎和 Hono API 只调用这些边界。安全修复集中在 LAN 鉴权、MCP token 绑定、命令策略、外接 CLI 房间门槛。

**Tech Stack:** TypeScript 5.9、Node 22+、pi-ai/pi-agent-core、Hono 4、React 19、node:test + tsx。

**Spec:** `docs/superpowers/specs/2026-12-17-model-gateway-hardening-design.md`

## Global Constraints

- 不改写用户未要求修改的现有数据；兼容现有 `tedcub-llm-config.json`，缺省协议为 `openai-completions`。
- 永不把 API Key、自定义 header 值返回到 GET 响应、日志或模型发现错误详情。
- 所有外部输入校验在服务端最终执行；UI 校验只用于体验。
- 保持 TypeScript strict，不新增运行时依赖（除非升级既有的 `@hono/node-server` / Pi 包并说明）。
- 所有代码修改最终保持 `git status` 可审查；不 push、不发布。

---

### Task 1: 跨平台测试入口与 PR CI

**Files:**
- Modify: `package.json`
- Modify: `packages/harness-pi/src/verify-external-clis.ts`
- Create: `scripts/run-tests.mjs`
- Create: `.github/workflows/ci.yml`
- Test: `npm test`, `npm run test:clis`

**Interfaces:**
- `npm test` 无参数运行全部 `packages/**/*.test.ts`，使用 `node --import tsx --test`。
- `npm run test:clis` 在 Windows 通过 `.cmd` shim 调用 `.mjs` mock，在 POSIX 仍运行原 shebang mock。
- CI 在 push / pull_request 上使用矩阵 `ubuntu-latest`、`windows-latest`、Node 22。

- [ ] 创建 `scripts/run-tests.mjs`，递归收集 `packages` 下 `*.test.ts`（排除 node_modules/dist），通过 `spawnSync(process.execPath, ["--import","tsx","--test",...files], {stdio:"inherit"})` 运行并传播退出码；空列表退出 1。
- [ ] `package.json` 增加 `"test": "node scripts/run-tests.mjs"`；保留现有 `test:clis`。
- [ ] 修改 `verify-external-clis.ts` 的 `writeMockScript`：Windows 下写 `mock-*.mjs` 与 `mock-*.cmd`（`@echo off` + `"<node.exe>" "%~dp0mock-*.mjs" %*`），返回 `.cmd` 绝对路径；非 Windows 保持 `.mjs`。确保 `CLAUDE_CLI_BIN` 等环境变量指向返回路径。
- [ ] 新建 `ci.yml`：`on: [push, pull_request]`，`strategy.matrix.os: [ubuntu-latest, windows-latest]`，`actions/setup-node@v4` Node 22，依次 `npm ci`、`npm run typecheck`、`npm test`、`npm run test:clis`、`npm run build:server`、`npm run build:web`。
- [ ] 运行 `npm test` 和 `npm run test:clis`，均应 exit 0；检查新 CI YAML 语法并提交（本地 commit）。

### Task 2: LAN 鉴权、Origin、请求体与文件策略止血

**Files:**
- Modify: `packages/server/src/lan-access.ts`
- Modify: `packages/server/src/index.ts`
- Modify: `packages/harness-auth/src/policy.ts`
- Create: `packages/server/src/lan-access.test.ts`
- Create: `packages/harness-auth/src/policy.test.ts`

**Interfaces:**
- `LanAccessManager.isRequestAuthenticated({cookieHeader?})` 仅凭 HMAC 会话 cookie 放行普通 API；不再把 6 位访问码或任何 `pairToken` 当通用 bearer/header。`/api/lan/login` 仍用 `verifyPasscode`/`verifyPairingToken` 换 cookie。
- `isLoopbackOriginHeader(originHeader, expectedPort?)`：缺失 Origin 仅视为非浏览器兼容；`"null"` 永远 false；有 Origin 时必须 host 为 loopback 且端口等于服务端口或 Vite 开发端口 `5178`。
- `isDirectLoopbackRequest` 将 `hostHeader` 的端口传给 origin 校验；有 `Sec-Fetch-Site: cross-site` 时返回 false。
- `extractClientKeyForRateLimit` 默认只用 socket remoteAddress，不再信任客户端提供的 X-Forwarded-For/CF 头。
- 《web 访问》新增 `POST /api/lan/login` 先 `check`、随即 `recordFailure` 预占失败额度再等待 body；成功才 `recordSuccess`；并发请求不能先全部通过 check。
- `LanLoginRateLimiter.prune`/新条目上限不得淘汰仍锁定或尚未过期的 key。
- `app.use("/api/lan/login", bodyLimit(...8KB...))` 和全局 `app.use("/api/*", bodyLimit(...16MB...))` 放在 API 路由前，超限返回 JSON 413。`requestTimeout`/`headersTimeout` 改有限值（request 300s、headers 30s），LAN listener 同步。
- `isSensitiveSecretPath` 统一 `path.sep`/slash 后匹配 `.ssh/.gnupg/.aws/.kube/Library/Keychains`；artifact 解析在任何 `existsSync/realpathSync` 前拒绝 UNC/设备路径（`\\`、`//`、`\\?\`）。
- `DEFAULT_SAFE_COMMAND_RULES` 删除可读取任意相对/变量路径或带写副作用的 `cat *`、`head *`、`tail *`、`wc *`、`rg *`、`grep *`、`find *`、`git log*`、`git diff*` allow；仅保留极窄无路径命令。`hasShellMutationOrChaining` 增加 `$`/换行检测。`cat .env`、`find . -delete` 不再 auto-allow。
- [ ] 添加单元测试：`Origin:null` false、陌生 localhost 端口 false、同端口/5178 true；`isRequestAuthenticated` 只认 cookie；限流器对并发预占/锁定条目不淘汰；workspace 策略下 `cat .env`、`cat "$HOME/.ssh/id_rsa"`、`find . -delete` 不是 `allow`；敏感路径 Windows 反斜杠与 UNC 被拒。
- [ ] 运行新增测试、typecheck、`npm test`；提交。

### Task 3: MCP 房间绑定与不可桥接 CLI 的房间门槛

**Files:**
- Modify: `packages/harness-pi/src/room-access.ts`
- Modify: `packages/harness-pi/src/engine.ts`
- Modify: `packages/server/src/index.ts`
- Create: `packages/harness-pi/src/room-access.test.ts`
- Create: `packages/harness-pi/src/provider-access.ts`
- Create: `packages/harness-pi/src/provider-access.test.ts`

**Interfaces:**
- `canRead(kernel, actorRoomId, targetRoomId)`：同一房间 true；`sudo` true；`user` 仅凭 `room_read:<target>`；缺失/guest/不存在房间 actor 一律 false（不再默认全读）。
- Engine 新增公开：
  - `issueMcpToken(roomId: string, personaId?: string): string`（随机 >=32 bytes hex，存进程内 Map，token→固定绑定）
  - `resolveMcpBinding(token: string): { roomId?: string; personaId?: string } | null`
  - `setLocalMcpEndpoint(endpoint: { url: string; authToken?: string } | null)` 继续保存服务级 legacy token；`buildAcpMcpServers(roomId, personaId)` 每次签发绑定该 room/persona 的新 token，不再把全局 token 发给 ACP。
- `POST /api/mcp`：从 `Authorization: Bearer` 取 token，传 `engine.resolveMcpBinding`；命中普通绑定则把绑定 roomId/personaId 传给 `handleTedcubMcpRequestAsync`；命中服务 legacy token 则上下文为空（guest，读不到任何房间）；**完全忽略请求的 X-Tedcub-Room-Id / X-Tedcub-Persona-Id**。无效 token 401。
- `provider-access.ts` 导出 `canUseProviderInRoom(kernel, defaultPolicy, roomId, providerId): {allowed:boolean; reason?:string}`。`claude-cli`/`codex-cli`/`opencode-cli` 仅当 `resolveEffectiveRoomAuth(...).authState.preset === "full-auto"` 时 allowed；其余 provider 不受此门槛。
- Engine 在 `sendMessage` 进入 generic external CLI 分支前调用上述函数，拒绝时写出明确错误并不启动 CLI；`resolveFallbackCandidate(roomId,...)` 跳过不允许的 provider。fallback 对 enabled 的过滤在 Task 4 一并收紧。
- [ ] 测试：`canRead` 对 undefined/不存在 actor 为 false，普通员工未授权读其他房 false；带 grant true；经理 true。用 fake kernel/default policy 测 `canUseProviderInRoom` readonly/workspace 拒绝三个 generic CLI、full-auto 允许、gemini-cli 不受该规则影响。可在 engine 层用 env mock CLI 测试拒绝时不调用二进制（不启动真实 CLI）。
- [ ] 运行测试、typecheck；提交。

### Task 4: 模型网关后端——四协议、持久化、安全密钥生命周期、回退与截断

**Files:**
- Modify: `packages/provider-plugins/src/types.ts`
- Modify: `packages/provider-plugins/src/registry.ts`
- Modify: `packages/provider-plugins/src/index.ts`
- Create: `packages/provider-plugins/src/api-protocols.ts`
- Create: `packages/harness-pi/src/model-gateway.ts`
- Create: `packages/harness-pi/src/model-discovery.ts`
- Create: `packages/harness-pi/src/model-gateway.test.ts`
- Modify: `packages/harness-pi/src/engine.ts`
- Modify: `packages/harness-pi/src/summary.ts`（同协议字段/模型工厂）
- Modify: `packages/harness-pi/src/channel-health.ts`
- Modify: `packages/server/src/index.ts`
- Modify: `packages/web-chat/src/api.ts`（仅类型/方法，不碰组件）

**Interfaces:**
- `api-protocols.ts`（无 Node 依赖，server/web 可 import）：
  ```ts
  export type ApiProtocol = "openai-completions" | "openai-responses" | "anthropic-messages" | "google-generative-ai";
  export type ClientCompatibilityProfile = "default" | "claude-code" | "codex-cli" | "gemini-cli";
  export interface ApiProtocolDescriptor {
    id: ApiProtocol; label: string; labelZh: string; defaultBaseUrl: string;
    defaultApiVersion?: string; supportsModelDiscovery: boolean;
    modelListMode: "openai" | "anthropic" | "gemini";
  }
  export const API_PROTOCOL_DESCRIPTORS: readonly ApiProtocolDescriptor[];
  export function isApiProtocol(value: unknown): value is ApiProtocol;
  ```
  描述器：OpenAI Chat=`https://api.openai.com/v1`；Responses 同基址；Anthropic=`https://api.anthropic.com`（API version 缺省 `2023-06-01`，允许覆盖）；Gemini=`https://generativelanguage.googleapis.com/v1beta`。
- `ProviderModuleConfig` 扩展：`apiProtocol?`, `apiVersion?`, `clientCompatibility?`, `headers?: Record<string,string>`, `reasoningLevel?: "off"|"low"|"medium"|"high"`, `modelMetadata?: Record<string,{contextWindow?:number;maxTokens?:number;reasoning?:boolean}>`。
- `ProviderModulePublicState` 扩展公开投影：`apiProtocol`, `apiVersion?`, `clientCompatibility?`, `headerNames?: string[]`, `reasoningLevel?`, `modelMetadata?`，绝不包含 `headers` 值或 `apiKey`。
- `model-gateway.ts`：
  - `sanitizeCustomHeaders(input): {headers: Record<string,string>; errors: string[]}`，拒绝保留头与非法名/值，去重大小写。
  - `resolveClientHeaders(profile): Record<string,string>`：默认 `User-Agent: Tedcub/<version>`；四个 UA 预设映射（claude: `claude-cli/2.1.0 (external, cli)`，codex: `codex_cli_rs/0.98.0`，gemini: `GeminiCLI/0.1.0`；Custom/headers 在自定义中显式传 User-Agent 时覆盖），最后合并 `provider.headers` 中允许的字段。
  - `normalizeBaseUrlForProtocol(baseUrl, protocol)`：仅 http/https，去尾部 slash；OpenAI 保留 `/v1`（host-only 时补 `/v1`）；Anthropic 去掉末尾 `/v1` 供 SDK 追加；Gemini host-only 时补 `/v1beta`。
  - `buildPiModel(config)` 导出并替代 engine 私有版本：api/provider 按协议映射（`openai-completions/openai`, `openai-responses/openai`, `anthropic-messages/anthropic`, `google-generative-ai/google`），reasoning/contextWindow/maxTokens 取 metadata，`input:["text"]`，`headers: resolveClientHeaders`。默认 contextWindow 128000、maxTokens 8192（对显式覆盖尊重），不再对所有模型硬编码 4096。
  - `toPiProtocolBinding(protocol)` 给 `toPiHistory` 设置 api/provider。
- `model-discovery.ts`：
  - `class ModelDiscoveryError extends Error { code: "unauthorized"|"not_found"|"unsupported"|"rate_limited"|"network"|"invalid_response"; status?: number }`
  - `discoverModels(input:{apiProtocol,baseUrl,apiKey,apiVersion?,headers?,clientCompatibility?,timeoutMs?,fetchImpl?}): Promise<{endpoint:string; models:Array<{id:string;name?:string;contextWindow?:number;maxTokens?:number;reasoning?:boolean}>; warnings?:string[]}>`
  - OpenAI 两协议 `GET <root>/models` + `Bearer`；Anthropic `<origin>/v1/models?limit=1000` + `x-api-key` + `anthropic-version` + 游标分页 `after_id`；Gemini `<...>/v1beta/models?pageSize=1000` + `x-goog-api-key`，翻页 `pageToken`，把 `models/<id>` 去前缀，过滤 `supportedGenerationMethods` 存在且不含 generateContent 的项。401/403→unauthorized，404/405→unsupported，429→rate_limited，其他非 2xx→invalid_response，网络/超时→network。错误详情不得包含 Key/headers。只用 fetchImpl 可注入测试；总超时用 AbortController。
- Engine：
  - `LlmRuntimeConfig` 增加同名字段；`seedInitialModuleFromLlmConfig`、`getPersistedModulesSnapshot`、`bootstrapEnabledModules` 白名单、`buildRuntimeConfigForMode`、`getModulesPublicState`、`updateProviderModule`、`updateLlmConfig`、`getLlmPublicConfig` 全链路保留新字段。
  - 服务端 `PersistedLlmConfig` 增加 `apiProtocol?`/`apiVersion?`，初始化传给 engine；POST `/api/config/llm` 解析 `apiProtocol`、`apiVersion`、`clientCompatibility`、`headers`、`reasoningLevel`、`modelMetadata`；PATCH modules 同样转发。新增 `POST /api/config/llm/models/discover`（接收上述连接字段+可选 apiKey，调用 engine.discoverModels）；若 baseUrl/protocol 相对已保存值改变且 apiKey 留空，复用旧 Key 必须被拒绝并要求重新输入；错误返回 `{ok:false,error,code,status}`，绝不返回 Key。
  - `updateProviderModule` / `updateLlmConfig` 接收 `clearApiKey?: boolean`；清除后 `apiKey=""`。当 protocol 或 URL origin 改变且未提供新 apiKey 时，不复用旧 Key（即使同 host 改 path 可保留）。保留 `patch.apiKey` 空字符串的旧行为“留空不修改”，显式清除只靠 `clearApiKey`。
  - `updateProviderModule` 无效启用（缺 URL/Key）时把槽保存为 disabled 并若它是当前 active 模式则切到下一个可用 enabled 模块或 demo；清理 fallback/lastWorking，避免旧端点继续被调用/重启复活。正常禁用也清 lastWorkingRoute（及 onLastWorkingChanged 持久化）。
  - `resolveFallbackCandidate` 只入队 enabled 模块；lastWorking/configured 也要 enabled；去掉“无条件入队全部已安装 CLI / 免费网关”的旧行为。`getFallbackStatus` 只报告 enabled 的 fallback/lastWorking。
  - `channel-health.decideFallbackAction`：任意 `executedToolsCount > 0` 返回 allowFallback:false（保留清楚 reason），不再透明回退重放。
  - Engine 在 lastAssistant 处理 `stopReason === "length"`：设置 `runError` 为明确“达到 max_tokens 截断”错误，保留正文并追加可见截断警告；不被计作正常成功。同步 summary 工厂使用 buildPiModel/协议字段。
  - `listProviderPlugins` 描述 `openai-compatible` 名称改为“独立模型 API”，描述包含四协议；`ProviderPluginId` 不变。
- [ ] 测试 `model-gateway.test.ts`（用 node:http 临时本地 server 或注入 fetchImpl）：
  - 四协议 discovery 的 URL、鉴权头、分页/解析、401/404/超时错误映射；Gemini `models/` 前缀移除与 supportedGenerationMethods 过滤。
  - sanitize headers 拒绝 CRLF/保留头；四种 UA 预设与自定义覆盖；buildPiModel 的 api/provider/baseUrl（Anthropic strip /v1、Gemini 默认 /v1beta）、metadata 最大输出、headers。
  - Engine 回归（用临时 dataDir 的 SopKernel + fake fetch/agent 可注入或直接调用公开 updateProviderModule/updateLlmConfig）：apiProtocol 等通过 snapshot/bootstrap 往返；换域空 Key 不复用；clearApiKey 生效；禁用模块不成为 fallback；缺 URL 启用不会保留 active 旧端点。
- [ ] 运行相关测试、typecheck、build；提交。

### Task 5: 用量三账归一与 cacheWrite / Codex 修正

**Files:**
- Create: `packages/harness-pi/src/usage-accounting.ts`
- Create: `packages/harness-pi/src/usage-accounting.test.ts`
- Modify: `packages/harness-pi/src/engine.ts`
- Modify: `packages/harness-pi/src/external-cli.ts`
- Modify: `packages/sop-kernel/src/diagnostics.ts`
- Modify: `packages/sop-kernel/src/rollover.ts`
- Modify: `packages/sop-kernel/src/kernel.ts`
- Modify: `packages/sop-kernel/src/model-token-profile.ts`

**Interfaces:**
- `usage-accounting.ts`：`export interface StepUsage {input:number;output:number;cacheRead:number;cacheWrite:number}`、`normalizeCodexUsage(raw)`（cached 是 input 子集，fresh=max(0,input-cached)）、`sumTurnUsage(steps)` 返回 total 与 peakWindow（peak 按 input+cacheRead+cacheWrite，output 最大值）。
- Engine 的 Agent 统计循环同时累计 `cacheWriteTokens`，峰值比较包含 cacheWrite；`postTurn` 传 `cacheWriteTokens`；失败尝试 usage 累加到 `discardedUsage` 并在最终 trace 保留（可以为 contextStats 增加 failedAttempts / failedInputTokens 等；不要求 UI 显示所有）。
- `TurnTrace.contextStats` 增加可选 `cacheWriteTokens?: number`、`failedInputTokens?: number`、`failedOutputTokens?: number`。
- `computeEffectiveWindowWatermark` 接受 cacheWriteTokens，把其计入输入窗口；kernel.postTurn 转发；segment 水位和 rollover 不再漏缓存写。
- `model-token-profile` 读取 cacheWrite，合计真实 input 时计入 cacheWrite；统一成本权重由 helper 计算（Anthropic cacheWrite 至少按 1.25 倍 input 权重，其他协议按 1 倍；如已有更准确 benchmark 常量则使用它）。真实用量字段继续保留，模拟省流字段仍单列。
- `external-cli.ts` Codex turn.completed 规范化：inputTokens = max(0,input_tokens-cached_input_tokens)，cacheReadTokens=cached_input_tokens；其他 CLI 不改语义。
- [ ] 测试：normalizeCodexUsage(210,100)→fresh110/cache100；sumTurnUsage 多步 totals 累加、peak 取最大 input+cacheRead+cacheWrite；rollover 在有 cacheWrite 时达到正确水位；与已有（若有）usage 断言兼容。
- [ ] 更新受 TypeScript 新字段影响的调用方；运行 typecheck、相关测试、build；提交。

### Task 6: 设置页四协议表单、模型发现、兼容头与状态修复

**Files:**
- Modify: `packages/web-chat/src/components/LlmSettingsDialog.tsx`
- Modify: `packages/web-chat/src/components/llmSettingsFormSync.ts`
- Modify: `packages/web-chat/src/components/llmSettingsFormSync.test.ts`
- Modify: `packages/web-chat/src/api.ts`
- Modify: `packages/web-chat/src/App.tsx`
- Create: `packages/web-chat/src/components/llm-settings-form.ts`（纯 reducer/validation 可测）
- Create: `packages/web-chat/src/components/llm-settings-form.test.ts`

**Interfaces/Behavior:**
- `llmSettingsFormSync.ts` 快照扩展并保留：`customApiProtocol`, `customApiVersion`, `customDefaultModel`, `customClientCompatibility`, `customReasoningLevel`, `customContextWindow`, `customMaxOutputTokens`, `customModelMetadata`, `hasSavedCustomHeaders`。`extractLlmSettingsFormSnapshot` 优先 `customMod.defaultModel`，不再回退成硬编码 `gpt-4.1`（仅无模块时才默认 model 文本）。
- 独立 API 展开区顺序：协议下拉（四描述器来自共享模块，显示协议名/中文名）→ Base URL（按协议 placeholder/default；编辑时展示 endpoint 预览）→ API Key（保存状态/留空不修改 + “清除已保存 Key”按钮）→ API version（Anthropic 可选默认）→ 模型 ID 文本 + “获取模型”按钮（states: loading/success/empty/error，保留旧列表；显示发现数量/错误；不改变 defaultModel）→ 默认模型下拉（若旧默认不存于列表，显示但仍保留并警告，只有用户明确改才换）→ 高级折叠：上下文窗口、最大输出、reasoning level、客户端兼容标识（default/Claude Code CLI (UA)/Codex CLI (UA)/Gemini CLI (UA)，文案明确仅请求头非 OAuth）、custom headers 文本框+清除按钮、reasoning/vision 不做假开关只存可支持字段。
- 提交保存 PATCH 字段 `apiProtocol`, `defaultModel`, `models`, `baseUrl`, `apiKey`（非空时）, `clearApiKey`（仅用户点清除后）, `apiVersion`, `clientCompatibility`, `reasoningLevel`, `modelMetadata`, `headers`（非空文本时解析），`enabled` 按原按钮；前端 URL/头/数字校验，字段错误不发送。`defaultModel` 必须是用户保留或列表之一；空模型列表不再伪造 `gpt-4.1`。
- 上下文保存：只调用 `api.updateContextConfig`（不再跟着 POST `/api/config/llm`），并在 auto 模式下如果要固定保存自定义阈值，显式带 `rolloverSoftTokenMode: "manual"` 或写当前模型 override（选最简单且不破坏语义的实现）；用响应 `context` 写回表单/health 并显示实际生效值。`onSaveLlmAndContext` 不再吞 warning/失败；成功先消费 mutation 返回的 llm/modules/providers。
- 状态修复：新增 `useOperationSet`/busy by module 或全局变更锁；`onRefreshHealth` 不再全量 `refreshAll` 导致无关请求失败覆盖 mutation 成功；优先直接使用 res.llm/modules；对健康刷新请求加 generation 计数，旧响应不覆盖新状态（至少在设置/模型选择链路）。
- 组件保持挂载或把草稿提升到 `SettingsWindow`，切换设置 tab 不丢未保存表单。添 `label htmlFor`, `aria-expanded`, `aria-live`, 错误 `role=alert`；API 地址/Key/模型输入响应 Enter。
- 添加纯函数测试：defaultModel 保存不被首项覆盖；空模型非法；验证 URL/头；上下文 auto→manual 有效；snapshot 字段往返。组件渲染测试若无测试 DOM 环境，至少测试 helper State。
- [ ] 运行 `npm test`、typecheck、`npm run build:web`；用现有 UI 手动/静态审查关键流程；提交。

### Task 7: 结构收口、死代码与原生桥去重

**Files:**
- Create: `packages/server/src/llm-config.ts`（至少将 LLM 持久化读写/字段归一从 index.ts 移到可测模块，index 只调用）
- Create: `packages/harness-pi/src/provider-routing.ts`（把 enabled/fallback eligibility 等纯决策从 engine.ts 抽出，供 engine 使用并有测试）
- Delete: `packages/web-chat/src/components/SopInspectorDrawer.tsx`
- Delete: `packages/web-chat/src/components/ChatSettingsDialog.tsx`
- Delete: `packages/web-chat/src/components/CreateGroupDialog.tsx`
- Delete: `packages/sop-kernel/src/verify.ts`
- Create: `shells/shared/native-bridge.js`
- Modify: `shells/windows/Program.cs`, `shells/windows/build-app.ps1`, `shells/macos/Sources/main.swift`, `shells/macos/build-app.sh`, `packages/web-chat/src/components/llmSettingsFormSync.test.ts`（or split native bridge test）
- Create: `scripts/generate-native-bridge.mjs` + generated source files (build artifacts can be in ignored build path; commit shared source, not generated duplicates unless build needs).

**Behavior:**
- 抽取后不改变外部 API/行为；新增纯函数单测覆盖 LLM config 读写往返（含旧文件缺字段、损坏文件不崩溃）与 fallback eligibility。
- 删除无引用死文件前用 `git grep` 复核零 import；新增 `noUnusedLocals` 不强行全局开启（会引发大量既有错误），只删除死文件。
- 原生桥：把当前相同的 `window.TedcubNativeShell` 注入 JS 移到 `shells/shared/native-bridge.js`；在构建前由 `scripts/generate-native-bridge.mjs` 生成 `shells/windows/GeneratedNativeBridge.cs` 和 `shells/macos/Sources/GeneratedNativeBridge.swift`（固定常量/函数返回嵌入内容，不手改生成物），build 脚本调用生成器并把生成源加入编译。Host 代码改为调用生成的 `BuildNativeBridgeInjectionScript()` / `nativeBridgeScript()`，移除旧内嵌大段。若动态 `appearance` 插值难共用，把仅变量占位符在生成 JS 内保留并由各 host 做最少替换。更新原先抽源码的测试：直接读 shared JS 的 vm 行为测试，另保留对 host 调用生成物的静态断言。
- [ ] 运行 typecheck、npm test、build:web、build:server；如果本机有 .NET csc，实际构建 Windows app（可选但尽量），否则至少 `dotnet`/csc 不可用说明在报告。不要假称 macOS Swift 在本机编译过。提交。

### Task 8: 依赖升级与最终文档/回归

**Files:**
- Modify: `package.json`, `package-lock.json`, code references as needed
- Modify: `README.md`, `README.zh-CN.md` (remove false test script claims; document four protocols, compatibility labels caveat, test commands)
- Optional: small code fixes surfaced by build/tests

**Dependencies:**
- 先执行 `npm audit --omit=dev` 记录基线。
- 升级 `@hono/node-server` 到 `2.1.13`（若与 Hono 4 不兼容则选已修复该 advisory 的可用版本，并验证 build/typecheck）。
- 迁移 `@mariozechner/pi-ai` / `@mariozechner/pi-agent-core` 到 `@earendil-works/pi-ai` / `@earendil-works/pi-agent-core` 最新 1.x（`npm view` 查最新，当前看到 1.10.0），更新全部 import 与 lockfile；若 API 变化导致大规模不兼容，先做最小兼容封装不破坏功能；如确实无法稳定迁移则回滚该项并在最终报告说明阻塞与本机证据（不要半迁移）。
- `xlsx` 保持若无法升级：检查官方可用新版本/sheetjs 渠道；若无法安全升级，添加明确的输入文件大小/解析隔离限制并报告残余风险，不静默忽略 audit。
- [ ] 运行 npm audit 对比、typecheck、npm test、test:clis、build:server、build:web。新增/更新文档并提交。
- [ ] 最终整分支审查（独立 reviewer）与一次修复，汇总未解决残余风险。
