# Tedcub 升级与修复说明（UPGRADE_CHANGELOG）

## V4.3 · GeoNodes 模板一键 action
- `tedcub_blender` 新增 `gn_template` action（`template=list` 返回目录与默认参数；否则一键建树 + probe + 预算护栏 + 导出 blend/GLB），并提供 `POST /api/plugins/blender-studio/gn-template`。
- 新增 `gn-templates-meta.ts`：模板目录、参数白名单校验（未知参数/类型错误/非法物体名直接拒绝，杜绝脚本注入）。
- GLB 导出使用 `export_apply=True` + `use_visible=True`，使 GeoNodes 实例进入 GLB 且不重复导出隐藏源物体。
- 集成测试覆盖：目录、四类非法输入拒绝、散布 300 实例、墙体 9m×3 个洞且通过护栏。

## V4.2 · GeoNodes 模板库（支柱 15）
- 新增 `prelude-geonodes.ts`：名称式节点构建器 `_TcGN` + 8 个参数化模板（沿线实例化[增强：缩放/旋转抖动、种子、按长度等距、多源随机]、地表散布[随机/泊松盘、贴法线、倾斜抖动]、3D 网格阵列、环形阵列、模块化错缝砌墙、带门窗洞实心墙、台阶、围栏）+ `tc_gn_list_templates` / `tc_gn_apply_template`。
- `tc_gn_set_input` 修复参数修改后不刷新的问题（同时标记宿主对象更新）。
- 真实 Blender 5.2.2 集成测试 `geonodes-templates.test.ts`：验证每个模板可建树，且改参数后实例数/几何随之变化（密度 2→6 实例 200→600；门洞 2→0 三角面 54→12）。

## V4.1 · 社区实践增强（GitHub/X 调研）
- 新增 Blender 支柱 14（`prelude-ai-cleanup-probe.ts`）：`tc_clean_ai_mesh`（AI 底模清碎壳/合并点）、`tc_uv_snap_to_trim`（Trim Sheet UV 映射）、`tc_probe_scene`（Bind-then-Probe 类型化场景快照）、`tc_guard_modifier_budget`（修改器栈/求值面数护栏）；真实 Blender 5.2.2 集成测试通过。
- `game-3d-pipeline` skill 增补社区实践章节。
- 新增 `tc_gn_instance_along_curve` / `tc_gn_set_input`（GeoNodes 按插槽名建树、按名改参；适配 5.2 `modifier.properties.inputs` 新 API）。
- QA 评分新增 `FLOATING_SHELLS`（漂浮碎壳，major）。

## V4 · 3D 游戏全流程质检闸门
- 新增 Blender 支柱 13：`tc_qa_audit` / `tc_qa_audit_scene`（只读审计：面数、非流形、UV 重叠/越界、缩放、贴图尺寸、LOD/碰撞、命名）。
- 新增 `game-asset-qa.ts`：按平台(mobile/web/pc/console)与资产类型评分，blocker 必修，≥80 分放行。
- 新增 skill `game-3d-pipeline`：S1–S7 阶段闸门式全流程 SOP。
- `tedcub_blender` 新增 `qa_gate` action（参数 platform/role），并提供 `POST /api/plugins/blender-studio/qa-gate`；Blender Studio 卡片新增「QA 闸门」按钮，显示分数与前 3 条问题。
- 已用真实 Blender 5.2.2 实测通过：能正确识别未应用缩放、命名不规范、缺碰撞、原点偏移（集成测试在 Blender 不存在时自动跳过，可用 `TEDCUB_TEST_BLENDER` 指定路径）。
---

## 〇、v0.1.41（build 049 · 完整规划全量落地：批次 1–3）

> 版本口径：`package.json` = `0.1.41 / tedcubBuild 049`。在 `v0.1.40`（P6 拆分收敛基线）之上完整落齐批次 1–3 全部规划能力，根目录附完整规划文档 `TEDCUB_SUBAGENT_ARCHITECTURE.md`。

### 批次 1 · 基础修补与上下文分段升级
- **Windows 桌面壳直连优先恢复**（`shells/windows/Program.cs`）：更新器镜像列表恢复 GitHub 官方直连（`""`）为首位。
- **9Router（Port 20128）关闭彻底不自启**（`ninerouter.ts` / `auto-bootstrap.ts` / `engine.ts`）：收口启动热身、备用回退、单轮路由与自动引导为严格校验 `enabled === true`，并补充 Windows/POSIX 端口安全兜底停服。
- **上下文分段升级**（`model-token-profile.ts` / `kernel.ts` / `server/index.ts` / `LlmSettingsDialog.tsx` / `TokenOptimizationStage.tsx` / `SystemDashboardPanel.tsx` / `llmSettingsFormSync.ts`）：默认单段上限升至 **128K**，移除 `16K`，提供 `32K / 64K / 128K / 256K / 500K / 1M` + 自定义输入（4K–1M）；切段衔接原话新增 **8 轮 / 16 轮**（内核硬钳制同步放宽至 1M / 16 轮）。

### 批次 2 · 固定核心工具集 + 轻量 Subagent + 断网续跑 + 项目规范自动加载
- **稳定核心工具集保护 Prefix KV Cache**（`tools.ts`）：取消易误伤的 `chat / work` 正则降级，以「权限档位 × 工作空间」区分场景，100% 完整保留现有 `Squad` 多角色协作。
- **轻量无状态 Subagent**（`subagent-runner.ts` / `tools.ts` / `engine.ts` / `slash-command-plugin.ts`）：内置 `Explore`（纯只读）、`Verify`（独立验证审查）、`Worker`（隔离执行）3 角色，支持主 Agent 自动派生与输入框 `/subagent` 手动并发，用完即焚不建侧栏房间。
- **Claude 风格断网主动探活与断点续跑**（`network-recovery.ts` / `engine.ts`）：区分永久错误与瞬断网络错误，断网后指数退避探活上游，恢复即承接已有工具结果无缝续跑。
- **项目级规范自动加载**（`project-rules.ts` / `room-workspace.ts` / `WorkspaceCapsule.tsx`）：按 `TEDCUB.md` → `CLAUDE.md` → `AGENTS.md` 优先级加载（4000 字上限 + `<project_conventions>` 安全围栏），顶栏工作空间胶囊支持预览与单房暂停/启用。

