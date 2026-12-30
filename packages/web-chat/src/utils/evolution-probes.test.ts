import assert from "node:assert/strict";
import test from "node:test";
import { contrastRatio, evolutionProbes, parseRgbColor } from "./evolution-probes";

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
