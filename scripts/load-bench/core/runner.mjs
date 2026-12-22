/**
 * Generic benchmark runner context: structured report lifecycle, RSS timeline,
 * baseline comparison, JSON/HTML export, and exit status evaluation.
 * Zero external dependencies.
 */

import fs from "node:fs";
import path from "node:path";
import { compareWithBaseline, formatBaselineSummary, loadBaselineFile } from "./baseline.mjs";
import { renderHtmlReport } from "./html-report.mjs";

export function createBenchContext({ presetName, opts }) {
  const startedAtMs = Date.now();
  const report = {
    preset: presetName,
    startedAt: new Date(startedAtMs).toISOString(),
    mode: opts.mode,
    config: {
      concurrency: opts.concurrency,
      durationSec: opts.durationSec,
      soakSec: opts.soakSec,
      spikeCount: opts.spikeCount,
      mockDelayMs: opts.mockDelayMs,
    },
    thresholds: {
      maxErrorRate: opts.maxErrorRate,
      maxReadP95Ms: opts.maxReadP95Ms,
      maxNextStepsP95Ms: opts.maxNextStepsP95Ms,
      maxRssGrowthMb: opts.maxRssGrowthMb,
    },
    checks: [],
    metrics: {},
    rssMb: {},
    rssTimeline: [],
    mockStats: {},
    passed: false,
  };

  const recordCheck = async (name, fn) => {
    const t0 = Date.now();
    try {
      const detail = await fn();
      const ms = Date.now() - t0;
      report.checks.push({ name, status: "PASS", ms, detail: detail || "" });
      console.log(`✔ PASS [${ms}ms] ${name}${detail ? ` — ${detail}` : ""}`);
      return true;
    } catch (err) {
      const ms = Date.now() - t0;
      const msg = err?.message || String(err);
      report.checks.push({ name, status: "FAIL", ms, detail: msg });
      console.error(`✖ FAIL [${ms}ms] ${name} — ${msg}`);
      return false;
    }
  };

  const recordSkip = (name, detail) => {
    report.checks.push({ name, status: "SKIP", ms: 0, detail: detail || "" });
    console.log(`• SKIP ${name}${detail ? ` — ${detail}` : ""}`);
  };

  const recordRss = (label, rssMb) => {
    if (typeof rssMb !== "number" || !Number.isFinite(rssMb)) return;
    report.rssTimeline.push({
      label,
      elapsedSec: Number(((Date.now() - startedAtMs) / 1000).toFixed(1)),
      rssMb,
    });
  };

  const finalize = ({ stderrTail = "" } = {}) => {
    const passed = report.checks.filter((c) => c.status === "PASS").length;
    const failed = report.checks.filter((c) => c.status === "FAIL").length;
    const skipped = report.checks.filter((c) => c.status === "SKIP").length;
    report.passed = failed === 0;
    report.finishedAt = new Date().toISOString();

    let baselineDiff = null;
    if (opts.baselinePath) {
      const loaded = loadBaselineFile(opts.baselinePath);
      baselineDiff = compareWithBaseline(report, loaded.report, {
        baselineFile: loaded.absPath,
        maxRegressionPct: opts.maxRegressionPct,
      });
      report.baselineDiff = baselineDiff;
      console.log(formatBaselineSummary(baselineDiff));
    }

    if (opts.jsonPath) {
      const outPath = path.resolve(opts.jsonPath);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
      console.log(`[load-bench] JSON report saved to ${outPath}`);
    }

    if (opts.htmlPath) {
      const outPath = path.resolve(opts.htmlPath);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, renderHtmlReport(report), "utf8");
      console.log(`[load-bench] HTML report saved to ${outPath}`);
    }

    console.log(
      `\n[load-bench] Summary: ${passed} passed, ${failed} failed, ${skipped} skipped | mockRequests=${report.mockStats.totalRequests ?? 0} maxInFlight=${report.mockStats.maxInFlight ?? 0} rssEnd=${report.rssMb.final ?? "n/a"}MB`,
    );

    const regressionFailed = Boolean(opts.failOnRegression && baselineDiff?.hasRegression);
    if (failed > 0 && stderrTail.trim()) {
      console.error(`[load-bench] Server stderr tail:\n${stderrTail}`);
    }
    if (regressionFailed) {
      console.error("[load-bench] Exiting non-zero due to --fail-on-regression");
    }

    return {
      report,
      exitCode: failed > 0 || regressionFailed ? 1 : 0,
    };
  };

  return { report, recordCheck, recordSkip, recordRss, finalize };
}