### 批次 3 · Diff 行级批注、对话导航刻度条、推荐下一步与分模型防封安检
- **Diff 行级批注 & 批量回传**（`DiffViewerPane.tsx`）：支持在行内/分栏 Diff 任意行添加锚定批注（含文件变更过期提醒）并一键打包提交给 Agent 修改。
- **对话导航刻度条 Jump Rail & 回复后推荐下一步**（`JumpRail.tsx` / `NextStepSuggestions.tsx` / `ChatStage.tsx`）：右侧等距融合刻度条（微距放大 + 预览卡 + 拖动快扫 + `Alt+↑/↓` + 目录大纲顶部 5 项语义筛选），最新回复底部智能推荐下一步（直发 + `✎` 填入微调）；同步补齐 `ChatStage` 的 `activeArtifactPath` 成果高亮透传。
- **分模型 13 套提示词优化预设 & Claude Code 12 维全域防封安检**（`prompt-presets.ts` / `safeguard-engine.ts` / `PromptPresetsSafeguard.tsx` / `ChatComposer.tsx`）：内置 13 套预设与可组合修饰词、按需优化落回输入框并支持 `↶ 还原原文`；Claude 12 维发送前安检覆盖辱骂/越狱/法律政策/黑客破解/CBRN/芯片出口管制/中国高校与名人/时间环境指纹自动剥离/零宽水印清洗/染毒项目隔离防火墙与 **Google Play 唯一支付红框警示**。

### 单测补齐
- 新增 `packages/harness-pi/src/v8-planning.test.ts` 与 `packages/web-chat/src/utils/safeguard-presets.test.ts`。

### 发版收口修复（合入 main 前 typecheck / 单测把关）
- `harness-pi/src/tools.ts`：Subagent 汇总模板里的 `.join("…")` 原先写成裸换行导致 TS1002 未闭合字符串，改为 `.join("\n\n---\n\n")`。
- `harness-pi/src/engine.ts`：`const agent: Agent = new Agent({...})` 显式标注类类型，解除 `onDispatchSubagents` 回调自引用造成的 TS7022/TS7006 隐式 any 链。
- `web-chat/src/components/ChatStage.tsx`：推荐下一步的聚焦回调改为 `composerRef?.current?.focus()`，消除 TS18048 可能 undefined。
- `web-chat/src/utils/prompt-presets.ts`：`inferPromptModelFamily` 先识别 `deepseek` 再匹配 `openai`，修正 `openai-compatible + deepseek-chat` 被误判为 `codex` 的问题（`safeguard-presets.test.ts` 13 套预设用例恢复通过）。

---

## 〇、v0.1.40（build 048）· 自研主线收敛 + 远端独有能力保留

> 版本口径：`package.json` = `0.1.40 / tedcubBuild 048`。主线以 v7 自研线（build 045 + P6 重构）为准，叠在 v0.1.39 历史之上，**保留远端 v0.1.39 独有的 13 个文件**（不覆盖、不删除）。

### 1. P6 前端拆分（web-chat / App.tsx 6035 → 3822 行）
- 抽出 40+ 领域 hooks（`useInteractivePrompt` / `useSquadPlanExecutor` / `useParallelGroupReview` / `useTurnSend` / `useRoomMessagesSync` 等）与 10 个视图组件（`AppLeftColumn` / `AppCenterColumn` / `AppRightColumn` / `AppOverlays` / `AppConfirmDialogs` / `AppCenterColumn` 等）。
- 剩余 50 个 ≤19 行薄胶水块经评估不再拆（收益低、破坏原依赖数组风险高），P6-D 结项。

### 2. P6 服务端拆分（server / index.ts 1856 行）
- 路由按域拆到 `routes/*.ts`（archive / artifacts / git / chat / rooms / trails / llm-config / squads / scheduled / capabilities 等 20+ 个路由模块）。
- 抽出 `git-service.ts` / `room-workspace.ts` / `browser-proxy.ts` / `terminal-ws.ts` / `artifact-preview-paths.ts`。

### 3. 痕量治理与降噪（延续 v0.1.37 记录）
- `sop-kernel/src/trail-governance.ts` 6 层校验 + `TrailGovernanceError`，`appendTrailSafe` / `backpropFieldNote` 受治理；`vendor/sop-md` 0.3.14。
- `harness-pi/src/sensory-membrane.ts` 观测脱水 + 帧间 delta；`turn-usage-ledger` / `turn-stage-helpers` / `engine-helpers` / `turn-progress-monitor` 四层归因与安灯停线。

### 4. 顺带回补的远端 v0.1.39 行为修复
- `server/src/llm-config.ts`：`normalizePersistedLlmConfig` 在 `standaloneProviders` 存在时以多实例列表为唯一事实来源，重建 / 删除遗留 `modules["openai-compatible"]` 镜像（防止启动时复活已删除或过期的 key），`standalone-providers.test.ts` 全绿。

