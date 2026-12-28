import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canRedo,
  canUndo,
  createUndoStack,
  pushUndoSnapshot,
  redoStackStep,
  undoStackStep,
} from "./undo-stack.js";

describe("UndoStack (QW-2)", () => {
  it("pushes, undoes, redoes, clears future on new push, and respects maxDepth", () => {
    let s = createUndoStack("v0", 2);
    assert.equal(canUndo(s), false);
    assert.equal(canRedo(s), false);

    s = pushUndoSnapshot(s, "v1");
    s = pushUndoSnapshot(s, "v2");
    s = pushUndoSnapshot(s, "v3");
    assert.equal(s.present, "v3");
    assert.equal(s.past.length, 2); // capped at maxDepth

    s = undoStackStep(s);
    assert.equal(s.present, "v2");
    assert.equal(canRedo(s), true);

    s = redoStackStep(s);
    assert.equal(s.present, "v3");

    s = undoStackStep(s);
    s = pushUndoSnapshot(s, "v2-branch");
    assert.equal(canRedo(s), false);
    assert.equal(s.present, "v2-branch");
  });
});
