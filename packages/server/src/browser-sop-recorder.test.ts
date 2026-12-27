import { describe, it } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {
  buildBrowserRecorderStartScript,
  buildBrowserRecorderStopScript,
  compileRecordedActionsToWorkflow,
} from "./browser-sop-recorder.js";
import { validateWorkflowGraph } from "./workflow-studio-store.js";

describe("NS-1 Record-to-SOP: Browser Demonstration Compiler", () => {
  it("recorder start and stop scripts compile cleanly as valid JS", () => {
    assert.doesNotThrow(() => new vm.Script(buildBrowserRecorderStartScript()));
    assert.doesNotThrow(() => new vm.Script(buildBrowserRecorderStopScript()));
    assert.ok(buildBrowserRecorderStartScript().includes("<password-redacted>"));
  });

  it("compiles recorded actions into a valid DAG and auto-injects semi-auto co-driving gates on login/payment/publish", () => {
    const compiled = compileRecordedActionsToWorkflow("每日发布周报", [
      { kind: "navigate", url: "https://cms.example.com/posts/new", label: "新建文章", timestamp: 1000 },
      { kind: "click", url: "https://accounts.google.com/v3/signin", selector: "button#next", label: "Next", timestamp: 2000 },
      { kind: "input", url: "https://cms.example.com/posts/new", selector: "textarea[name='body']", label: "正文", value: "本周进展...", timestamp: 3000 },
      { kind: "click", url: "https://cms.example.com/posts/new", selector: "button[data-testid='publish']", label: "发布", timestamp: 4000 },
    ]);

    assert.equal(compiled.coDrivingGateCount, 2, "must insert gates for both Google login and Publish button");
    const gates = compiled.nodes.filter((n) => n.kind === "approval");
    assert.equal(gates.length, 2);
    assert.ok(gates.some((g) => g.subtitle === "login"));
    assert.ok(gates.some((g) => g.subtitle === "draft"));

    const validation = validateWorkflowGraph(compiled.nodes, compiled.edges);
    assert.equal(validation.ok, true, `DAG should be valid: ${JSON.stringify(validation.issues)}`);
  });
});