### 5. 保留的远端 v0.1.39 独有文件（13 个）
- 其中 `deepseek-harness.ts` / `dsh-protocol.ts` / `deepseek-harness.test.ts` 为**参考保留、尚未接线**：v7 的 provider-plugin 注册表 / engine / agy-acp-client 未含 `deepseek-harness` 分支，故在 `tsconfig.json` 与 `scripts/run-tests.mjs` 中显式排除，避免 typecheck 与单测被未接线模块拖红；后续接线另开 P7。
- `.github/workflows/ci.yml`、`release-linux.yml`、`release-macos.yml`
- `packages/harness-pi/src/deepseek-harness.ts`、`deepseek-harness.test.ts`、`dsh-protocol.ts`、`fixtures/mock-dsh-acp.mjs`
- `packages/server/src/asr-config.test.ts`、`standalone-providers.test.ts`
- `packages/web-chat/src/components/interactive-prompt-options.test.ts`
- `shells/linux/Install-Desktop-Shortcut.sh`、`Start-Tedcub.sh`、`build-tarball.sh`

---

## 〇、v0.1.37（build 045）· 0.1.36（build 044）治理 / 降噪回补

> 版本口径：`package.json` 版本保持 `0.1.37 / tedcubBuild 045`，内容 = **build 045 自研基线 + 0.1.36 (build 044) 治理/降噪回补**（`tedcubReleaseNote` 字段）。
> 同步铁律：v7 唯一主线，上游只做 hunk 级增量，禁止整文件覆盖自研文件；逐条 fork-only 清单见 `SYNC_LEDGER.md`。

### 1. 痕量写回治理（防投毒，来自 0.1.36）
- 新增 `sop-kernel/src/trail-governance.ts`（6 层校验 + `TrailGovernanceError`）与 `verify.ts`；`vendor/sop-md` 升到 0.3.14（新增 `core/governance.py`）。
- `kernel.ts`：`appendTrailSafe` / 受治理的 `backpropFieldNote` / `roomExecutionEvidence` 三个方法；`appendTrail` 降为其薄包装。
- 调用点：`mcp-bridge.ts` 的 `tedcub_append_trail`、`server/index.ts` 的 `POST /api/trails` 均改走 `appendTrailSafe`，被拦返回 `ruleId` + 错误文本（不抛出）；`tedcub_sop_backprop` / backprop 路由透传 `allowLocalPaths`。
- `engine.ts`：Pi 与外部 CLI 工具结束分支写入 `recordRoomExecutionEvidence({ lastToolName, lastToolOk, andonActive, lastFaultLayer })`，让 `[+]` 写入有客观依据。

### 2. 感知膜降噪（Token 成本，来自 0.1.36）
- 新增 `harness-pi/src/sensory-membrane.ts`（高噪声观测工具白名单脱水 + 帧间 delta，不碰 `read_file` 等）。
- `turn-watermark.ts`：新增 `evictStaleImageFrames` / `dehydrateStaleObservationToolResults`（保留最近 2 张原图 / 2 条原始观测）。
- `engine.ts` Pi `transformContext` 顺序：`evictStaleImageFrames → dehydrateStaleObservationToolResults → foldStaleToolResults`。

### 3. 熔断归因 + 安灯停线（来自 0.1.36）
- `turn-progress-monitor.ts`：四层归因 `agent_protocol / harness_runtime / host_capability / external_target`（结构化前缀优先，其次正则）、`faultLayerCounts` 统计、`LoopBreakerTripped` 带层名/建议/`requiresAndonHalt`。
- `engine.ts`：Pi 回合实例化 `TurnProgressMonitor({ maxConsecutiveSameError: 5, pollingSpinWindow: 18 })`；触发即记录原因、停 watchdog、emit `pi_andon_breaker`、`agent.abort()`，`runError` 与重试/中断判定均优先认安灯。

### 4. 发布与杂项
- 新增 `.github/workflows/release-windows.yml`（0.1.36 原样）：tag `v*` 或手动 dispatch → typecheck → `npm run package:windows:zip` → 上传并挂载 `Tedcub-Windows-x64.zip` 到 Release。
- 三个上游孤儿 UI（`SopInspectorDrawer.tsx` / `ChatSettingsDialog.tsx` / `CreateGroupDialog.tsx`）：上游自身也未接线，**未采用、不迁移**。

---

本次自动化改造围绕 **模型网关 Bug 修复、多独立模型 API 重构、不确定问题自定义回复识别、运行中插话自动续跑、三大云端实时语音识别接入与体验优化** 五大里程碑一次性落地。

---

## 一、模型网关 Bug 修复（Milestone 1.1）

| 涉及文件 | 修复内容 |
| :--- | :--- |
| `packages/provider-plugins/src/api-protocols.ts` | `ModelMetadataEntry` 扩展 `input?: Array<"text" | "image">`，支持按模型配置多模态能力。 |
| `packages/harness-pi/src/model-gateway.ts` | 1. 解除 `buildPiModel()` 中 `input: ["text"]` 硬编码，默认启用 `["text", "image"]`，修复独立 API 图片附件无法推理的问题。<br>2. `isLiveModelApiConfig()` 放行 `ollama` 及本地回环地址（`localhost` / `127.0.0.1` / `::1`）的无密钥接入。<br>3. `normalizeBaseUrlForProtocol()` 自动剥离用户误粘贴的 `/chat/completions`、`/responses`、`/v1/messages`、`/messages` 接口后缀。<br>4. 修复 `baseUrl` 为空时跳过 `apiVersion` 合法性校验的安全缺口。 |

---

## 二、独立模型 API 支持多实例 + 全新双栏 UI（Milestone 1.2 & 1.3）

