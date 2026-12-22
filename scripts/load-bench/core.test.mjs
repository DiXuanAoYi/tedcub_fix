import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { parseArgs } from "./core/args.mjs";
import { compareWithBaseline, formatBaselineSummary, loadBaselineFile } from "./core/baseline.mjs";
import { renderHtmlReport } from "./core/html-report.mjs";
import { percentile, summarizeLatencies } from "./core/metrics.mjs";
import { startMockOpenAiServer } from "./core/mock-openai.mjs";

function makeSampleReport(overrides = {}) {
  return {
    preset: "tedcub",
    startedAt: "2026-12-22T10:00:00.000Z",
    finishedAt: "2026-12-22T10:00:08.500Z",
    mode: "quick",
    app: { name: "Tedcub", version: "1.1.0" },
    config: { concurrency: 12, durationSec: 4, soakSec: 0, spikeCount: 8, mockDelayMs: 80 },
    thresholds: { maxErrorRate: 0.01, maxReadP95Ms: 2000, maxNextStepsP95Ms: 6000, maxRssGrowthMb: 120 },
    checks: [
      { name: "1. In-Flight Dedup", status: "PASS", ms: 120, detail: "wave1=12->1" },
      { name: "2. Mixed Sustained Load", status: "PASS", ms: 4000, detail: "rps=100" },
    ],
    metrics: {
      dedup: {
        concurrency: 12,
        wave1UpstreamCalls: 1,
        wave2UpstreamCalls: 0,
        wave1Latencies: { count: 12, min: 90, avg: 100, p50: 100, p95: 120, p99: 130, max: 135 },
        wave2Latencies: { count: 12, min: 2, avg: 4, p50: 4, p95: 6, p99: 8, max: 9 },
        auxTraceCount: 1,
      },
      load: {
        totalRequests: 400,
        errors: 0,
        errorRate: 0,
        elapsedSec: 4,
        rps: 100,
        upstreamCalls: 10,
        read: { count: 360, min: 1, avg: 10, p50: 8, p95: 25, p99: 40, max: 60 },
        nextSteps: { count: 40, min: 5, avg: 50, p50: 40, p95: 120, p99: 150, max: 160 },
      },
      spike: {
        burstCount: 8,
        statuses: { 502: 8 },
        faultLatencies: { count: 8, min: 80, avg: 95, p50: 92, p95: 110, p99: 115, max: 115 },
        recoveryMs: 95,
      },
    },
    rssMb: { baseline: 80, afterLoad: 95, final: 100 },
    rssTimeline: [
      { label: "baseline", elapsedSec: 0.1, rssMb: 80 },
      { label: "afterLoad", elapsedSec: 4.5, rssMb: 95 },
      { label: "final", elapsedSec: 8.2, rssMb: 100 },
    ],
    mockStats: { totalRequests: 19, maxInFlight: 8 },
    passed: true,
    ...overrides,
  };
}

describe("load-bench core/args", () => {
  it("parses default quick mode and new baseline/html flags", () => {
    const opts = parseArgs([
      "--baseline",
      "base.json",
      "--html",
      "out/report.html",
      "--json",
      "out/report.json",
      "--fail-on-regression",
      "--max-regression-pct",
      "15",
    ]);
    assert.equal(opts.mode, "quick");
    assert.equal(opts.concurrency, 12);
    assert.equal(opts.baselinePath, "base.json");
    assert.equal(opts.htmlPath, "out/report.html");
    assert.equal(opts.jsonPath, "out/report.json");
    assert.equal(opts.failOnRegression, true);
    assert.equal(opts.maxRegressionPct, 15);
  });

  it("supports full mode defaults and rejects invalid flags", () => {
    const full = parseArgs(["--mode", "full"]);
    assert.equal(full.mode, "full");
    assert.equal(full.concurrency, 24);
    assert.equal(full.soakSec, 20);
    assert.throws(() => parseArgs(["--unknown-flag"]));
    assert.throws(() => parseArgs(["--mode", "turbo"]));
    assert.throws(() => parseArgs(["--max-error-rate", "2"]));
    assert.throws(() => parseArgs(["--baseline"]));
  });
});

describe("load-bench core/metrics", () => {
  it("computes percentiles and latency summary accurately", () => {
    assert.equal(percentile([], 95), 0);
    assert.deepEqual(summarizeLatencies([]), {
      count: 0,
      min: 0,
      avg: 0,
      p50: 0,
      p95: 0,
      p99: 0,
      max: 0,
    });
    const samples = [10, 50, 20, 40, 30, 100, 60, 70, 80, 90];
    const summary = summarizeLatencies(samples);
    assert.equal(summary.count, 10);
    assert.equal(summary.min, 10);
    assert.equal(summary.max, 100);
    assert.equal(summary.avg, 55);
    assert.equal(summary.p50, 50);
    assert.equal(summary.p95, 100);
  });
});

