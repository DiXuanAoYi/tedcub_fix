/**
 * Tedcub server benchmark preset.
 * Boots an isolated packages/server/dist/server.mjs against a local Mock OpenAI upstream
 * and validates:
 *   1. In-flight dedup, LRU cache hit & aux_next_steps trace accounting
 *   2. Mixed sustained concurrent load (RPS, error rate, p50/p95/p99)
 *   3. Spike & fault injection resilience + clean recovery
 *   4. Optional soak RSS drift stability
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getFreePort, getProcessRssMb, summarizeLatencies, waitForHealth } from "../core/metrics.mjs";
import { startMockOpenAiServer } from "../core/mock-openai.mjs";
import { createBenchContext } from "../core/runner.mjs";

async function postNextSteps(baseUrl, body, timeoutMs) {
  const t0 = performance.now();
  const res = await fetch(`${baseUrl}/api/prompt/next-steps`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, text, ms: performance.now() - t0 };
}

export async function runTedcubPreset(opts, { repoRoot }) {
  const serverBundle = path.join(repoRoot, "packages", "server", "dist", "server.mjs");
  assert.ok(fs.existsSync(serverBundle), `Missing ${serverBundle}; run npm run build:server first`);

  const ctx = createBenchContext({ presetName: "tedcub", opts });
  const { report, recordCheck, recordSkip, recordRss, finalize } = ctx;

  const mock = await startMockOpenAiServer(opts.mockDelayMs);
  const port = await getFreePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-load-data-"));
  const baseUrl = `http://127.0.0.1:${port}`;
  let serverProc = null;
  let stderrTail = "";

  console.log(
    `[load-bench] preset=tedcub mode=${opts.mode} concurrency=${opts.concurrency} duration=${opts.durationSec}s soak=${opts.soakSec}s mockDelay=${opts.mockDelayMs}ms`,
  );

  try {
    serverProc = spawn(process.execPath, [serverBundle], {
      cwd: repoRoot,
      env: {
        ...process.env,
        HOST: "127.0.0.1",
        PORT: String(port),
        CHAT_SOP_DATA_DIR: dataDir,
        TEDCUB_DATA_DIR: dataDir,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    serverProc.stderr.on("data", (d) => {
      stderrTail = (stderrTail + d.toString("utf8")).slice(-2000);
    });

    const health = await waitForHealth(baseUrl, 20_000);
    const serverPid = serverProc.pid;
    report.app = health?.app || null;

    // Register & activate isolated Mock OpenAI-compatible provider
    const createRes = await fetch(`${baseUrl}/api/config/llm/standalone`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "standalone_mock_bench",
        name: "Mock Bench OpenAI",
        enabled: true,
        apiProtocol: "openai-completions",
        baseUrl: mock.url,
        apiKey: "sk-mock-bench-local",
        defaultModel: "mock-fast",
        models: ["mock-fast"],
      }),
      signal: AbortSignal.timeout(opts.timeoutMs),
    });
    assert.equal(createRes.status, 201, `Failed to register mock provider: ${await createRes.text()}`);

    const activateRes = await fetch(`${baseUrl}/api/config/llm/standalone/standalone_mock_bench/activate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "mock-fast" }),
      signal: AbortSignal.timeout(opts.timeoutMs),
    });
    assert.equal(activateRes.status, 200, `Failed to activate mock provider: ${await activateRes.text()}`);

    report.rssMb.baseline = getProcessRssMb(serverPid);
    recordRss("baseline", report.rssMb.baseline);
    console.log(
      `[load-bench] server ready pid=${serverPid} rss=${report.rssMb.baseline ?? "n/a"}MB mock=${mock.url}`,
    );

    const sampleSummary =
      "已完成全部改动并通过定向单测，typecheck 与 build 均退出码 0，同时已完成缓存与并发去重校验，准备进入下一阶段验收。";

    // 1. In-flight dedup + LRU cache hit + aux_next_steps trace
    await recordCheck("1. In-Flight Dedup, LRU Cache & Aux Trace", async () => {
      const beforeWave1 = mock.stats.totalRequests;
      const body = {
        roomId: "bench-room-dedup",
        msgId: "bench-msg-dedup-1",
        summary: sampleSummary,
        userPrompt: "请总结本轮修改并给出下一步建议",
        files: ["scripts/load-bench.mjs", "packages/server/src/routes/prompt-next-steps-routes.ts"],
        isEn: false,
      };
      const wave1 = await Promise.all(
        Array.from({ length: opts.concurrency }, () => postNextSteps(baseUrl, body, opts.timeoutMs)),
      );
      const afterWave1 = mock.stats.totalRequests;
      const wave1Delta = afterWave1 - beforeWave1;

      for (const r of wave1) {
        assert.equal(r.status, 200, `wave1 non-200: ${r.status} ${r.text}`);
        assert.equal(r.json?.ok, true, `wave1 ok!=true: ${r.text}`);
        assert.equal(r.json?.items?.length, 3, `expected 3 suggestions, got ${r.json?.items?.length}`);
      }
      assert.equal(
        wave1Delta,
        1,
        `expected exactly 1 upstream LLM request for ${opts.concurrency} concurrent identical calls, got ${wave1Delta}`,
      );

      const wave2 = await Promise.all(
        Array.from({ length: opts.concurrency }, () => postNextSteps(baseUrl, body, opts.timeoutMs)),
      );
      const afterWave2 = mock.stats.totalRequests;
      const wave2Delta = afterWave2 - afterWave1;
      for (const r of wave2) {
        assert.equal(r.status, 200, `wave2 non-200: ${r.status} ${r.text}`);
        assert.equal(r.json?.cached, true, "wave2 expected cached=true");
      }
      assert.equal(wave2Delta, 0, `expected 0 upstream calls on cached wave2, got ${wave2Delta}`);

      const tracesRes = await fetch(`${baseUrl}/api/diagnostics/traces?limit=20`, {
        signal: AbortSignal.timeout(opts.timeoutMs),
      });
      assert.equal(tracesRes.status, 200);
      const tracesJson = await tracesRes.json();
      const auxTraces = (tracesJson?.traces || []).filter((t) => t.kind === "aux_next_steps");
      assert.ok(auxTraces.length >= 1, "expected at least 1 aux_next_steps trace recorded");

      report.metrics.dedup = {
        concurrency: opts.concurrency,
        wave1UpstreamCalls: wave1Delta,
        wave2UpstreamCalls: wave2Delta,
        wave1Latencies: summarizeLatencies(wave1.map((r) => r.ms)),
        wave2Latencies: summarizeLatencies(wave2.map((r) => r.ms)),
        auxTraceCount: auxTraces.length,
      };
      recordRss("afterDedup", getProcessRssMb(serverPid));
      return `wave1=${opts.concurrency}->${wave1Delta} upstream (p95=${report.metrics.dedup.wave1Latencies.p95}ms), wave2=${opts.concurrency}->${wave2Delta} upstream (p95=${report.metrics.dedup.wave2Latencies.p95}ms), auxTraces=${auxTraces.length}`;
    });

    // 2. Mixed sustained concurrent load
    await recordCheck(`2. Mixed Sustained Load (${opts.durationSec}s x ${opts.concurrency})`, async () => {
      const readLatencies = [];
      const nextStepLatencies = [];
      let total = 0;
      let errors = 0;
      const beforeMock = mock.stats.totalRequests;
      const deadline = Date.now() + opts.durationSec * 1000;
      const started = Date.now();
      let seq = 0;

      const worker = async () => {
        while (Date.now() < deadline) {
          const n = seq++;
          const slot = n % 20;
          total++;
          try {
            if (slot < 2) {
              const poolId = (Math.floor(n / 20) * 2 + slot) % 10;
              const r = await postNextSteps(
                baseUrl,
                {
                  roomId: "bench-room-load",
                  msgId: `bench-msg-load-${poolId}`,
                  summary: `${sampleSummary} [pool=${poolId}]`,
                  isEn: false,
                },
                opts.timeoutMs,
              );
              nextStepLatencies.push(r.ms);
              if (r.status !== 200 || !r.json?.ok) errors++;
            } else {
              const urlPath =
                slot < 9
                  ? "/api/health"
                  : slot < 14
                    ? "/api/rooms"
                    : slot < 17
                      ? "/api/usage/dashboard?days=30"
                      : "/api/diagnostics/traces?limit=20";
              const t0 = performance.now();
              const res = await fetch(`${baseUrl}${urlPath}`, {
                signal: AbortSignal.timeout(opts.timeoutMs),
              });
              await res.text();
              readLatencies.push(performance.now() - t0);
              if (!res.ok) errors++;
            }
          } catch {
            errors++;
          }
        }
      };

      await Promise.all(Array.from({ length: opts.concurrency }, worker));
      const elapsedSec = Math.max(0.001, (Date.now() - started) / 1000);
      const errorRate = total > 0 ? errors / total : 1;
      const readSummary = summarizeLatencies(readLatencies);
      const nsSummary = summarizeLatencies(nextStepLatencies);
      const rps = Number((total / elapsedSec).toFixed(1));
      const upstreamCalls = mock.stats.totalRequests - beforeMock;

      report.metrics.load = {
        totalRequests: total,
        errors,
        errorRate: Number(errorRate.toFixed(4)),
        elapsedSec: Number(elapsedSec.toFixed(2)),
        rps,
        upstreamCalls,
        read: readSummary,
        nextSteps: nsSummary,
      };
      report.rssMb.afterLoad = getProcessRssMb(serverPid);
      recordRss("afterLoad", report.rssMb.afterLoad);

      assert.ok(
        errorRate <= opts.maxErrorRate,
        `errorRate ${(errorRate * 100).toFixed(2)}% > ${(opts.maxErrorRate * 100).toFixed(2)}% (${errors}/${total})`,
      );
      assert.ok(
        readSummary.p95 <= opts.maxReadP95Ms,
        `read p95 ${readSummary.p95}ms > ${opts.maxReadP95Ms}ms`,
      );
      if (nsSummary.count > 0) {
        assert.ok(
          nsSummary.p95 <= opts.maxNextStepsP95Ms,
          `next-steps p95 ${nsSummary.p95}ms > ${opts.maxNextStepsP95Ms}ms`,
        );
      }
      return `total=${total} rps=${rps} err=${errors} read.p95=${readSummary.p95}ms ns.p95=${nsSummary.p95}ms upstream=${upstreamCalls}`;
    });

    // 3. Spike & fault injection resilience + clean recovery
    await recordCheck(`3. Spike & Fault Resilience (${opts.spikeCount} burst, 100% fault -> recover)`, async () => {
      mock.stats.faultRate = 1.0;
      mock.stats.faultStatus = 500;
      const faultBurst = await Promise.all(
        Array.from({ length: opts.spikeCount }, (_, idx) =>
          postNextSteps(
            baseUrl,
            {
              roomId: "bench-room-spike",
              msgId: `bench-msg-fault-${Date.now()}-${idx}`,
              summary: `${sampleSummary} [fault=${idx}]`,
              isEn: false,
            },
            opts.timeoutMs,
          ),
        ),
      );
      const nonStructured = faultBurst.filter(
        (r) => r.status < 400 || r.status >= 600 || !r.json || r.json.ok !== false,
      );
      assert.equal(
        nonStructured.length,
        0,
        `expected all faulted calls to return structured 4xx/5xx {ok:false}, got ${nonStructured.length} unexpected`,
      );

      mock.stats.faultRate = 0;
      const healthAfter = await fetch(`${baseUrl}/api/health`, {
        signal: AbortSignal.timeout(opts.timeoutMs),
      });
      assert.equal(healthAfter.status, 200, "server unhealthy after fault burst");

      const recover = await postNextSteps(
        baseUrl,
        {
          roomId: "bench-room-spike",
          msgId: `bench-msg-recover-${Date.now()}`,
          summary: `${sampleSummary} [recover=true]`,
          isEn: false,
        },
        opts.timeoutMs,
      );
      assert.equal(recover.status, 200, `recovery failed: ${recover.status} ${recover.text}`);
      assert.equal(recover.json?.ok, true, "recovery ok!=true");

      report.metrics.spike = {
        burstCount: opts.spikeCount,
        statuses: faultBurst.reduce((acc, r) => {
          acc[r.status] = (acc[r.status] || 0) + 1;
          return acc;
        }, {}),
        faultLatencies: summarizeLatencies(faultBurst.map((r) => r.ms)),
        recoveryMs: Number(recover.ms.toFixed(1)),
      };
      recordRss("afterSpike", getProcessRssMb(serverPid));
      return `burst=${opts.spikeCount} statuses=${JSON.stringify(report.metrics.spike.statuses)} recover=${report.metrics.spike.recoveryMs}ms`;
    });

    // 4. Optional soak RSS drift test
    if (opts.soakSec > 0) {
      await recordCheck(`4. Soak RSS Stability (${opts.soakSec}s)`, async () => {
        const startRss = getProcessRssMb(serverPid);
        recordRss("soakStart", startRss);
        const deadline = Date.now() + opts.soakSec * 1000;
        const samples = [];
        let errors = 0;
        let total = 0;
        let sampleIdx = 0;
        let nextSampleAt = Date.now() + Math.max(2000, Math.floor((opts.soakSec * 1000) / 4));
        const soakWorkers = Math.max(4, Math.floor(opts.concurrency / 2));

        const worker = async () => {
          let i = 0;
          while (Date.now() < deadline) {
            total++;
            const pathChoice =
              i++ % 3 === 0 ? "/api/usage/dashboard?days=30" : i % 2 === 0 ? "/api/rooms" : "/api/health";
            try {
              const res = await fetch(`${baseUrl}${pathChoice}`, {
                signal: AbortSignal.timeout(opts.timeoutMs),
              });
              await res.text();
              if (!res.ok) errors++;
            } catch {
              errors++;
            }
            if (Date.now() >= nextSampleAt) {
              nextSampleAt = Date.now() + Math.max(2000, Math.floor((opts.soakSec * 1000) / 4));
              const rss = getProcessRssMb(serverPid);
              if (rss !== null) {
                samples.push(rss);
                sampleIdx++;
                recordRss(`soak-${sampleIdx}`, rss);
              }
            }
          }
        };

        await Promise.all(Array.from({ length: soakWorkers }, worker));
        const endRss = getProcessRssMb(serverPid);
        recordRss("soakEnd", endRss);
        const growthMb =
          startRss !== null && endRss !== null ? Number((endRss - startRss).toFixed(1)) : null;

        report.rssMb.soakStart = startRss;
        report.rssMb.soakSamples = samples;
        report.rssMb.soakEnd = endRss;
        report.rssMb.soakGrowthMb = growthMb;
        report.metrics.soak = { total, errors, durationSec: opts.soakSec, growthMb };

        assert.equal(errors, 0, `soak encountered ${errors} errors out of ${total}`);
        if (growthMb !== null) {
          assert.ok(
            growthMb <= opts.maxRssGrowthMb,
            `RSS grew by ${growthMb}MB > ${opts.maxRssGrowthMb}MB (${startRss}MB -> ${endRss}MB)`,
          );
        }
        return `reqs=${total} err=${errors} rss=${startRss ?? "n/a"}->${endRss ?? "n/a"}MB (delta=${growthMb ?? "n/a"}MB)`;
      });
    } else {
      recordSkip("4. Soak RSS Stability", "use --mode full or --soak-sec N to enable");
    }

    // 5. Functional bug & logic flaw probes (zero-cost adversarial checks)
    await recordCheck("5. Functional Bug & Logic Flaw Probes", async () => {
      const probeResults = {
        malformedRejected: 0,
        malformedTotal: 0,
        protoPollutedClean: false,
        roomCacheIsolated: false,
        langCacheIsolated: false,
        faultNotCached: false,
      };

      // 5a. Malformed / boundary / prototype-pollution payloads must return controlled 400 (never 500)
      const rawJsonCases = [
        { label: "invalid-json", raw: "{not-json" },
        { label: "array-body", raw: "[]" },
        { label: "null-body", raw: "null" },
        { label: "empty-summary", raw: JSON.stringify({ summary: "   " }) },
        { label: "oversized-summary", raw: JSON.stringify({ summary: "x".repeat(6001) }) },
        {
          label: "proto-pollution-shape",
          raw: '{"summary":"","__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}}}',
        },
      ];
      probeResults.malformedTotal = rawJsonCases.length;
      for (const tc of rawJsonCases) {
        const res = await fetch(`${baseUrl}/api/prompt/next-steps`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: tc.raw,
          signal: AbortSignal.timeout(opts.timeoutMs),
        });
        const json = await res.json().catch(() => null);
        assert.equal(res.status, 400, `[${tc.label}] expected HTTP 400, got ${res.status}`);
        assert.equal(json?.ok, false, `[${tc.label}] expected ok=false, got ${JSON.stringify(json)}`);
        probeResults.malformedRejected++;
      }
      const healthCheckProto = await fetch(`${baseUrl}/api/health`, {
        signal: AbortSignal.timeout(opts.timeoutMs),
      });
      assert.equal(healthCheckProto.status, 200, "server unhealthy after malformed/proto probes");
      probeResults.protoPollutedClean = true;

      // 5b. Cache isolation across distinct roomId and distinct isEn sharing the same msgId + summary
      const isoMsgId = `bench-msg-iso-${Date.now()}`;
      const isoSummary = `${sampleSummary} [isolation=${isoMsgId}]`;
      const beforeRoom = mock.stats.totalRequests;
      const roomA = await postNextSteps(
        baseUrl,
        { roomId: "bench-iso-room-a", msgId: isoMsgId, summary: isoSummary, isEn: false },
        opts.timeoutMs,
      );
      assert.equal(roomA.status, 200, `roomA failed: ${roomA.status} ${roomA.text}`);
      assert.equal(roomA.json?.cached, false, "roomA initial call should miss cache");

      const roomB = await postNextSteps(
        baseUrl,
        { roomId: "bench-iso-room-b", msgId: isoMsgId, summary: isoSummary, isEn: false },
        opts.timeoutMs,
      );
      assert.equal(roomB.status, 200, `roomB failed: ${roomB.status} ${roomB.text}`);
      assert.equal(roomB.json?.cached, false, "roomB must NOT reuse roomA cache for same msgId");
      assert.equal(
        mock.stats.totalRequests - beforeRoom,
        2,
        "expected 2 distinct upstream calls for roomA vs roomB",
      );
      probeResults.roomCacheIsolated = true;

      const beforeLang = mock.stats.totalRequests;
      const roomAEn = await postNextSteps(
        baseUrl,
        { roomId: "bench-iso-room-a", msgId: isoMsgId, summary: isoSummary, isEn: true },
        opts.timeoutMs,
      );
      assert.equal(roomAEn.status, 200, `roomAEn failed: ${roomAEn.status} ${roomAEn.text}`);
      assert.equal(roomAEn.json?.cached, false, "isEn=true must NOT reuse isEn=false cache");
      assert.equal(
        mock.stats.totalRequests - beforeLang,
        1,
        "expected 1 fresh upstream call for isEn=true variant",
      );
      probeResults.langCacheIsolated = true;

      // 5c. Transient upstream fault must NOT poison LRU cache
      const retryMsgId = `bench-msg-nopois-${Date.now()}`;
      const retryBody = {
        roomId: "bench-iso-fault",
        msgId: retryMsgId,
        summary: `${sampleSummary} [no-poison=${retryMsgId}]`,
        isEn: false,
      };
      mock.stats.faultRate = 1.0;
      mock.stats.faultStatus = 500;
      const failedCall = await postNextSteps(baseUrl, retryBody, opts.timeoutMs);
      assert.ok(
        failedCall.status >= 400 && failedCall.status < 600 && failedCall.json?.ok === false,
        `expected structured fault response, got ${failedCall.status} ${failedCall.text}`,
      );

      mock.stats.faultRate = 0;
      const retryCall = await postNextSteps(baseUrl, retryBody, opts.timeoutMs);
      assert.equal(retryCall.status, 200, `retry after transient fault failed: ${retryCall.status} ${retryCall.text}`);
      assert.equal(retryCall.json?.ok, true, "retry after transient fault ok!=true");
      assert.equal(retryCall.json?.cached, false, "retry after transient fault must execute fresh call");
      probeResults.faultNotCached = true;

      report.metrics.logicProbes = probeResults;
      return `malformed=${probeResults.malformedRejected}/${probeResults.malformedTotal} roomIso=ok langIso=ok noFaultPoison=ok`;
    });

    report.mockStats = { ...mock.stats };
    report.rssMb.final = getProcessRssMb(serverPid);
    recordRss("final", report.rssMb.final);
  } finally {
    if (serverProc) {
      try {
        serverProc.kill("SIGKILL");
      } catch {
        // ignore
      }
    }
    await mock.close().catch(() => {});
    await new Promise((r) => setTimeout(r, 150));
    try {
      fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // ignore
    }
  }

  return finalize({ stderrTail });
}