| 涉及文件 | 变更内容 |
| :--- | :--- |
| `packages/provider-plugins/src/types.ts` | 新增 `StandaloneApiProviderConfig` 与 `StandaloneApiProviderPublicState` 类型。 |
| `packages/server/src/llm-config.ts` | `PersistedLlmConfig` 新增 `standaloneProviders[]` 与 `activeStandaloneProviderId`；旧配置中的单槽位 `modules["openai-compatible"]` 启动时自动平滑迁移，零破坏兼容。 |
| `packages/server/src/standalone-providers.ts` | 新增多独立 API 持久化管理器，支持增删改、切换主力通道与脱敏密钥保护（编辑留空不覆盖磁盘原密钥）。 |
| `packages/server/src/index.ts` | 新增 `GET/POST /api/config/llm/standalone`、`PUT/DELETE /api/config/llm/standalone/:id` 路由；模型发现接口 `/api/config/llm/models/discover` 支持按 `standaloneProviderId` 自动读取已保存密钥。 |
| `packages/web-chat/src/components/StandaloneApiManagerPanel.tsx`<br>`packages/web-chat/src/components/LlmSettingsDialog.tsx` | 重做独立模型 API 界面为 **Master-Detail 双栏布局**：<br>- 左侧：一键预设添加菜单（空白自定义 / DeepSeek / OpenRouter / 硅基流动 / 火山方舟 / Anthropic / Gemini / 本地 Ollama）、通道状态圆点、协议徽章、快捷删除。<br>- 右侧三张清爽卡片：连接配置（4 协议分段选择 + Base URL 规范化终点实时预览 + 密钥显隐 + 内联测试）、模型管理（一键拉取 + 搜索过滤 + 手动添加 + 星标置顶 + 默认模型单选）、折叠式高级选项。 |

---

## 三、询问不确定问题：自定义输入识别 A / B / C（Milestone 2）

| 涉及文件 | 变更内容 |
| :--- | :--- |
| `packages/web-chat/src/components/InteractivePromptTray.tsx` | 1. 新增 `optionLetterAt()` 与 `resolveReferencedOptions()`，精准识别用户在自定义输入框中写的 `A`、`选B`、`A和C`、`B，但把端口改成8080` 等字母引用。<br>2. 在自定义输入框上方新增 **A / B / C 快捷引用胶囊**，下方实时显示 **「自动识别选项：B = ...」** 绿色预览。<br>3. 提交时自动附带结构化选项对照表（`选项对照：A=...；B=...`），模型直接按对应选项执行，不再要求用户复述。<br>4. 修复单选模式下「已勾选选项 + 补充自定义说明」被覆盖丢弃已选项的 Bug。 |

---

## 四、运行中插话（Steer）：调整方案并自动继续推进（Milestone 3）

| 涉及文件 | 变更内容 |
| :--- | :--- |
| `packages/harness-pi/src/engine.ts` | 1. 升级 `steerCheckpointsByRoom` 快照结构，完整保存 `originalGoal`（原始总目标）、`summary`（已完成工具摘要）、`planSnapshot`（未完成计划步骤）与 `partialOutputTail`，早期未调工具阶段插话也不再丢失上下文。<br>2. 重写 `steerCueBlock` 为三步强约束协议（简短回应 → 立即调整方案 → 禁止停顿直接调工具续跑）。<br>3. 新增 **Steer 续推守卫（Continuity Guard）**：当模型回复插话后仅输出纯文本而未调用工具、且存在未完成目标/计划、用户插话不含停止意图时，自动触发一次内部续推继续执行。 |
| `packages/server/src/index.ts`<br>`packages/web-chat/src/api.ts`<br>`packages/web-chat/src/App.tsx`<br>`packages/web-chat/src/components/ChatComposer.tsx` | 透传 `steerMode`（`steer_and_continue` / `pause_and_answer`）；运行中在输入框发送按钮旁新增轻量模式切换胶囊（**「调整续跑」/「仅暂停问答」**）。 |

---

## 五、实时语音识别输入：腾讯 / 讯飞 / 豆包 + 一键注册（Milestone 4）

| 涉及文件 | 变更内容 |
| :--- | :--- |
| `packages/server/package.json` | 新增 `ws` 与 `@types/ws` 依赖用于本地 WebSocket 代理。 |
| `packages/server/src/asr-config.ts` | 持久化 `tedcub-asr-config.json`（权限 `0o600`），内置三家厂商官方注册/控制台直达链接与 3 步开通指引。 |
| `packages/server/src/asr-providers/tencent.ts`<br>`packages/server/src/asr-providers/xfyun.ts`<br>`packages/server/src/asr-providers/doubao.ts` | 服务端完成 HMAC-SHA1 / MD5 / 自定义 4 字节二进制帧 + Gzip 鉴权与流式协议适配（密钥全程不出本地服务端）。 |
| `packages/server/src/asr-proxy.ts`<br>`packages/server/src/index.ts` | 在 `httpServer` 上挂载 `/api/asr/stream` WebSocket 代理，并提供 `GET/PUT /api/settings/asr` 配置接口。 |
| `packages/web-chat/src/audio/asr-recorder.ts`<br>`packages/web-chat/src/components/AsrSettingsSection.tsx`<br>`packages/web-chat/src/components/GeneralSettingsPanel.tsx`<br>`packages/web-chat/src/components/ChatComposer.tsx` | 1. 支持 **浏览器内置免配置语音** + **腾讯 / 讯飞 / 豆包** 16kHz 16-bit 单声道 PCM 实时推流、静音自动结束（VAD）与自动发送开关。<br>2. 设置页（设置 → 通用 → 实时语音识别输入）每张厂商卡片均内置可点击的 **「去注册 / 开通服务 ↗」** 与 **「获取密钥 ↗」** 按钮及折叠式教程。<br>3. 聊天输入框新增麦克风按钮与全局快捷键 **`Alt+V`**，支持实时虚线预览与断句自动上屏。 |
| `shells/macos/Info.plist`<br>`shells/windows/Program.cs` | 补齐 macOS `NSMicrophoneUsageDescription` 声明与 Windows WebView2 `CoreWebView2PermissionKind.Microphone` 自动放行。 |

