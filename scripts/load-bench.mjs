#!/usr/bin/env node
/**
 * Tedcub 零扣费并发压测与核心门禁脚本（零外部依赖）
 *
 * 已拆解为：
 *   - scripts/load-bench/core/*       通用压测内核（参数解析、指标统计、Mock OpenAI 上游、基线对比、离线 HTML 报告、Runner）
 *   - scripts/load-bench/presets/*    Tedcub 专属预设场景
 *
 * Usage:
 *   node scripts/load-bench.mjs                                    # quick 模式（CI / 每次发版默认）
 *   node scripts/load-bench.mjs --mode full                        # full 模式（含 Soak 内存漂移采样）
 *   node scripts/load-bench.mjs --soak-sec 30                      # 自定义 Soak 时长（秒）
 *   node scripts/load-bench.mjs --json report.json                 # 输出 JSON 基线报告
 *   node scripts/load-bench.mjs --baseline base.json --html r.html # 基线对比 + 离线单文件 HTML 报告
 *   node scripts/load-bench.mjs --help                             # 查看全部参数
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { formatHelp, parseArgs } from "./load-bench/core/args.mjs";
import { runTedcubPreset } from "./load-bench/presets/tedcub.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(formatHelp());
    return;
  }
  const { exitCode } = await runTedcubPreset(opts, { repoRoot: REPO_ROOT });
  if (exitCode !== 0) {
    process.exit(exitCode);
  }
}

main().catch((err) => {
  console.error("[load-bench] Fatal:", err);
  process.exit(1);
});
