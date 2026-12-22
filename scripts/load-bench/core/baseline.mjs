/**
 * Baseline JSON report loading, diffing, regression detection & terminal summary formatting.
 * Zero external dependencies.
 */

import fs from "node:fs";
import path from "node:path";

/**
 * Default metric specs for baseline comparison.
 * - direction: "lower" means smaller is better, "higher" means larger is better.
 * - minAbsDelta: ignores tiny noise even if relative percent delta looks large.
 */
export const DEFAULT_METRIC_SPECS = [
  {
    key: "dedup.wave1UpstreamCalls",
    label: "Dedup Wave1 上游请求",
    unit: "count",
    direction: "lower",
    minAbsDelta: 1,
    strictZeroIncrease: true,
    get: (r) => r?.metrics?.dedup?.wave1UpstreamCalls,
  },
  {
    key: "dedup.wave2UpstreamCalls",
    label: "Dedup Wave2 上游请求",
    unit: "count",
    direction: "lower",
    minAbsDelta: 1,
    strictZeroIncrease: true,
    get: (r) => r?.metrics?.dedup?.wave2UpstreamCalls,
  },
  {
    key: "dedup.wave1.p95",
    label: "Dedup Wave1 P95",
    unit: "ms",
    direction: "lower",
    minAbsDelta: 10,
    get: (r) => r?.metrics?.dedup?.wave1Latencies?.p95,
  },
  {
    key: "dedup.wave2.p95",
    label: "Dedup Wave2 P95",
    unit: "ms",
    direction: "lower",
    minAbsDelta: 10,
    get: (r) => r?.metrics?.dedup?.wave2Latencies?.p95,
  },
  {
    key: "load.rps",
    label: "Mixed Load RPS",
    unit: "req/s",
    direction: "higher",
    minAbsDelta: 2,
    get: (r) => r?.metrics?.load?.rps,
  },
  {
    key: "load.errorRate",
    label: "Mixed Load 错误率",
    unit: "pct",
    direction: "lower",
    minAbsDelta: 0.005,
    get: (r) => r?.metrics?.load?.errorRate,
  },
  {
    key: "load.read.p50",
    label: "Read API P50",
    unit: "ms",
    direction: "lower",
    minAbsDelta: 10,
    get: (r) => r?.metrics?.load?.read?.p50,
  },
  {
    key: "load.read.p95",
    label: "Read API P95",
    unit: "ms",
    direction: "lower",
    minAbsDelta: 10,
    get: (r) => r?.metrics?.load?.read?.p95,
  },
  {
    key: "load.read.p99",
    label: "Read API P99",
    unit: "ms",
    direction: "lower",
    minAbsDelta: 15,
    get: (r) => r?.metrics?.load?.read?.p99,
  },
  {
    key: "load.nextSteps.p50",
    label: "Next-Steps P50",
    unit: "ms",
    direction: "lower",
    minAbsDelta: 15,
    get: (r) => r?.metrics?.load?.nextSteps?.p50,
  },
  {
    key: "load.nextSteps.p95",
    label: "Next-Steps P95",
    unit: "ms",
    direction: "lower",
    minAbsDelta: 20,
    get: (r) => r?.metrics?.load?.nextSteps?.p95,
  },
  {
    key: "load.nextSteps.p99",
    label: "Next-Steps P99",
    unit: "ms",
    direction: "lower",
    minAbsDelta: 30,
    get: (r) => r?.metrics?.load?.nextSteps?.p99,
  },
  {
    key: "spike.fault.p95",
    label: "Fault Burst P95",
    unit: "ms",
    direction: "lower",
    minAbsDelta: 15,
    get: (r) => r?.metrics?.spike?.faultLatencies?.p95,
  },
  {
    key: "spike.recoveryMs",
    label: "Fault 恢复耗时",
    unit: "ms",
    direction: "lower",
    minAbsDelta: 15,
    get: (r) => r?.metrics?.spike?.recoveryMs,
  },
  {
    key: "rss.final",
    label: "Final RSS",
    unit: "MB",
    direction: "lower",
    minAbsDelta: 15,
    get: (r) => r?.rssMb?.final,
  },
  {
    key: "rss.soakGrowthMb",
    label: "Soak RSS 增长",
    unit: "MB",
    direction: "lower",
    minAbsDelta: 10,
    get: (r) => r?.rssMb?.soakGrowthMb,
  },
];

function toFiniteNumber(val) {
  return typeof val === "number" && Number.isFinite(val) ? val : null;
}

function round(val, digits = 2) {
  const f = 10 ** digits;
  return Math.round(val * f) / f;
}