---

## 六、体验优化与部署说明（Milestone 5）

- **设置页顶部实时搜索（`packages/web-chat/src/components/SettingsWindow.tsx`）**：支持按中英文关键词（如「语音」「独立 API」「局域网」「权限」）秒速筛选左侧设置分组。

### 本地启动与验证步骤
解压后在项目根目录依次执行：
```bash
npm install
npm run typecheck
npm test
npm run build
```
> 注意：因 `packages/server/package.json` 新增了 `ws` 依赖，首次运行前请务必执行一次 `npm install`。

---

## 七、v2 专项热修复（Hotfix）

1. **修复独立模型 API 点击「测试 / 一键拉取模型」触发 React Error #31 崩溃**：
   - `packages/web-chat/src/components/StandaloneApiManagerPanel.tsx` 与 `packages/server/src/standalone-providers.ts` 统一将 `/api/config/llm/models/discover` 返回的 `DiscoveredModel[]` 对象数组规范化提取为 `id` 字符串数组，彻底消除对象直接渲染报错。
2. **修复独立模型 API 切换后不如原版流畅 / 配置未完整同步的问题**：
   - `packages/server/src/index.ts` 的 `syncActiveStandaloneToEngine()` 补齐 `engine.configureLlm()` 激活切换与 `llmConfigStore.save()` 全量落盘，确保设为当前主力后立即生效且重启不回退。
3. **升级「询问不确定问题」自定义回复识别（对齐 Claude Code 体验）**：
   - `packages/web-chat/src/components/InteractivePromptTray.tsx` 升级 `resolveReferencedOptions()`，支持中文混排与连续字母组合（如「我要AC结合，A为主，C要某个方面」），并在提交给模型的上下文中附带每个选项的完整 `label` 与 `description`。
4. **修复首轮下达任务回答完就暂停、不规划不执行的问题**：
   - 扩展 `packages/harness-pi/src/tools.ts` 中 `WORK_PROFILE_RE` 任务触发词库（覆盖「做一个 / 开发 / 实现 / 搭建 / 功能 / 任务 / 需求 / 页面 / 优化 / 接入 / 检查」等），避免首轮被误降级为仅 3 个工具的 `chat` 档位。
5. **修复运行中网络服务中断导致流程永久卡死**：
   - 前端 `packages/web-chat/src/api.ts` 新增 **35 秒 SSE 心跳读看门狗**（服务端每 10s 发一次 `: ping`），断网/半开连接超时即自动解卡并提示重试；
   - 后端 `packages/harness-pi/src/engine.ts` 将模型流空闲超时从 5 分钟收紧为 **75 秒**（工具执行仍保留长窗口），并增加无副作用阶段的 **1 次瞬断自动重连重试**。

---

## 八、v3 全程序体检报告 P0–P2 全量落地

1. **【P0】独立模型 API 自定义请求头 + 单模型参数覆盖 + 聊天框多独立 API 分组快捷切换**：
   - `StandaloneApiManagerPanel.tsx`：高级选项新增 Key-Value 自定义请求头编辑器；每个模型行新增齿轮按钮，可直接覆盖 `contextWindow`、`maxTokens`、`reasoning` 与多模态 `image` 开关；顶部新增「设为备用」开关。
   - `ChatComposer.tsx` + `packages/server/src/index.ts`：新增 `POST /api/config/llm/standalone/:id/activate`，聊天框模型选择器的「独立 API」页签现按通道分组展示所有已启用的独立 API 及其模型，点击即可一键激活对应通道并切换模型。
2. **【P1】实时语音采集升级 `AudioWorkletNode`**：
   - `packages/web-chat/src/audio/asr-recorder.ts` 通过 Blob URL 加载独立音频线程的 `tedcub-pcm16k-processor`，彻底替换已废弃的 `ScriptProcessorNode`（并保留旧环境平滑回退）。
3. **【P1】语音识别设置页「一键测试连接」**：
   - `packages/server/src/asr-proxy.ts` 与 `packages/server/src/index.ts` 新增 `POST /api/settings/asr/test` 真实 WSS 握手自检（6 秒超时）；`AsrSettingsSection.tsx` 为腾讯、讯飞、豆包卡片增加「测试连接」按钮并展示毫秒级延迟与鉴权诊断。
4. **【P1】独立模型 API 备用通道自动故障转移（Fallback Chain）**：
   - `StandaloneProviderManager.getBackup()` + `packages/harness-pi/src/engine.ts`：当主独立 API 遇到 `429` / `502` / `503` / `504` 或网络瞬断时，自动无缝切换至用户标记的「备用独立 API」继续执行并推送实时状态提示。
5. **【P2】消息气泡文件变更徽章与一键回退入口**：
   - `packages/web-chat/src/components/ChatStage.tsx`：对携带 `fileMutations` 的 AI 消息气泡展示「变更 N 个文件 · 回退」醒目徽章，悬停可见具体变更路径，点击直达文件级回滚确认流。
6. **【P2】核心模块解耦拆分**：
   - 从 `engine.ts` 抽出独立 `packages/harness-pi/src/steer-handler.ts`；从 `api.ts` 抽出独立 `packages/web-chat/src/utils/sse-watchdog.ts`。
7. **【P2】Windows 桌面壳托盘常驻与自动更新检查**：
   - `shells/windows/Program.cs` 新增系统托盘 `NotifyIcon`（关闭最小化到托盘、双击恢复、右键菜单彻底退出）以及 GitHub Release 异步版本检查提示。

---

## 九、v4 功能扩展升级（含全局 GitHub 加速镜像体系）

