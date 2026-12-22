/**
 * Zero-dependency offline single-file HTML report generator for load-bench.
 * Renders KPI summary cards, inline SVG latency & RSS charts, check details,
 * baseline diff table with client-side filter, and collapsible raw JSON.
 */

import { formatDelta, formatMetricValue } from "./baseline.mjs";

function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function safeJsonForHtml(obj) {
  return JSON.stringify(obj, null, 2).replaceAll("<", "\\u003c");
}

function formatTime(iso) {
  if (!iso) return "n/a";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
}

function buildRssTimeline(report) {
  if (Array.isArray(report?.rssTimeline) && report.rssTimeline.length > 0) {
    return report.rssTimeline.filter((p) => typeof p?.rssMb === "number" && Number.isFinite(p.rssMb));
  }
  const rss = report?.rssMb || {};
  const pts = [];
  if (typeof rss.baseline === "number") pts.push({ label: "baseline", rssMb: rss.baseline });
  if (typeof rss.afterLoad === "number") pts.push({ label: "afterLoad", rssMb: rss.afterLoad });
  if (typeof rss.soakStart === "number") pts.push({ label: "soakStart", rssMb: rss.soakStart });
  if (Array.isArray(rss.soakSamples)) {
    rss.soakSamples.forEach((v, i) => {
      if (typeof v === "number") pts.push({ label: `soak-${i + 1}`, rssMb: v });
    });
  }
  if (typeof rss.soakEnd === "number") pts.push({ label: "soakEnd", rssMb: rss.soakEnd });
  if (typeof rss.final === "number") pts.push({ label: "final", rssMb: rss.final });
  return pts;
}

function findMetricDiff(diff, key) {
  if (!diff?.metrics) return null;
  return diff.metrics.find((m) => m.key === key && m.status !== "na") || null;
}

function renderDeltaPill(metric) {
  if (!metric) return "";
  const cls =
    metric.status === "improved" ? "pill-ok" : metric.status === "regressed" ? "pill-bad" : "pill-muted";
  const icon = metric.status === "improved" ? "▲ " : metric.status === "regressed" ? "▼ " : "";
  return `<span class="delta-pill ${cls}">${esc(icon + formatDelta(metric))}</span>`;
}

function renderLatencySvg(report) {
  const groups = [
    { label: "Dedup W1", data: report?.metrics?.dedup?.wave1Latencies },
    { label: "Dedup W2 (Cache)", data: report?.metrics?.dedup?.wave2Latencies },
    { label: "Mixed Read", data: report?.metrics?.load?.read },
    { label: "Mixed Next-Steps", data: report?.metrics?.load?.nextSteps },
    { label: "Spike Fault", data: report?.metrics?.spike?.faultLatencies },
  ].filter((g) => g.data && g.data.count > 0);

  if (groups.length === 0) {
    return `<p class="empty-note">无可用延迟采样数据</p>`;
  }

  const maxVal = Math.max(
    1,
    ...groups.flatMap((g) => [g.data.p50 || 0, g.data.p95 || 0, g.data.p99 || 0, g.data.max || 0]),
  );

  const width = 760;
  const leftPad = 148;
  const rightPad = 72;
  const chartW = width - leftPad - rightPad;
  const rowH = 54;
  const topPad = 30;
  const height = topPad + groups.length * rowH + 16;
  const series = [
    { key: "p50", label: "P50", color: "#3b82f6" },
    { key: "p95", label: "P95", color: "#f59e0b" },
    { key: "p99", label: "P99", color: "#ef4444" },
  ];

  const legend = series
    .map(
      (s, idx) =>
        `<rect x="${leftPad + idx * 78}" y="8" width="10" height="10" rx="2" fill="${s.color}" />` +
        `<text x="${leftPad + idx * 78 + 15}" y="17" class="svg-label">${s.label}</text>`,
    )
    .join("");

  const gridLines = [0, 0.25, 0.5, 0.75, 1]
    .map((f) => {
      const x = leftPad + chartW * f;
      const val = (maxVal * f).toFixed(0);
      return (
        `<line x1="${x}" y1="${topPad}" x2="${x}" y2="${height - 18}" class="svg-grid" />` +
        `<text x="${x}" y="${height - 4}" text-anchor="middle" class="svg-axis">${val}ms</text>`
      );
    })
    .join("");

  const rows = groups
    .map((g, i) => {
      const yBase = topPad + i * rowH + 6;
      const title =
        `<text x="${leftPad - 10}" y="${yBase + 15}" text-anchor="end" class="svg-row-title">${esc(g.label)}</text>` +
        `<text x="${leftPad - 10}" y="${yBase + 29}" text-anchor="end" class="svg-axis">n=${g.data.count} · avg ${g.data.avg}ms</text>`;
      const bars = series
        .map((s, sIdx) => {
          const val = Number(g.data[s.key] || 0);
          const barW = Math.max(2, (val / maxVal) * chartW);
          const by = yBase + sIdx * 13;
          return (
            `<rect x="${leftPad}" y="${by}" width="${barW.toFixed(1)}" height="10" rx="2" fill="${s.color}" />` +
            `<text x="${(leftPad + barW + 6).toFixed(1)}" y="${by + 9}" class="svg-value">${val.toFixed(1)}ms</text>`
          );
        })
        .join("");
      return title + bars;
    })
    .join("");

  return `<svg viewBox="0 0 ${width} ${height}" class="chart-svg" role="img" aria-label="延迟分布 P50/P95/P99">${legend}${gridLines}${rows}</svg>`;
}

