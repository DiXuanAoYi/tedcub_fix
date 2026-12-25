import assert from "node:assert/strict";
import test from "node:test";
import { computeJumpScrubIndex, computeJumpStepPos } from "./JumpRail";

test("computeJumpScrubIndex maps non-overflowing track clicks linearly", () => {
  assert.equal(
    computeJumpScrubIndex({
      clientY: 100,
      rectTop: 100,
      rectHeight: 200,
      scrollTop: 0,
      scrollHeight: 200,
      clientHeight: 200,
      turnCount: 11,
    }),
    0,
  );
  assert.equal(
    computeJumpScrubIndex({
      clientY: 200,
      rectTop: 100,
      rectHeight: 200,
      scrollTop: 0,
      scrollHeight: 200,
      clientHeight: 200,
      turnCount: 11,
    }),
    5,
  );
  assert.equal(
    computeJumpScrubIndex({
      clientY: 300,
      rectTop: 100,
      rectHeight: 200,
      scrollTop: 0,
      scrollHeight: 200,
      clientHeight: 200,
      turnCount: 11,
    }),
    10,
  );
});

test("computeJumpScrubIndex accounts for scrollTop and scrollHeight when track overflows", () => {
  // 50 turns (indices 0..49) rendered in 700px scrollHeight inside 280px clientHeight
  assert.equal(
    computeJumpScrubIndex({
      clientY: 100,
      rectTop: 100,
      rectHeight: 280,
      scrollTop: 0,
      scrollHeight: 700,
      clientHeight: 280,
      turnCount: 50,
    }),
    0,
  );
  // Scrolled halfway (scrollTop = 210) and clicking middle of viewport (localY = 140) -> contentY = 350 / 700 = 0.5
  assert.equal(
    computeJumpScrubIndex({
      clientY: 240,
      rectTop: 100,
      rectHeight: 280,
      scrollTop: 210,
      scrollHeight: 700,
      clientHeight: 280,
      turnCount: 50,
    }),
    25,
  );
  // Scrolled to bottom (scrollTop = 420) and clicking bottom (localY = 280) -> contentY = 700 / 700 = 1.0
  assert.equal(
    computeJumpScrubIndex({
      clientY: 380,
      rectTop: 100,
      rectHeight: 280,
      scrollTop: 420,
      scrollHeight: 700,
      clientHeight: 280,
      turnCount: 50,
    }),
    49,
  );
});

test("computeJumpStepPos loops across filtered turn indices", () => {
  assert.equal(computeJumpStepPos([0, 3, 7], 7, 1), 0);
  assert.equal(computeJumpStepPos([0, 3, 7], 0, -1), 2);
  assert.equal(computeJumpStepPos([2], 2, 1), null);
});