1. **全局 GitHub 加速镜像体系（统一作用于全程序所有 GitHub 下载/克隆/更新）**：
   - 新增共享核心模块 `packages/harness-pi/src/github-mirrors.ts`（持久化至 `tedcub-github-mirrors.json`，权限 `0o600`），内置 `ghfast.top`、`gh-proxy.com`、`ghproxy.net` 与官方直连，并支持填写**自定义加速域名（如自建 Cloudflare Worker）**；
   - 新增服务端接口 `GET/PUT /api/settings/github-mirrors` 与 `POST /api/settings/github-mirrors/test`（一键测速），并在 **「设置 → 通用 → GitHub 加速镜像源（全局生效）」**（`GithubMirrorsSettingsSection.tsx`）提供可视化配置与首选切换；
   - **全程序覆盖**：
     - **Agent2API**（`packages/server/src/agent2api.ts`）：Releases 查询与安装包下载全自动故障转移；
     - **iOS 模拟器插件**（`packages/harness-pi/src/ios-simulator-plugin.ts`）：`git clone` 失败自动按全局镜像顺序回退；
     - **Windows 桌面壳更新器**（`shells/windows/Program.cs`）：GitHub Releases 检查自动多镜像兜底；
     - **macOS 自动更新器**（`shells/macos/Sources/TedcubUpdater.swift`）：将加速镜像域名加入可信白名单，并对 GitHub 下载链接自动生成镜像回退地址。
2. **右侧栏 HTML / 可视化内容自适应窗口（`HtmlPreviewViewport.tsx` + `ArtifactPreviewDrawer.tsx`）**：
   - 使用 `ResizeObserver` 监听右侧栏宽度并自动测量页面内容宽/高，默认开启「**适应窗口**」等比缩放与高度修正；
   - 顶部提供 `适应窗口` / `100%` / `缩小(-)` / `放大(+)` / `重置` / `新窗口打开` 工具栏，支持 **`Ctrl + 滚轮`** 无级缩放。
3. **详细代码文件折叠为文件名胶囊 → 点击在右侧栏查看（`MarkdownRenderer.tsx` + `code-artifact-store.ts` + `ArtifactPreviewDrawer.tsx`）**：
   - 对话排版中遇到大段代码文件时，不再直接刷屏输出完整源码，而是显示紧凑的 **文件名胶囊**（语言徽章 + 自动识别的文件名 + 总行数 + 「右侧栏查看 →」）；
   - 点击即可在右侧栏完整预览该代码（HTML 代码同时享有自适应缩放视图），并保留「复制」与「展开」快捷按钮。
4. **输入框思考强度快捷调节（`ChatComposer.tsx` + `room-reasoning.ts` + `engine.ts`）**：
   - 输入框操作栏新增 **「思考: 关/低/中/高」** 胶囊按钮，**默认仅当前房间临时生效**（刷新或切房不影响全局配置）；
   - 下拉菜单内置 **「同步为当前通道默认」** 按钮，可一键持久化到当前主力独立 API 或 CLI 通道。
5. **新增 CodeBuddy Code CLI 支持（`provider-plugins` + `external-cli.ts` + `LlmSettingsDialog.tsx` + `ChatComposer.tsx`）**：
   - 注册 `codebuddy-cli` 通道，自动探测 `codebuddy` / `cbc` 与 macOS WorkBuddy 内置路径；
   - 无头调用自动附加 `-p --output-format stream-json --verbose -y` 并注入 `CODEBUDDY_CODE_DISABLE_BACKGROUND_TASKS=1`，无缝接入流式事件与会话接力。
6. **Agent2API 可选入口、风险提示、多镜像下载与自动适配（`agent2api.ts` + `Agent2ApiCard.tsx`）**：
   - 在 `设置 → 模型与通道 → 独立模型 API` 新增 **「本地网关 / 第三方扩展：Agent2API」** 卡片与显式风险提示；
   - 下载完成后 **不静默执行**，由用户手动点击 **「运行安装程序」** 或 **「打开文件夹」** 安全安装；
   - 粘贴 Gateway Key 点击 **「检测并适配」** 后，自动检测 `http://127.0.0.1:3065/health` 与 `/v1/models`，在独立模型 API 列表新增或更新 `Agent2API（本地网关）` 且 **严格保留现有主力通道不变**，并展示可用模型供测试、刷新或一键切换。

---

## 十、v5 全量体验闭环与安卓模拟器按需扩展

### 1. 按需工具扩展：新增安卓模拟器（全平台按需下载）
- **后端管理器**（`packages/server/src/android-emulator-plugin.ts` + `packages/server/src/index.ts`）：
  - 新增 `GET/PATCH/DELETE /api/plugins/android-emulator`、`POST /install`（SSE 进度流）与 `POST /launch`；
  - 共用全局 GitHub 多镜像体系按需下载并解压轻量 ADB + `scrcpy` 安卓投屏控制引擎，自动探测本机 Android SDK AVD 虚拟设备、雷电/MuMu 模拟器与 USB 真机；未安装/关闭时零内存占用。
- **前端界面**（`AndroidEmulatorCard.tsx` + `PluginsDialog.tsx`）：
  - 在 **「设置 → 能力与扩展 → 按需工具扩展」** 新增「安卓模拟器（按需下载）」卡片，支持一键下载、设备刷新、AVD 启动、投屏控制与卸载；
  - 同时在非 macOS 宿主（Windows / Linux）自动隐藏仅限 macOS 的 iOS 模拟器卡片，减少视觉冗余。