function renderRssSvg(report) {
  const pts = buildRssTimeline(report);
  if (pts.length === 0) {
    return `<p class="empty-note">当前环境未采集到 RSS 内存数据</p>`;
  }

  const width = 760;
  const height = 220;
  const leftPad = 58;
  const rightPad = 24;
  const topPad = 24;
  const bottomPad = 42;
  const chartW = width - leftPad - rightPad;
  const chartH = height - topPad - bottomPad;

  const vals = pts.map((p) => p.rssMb);
  const minRaw = Math.min(...vals);
  const maxRaw = Math.max(...vals);
  const pad = Math.max(5, (maxRaw - minRaw) * 0.25);
  const minY = Math.max(0, minRaw - pad);
  const maxY = maxRaw + pad;
  const spanY = Math.max(1, maxY - minY);

  const coords = pts.map((p, i) => {
    const x = pts.length === 1 ? leftPad + chartW / 2 : leftPad + (i / (pts.length - 1)) * chartW;
    const y = topPad + (1 - (p.rssMb - minY) / spanY) * chartH;
    return { ...p, x, y };
  });

  const grid = [0, 0.5, 1]
    .map((f) => {
      const y = topPad + (1 - f) * chartH;
      const val = minY + spanY * f;
      return (
        `<line x1="${leftPad}" y1="${y.toFixed(1)}" x2="${width - rightPad}" y2="${y.toFixed(1)}" class="svg-grid" />` +
        `<text x="${leftPad - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="svg-axis">${val.toFixed(0)}MB</text>`
      );
    })
    .join("");

  const polyline = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
  const area =
    pts.length > 1
      ? `<polygon points="${coords[0].x.toFixed(1)},${(topPad + chartH).toFixed(1)} ${polyline} ${coords[coords.length - 1].x.toFixed(1)},${(topPad + chartH).toFixed(1)}" class="rss-area" />`
      : "";

  const dots = coords
    .map(
      (c) =>
        `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="4" fill="#10b981" stroke="var(--card-bg)" stroke-width="1.5" />` +
        `<text x="${c.x.toFixed(1)}" y="${(c.y - 9).toFixed(1)}" text-anchor="middle" class="svg-value">${c.rssMb.toFixed(1)}</text>` +
        `<text x="${c.x.toFixed(1)}" y="${height - 16}" text-anchor="middle" class="svg-axis">${esc(c.label)}</text>`,
    )
    .join("");

  return `<svg viewBox="0 0 ${width} ${height}" class="chart-svg" role="img" aria-label="RSS 内存趋势">${grid}${area}<polyline points="${polyline}" fill="none" stroke="#10b981" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />${dots}</svg>`;
}

