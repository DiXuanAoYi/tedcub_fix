import test from "node:test";
import assert from "node:assert/strict";
import { createTurnStreamStore } from "./turnStreamStore.js";

test("TurnStreamStore isolates 500 high-frequency text deltas from non-text slices", () => {
  const store = createTurnStreamStore();

  let textNotifies = 0;
  let hasTextNotifies = 0;
  let stepsNotifies = 0;
  let personaNotifies = 0;
  let startedAtNotifies = 0;
  let planNotifies = 0;
  let activityNotifies = 0;

  const unsubs = [
    store.subscribeText(() => {
      textNotifies += 1;
    }),
    store.subscribeHasText(() => {
      hasTextNotifies += 1;
    }),
    store.subscribeSteps(() => {
      stepsNotifies += 1;
    }),
    store.subscribePersona(() => {
      personaNotifies += 1;
    }),
    store.subscribeStartedAt(() => {
      startedAtNotifies += 1;
    }),
    store.subscribeTaskPlan(() => {
      planNotifies += 1;
    }),
    store.subscribeStreamActivity(() => {
      activityNotifies += 1;
    }),
  ];

  // Simulate 500 consecutive SSE deltas (e.g. 5 seconds at 100 tok/s)
  for (let i = 0; i < 500; i++) {
    store.setStreamingText((prev) => prev + `tok${i} `);
  }

  assert.equal(textNotifies, 500);
  // Only flips once on empty -> non-empty; 0 notifications on tokens 2..500
  assert.equal(hasTextNotifies, 1);
  assert.equal(stepsNotifies, 0);
  assert.equal(personaNotifies, 0);
  assert.equal(startedAtNotifies, 0);
  assert.equal(planNotifies, 0);
  assert.equal(activityNotifies, 500);
  assert.equal(store.getHasText(), true);
  assert.ok(store.getText().startsWith("tok0 tok1 "));

  // No-op updates must not notify any subscriber
  const prevText = store.getText();
  store.setStreamingText(prevText);
  store.setStreamingSteps([]);
  store.setStreamingPersona(null);
  store.setStreamingStartedAt(null);
  store.setLiveTaskPlan(null);

  assert.equal(textNotifies, 500);
  assert.equal(stepsNotifies, 0);
  assert.equal(personaNotifies, 0);
  assert.equal(startedAtNotifies, 0);
  assert.equal(planNotifies, 0);

  // Reset transitions hasText back to false exactly once
  store.reset();
  assert.equal(store.getHasText(), false);
  assert.equal(store.getText(), "");
  assert.equal(hasTextNotifies, 2);

  for (const u of unsubs) u();
});