### 2. 右侧栏与代码审阅闭环
- **真 Diff 对比视图**（`DiffViewerPane.tsx` + `GET /api/artifacts/diff` + `ChatStage.tsx`）：复用 `file-rewind.ts` 备份快照计算行级红绿 Diff，支持**行内 / 分栏**切换；在 AI 消息的文件变更徽章旁新增「查看 Diff」直达按钮。
- **划词 / 选行引用到对话框**（`DiffViewerPane.tsx` + `ArtifactPreviewDrawer.tsx` + `ChatComposer.tsx`）：在 Diff 行或右侧栏代码预览中选中片段即可点击「引用到对话框 →」，自动带入 `文件名` 与代码块。
- **HTML / 可视化「预览 ↔ 源码」一键切换**（`HtmlPreviewViewport.tsx`）：在适应窗口缩放工具栏新增预览/源码切换按钮。
- **代码文件折叠模式可配置**（`GeneralSettingsPanel.tsx` + `MarkdownRenderer.tsx`）：支持「智能折叠（推荐）/ 全部折叠为文件名 / 始终在正文展开」三档偏好。

### 3. 上下文治理与长任务调度细节
- **三态运行中插话**（`ChatComposer.tsx`）：新增 **「排队等待（Queue）」** 模式（与「调整续跑」「仅暂停问答」循环切换），排队指令显示在输入框顶部胶囊并在本轮结束后自动发出。
- **执行步骤自动折叠**（`ExecutionTimeline.tsx`）：当最终回答正文开始流式输出时，自动收起已完成的工具执行步骤，阅读体验更清爽。
- **`/` 斜杠快捷命令插件 + 安全边界 `/compact`**（`slash-command-plugin.ts` + `POST /api/rooms/:id/compact`）：输入 `/` 自动弹出补全菜单，支持 `/compact`（检测安全子任务边界执行压缩）、`/think high|off`、`/export`、`/preset review|plan`。

### 4. 语音输入、多通道与桌面端效率闭环
- **语音长按说话 + 开发专业热词纠偏表**（`asr-config.ts` + `AsrSettingsSection.tsx` + `ChatComposer.tsx`）：支持切换「点击开关」或「按住 `Alt+V` 说话、松手结束」，内置可编辑热词表自动纠正 `PySide6`、`FastAPI`、`WebView2`、`CodeBuddy`、`Agent2API` 等术语。
- **独立 API 排序/复制 + Agent2API 自动探活**（`standalone-providers.ts` + `StandaloneApiManagerPanel.tsx` + `Agent2ApiCard.tsx`）：支持通道上下排序与一键复制；Agent2API 卡片打开即自动探测 `127.0.0.1:3065/health` 显示在线/离线与延迟绿点。
- **Windows 全局热键 + 真自动更新下载**（`shells/windows/Program.cs`）：注册系统级 **`Alt + Space`** 全局热键随时唤起/隐藏窗口；检查到新版本后直接通过多镜像源下载安装包并提示打开安装。

### 5. 工程健壮性、数据导出与单测补齐
- **一键导出脱敏诊断包 / 配置备份恢复 / 会话 Markdown & HTML 导出**（`diagnostics-export.ts` + `SystemDashboardPanel.tsx` + `server/index.ts`）。
- **新增核心回归单元测试**（`packages/server/src/v5-regression.test.ts`）：覆盖多独立 API CRUD/排序/复制/备用切换、全局 GitHub 镜像重写、Steer 续推守卫与行级 Diff 算法。

---

## 十一、v6 排版重构、右侧栏浏览器/终端与思考强度自适应升级

### 1. 左栏导航 Bug 修复（Token 优化 → 定时与提醒）
- 修复 `packages/web-chat/src/App.tsx` 中 `handleToggleSchedulerFromRail()`：在「Token 优化」全屏遮罩层（`activeRail === "token-opt"`）点击左侧「定时与提醒」按钮时，自动将 `activeRail` 切回 `"chats"` 并立即展开右侧定时面板，同步修正左侧按钮高亮状态。

### 2. 思考强度按钮重构（移至「操作权限挡位」左侧 + 按模型/CLI 动态适配）
- **位置调整**（`packages/web-chat/src/components/ChatComposer.tsx`）：将思考强度胶囊移至左下工具栏，位于 **「模型选择器」右侧、「操作权限挡位」左侧**。
- **动态能力矩阵**（`packages/provider-plugins/src/api-protocols.ts` + `packages/web-chat/src/utils/room-reasoning.ts`）：
  - 扩展 `ReasoningLevel` 支持 5 档（`off` / `low` / `medium` / `high` / `xhigh`，底层不支持 `xhigh` 时安全降级为 `high`）；
  - 不支持调节的 CLI（`claude-cli` / `codebuddy-cli` / `opencode-cli` / `gemini-cli`）与非推理模型置灰并提示原因；
  - `o1/o3/o4-mini/deepseek-reasoner/codex-cli` 动态显示 **3 档（低/中/高）**；
  - 常规混合推理模型（Claude 3.7/4、Gemini 2.5、Qwen3）显示 **4 档（关/低/中/高）**；
  - 旗舰高阶推理模型（GPT-5.2+、Claude Opus 4.5+/5、Gemini 4）显示 **5 档（关/低/中/高/极高）**；
  - 默认仍按当前房间临时生效，下拉菜单提供「同步为当前通道默认」。

### 3. Agent2API 封号风险高危高亮提示
- `packages/web-chat/src/components/Agent2ApiCard.tsx`：升级为红色粗边框高危警示卡片，醒目标注 **「⚠ 高危风险提示 · 存在封号风险」**，并对 **「存在触发风控限流、账号冻结甚至永久封号的风险」** 做红底高亮下划线提示。