export function renderHtmlReport(report) {
  const diff = report?.baselineDiff || null;
  const checks = Array.isArray(report?.checks) ? report.checks : [];
  const passed = checks.filter((c) => c.status === "PASS").length;
  const failed = checks.filter((c) => c.status === "FAIL").length;
  const skipped = checks.filter((c) => c.status === "SKIP").length;

  const overallBadge = !report?.passed
    ? { text: "FAILED", cls: "badge-bad" }
    : diff?.hasRegression
      ? { text: "PASS · REGRESSION WARN", cls: "badge-warn" }
      : { text: "PASSED", cls: "badge-ok" };

  const load = report?.metrics?.load || {};
  const rss = report?.rssMb || {};
  const mockStats = report?.mockStats || {};
  const durationSec =
    report?.startedAt && report?.finishedAt
      ? Math.max(0, (new Date(report.finishedAt) - new Date(report.startedAt)) / 1000).toFixed(1)
      : "n/a";

  const kpis = [
    {
      label: "Mixed Load RPS",
      value: typeof load.rps === "number" ? `${load.rps.toFixed(1)}` : "n/a",
      unit: "req/s",
      diff: findMetricDiff(diff, "load.rps"),
    },
    {
      label: "错误率",
      value: typeof load.errorRate === "number" ? `${(load.errorRate * 100).toFixed(2)}%` : "n/a",
      unit: `${load.errors ?? 0}/${load.totalRequests ?? 0}`,
      diff: findMetricDiff(diff, "load.errorRate"),
    },
    {
      label: "Read API P95",
      value: typeof load.read?.p95 === "number" ? `${load.read.p95.toFixed(1)}` : "n/a",
      unit: "ms",
      diff: findMetricDiff(diff, "load.read.p95"),
    },
    {
      label: "Next-Steps P95",
      value: typeof load.nextSteps?.p95 === "number" ? `${load.nextSteps.p95.toFixed(1)}` : "n/a",
      unit: "ms",
      diff: findMetricDiff(diff, "load.nextSteps.p95"),
    },
    {
      label: "Final RSS",
      value: typeof rss.final === "number" ? `${rss.final.toFixed(1)}` : "n/a",
      unit: "MB",
      diff: findMetricDiff(diff, "rss.final"),
    },
    {
      label: "Mock 上游请求",
      value: `${mockStats.totalRequests ?? 0}`,
      unit: `maxInFlight=${mockStats.maxInFlight ?? 0}`,
      diff: null,
    },
  ];

  const kpiHtml = kpis
    .map(
      (k) => `
      <div class="kpi-card">
        <div class="kpi-label">${esc(k.label)}</div>
        <div class="kpi-val">${esc(k.value)} <span class="kpi-unit">${esc(k.unit)}</span></div>
        <div class="kpi-meta">${k.diff ? renderDeltaPill(k.diff) : '<span class="delta-pill pill-muted">无基线</span>'}</div>
      </div>`,
    )
    .join("");

  const checkDiffMap = new Map();
  for (const cd of diff?.checksDiff || []) {
    checkDiffMap.set(cd.name, cd);
  }

  const checksHtml = checks
    .map((c) => {
      const cls = c.status === "PASS" ? "badge-ok" : c.status === "FAIL" ? "badge-bad" : "badge-muted";
      const cd = checkDiffMap.get(c.name);
      const changeTag =
        cd && cd.change !== "same"
          ? `<span class="change-tag ${cd.change === "regressed" ? "pill-bad" : cd.change === "improved" ? "pill-ok" : "pill-muted"}">${esc(cd.baselineStatus ?? "new")} → ${esc(c.status)}</span>`
          : "";
      return `
        <tr>
          <td><span class="badge ${cls}">${esc(c.status)}</span> ${changeTag}</td>
          <td class="cell-strong">${esc(c.name)}</td>
          <td class="num">${esc(c.ms)} ms</td>
          <td class="cell-detail">${esc(c.detail || "")}</td>
        </tr>`;
    })
    .join("");

  const baselineSection = diff
    ? `
    <section class="panel" id="baseline-panel">
      <div class="panel-head">
        <div>
          <h2>基线对比 (Baseline Diff)</h2>
          <p class="sub">
            基线：<code>${esc(diff.baselineFile || "baseline.json")}</code>
            · 时间：${esc(formatTime(diff.baselineStartedAt))}
            · 阈值：±${esc(diff.maxRegressionPct)}%
            · 提升 <strong>${diff.summary.improved}</strong> / 退化 <strong>${diff.summary.regressed}</strong> / 持平 <strong>${diff.summary.unchanged}</strong>
          </p>
        </div>
        <div class="filter-group" role="group" aria-label="筛选基线指标">
          <button type="button" class="filter-btn active" data-filter="all">全部</button>
          <button type="button" class="filter-btn" data-filter="regressed">仅退化 (${diff.summary.regressed})</button>
          <button type="button" class="filter-btn" data-filter="improved">仅提升 (${diff.summary.improved})</button>
        </div>
      </div>
      ${
        diff.modeMismatch
          ? `<div class="warn-banner">注意：基线模式（${esc(diff.baselineMode)}）与当前模式（${esc(diff.currentMode)}）不一致，数值对比仅供参考。</div>`
          : ""
      }
      <div class="table-wrap">
        <table id="baseline-table">
          <thead>
            <tr>
              <th>指标</th>
              <th class="num">基线</th>
              <th class="num">当前</th>
              <th class="num">变化</th>
              <th>判定</th>
            </tr>
          </thead>
          <tbody>
            ${diff.metrics
              .filter((m) => m.status !== "na")
              .map((m) => {
                const cls =
                  m.status === "improved"
                    ? "badge-ok"
                    : m.status === "regressed"
                      ? "badge-bad"
                      : "badge-muted";
                const text =
                  m.status === "improved"
                    ? "▲ IMPROVED"
                    : m.status === "regressed"
                      ? "▼ REGRESSED"
                      : "= OK";
                return `
                  <tr data-status="${esc(m.status)}">
                    <td class="cell-strong">${esc(m.label)}</td>
                    <td class="num">${esc(formatMetricValue(m.baseline, m.unit))}</td>
                    <td class="num">${esc(formatMetricValue(m.current, m.unit))}</td>
                    <td class="num">${esc(formatDelta(m))}</td>
                    <td><span class="badge ${cls}">${text}</span></td>
                  </tr>`;
              })
              .join("")}
          </tbody>
        </table>
      </div>
    </section>`
    : "";

  const configRows = Object.entries(report?.config || {})
    .map(([k, v]) => `<tr><td><code>${esc(k)}</code></td><td class="num">${esc(v)}</td></tr>`)
    .join("");
  const thresholdRows = Object.entries(report?.thresholds || {})
    .map(([k, v]) => `<tr><td><code>${esc(k)}</code></td><td class="num">${esc(v)}</td></tr>`)
    .join("");

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Load Bench Report — ${esc(report?.preset || "tedcub")} (${esc(report?.mode || "quick")})</title>
<style>
  :root {
    --bg: #f6f8fa;
    --card-bg: #ffffff;
    --border: #d8dee4;
    --text: #1f2328;
    --muted: #656d76;
    --grid: #e8edf2;
    --ok-bg: #dafbe1;
    --ok-fg: #116329;
    --bad-bg: #ffebe9;
    --bad-fg: #cf222e;
    --warn-bg: #fff8c5;
    --warn-fg: #7d4e00;
    --muted-bg: #eff2f5;
    --muted-fg: #57606a;
    --accent: #0969da;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #0d1117;
      --card-bg: #161b22;
      --border: #30363d;
      --text: #e6edf3;
      --muted: #8b949e;
      --grid: #21262d;
      --ok-bg: rgba(46,160,67,0.18);
      --ok-fg: #56d364;
      --bad-bg: rgba(248,81,73,0.18);
      --bad-fg: #ff7b72;
      --warn-bg: rgba(210,153,34,0.2);
      --warn-fg: #e3b341;
      --muted-bg: #21262d;
      --muted-fg: #8b949e;
      --accent: #58a6ff;
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 24px 20px 48px;
    background: var(--bg);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    line-height: 1.5;
  }
  .container { max-width: 1120px; margin: 0 auto; display: flex; flex-direction: column; gap: 18px; }
  header.top {
    background: var(--card-bg);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 18px 22px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  h1 { margin: 0; font-size: 20px; font-weight: 650; }
  h2 { margin: 0 0 4px; font-size: 16px; font-weight: 600; }
  .sub { margin: 0; color: var(--muted); font-size: 13px; }
  .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(168px, 1fr)); gap: 12px; }
  .kpi-card {
    background: var(--card-bg);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 14px 16px;
  }
  .kpi-label { font-size: 12px; color: var(--muted); margin-bottom: 4px; }
  .kpi-val { font-size: 22px; font-weight: 700; font-variant-numeric: tabular-nums; }
  .kpi-unit { font-size: 12px; font-weight: 500; color: var(--muted); }
  .kpi-meta { margin-top: 6px; }
  .panel {
    background: var(--card-bg);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 18px 20px;
  }
  .panel-head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 12px;
  }
  .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(360px, 1fr)); gap: 16px; }
  .badge, .delta-pill, .change-tag {
    display: inline-block;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .badge-ok, .pill-ok { background: var(--ok-bg); color: var(--ok-fg); }
  .badge-bad, .pill-bad { background: var(--bad-bg); color: var(--bad-fg); }
  .badge-warn { background: var(--warn-bg); color: var(--warn-fg); }
  .badge-muted, .pill-muted { background: var(--muted-bg); color: var(--muted-fg); }
  .badge-lg { padding: 5px 12px; font-size: 12px; letter-spacing: 0.04em; }
  .change-tag { margin-left: 6px; }
  .warn-banner {
    background: var(--warn-bg);
    color: var(--warn-fg);
    border-radius: 8px;
    padding: 8px 12px;
    font-size: 13px;
    margin-bottom: 12px;
  }
  .table-wrap { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { padding: 8px 10px; border-bottom: 1px solid var(--border); text-align: left; vertical-align: top; }
  th { color: var(--muted); font-weight: 600; font-size: 12px; }
  tr:last-child td { border-bottom: none; }
  td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  td.cell-strong { font-weight: 550; }
  td.cell-detail { color: var(--muted); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; }
  .chart-svg { width: 100%; height: auto; display: block; }
  .svg-grid { stroke: var(--grid); stroke-width: 1; }
  .svg-label { fill: var(--text); font-size: 11px; font-weight: 600; }
  .svg-row-title { fill: var(--text); font-size: 12px; font-weight: 600; }
  .svg-axis { fill: var(--muted); font-size: 10.5px; font-variant-numeric: tabular-nums; }
  .svg-value { fill: var(--text); font-size: 10px; font-variant-numeric: tabular-nums; }
  .rss-area { fill: rgba(16, 185, 129, 0.14); }
  .empty-note { color: var(--muted); font-size: 13px; margin: 12px 0; }
  .filter-group { display: flex; gap: 6px; flex-wrap: wrap; }
  .filter-btn, .copy-btn {
    background: var(--muted-bg);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 4px 10px;
    font-size: 12px;
    cursor: pointer;
  }
  .filter-btn.active { background: var(--accent); color: #fff; border-color: var(--accent); }
  details summary { cursor: pointer; font-weight: 600; font-size: 14px; }
  pre {
    margin: 12px 0 0;
    padding: 12px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 8px;
    overflow: auto;
    max-height: 420px;
    font-size: 12px;
  }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; }
</style>
</head>
<body>
<div class="container">
  <header class="top">
    <div>
      <h1>Load Bench Report · ${esc(report?.preset || "tedcub")} (${esc(report?.mode || "quick")})</h1>
      <p class="sub">
        时间：${esc(formatTime(report?.startedAt))} · 耗时：${esc(durationSec)}s
        · 检查：${passed} 通过 / ${failed} 失败 / ${skipped} 跳过
        ${report?.app?.version ? `· 应用：${esc(report.app.name || "Tedcub")} v${esc(report.app.version)}` : ""}
      </p>
    </div>
    <span class="badge badge-lg ${overallBadge.cls}">${esc(overallBadge.text)}</span>
  </header>

  <section class="kpi-grid">${kpiHtml}</section>

  ${baselineSection}

  <section class="panel">
    <div class="panel-head">
      <div>
        <h2>各阶段延迟分布 (P50 / P95 / P99)</h2>
        <p class="sub">单位 ms，数值越低越好</p>
      </div>
    </div>
    ${renderLatencySvg(report)}
  </section>

  <section class="panel">
    <div class="panel-head">
      <div>
        <h2>RSS 内存趋势</h2>
        <p class="sub">
          起始：${rss.baseline ?? "n/a"} MB · 结束：${rss.final ?? "n/a"} MB
          ${typeof rss.soakGrowthMb === "number" ? `· Soak 变化：${rss.soakGrowthMb > 0 ? "+" : ""}${rss.soakGrowthMb} MB` : ""}
        </p>
      </div>
    </div>
    ${renderRssSvg(report)}
  </section>

  <section class="panel">
    <h2>检查项明细</h2>
    <div class="table-wrap">
      <table>
        <thead>
          <tr><th>状态</th><th>检查项</th><th class="num">耗时</th><th>详情</th></tr>
        </thead>
        <tbody>${checksHtml}</tbody>
      </table>
    </div>
  </section>

  <section class="grid-2">
    <div class="panel">
      <h2>压测配置</h2>
      <table><tbody>${configRows}</tbody></table>
    </div>
    <div class="panel">
      <h2>门禁阈值</h2>
      <table><tbody>${thresholdRows}</tbody></table>
    </div>
  </section>

  <section class="panel">
    <details>
      <summary>原始 JSON 报告 <button type="button" class="copy-btn" id="copy-json-btn" style="margin-left:10px">复制 JSON</button></summary>
      <pre id="raw-json">${safeJsonForHtml(report)}</pre>
    </details>
  </section>
</div>
<script>
(function(){
  var buttons = document.querySelectorAll('.filter-btn');
  var rows = document.querySelectorAll('#baseline-table tbody tr');
  buttons.forEach(function(btn){
    btn.addEventListener('click', function(){
      buttons.forEach(function(b){ b.classList.remove('active'); });
      btn.classList.add('active');
      var f = btn.getAttribute('data-filter');
      rows.forEach(function(r){
        r.style.display = (f === 'all' || r.getAttribute('data-status') === f) ? '' : 'none';
      });
    });
  });
  var copyBtn = document.getElementById('copy-json-btn');
  if (copyBtn) {
    copyBtn.addEventListener('click', function(ev){
      ev.preventDefault();
      var txt = document.getElementById('raw-json').textContent || '';
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(function(){
          copyBtn.textContent = '已复制';
          setTimeout(function(){ copyBtn.textContent = '复制 JSON'; }, 1400);
        });
      }
    });
  }
})();
</script>
</body>
</html>
`;
}
