# Tedcub 模型通道加固与四阶段优化设计

**日期：** 2026-12-17  
**基线：** `main@43a3bae`（v0.1.35）  
**范围：** 用户已批准审查报告中的全部四个阶段。

## 目标

先把安全边界、数据真源和测试基线变成可验证的工程约束，再交付一个可扩展的独立模型 API 子系统：

- 一个“独立模型 API”模块内选择 OpenAI Chat、OpenAI Responses、Anthropic Messages、Google Gemini 原生 generateContent 四种线协议。
- 支持后端模型发现、可编辑模型能力覆盖、客户端兼容标识/自定义请求头。
- 修复密钥残留、禁用通道回退、截断误判、工具执行后回退重放、设置保存语义和 cacheWrite 漏账。
- 删除无用代码，去重原生桥，迁移已弃用的 Pi 依赖。

## 核心决策

1. **协议是连接属性，不是新的 `ProviderPluginId`。** 保留现有 `openai-compatible` 槽位与按房 `preferredLlm` 结构，通过 `apiProtocol` 驱动 pi-ai 的四种内置 API。wire 取值沿用 pi-ai：`openai-completions`、`openai-responses`、`anthropic-messages`、`google-generative-ai`。
2. **单一连接配置对象。** 把协议、Base URL、API Key、API 版本、模型列表、模型元数据覆盖、推理等级、客户端标识、自定义头都存进该模块槽；所有读写/重启路径统一走同一白名单，不再出现顶层与模块槽各不相同的行为。
3. **客户端兼容标识只改变请求头。** 预设 UI 名称为 Default（Tedcub UA）、Claude Code CLI (UA)、Codex CLI (UA)、Gemini CLI (UA)、Custom headers；界面明确提示“仅请求头，不是 OAuth 登录、不授予 CLI 专属权益”。默认使用 `Tedcub/<version>`。
4. **自定义请求头是低级逃生舱。** 禁止覆盖 Host、Content-Length、Transfer-Encoding、Connection、Cookie、Authorization、x-api-key、x-goog-api-key 等由传输/协议管理的关键头；值不得含 CR/LF，名称须是 RFC token，限制数量和长度；公共状态只返回头名称，不回传值；支持显式清除。
5. **模型发现只返回候选，不偷偷切换选择。** 后端按协议请求 `/models`，兼容分页/形状差异；失败保留已有/手动模型，401/403 不显示为空列表。模型能力默认未知，不按名称猜；发现值与用户覆盖分开记录。
6. **fallback fail-closed。** 只选择 enabled 且权限适配的通道；只要本轮执行过工具，就不再做透明跨模型回退重放。
7. **三本账分离。** 实际用量（含 cacheRead/cacheWrite）、上下文水位、模拟省流金额是不同数据；不把模拟值当真实账单。
8. **破坏性安全修复优先。** LAN 访问码只用于限流登录；普通 API 只认会话；local trust 拒绝 `Origin: null` 和任意 localhost 端口；MCP bearer 绑定房间；不能桥接权限的 CLI 只在 full-auto 房间可用。

## 非目标

- 本轮不做真实付费上游集成测试、不推送远端、不发布安装包。
- 不重写全部 7k 行 engine 或 8k 行 App；只抽取与本工作直接相关、边界清晰的模块。
- 原生多模态图片块与完整 Gemini Interactions 适配不在本轮承诺范围；保留后续 adapter 接口。

## 验收

- `npm run typecheck`、`npm test`、`npm run test:clis`、`npm run build:server`、`npm run build:web` 在 Windows 本机通过；新增 PR/push CI 在 Ubuntu + Windows 运行前四项。
- 新增测试覆盖四种协议的模型发现请求路径/鉴权/解析、模型工厂协议字段、密钥清除与换域不复用、禁用通道不回退、length 截断显式报告、工具执行后不回退、cacheWrite 计入、LAN 新信任规则、命令白名单、MCP 房间绑定、外部 CLI 房间门槛。
