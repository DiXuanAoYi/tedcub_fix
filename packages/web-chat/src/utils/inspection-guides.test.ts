import assert from "node:assert/strict";
import test from "node:test";
import {
  HEALTH_CHECK_ITEMS,
  NETWORK_CHECKLIST_ITEMS,
  NETWORK_COMPARE_ROWS,
  NETWORK_MYTHS,
  NETWORK_PATHS,
  NETWORK_SNIPPETS,
  PAYMENT_CARD_TIERS,
  PAYMENT_CORE_CONCEPTS,
  PAYMENT_PATHS,
} from "./inspection-guides.js";

test("payment paths have unique ids, valid tones, and complete flow steps", () => {
  const ids = new Set<string>();
  for (const p of PAYMENT_PATHS) {
    assert.ok(!ids.has(p.id), `duplicate payment path id: ${p.id}`);
    ids.add(p.id);
    assert.ok(["ok", "warn", "bad", "info"].includes(p.tone));
    assert.ok(p.steps.length >= 3 && p.steps.length <= 5, `${p.id} should have 3-5 steps`);
    assert.ok(p.title && p.titleEn && p.tabLabel && p.tabLabelEn && p.summary && p.summaryEn);
    for (const s of p.steps) {
      assert.ok(s.title && s.titleEn && s.detail && s.detailEn);
    }
  }
  assert.ok(PAYMENT_PATHS.some((p) => p.id === "google_play" && p.tone === "ok"));
  assert.ok(PAYMENT_PATHS.some((p) => p.id === "apple_gift_card" && p.tone === "ok"));
  assert.ok(PAYMENT_PATHS.some((p) => p.id === "appstore_direct" && p.tone === "bad"));
  assert.ok(PAYMENT_PATHS.some((p) => p.id === "web_direct" && p.tone === "bad"));
  assert.equal(PAYMENT_CORE_CONCEPTS.length, 5);
  assert.ok(PAYMENT_CARD_TIERS.length >= 5);
});

test("network paths cover AWS/GCP/Oracle/self-host/shared ISP with valid flow steps", () => {
  const ids = new Set<string>();
  for (const p of NETWORK_PATHS) {
    assert.ok(!ids.has(p.id), `duplicate network path id: ${p.id}`);
    ids.add(p.id);
    assert.ok(["ok", "warn", "bad", "info"].includes(p.tone));
    assert.ok(p.steps.length >= 3 && p.steps.length <= 5, `${p.id} should have 3-5 steps`);
    assert.ok(p.title && p.titleEn && p.tabLabel && p.tabLabelEn && p.summary && p.summaryEn);
  }
  for (const required of ["aws_static", "gcp_static", "oracle_oci", "self_host_opt", "shared_isp"]) {
    assert.ok(ids.has(required), `missing network path: ${required}`);
  }
  assert.equal(NETWORK_MYTHS.length, 4);
  assert.ok(NETWORK_COMPARE_ROWS.length >= 4);
  assert.ok(NETWORK_SNIPPETS.length >= 3);
});

test("health and network checklists each sum to 100", () => {
  const paySum = HEALTH_CHECK_ITEMS.reduce((acc, i) => acc + i.weight, 0);
  const netSum = NETWORK_CHECKLIST_ITEMS.reduce((acc, i) => acc + i.weight, 0);
  assert.equal(paySum, 100);
  assert.equal(netSum, 100);
});

test("inspection guides contain no referral or invite links", () => {
  const raw = JSON.stringify({
    PAYMENT_PATHS,
    PAYMENT_CARD_TIERS,
    PAYMENT_CORE_CONCEPTS,
    NETWORK_PATHS,
    NETWORK_COMPARE_ROWS,
    NETWORK_SNIPPETS,
  });
  assert.ok(!/aff=|ref_code=|invite\//i.test(raw), "guides must stay neutral without referral links");
});
