# Tedcub 升级与修复说明（UPGRADE_CHANGELOG）

> 当前发布版本：**v0.1.39（build 047）** · 发布日期：2026-12-18
>
> v0.1.39 在 v0.1.38 基线上完整合入本地 v4/v5 升级，同时保留远端 main 的 DeepSeek Harness ACP、独立 API 持久化与恢复、WebSocket 鉴权、语音生命周期加固，以及 Windows / macOS Universal / Linux 三平台发布流水线。发布验证结果与三平台产物校验信息记录在 [v0.1.39 Release](https://github.com/DiXuanAoYi/tedcub_fix/releases/tag/v0.1.39)。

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

## 十一、v0.1.38 发版加固与三平台补档

### v0.1.38 发版加固与验证

发版前对上述改造做了联调与回归加固：

- **独立模型 API 持久化**：保存、切换主力、删除通道与重启恢复统一走同一份 `standaloneProviders[]` 真源；重启后重新应用当前主力通道，删除最后一个通道会同步清空引擎内独立 API 槽位与凭据镜像，避免旧密钥被残留模块复活。
- **语音输入生命周期**：麦克风启动状态变化不再误停刚开始的录音；手动停止或静音自动结束后会等待服务商返回最终识别帧再发出 `stopped`，自动发送在最终文本落入输入框后触发；同时修正豆包协议无序列号的最后一帧解析。
- **本地代理安全边界**：`/api/asr/stream` WebSocket 升级复用与 HTTP API 一致的直连本机 / LAN 会话 Cookie / Origin 校验，未认证的远端或跨站页面无法借用本机保存的云端语音密钥。
- **版本与打包**：版本号同步到 `package.json`、`package-lock.json`、服务端 / Web 关于页与网关版本；Windows 便携包运行时依赖列表补齐 `ws`，避免打包后语音代理因缺少依赖无法启动。
- **回归验证**：`npm run typecheck`、`npm test`（216 项全部通过）、`npm run test:clis`、`npm run build:server`、`npm run build:web` 与 `npm run package:windows:zip` 均通过；新增独立 API 多实例 / 旧配置迁移 / 脱敏、ASR 配置脱敏与保留密钥、自定义选项字母引用等单元测试，并对便携包做了服务启动、独立 API 重启恢复 / 删除清空以及 WebSocket 跨站拒绝冒烟验证。

---

### macOS Universal 版本补发（v0.1.38）

- **原因说明**：上游 macOS 镜像原本依赖维护者在本地 Mac 上用 Developer ID 签名并提交 Apple 公证后手工上传，仓库内的自动流水线只有 Windows。本 fork 首次发版时沿用了该流水线，因此 Release 只挂载了 `Tedcub-Windows-x64.zip`。
- **自动化补档**：主分支新增 `.github/workflows/release-macos.yml`，在 GitHub Actions 的标准 macOS runner 上构建 `arm64 + x86_64` 通用二进制（最低 macOS 13.0），内嵌 server / web / `ws` 运行时与 `sop-md`，执行 `lipo` / `vtool` / 版本一致性 / 嵌入 `ws` / 原生 `--self-check` / 内嵌服务启动冒烟验证后生成 `Tedcub-macOS.dmg` 并自动挂载到 Release；后续推送 `v*` 标签将自动同时产出 Windows 与 macOS 两个资产。
- **构建兼容修复**：`shells/macos/build-app.sh` 在签名前清理嵌入运行时中的 npm 符号链接（`@earendil-works/pi-ai/node_modules/.bin/anthropic-ai-sdk` 指向仓库外路径，导致 `codesign` 报 `invalid destination for symbolic link in bundle`）；同时为 ARM 打包机使用 macOS 26 SDK 的 Intel runner，避免旧 SDK 缺少 `NSGlassEffectView` 符号与 arm64 runner 队列拥堵。
- **发布产物**：`Tedcub-macOS.dmg`，72,279,718 字节，SHA-256 `faa60e7757fec710287cb67cab48815b20f7cc6ed31c5f68f143aa904f4db5e6`，已附在 [v0.1.38 Release](https://github.com/DiXuanAoYi/tedcub_fix/releases/tag/v0.1.38)。
- **签名限制**：fork 未配置 Apple Developer ID 证书与公证密钥，该 DMG 为 **ad-hoc 签名、未经 Apple 公证**。首次启动如被 Gatekeeper 拦截，请右键 `Tedcub` →「打开」，或执行 `xattr -dr com.apple.quarantine /Applications/Tedcub.app`；运行需要 Node.js 22.19+。若后续配置 Apple 凭据，可沿用上游 `build-dmg.sh` 的 Developer ID + 公证流程替换该 CI 兜底产物。

---

### Linux x64 便携版补发（v0.1.38）

- **支持形态**：上游与 fork 的原生桌面壳只有 Windows（WebView2）与 macOS（WKWebView），仓库内没有 Linux 原生窗口壳。Linux 版因此采用 **便携浏览器模式**：`Start-Tedcub.sh` 启动内嵌的 Node 核心服务，就绪后自动通过 `xdg-open` 打开默认浏览器访问 `http://127.0.0.1:3789/` 的完整 Web UI；无需 Electron、无需 root，也不是 `.deb` / `.rpm` / AppImage。默认数据目录为 `~/.local/share/tedcub/data`（遵循 `XDG_DATA_HOME`），需要 Node.js 22.19+。
- **新增文件**：`shells/linux/build-tarball.sh`（打包脚本，亦可通过 `npm run package:linux:tarball` 调用）、`shells/linux/Start-Tedcub.sh`（启动器，支持 `PORT`、`TEDCUB_NO_OPEN=1`、`TEDCUB_DATA_DIR`）与 `shells/linux/Install-Desktop-Shortcut.sh`（可选写入 `~/.local/share/applications/tedcub.desktop` 菜单快捷方式）。归档内嵌 server.mjs、web-chat dist、精简 Linux 生产依赖（含 `ws@8.23.1`）、`vendor/sop-md`、skills、desktop icon、README 与许可证。
- **自动化补档**：主分支新增 `.github/workflows/release-linux.yml`，在 `ubuntu-latest` + Node.js 22 上构建 `Tedcub-Linux-x64.tar.gz`；校验解压后的可执行权限、版本 / `ws` 运行时 / 依赖精简情况，从解压目录实际启动 `Start-Tedcub.sh` 并访问 `/api/health`、`/api/config/llm/standalone`、`/api/settings/asr` 冒烟通过后上传并自动挂载到 Release。后续推送 `v*` 标签会自动同时产出 Windows、macOS、Linux 三个平台资产。
- **发布产物**：[`Tedcub-Linux-x64.tar.gz`](https://github.com/DiXuanAoYi/tedcub_fix/releases/download/v0.1.38/Tedcub-Linux-x64.tar.gz)，17,250,100 字节，SHA-256 `a0fc72db320300f4542ca8187ab59dd0039ed741f7e872a0c116bb13f5c313b2`，已附在 [v0.1.38 Release](https://github.com/DiXuanAoYi/tedcub_fix/releases/tag/v0.1.38)。解压后执行：

```bash
tar -xzf Tedcub-Linux-x64.tar.gz
cd Tedcub-Linux-x64
./Start-Tedcub.sh
# 可选：添加应用菜单快捷方式
./Install-Desktop-Shortcut.sh
```