describe("load-bench core/baseline", () => {
  it("detects improvements, regressions, strict dedup regressions, and ignores tiny noise", () => {
    const base = makeSampleReport();
    const curr = makeSampleReport({
      mode: "full",
      checks: [
        { name: "1. In-Flight Dedup", status: "PASS", ms: 120, detail: "" },
        { name: "2. Mixed Sustained Load", status: "FAIL", ms: 4000, detail: "boom" },
      ],
      metrics: {
        ...base.metrics,
        dedup: {
          ...base.metrics.dedup,
          wave1UpstreamCalls: 2, // strict regression (+1)
          wave2Latencies: { ...base.metrics.dedup.wave2Latencies, p95: 10 }, // +4ms, below minAbsDelta=10 -> unchanged
        },
        load: {
          ...base.metrics.load,
          rps: 140, // +40% -> improved
          read: { ...base.metrics.load.read, p95: 45 }, // +80% and +20ms -> regressed
        },
      },
    });

    const diff = compareWithBaseline(curr, base, { baselineFile: "/tmp/base.json", maxRegressionPct: 20 });
    assert.equal(diff.modeMismatch, true);
    assert.equal(diff.currentMode, "full");
    assert.equal(diff.hasRegression, true);
    assert.equal(diff.summary.checkRegressions, 1);

    const byKey = new Map(diff.metrics.map((m) => [m.key, m]));
    assert.equal(byKey.get("dedup.wave1UpstreamCalls").status, "regressed");
    assert.equal(byKey.get("dedup.wave2.p95").status, "unchanged");
    assert.equal(byKey.get("load.rps").status, "improved");
    assert.equal(byKey.get("load.read.p95").status, "regressed");

    const text = formatBaselineSummary(diff);
    assert.match(text, /mode mismatch/i);
    assert.match(text, /IMPROVED/);
    assert.match(text, /REGRESSED/);
  });

  it("loads and validates baseline JSON files", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bench-base-test-"));
    try {
      const okPath = path.join(tmp, "ok.json");
      fs.writeFileSync(okPath, JSON.stringify(makeSampleReport()), "utf8");
      const loaded = loadBaselineFile(okPath);
      assert.equal(loaded.report.mode, "quick");

      const badPath = path.join(tmp, "bad.json");
      fs.writeFileSync(badPath, JSON.stringify({ hello: "world" }), "utf8");
      assert.throws(() => loadBaselineFile(badPath), /missing "metrics"/);
      assert.throws(() => loadBaselineFile(path.join(tmp, "missing.json")), /not found/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("load-bench core/html-report", () => {
  it("renders a standalone offline HTML report with SVG charts, baseline diff, and escaped content", () => {
    const base = makeSampleReport();
    const curr = makeSampleReport({
      checks: [
        {
          name: 'Check <img src=x onerror="alert(1)">',
          status: "PASS",
          ms: 50,
          detail: "</script><script>alert(2)</script>",
        },
      ],
    });
    curr.baselineDiff = compareWithBaseline(curr, base, { baselineFile: "baseline.json" });

    const html = renderHtmlReport(curr);
    assert.match(html, /^<!doctype html>/i);
    assert.doesNotMatch(html, /https?:\/\//i); // completely offline, no external CDNs
    assert.match(html, /id="baseline-table"/);
    assert.match(html, /aria-label="延迟分布 P50\/P95\/P99"/);
    assert.match(html, /aria-label="RSS 内存趋势"/);
    assert.doesNotMatch(html, /<img src=x/);
    assert.doesNotMatch(html, /<script>alert\(2\)<\/script>/);
    assert.match(html, /&lt;img src=x/);
  });
});

describe("load-bench core/mock-openai", () => {
  it("serves models, JSON completions, SSE stream, and injected 500 faults", async () => {
    const mock = await startMockOpenAiServer(0);
    try {
      const modelsRes = await fetch(`${mock.url}/models`);
      assert.equal(modelsRes.status, 200);
      const modelsJson = await modelsRes.json();
      assert.equal(modelsJson.data[0].id, "mock-fast");

      const jsonRes = await fetch(`${mock.url}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: "mock-fast", stream: false, messages: [{ role: "user", content: "hi" }] }),
      });
      assert.equal(jsonRes.status, 200);
      const completion = await jsonRes.json();
      assert.equal(JSON.parse(completion.choices[0].message.content).length, 3);

      const sseRes = await fetch(`${mock.url}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: "mock-fast", stream: true, messages: [{ role: "user", content: "hi" }] }),
      });
      assert.equal(sseRes.status, 200);
      const sseText = await sseRes.text();
      assert.match(sseText, /data: \[DONE\]/);

      mock.stats.faultRate = 1;
      mock.stats.faultStatus = 500;
      const faultRes = await fetch(`${mock.url}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: "mock-fast", stream: false, messages: [] }),
      });
      assert.equal(faultRes.status, 500);
      assert.equal(mock.stats.failedRequests, 1);
      assert.equal(mock.stats.streamRequests, 1);
      assert.equal(mock.stats.jsonRequests, 2);
    } finally {
      await mock.close();
    }
  });
});