export function loadBaselineFile(filePath) {
  const abs = path.resolve(filePath);
  if (!fs.existsSync(abs)) {
    throw new Error(`Baseline file not found: ${abs}`);
  }
  const raw = fs.readFileSync(abs, "utf8");
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Failed to parse baseline JSON (${abs}): ${err?.message || err}`);
  }
  if (!parsed || typeof parsed !== "object" || !parsed.metrics) {
    throw new Error(`Invalid baseline report format (${abs}): missing "metrics" object`);
  }
  return { absPath: abs, report: parsed };
}

export function compareWithBaseline(currentReport, baselineReport, options = {}) {
  const maxRegressionPct =
    typeof options.maxRegressionPct === "number" && Number.isFinite(options.maxRegressionPct)
      ? Math.max(0, options.maxRegressionPct)
      : 20;
  const specs = Array.isArray(options.metricSpecs) ? options.metricSpecs : DEFAULT_METRIC_SPECS;

  const metrics = [];
  let improved = 0;
  let regressed = 0;
  let unchanged = 0;
  let na = 0;

  for (const spec of specs) {
    const baseVal = toFiniteNumber(spec.get(baselineReport));
    const currVal = toFiniteNumber(spec.get(currentReport));

    if (baseVal === null || currVal === null) {
      na++;
      metrics.push({
        key: spec.key,
        label: spec.label,
        unit: spec.unit,
        direction: spec.direction,
        baseline: baseVal,
        current: currVal,
        delta: null,
        deltaPct: null,
        status: "na",
      });
      continue;
    }

    const delta = round(currVal - baseVal, spec.unit === "pct" ? 4 : 2);
    const absDelta = Math.abs(delta);
    const deltaPct =
      baseVal === 0
        ? currVal === 0
          ? 0
          : null
        : round(((currVal - baseVal) / Math.abs(baseVal)) * 100, 1);

    let status = "unchanged";
    const isWorse = spec.direction === "lower" ? delta > 0 : delta < 0;
    const isBetter = spec.direction === "lower" ? delta < 0 : delta > 0;

    if (spec.strictZeroIncrease && isWorse && absDelta >= spec.minAbsDelta) {
      status = "regressed";
    } else if (absDelta >= spec.minAbsDelta) {
      if (deltaPct === null) {
        status = isWorse ? "regressed" : isBetter ? "improved" : "unchanged";
      } else if (Math.abs(deltaPct) >= maxRegressionPct) {
        status = isWorse ? "regressed" : isBetter ? "improved" : "unchanged";
      }
    }

    if (status === "improved") improved++;
    else if (status === "regressed") regressed++;
    else unchanged++;

    metrics.push({
      key: spec.key,
      label: spec.label,
      unit: spec.unit,
      direction: spec.direction,
      baseline: baseVal,
      current: currVal,
      delta,
      deltaPct,
      status,
    });
  }

  // Compare check status transitions (e.g. PASS -> FAIL)
  const baseChecks = new Map();
  for (const c of baselineReport?.checks || []) {
    if (c?.name) baseChecks.set(c.name, c.status);
  }
  const checksDiff = [];
  let checkRegressions = 0;
  for (const c of currentReport?.checks || []) {
    const prev = baseChecks.get(c.name) ?? null;
    let change = "same";
    if (prev === "PASS" && c.status === "FAIL") {
      change = "regressed";
      checkRegressions++;
    } else if (prev === "FAIL" && c.status === "PASS") {
      change = "improved";
    } else if (prev === null) {
      change = "new";
    } else if (prev !== c.status) {
      change = "changed";
    }
    checksDiff.push({
      name: c.name,
      baselineStatus: prev,
      currentStatus: c.status,
      change,
    });
  }

  return {
    baselineFile: options.baselineFile || "",
    baselineStartedAt: baselineReport?.startedAt || null,
    baselineMode: baselineReport?.mode || null,
    currentMode: currentReport?.mode || null,
    modeMismatch:
      Boolean(baselineReport?.mode) &&
      Boolean(currentReport?.mode) &&
      baselineReport.mode !== currentReport.mode,
    maxRegressionPct,
    hasRegression: regressed > 0 || checkRegressions > 0,
    summary: { improved, regressed, unchanged, na, checkRegressions },
    metrics,
    checksDiff,
  };
}

export function formatMetricValue(value, unit) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "n/a";
  if (unit === "pct") return `${(value * 100).toFixed(2)}%`;
  if (unit === "count") return `${Math.round(value)}`;
  if (unit === "req/s") return `${value.toFixed(1)} req/s`;
  return `${value.toFixed(1)} ${unit}`;
}

export function formatDelta(metric) {
  if (metric.delta === null) return "n/a";
  const sign = metric.delta > 0 ? "+" : "";
  const absPart =
    metric.unit === "pct"
      ? `${sign}${(metric.delta * 100).toFixed(2)}pp`
      : metric.unit === "count"
        ? `${sign}${Math.round(metric.delta)}`
        : `${sign}${metric.delta.toFixed(1)}${metric.unit === "req/s" ? "" : ` ${metric.unit}`}`;
  const pctPart = metric.deltaPct === null ? "" : ` (${sign}${metric.deltaPct.toFixed(1)}%)`;
  return `${absPart}${pctPart}`;
}

export function formatBaselineSummary(diff) {
  const lines = [];
  const label = diff.baselineFile ? path.basename(diff.baselineFile) : "baseline";
  lines.push(
    `\n[load-bench] Baseline Diff vs ${label} (threshold=${diff.maxRegressionPct}%): ${diff.summary.improved} improved, ${diff.summary.regressed} regressed, ${diff.summary.unchanged} unchanged, ${diff.summary.na} n/a`,
  );
  if (diff.modeMismatch) {
    lines.push(
      `  ! Warning: mode mismatch (baseline=${diff.baselineMode}, current=${diff.currentMode || "current"})`,
    );
  }
  for (const m of diff.metrics) {
    if (m.status === "na") continue;
    const icon = m.status === "improved" ? "▲" : m.status === "regressed" ? "▼" : "=";
    const tag = m.status === "improved" ? "IMPROVED" : m.status === "regressed" ? "REGRESSED" : "OK";
    lines.push(
      `  ${icon} [${tag.padEnd(9)}] ${m.label}: ${formatMetricValue(m.baseline, m.unit)} -> ${formatMetricValue(m.current, m.unit)} (${formatDelta(m)})`,
    );
  }
  if (diff.summary.checkRegressions > 0) {
    lines.push(`  ▼ Check regressions: ${diff.summary.checkRegressions}`);
  }
  return lines.join("\n");
}
