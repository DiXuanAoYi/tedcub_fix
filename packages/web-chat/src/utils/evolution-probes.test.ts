import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyLongTask,
  computeLocalHealthScore,
  contrastRatio,
  evolutionProbes,
  parseRgbColor,
  redactSensitiveText,
  sanitizeLoadedProposals,
  type EvolutionProposal,
} from "./evolution-probes";

test("parseRgbColor and WCAG contrastRatio compute accurately", () => {
  const black = parseRgbColor("rgb(0, 0, 0)");
  const white = parseRgbColor("rgb(255, 255, 255)");
  assert.ok(black && white);
  const ratio = contrastRatio(black, white);
  assert.ok(ratio > 20.9 && ratio <= 21.01, `Expected ~21:1, got ${ratio}`);

  const low = contrastRatio({ r: 240, g: 240, b: 240 }, { r: 255, g: 255, b: 255 });
  assert.ok(low < 1.3);
});

test("evolutionProbes deduplicates by fingerprint and tracks status transitions", () => {
  evolutionProbes.clearAll();
  const p1 = evolutionProbes.record({
    fingerprint: "test:dup:1",
    category: "theme",
    severity: "P1",
    title: "Test issue",
    titleEn: "Test issue",
    evidence: "first",
    recommendation: "fix it",
    recommendationEn: "fix it",
    promptForAi: "fix prompt",
  });
  const p2 = evolutionProbes.record({
    fingerprint: "test:dup:1",
    category: "theme",
    severity: "P0",
    title: "Test issue",
    titleEn: "Test issue",
    evidence: "second",
    recommendation: "fix it",
    recommendationEn: "fix it",
    promptForAi: "fix prompt",
  });

  assert.equal(p1.id, p2.id);
  assert.equal(p2.occurrences, 2);
  assert.equal(p2.severity, "P0");

  evolutionProbes.setStatus(p1.id, "ignored");
  assert.equal(evolutionProbes.list().find((x) => x.id === p1.id)?.status, "ignored");
  evolutionProbes.clearAll();
});

test("classifyLongTask filters cross-origin iframes, separates cold-boot, and merges interactive buckets", () => {
  // 1) Third-party cross-origin iframe must be ignored
  assert.equal(
    classifyLongTask({ name: "cross-origin-descendant", duration: 3199, timeOriginElapsedMs: 25000 }),
    null,
  );
  // 2) Sub-threshold interactive task ignored
  assert.equal(
    classifyLongTask({ name: "self", duration: 190, timeOriginElapsedMs: 15000 }),
    null,
  );
  // 3) Cold boot < 8s aggregates into single perf:cold-boot fingerprint
  const boot = classifyLongTask({ name: "self", duration: 520, timeOriginElapsedMs: 2400 });
  assert.ok(boot);
  assert.equal(boot.fingerprint, "perf:cold-boot");
  assert.equal(boot.severity, "P2");

  // 4) Interactive 220-499ms -> moderate, >=500ms -> severe, with trigger context
  const mod = classifyLongTask({
    name: "self",
    duration: 310,
    timeOriginElapsedMs: 12000,
    lastAction: "点击「设置」",
  });
  assert.ok(mod);
  assert.equal(mod.fingerprint, "perf:longtask:moderate");
  assert.match(mod.evidence, /trigger=点击「设置」/);

  const sev = classifyLongTask({
    name: "self",
    duration: 640,
    timeOriginElapsedMs: 18000,
  });
  assert.ok(sev);
  assert.equal(sev.fingerprint, "perf:longtask:severe");
  assert.equal(sev.severity, "P1");
});

test("sanitizeLoadedProposals prunes legacy cross-origin and 100ms-bucketed noise", () => {
  const mk = (fingerprint: string, evidence: string): EvolutionProposal => ({
    id: "evo_1",
    fingerprint,
    category: "perf",
    severity: "P1",
    title: "t",
    titleEn: "t",
    evidence,
    recommendation: "r",
    recommendationEn: "r",
    promptForAi: "p",
    occurrences: 1,
    status: "open",
    createdAt: "2026-12-30T00:00:00Z",
    updatedAt: "2026-12-30T00:00:00Z",
  });
  const cleaned = sanitizeLoadedProposals([
    mk("perf:longtask:3200", "duration=3199ms, name=cross-origin-descendant, route=/"),
    mk("perf:longtask:500", "duration=539ms, name=self, route=/"),
    mk("rejection:No built-in browser tab is available", "No built-in browser tab is available"),
    mk("perf:longtask:severe", "duration=620ms, name=self, route=/"),
  ]);
  assert.deepEqual(
    cleaned.map((x) => x.fingerprint),
    ["rejection:No built-in browser tab is available", "perf:longtask:severe"],
  );
});


test("evolutionProbes redacts PII, detects regressions, supports plugins and local undo-clear", async () => {
  evolutionProbes.clearAll();
  const masked = redactSensitiveText("Bearer tok_1234567890 user@test.com C:\\Users\\bob\\file.ts");
  assert.doesNotMatch(masked, /tok_1234567890/);
  assert.doesNotMatch(masked, /user@test\.com/);
  assert.doesNotMatch(masked, /\\Users\\bob\\/);

  // Plugin registry (SE-3)
  const unregister = evolutionProbes.registerProbe({
    id: "custom-test-probe",
    name: "测试探针",
    nameEn: "Custom Test Probe",
    description: "desc",
    descriptionEn: "desc",
    category: "agent",
  });
  assert.ok(evolutionProbes.listProbes().some((p) => p.id === "custom-test-probe"));
  unregister();

  // Regression detection (NS-1) & health score
  const p = evolutionProbes.record({
    fingerprint: "reg:test:1",
    category: "error",
    severity: "P0",
    title: "Crash",
    titleEn: "Crash",
    evidence: "boom",
    recommendation: "fix",
    recommendationEn: "fix",
    promptForAi: "fix",
  });
  assert.equal(computeLocalHealthScore(evolutionProbes.list()), 82);
  evolutionProbes.setStatus(p.id, "verified");
  assert.equal(computeLocalHealthScore(evolutionProbes.list()), 100);

  const reg = evolutionProbes.record({
    fingerprint: "reg:test:1",
    category: "error",
    severity: "P0",
    title: "Crash",
    titleEn: "Crash",
    evidence: "boom again",
    recommendation: "fix",
    recommendationEn: "fix",
    promptForAi: "fix",
  });
  assert.equal(reg.status, "regressed");
  assert.equal(reg.regressionCount, 1);

  // Undo clear (QW-1)
  evolutionProbes.clearAll();
  assert.equal(evolutionProbes.list().length, 0);
  const restored = await evolutionProbes.undoClear();
  assert.equal(restored, 1);
  assert.equal(evolutionProbes.list().length, 1);
  evolutionProbes.clearAll();
});
