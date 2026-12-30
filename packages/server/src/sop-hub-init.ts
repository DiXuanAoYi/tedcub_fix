import fs from "node:fs";
import path from "node:path";

export interface SopHubInitResult {
  hubDir: string;
  createdFiles: string[];
  skippedFiles: string[];
}

export function resolveDefaultSopHubDir(dataDir: string): string {
  const resolved = path.resolve(dataDir);
  if (path.basename(resolved).toLowerCase() === "data") {
    return path.resolve(resolved, "..", "sop-hub");
  }
  return path.join(resolved, "sop-hub");
}

function writeIfMissing(
  hubDir: string,
  relPath: string,
  content: string,
  createdFiles: string[],
  skippedFiles: string[],
): void {
  const absPath = path.join(hubDir, relPath);
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  if (fs.existsSync(absPath)) {
    skippedFiles.push(relPath);
    return;
  }
  fs.writeFileSync(absPath, content, "utf8");
  createdFiles.push(relPath);
}

/**
 * Idempotently initializes a standard SOP.md v0.3 multi-workflow hub directory.
 * Existing files are never overwritten so user edits and Field Notes stay safe.
 */
export function initStandardSopHub(
  targetDir: string,
  options?: { workspaceMountPath?: string | null },
): SopHubInitResult {
  const hubDir = path.resolve(targetDir);
  fs.mkdirSync(hubDir, { recursive: true });
  fs.mkdirSync(path.join(hubDir, "masters"), { recursive: true });
  fs.mkdirSync(path.join(hubDir, "shared"), { recursive: true });
  fs.mkdirSync(path.join(hubDir, "runs"), { recursive: true });

  const today = new Date().toISOString().slice(0, 10);
  const createdFiles: string[] = [];
  const skippedFiles: string[] = [];

  const mountLines: string[] = [];
  const wsPath = options?.workspaceMountPath?.trim();
  if (wsPath && fs.existsSync(wsPath)) {
    const normalized = wsPath.replace(/\\/g, "/");
    mountLines.push(`  workspace: "${normalized}"`);
  }

  const workspaceYaml = [
    'workspace_version: "0.3"',
    'name: "tedcub-sop-hub"',
    'trails_file: "trails.log"',
    'runs_dir: "runs"',
    "masters:",
    "  - masters/feature-delivery.sop.md",
    "  - masters/incident-triage.sop.md",
    "  - masters/browser-automation.sop.md",
    "registry:",
    '  "sop://shared/verify-gates": shared/verify-gates.sop.md',
    '  "sop://shared/git-release": shared/git-release.sop.md',
    '  "sop://shared/security-hygiene": shared/security-hygiene.sop.md',
    mountLines.length > 0 ? "mounts:\n" + mountLines.join("\n") : "mounts: {}",
    "",
  ].join("\n");

  const featureDeliverySop = `---
id: master/feature-delivery
version: "0.3"
title: 功能开发与版本交付主流程
triggers:
  - 开发新功能
  - 重构优化
  - 提交发版
units:
  - sop://shared/verify-gates
  - sop://shared/git-release
  - sop://shared/security-hygiene
---

# 功能开发与版本交付主流程

## Intent
端到端规范需求拆解、代码实现、门禁验收、发版与本地热部署，确保每次交付零回归。

## Workflow
1. **现状核查与方案对齐**：先定位目标文件与不变量，高风险改动先给方案再动手。
2. **安全边界检查**：遵循 \`sop://shared/security-hygiene\`，避免引入硬编码密钥、未捕获异常或越权路径。
3. **质量门禁验收**：交付前必须通过 \`sop://shared/verify-gates\`（类型检查 + 单元测试 + 生产构建）。
4. **提交与发布**：按 \`sop://shared/git-release\` 执行提交、推送、Tag 发版或本地热部署。

## Field Notes
- [${today}] 初始化标准多流程中枢：高风险架构改动前先确认基线与核心不变量，再一次性批量落地并实测验证。
`;

  const incidentTriageSop = `---
id: master/incident-triage
version: "0.3"
title: 运行异常排查与回归防护主流程
triggers:
  - 排查 Bug
  - 运行时自进化建议
  - 性能卡顿定位
units:
  - sop://shared/verify-gates
  - sop://shared/security-hygiene
---

# 运行异常排查与回归防护主流程

## Intent
针对报错、卡顿与边界异常，先拿到真实复现证据与根因，再补齐最小修复与回归属性测试。

## Workflow
1. **实证优先**：先核实报错堆栈、日志或本地存储真实数据，区分真实缺陷与监控误报。
2. **安全与防御加固**：对照 \`sop://shared/security-hygiene\` 补齐空值边界、Promise \`.catch()\` 与资源清理。
3. **回归单测与门禁**：将每个修复过的真实缺陷固化为单元测试，并通过 \`sop://shared/verify-gates\` 验收。

## Field Notes
- [${today}] 浏览器原生桥异步调用必须区分“已发起创建”与“Core 已就绪”，所有 fire-and-forget 调用需统一收口吞错。
`;

  const browserAutomationSop = `---
id: master/browser-automation
version: "0.3"
title: 内置浏览器与多账号自动化主流程
triggers:
  - 浏览器自动化
  - 扩展插件调试
  - 多账号隔离
units:
  - sop://shared/security-hygiene
  - sop://shared/verify-gates
---

# 内置浏览器与多账号自动化主流程

## Intent
规范内置浏览器浮窗镂空、扩展兼容、多账号独立代理隔离与页面脚本注入流程。

## Workflow
1. **视口连续性**：任何浏览器浮窗优先走 SetWindowRgn 镂空，禁止无故隐藏底层原生 WebView 导致视频中断。
2. **账号与扩展隔离**：遵循 \`sop://shared/security-hygiene\`，确保各账号独立 Profile 与干净出口代理，不共享敏感凭证。
3. **变更验收**：涉及主题 Token、浮窗状态机或脚本注入时，执行 \`sop://shared/verify-gates\` 跑通属性测试。

## Field Notes
- [${today}] 浮窗叠加必须显式标注 cutout 区域并保持互斥收口，修改样式后跑 theme-tokens 测试防止暗色模式对比度失效。
`;

  const verifyGatesSop = `---
id: shared/verify-gates
version: "0.3"
title: 自动化验证与构建门禁
---

# 自动化验证与构建门禁

## Checklist
1. 运行 \`npm run typecheck\` 确保 TypeScript 零错误。
2. 运行改动模块对应的 \`npx tsx --test ...\` 回归测试与属性测试。
3. 前端改动运行 \`npm run build:web\`；Windows 壳层改动运行 C# 编译校验。
4. 仅认真实命令退出码与同环境实测数据，不接受口头“已修复”。

## Field Notes
- [${today}] 每次批量改动后将 typecheck、单测与 build 串行一次跑完，失败项全部修完后再重跑。
`;

  const gitReleaseSop = `---
id: shared/git-release
version: "0.3"
title: Git 提交、发版与本地热部署规范
---

# Git 提交、发版与本地热部署规范

## Checklist
1. 提交前先跑 \`git status --short\` 确认无临时垃圾文件混入。
2. 正式发版时同步更新根 \`package.json\` 的 \`version\`、\`tedcubBuild\` 与 \`tedcubReleaseNote\`，再打带注释的 \`vX.Y.Z\` Tag 并推送触发 CI。
3. 本地验证使用 \`shells/windows/hot-deploy.ps1\` 精准热部署到目标便携目录，绝不改动 \`%APPDATA%\\Tedcub\\data\` 用户数据。

## Field Notes
- [${today}] 热部署前确认最新便携目录路径（如 Tedcub-Windows-x64 V1.5.0），避免把产物覆盖到旧版本文件夹。
`;

  const securityHygieneSop = `---
id: shared/security-hygiene
version: "0.3"
title: 安全边界、密钥隔离与稳健性清单
---

# 安全边界、密钥隔离与稳健性清单

## Checklist
1. 严禁在代码、SOP 文档或 \`trails.log\` 中写入明文 API Key、Cookie、Token 或私密路径。
2. 外部输入与本地桥接调用必须校验边界、超时与拒绝回调，禁止出现未捕获 Promise Rejection。
3. SOP 知识库独立于应用运行时 \`data\` 目录存放，避免清理运行态数据时误删长期经验沉淀。

## Field Notes
- [${today}] 将个人 SOP Hub 独立放在 %APPDATA%\\Tedcub\\sop-hub 与 data\\ 平级隔离，便于安全 Git 备份。
`;

  const trailsLog = `${today} | + | shared/verify-gates | Standard SOP hub initialized and verified\n`;

  writeIfMissing(hubDir, "sop-workspace.yaml", workspaceYaml, createdFiles, skippedFiles);
  writeIfMissing(hubDir, "masters/feature-delivery.sop.md", featureDeliverySop, createdFiles, skippedFiles);
  writeIfMissing(hubDir, "masters/incident-triage.sop.md", incidentTriageSop, createdFiles, skippedFiles);
  writeIfMissing(hubDir, "masters/browser-automation.sop.md", browserAutomationSop, createdFiles, skippedFiles);
  writeIfMissing(hubDir, "shared/verify-gates.sop.md", verifyGatesSop, createdFiles, skippedFiles);
  writeIfMissing(hubDir, "shared/git-release.sop.md", gitReleaseSop, createdFiles, skippedFiles);
  writeIfMissing(hubDir, "shared/security-hygiene.sop.md", securityHygieneSop, createdFiles, skippedFiles);
  writeIfMissing(hubDir, "trails.log", trailsLog, createdFiles, skippedFiles);

  return { hubDir, createdFiles, skippedFiles };
}
