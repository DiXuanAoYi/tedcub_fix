# Tedcub 升级与修复说明（UPGRADE_CHANGELOG）

> 发布版本：**v0.1.38（build 046）** · 发布日期：2026-12-18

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

## 七、v0.1.38 发版加固与验证

发版前对上述改造做了联调与回归加固：

- **独立模型 API 持久化**：保存、切换主力、删除通道与重启恢复统一走同一份 `standaloneProviders[]` 真源；重启后重新应用当前主力通道，删除最后一个通道会同步清空引擎内独立 API 槽位与凭据镜像，避免旧密钥被残留模块复活。
- **语音输入生命周期**：麦克风启动状态变化不再误停刚开始的录音；手动停止或静音自动结束后会等待服务商返回最终识别帧再发出 `stopped`，自动发送在最终文本落入输入框后触发；同时修正豆包协议无序列号的最后一帧解析。
- **本地代理安全边界**：`/api/asr/stream` WebSocket 升级复用与 HTTP API 一致的直连本机 / LAN 会话 Cookie / Origin 校验，未认证的远端或跨站页面无法借用本机保存的云端语音密钥。
- **版本与打包**：版本号同步到 `package.json`、`package-lock.json`、服务端 / Web 关于页与网关版本；Windows 便携包运行时依赖列表补齐 `ws`，避免打包后语音代理因缺少依赖无法启动。
- **回归验证**：`npm run typecheck`、`npm test`（216 项全部通过）、`npm run test:clis`、`npm run build:server`、`npm run build:web` 与 `npm run package:windows:zip` 均通过；新增独立 API 多实例 / 旧配置迁移 / 脱敏、ASR 配置脱敏与保留密钥、自定义选项字母引用等单元测试，并对便携包做了服务启动、独立 API 重启恢复 / 删除清空以及 WebSocket 跨站拒绝冒烟验证。

---

## 八、macOS Universal 版本补发（v0.1.38）

- **原因说明**：上游 macOS 镜像原本依赖维护者在本地 Mac 上用 Developer ID 签名并提交 Apple 公证后手工上传，仓库内的自动流水线只有 Windows。本 fork 首次发版时沿用了该流水线，因此 Release 只挂载了 `Tedcub-Windows-x64.zip`。
- **自动化补档**：主分支新增 `.github/workflows/release-macos.yml`，在 GitHub Actions 的标准 macOS runner 上构建 `arm64 + x86_64` 通用二进制（最低 macOS 13.0），内嵌 server / web / `ws` 运行时与 `sop-md`，执行 `lipo` / `vtool` / 版本一致性 / 嵌入 `ws` / 原生 `--self-check` / 内嵌服务启动冒烟验证后生成 `Tedcub-macOS.dmg` 并自动挂载到 Release；后续推送 `v*` 标签将自动同时产出 Windows 与 macOS 两个资产。
- **构建兼容修复**：`shells/macos/build-app.sh` 在签名前清理嵌入运行时中的 npm 符号链接（`@earendil-works/pi-ai/node_modules/.bin/anthropic-ai-sdk` 指向仓库外路径，导致 `codesign` 报 `invalid destination for symbolic link in bundle`）；同时为 ARM 打包机使用 macOS 26 SDK 的 Intel runner，避免旧 SDK 缺少 `NSGlassEffectView` 符号与 arm64 runner 队列拥堵。
- **发布产物**：`Tedcub-macOS.dmg`，72,279,718 字节，SHA-256 `faa60e7757fec710287cb67cab48815b20f7cc6ed31c5f68f143aa904f4db5e6`，已附在 [v0.1.38 Release](https://github.com/DiXuanAoYi/tedcub_fix/releases/tag/v0.1.38)。
- **签名限制**：fork 未配置 Apple Developer ID 证书与公证密钥，该 DMG 为 **ad-hoc 签名、未经 Apple 公证**。首次启动如被 Gatekeeper 拦截，请右键 `Tedcub` →「打开」，或执行 `xattr -dr com.apple.quarantine /Applications/Tedcub.app`；运行需要 Node.js 22.19+。若后续配置 Apple 凭据，可沿用上游 `build-dmg.sh` 的 Developer ID + 公证流程替换该 CI 兜底产物。

---

## 九、Linux x64 便携版补发（v0.1.38）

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