### 4. 可视化与源码查看全修复 + 绘画规划与文末成果高亮联动
- **彻底修复 HTML 点击「源码」不显示源码的 2 处 Bug**：补齐 `HtmlPreviewViewport.tsx` 的 `viewMode === "source"` 真实渲染分支（含复制与划词引用），并修复 `ArtifactPreviewDrawer.tsx` 虚拟代码文件 `content` → `textContent` 字段错配。
- **右侧栏全可视化内容统一支持「预览 ↔ 源码」**：新增 `SvgPreviewViewport.tsx`（适应窗口 / 缩放 / 透明棋盘格 / 源码切换 / 复制），为 HTML、SVG、Markdown 统一提供「源码 / 返回预览」按钮。
- **HTML / SVG 输出区实时预览 + 文末成果高亮联动**（`MarkdownRenderer.tsx` + `ChatStage.tsx`）：
  - HTML 与 SVG 代码块在对话输出区直接显示实时缩略预览卡（附 `源码 / 复制 / 右侧栏打开 →`）；
  - AI 回复底部自动汇总 **`交付成果`** 卡片（缩略图 + 文件名），点击即在右侧栏显示且当前预览项同步呈现蓝色高亮边框与「预览中」徽章。
- **系统输出排版与绘画先规划规范**（`packages/harness-pi/src/engine.ts` + `styles.css`）：注入修订后的「输出与排版规范」（结论先行防粘连、绘画/可视化先做构图配色与提示词规划、严禁 `vertexaisearch`/`t.co`/`google.com/url` 重定向长链、文末按 `### 交付成果` → `### 相关文件` → `### 参考来源` 归集），并优化前端段落与标题间距。

### 5. 右侧栏常用工具新增【内置浏览器】&【交互终端】（杜绝乱弹外部浏览器窗口）
- **内置浏览器**（`BrowserPaneTab.tsx` + `packages/server/src/browser-proxy.ts` + `GET /api/browser/proxy`）：
  - 点击对话中网页链接默认在右侧栏「内置浏览器」标签打开，不再自动弹出外部独立浏览器窗口；
  - 本地只读防白屏代理自动剥离 `X-Frame-Options` / `frame-ancestors` 并保持页内跳转停留在内置浏览器中；仅点击显式的 **「↗ 新窗口打开」**（或 `Ctrl/Cmd + 点击`）才打开系统外部浏览器。
- **交互终端**（`TerminalPaneTab.tsx` + `packages/server/src/terminal-ws.ts` + `WS /api/terminal/ws`）：
  - 在右侧栏「常用工具」新增持久交互终端（Windows 默认 PowerShell，macOS/Linux 默认 zsh/bash），支持命令历史、`Ctrl+C`、清屏与 **「报错发AI」** 一键带入对话框排查。

---

## 十二、v7 显式工作空间 / 隔离临时空间、轻量 Git 面板与直连优先测速镜像

### 1. 房间级「显式工作空间 / 隔离临时空间」
- **后端持久化与内核最高优先级绑定**（`packages/server/src/room-workspace.ts` + `packages/sop-kernel/src/kernel.ts` + `packages/server/src/index.ts`）：
  - 新增 `GET/PUT /api/rooms/:id/workspace`、`POST /clear-temp`、`POST /reveal`；
  - 支持三种模式：**正式项目工作空间（绑定本机目录并自动加入房间权限白名单）**、**隔离临时空间（每房间独立 `temp-workspaces/<roomId>`，不污染正式项目）** 与 **自动识别模式（兼容发目录/拖文件夹习惯）**；
  - `SopKernel.resolveDefaultWorkDir()` 优先采用显式绑定目录，同时前端发出 `tedcub:workspace-changed` 事件自动驱动右侧栏交互终端 `cd` 与 Git 面板同步切换目录。
- **前端工作区胶囊**（`packages/web-chat/src/components/WorkspaceCapsule.tsx` + `ChatStage.tsx`）：
  - 对话顶栏常驻工作空间胶囊（区分正式项目蓝标 / 临时空间琥珀标 / Git 绿点），支持系统选目录、粘贴路径、一键切临时空间/清空临时空间，以及快捷直达「打开 Git 面板」「终端打开此目录」。

### 2. 右侧栏轻量【Git 面板】（含 GitHub 仓库一键初始化 & 分支切换）
- **后端 Git 服务与接口**（`packages/server/src/git-service.ts` + `packages/server/src/index.ts`）：
  - 完整封装 `/api/git/{status,init,remote,branch,stage,unstage,discard,diff,suggest-commit,commit,pull,push}`；
  - 内置**敏感文件防泄漏守卫**（检测到 `.env` / `*.key` / `*.pem` / 配置文件在暂存区时自动拦截并弹红色确认）。
- **前端 Git 面板**（`packages/web-chat/src/components/GitPaneTab.tsx` + `RightPaneHost.tsx` + `App.tsx`）：
  - 挂载至右侧栏「常用工具」；
  - **非 Git 目录**：提供「一键初始化 Git / GitHub 仓库」卡片（自定义默认分支 `main`、绑定 GitHub Remote URL、自动生成安全 `.gitignore`）；
  - **已有仓库**：支持分支下拉切换与创建新分支、修改/绑定 `origin`、已暂存/未暂存文件分组、单文件内嵌红绿 Diff、一键暂存/撤销、智能生成 Commit 说明、`Commit` / `Pull (--rebase)` / `Push (-u origin)` 及最近提交记录查看。

### 3. GitHub 镜像源升级：默认官网直连 + 失败自动并发测速切最快源
- **核心策略升级**（`packages/harness-pi/src/github-mirrors.ts` + `agent2api.ts` + `android-emulator-plugin.ts` + `ios-simulator-plugin.ts` + `shells/windows/Program.cs`）：
  - 默认首选改为 **GitHub 官方直连（`direct`）**，开代理用户零额外绕路；
  - 当直连超时、网络不通或资源不可用时，新增 `iterateSmartGithubMirrors()` 自动并发测速所有启用的镜像源（测速结果缓存 5 分钟），按延迟从低到高排序优先切换最快源，若单源无资源或下载中断则自动顺次切换下一个镜像源。








