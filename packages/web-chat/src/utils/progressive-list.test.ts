import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeProgressiveWindow } from "./progressive-list";

describe("computeProgressiveWindow", () => {
  it("handles head pagination and clamps cleanly", () => {
    const w1 = computeProgressiveWindow(93, 20, 20, 20, "head");
    assert.equal(w1.startIndex, 0);
    assert.equal(w1.endIndex, 20);
    assert.equal(w1.visibleCount, 20);
    assert.equal(w1.hiddenCount, 73);
    assert.equal(w1.hasMore, true);
    assert.equal(w1.isExpanded, false);
    assert.equal(w1.nextStepCount, 20);

    const w2 = computeProgressiveWindow(93, 80, 20, 20, "head");
    assert.equal(w2.visibleCount, 80);
    assert.equal(w2.hiddenCount, 13);
    assert.equal(w2.hasMore, true);
    assert.equal(w2.isExpanded, true);
    assert.equal(w2.nextStepCount, 13);

    const w3 = computeProgressiveWindow(93, 120, 20, 20, "head");
    assert.equal(w3.visibleCount, 93);
    assert.equal(w3.hiddenCount, 0);
    assert.equal(w3.hasMore, false);
    assert.equal(w3.isExpanded, true);
  });

  it("handles tail pagination for latest-first timelines", () => {
    const w1 = computeProgressiveWindow(65, 20, 20, 20, "tail");
    assert.equal(w1.startIndex, 45);
    assert.equal(w1.endIndex, 65);
    assert.equal(w1.visibleCount, 20);
    assert.equal(w1.hiddenCount, 45);
    assert.equal(w1.hasMore, true);
    assert.equal(w1.nextStepCount, 20);

    const w2 = computeProgressiveWindow(65, 80, 20, 20, "tail");
    assert.equal(w2.startIndex, 0);
    assert.equal(w2.endIndex, 65);
    assert.equal(w2.hiddenCount, 0);
    assert.equal(w2.hasMore, false);
  });

  it("handles empty and small collections without overflow", () => {
    const empty = computeProgressiveWindow(0, 20, 20, 20, "head");
    assert.equal(empty.visibleCount, 0);
    assert.equal(empty.hiddenCount, 0);
    assert.equal(empty.hasMore, false);
    assert.equal(empty.isExpanded, false);

    const small = computeProgressiveWindow(8, 20, 20, 20, "tail");
    assert.equal(small.startIndex, 0);
    assert.equal(small.endIndex, 8);
    assert.equal(small.hasMore, false);
    assert.equal(small.isExpanded, false);
  });
});
