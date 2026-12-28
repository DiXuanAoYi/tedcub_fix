import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { LocalPluginManager } from "./local-plugin-manager.js";
import { LocalPluginRuntime } from "./local-plugin-runtime.js";
import { WorkflowDebugger } from "./workflow-debugger.js";
import { evaluateSelfHealCandidates } from "./browser-sop-healer.js";
import { evaluateCaseOutput, EvalWorkbenchStore } from "./eval-workbench.js";
import { createTedcubBundle, getBuiltinHubCatalog, verifyTedcubBundle } from "./tedcub-bundle.js";
import {
  decryptSyncPayload,
  encryptSyncPayload,
  pullEncryptedSyncFromDir,
  pushEncryptedSyncToDir,
} from "./e2ee-sync.js";

describe("100x Expansion Integrated Verification Suite", () => {
  it("QW-1: LocalPluginRuntime injects enabled skills and ignores disabled plugins", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-plugin-rt-"));
    try {
      const mgr = new LocalPluginManager(tmp);
      mgr.installFromManifest(
        {
          manifestVersion: 1,
          id: "demo-skill-plugin",
          name: "Demo Skill Plugin",
          version: "1.0.0",
          capabilities: {
            skills: [{ id: "s1", title: "Coding Hygiene", file: "skills/hygiene.md", description: "Strict checks" }],
          },
        },
        {
          files: { "skills/hygiene.md": "Always run unit tests before shipping." },
          enableIfSafe: true,
        },
      );
      const rt = new LocalPluginRuntime(mgr);
      const promptBlock = rt.buildActiveSkillsPromptBlock();
      assert.ok(promptBlock.includes("Coding Hygiene"));
      assert.ok(promptBlock.includes("Always run unit tests before shipping."));

      mgr.setEnabled("demo-skill-plugin", false);
      assert.equal(rt.buildActiveSkillsPromptBlock(), "");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("SE-2: WorkflowDebugger supports breakpoints, approvals, branch skip, failure & resume-from-node", () => {
    const dbg = new WorkflowDebugger();
    const session = dbg.startSession(
      {
        id: "wf-1",
        builtin: false,
        name: "Release Flow",
        nameEn: "Release Flow",
        description: "",
        descriptionEn: "",
        category: "engineering",
        icon: "rocket",
        tags: [],
        sopName: "release",
        sopGoal: "ship",
        linkedRoomIds: [],
        createdAt: "",
        updatedAt: "",
        nodes: [
          { id: "n1", kind: "trigger", title: "Start", x: 0, y: 0 },
          { id: "n2", kind: "decision", title: "Check", x: 200, y: 0 },
          { id: "n3", kind: "output", title: "Yes Branch", x: 400, y: -50 },
          { id: "n4", kind: "output", title: "No Branch", x: 400, y: 50 },
        ],
        edges: [
          { id: "e1", source: "n1", target: "n2" },
          { id: "e2", source: "n2", target: "n3", branch: "true" },
          { id: "e3", source: "n2", target: "n4", branch: "false" },
        ],
      },
      { breakpoints: ["n2"], mockInputs: { n2: { branch: "true" } } },
    );

    // Step 1: n1 completes
    dbg.stepNext(session.id);
    assert.equal(session.nodes.n1.status, "completed");

    // Step 2: n2 pauses at breakpoint
    dbg.stepNext(session.id);
    assert.equal(session.nodes.n2.status, "paused");

    // Step 3: resume past breakpoint -> n2 executes, n4 skipped
    dbg.stepNext(session.id, { approve: true });
    assert.equal(session.nodes.n2.status, "completed");
    assert.equal(session.nodes.n4.status, "skipped");

    // Step 4: simulate failure on n3, then resume from n3
    dbg.stepNext(session.id, { simulateFailure: "network timeout" });
    assert.equal(session.nodes.n3.status, "failed");

    dbg.resumeFromNode(session.id, "n3");
    assert.equal(session.nodes.n3.status, "pending");
    dbg.stepNext(session.id);
    assert.equal(session.nodes.n3.status, "completed");
    assert.equal(session.status, "completed");
  });

  it("NS-2: Self-Healing Browser SOP resolves across testId, ARIA, text, and visual bbox tiers", () => {
    const anchor = {
      primaryCss: "#old-submit-btn",
      testId: "checkout-submit",
      ariaRole: "button",
      ariaName: "Pay Now",
      textContent: "Pay Now",
      tagName: "button",
      relativeBBox: { xRatio: 0.5, yRatio: 0.8, wRatio: 0.2, hRatio: 0.05 },
    };

    const byTestId = evaluateSelfHealCandidates(anchor, [
      { css: "#new-btn-99", testId: "checkout-submit", tagName: "button" },
    ]);
    assert.equal(byTestId.healed, true);
    assert.equal(byTestId.tier, "test_id");

    const byAria = evaluateSelfHealCandidates(anchor, [
      { css: ".btn-pay", ariaRole: "button", ariaName: "Pay Now", tagName: "button" },
    ]);
    assert.equal(byAria.healed, true);
    assert.equal(byAria.tier, "aria_semantic");

    const byBBox = evaluateSelfHealCandidates(anchor, [
      { css: ".moved-btn", relativeBBox: { xRatio: 0.52, yRatio: 0.81, wRatio: 0.2, hRatio: 0.05 } },
    ]);
    assert.equal(byBBox.healed, true);
    assert.equal(byBBox.tier, "visual_bbox");

    const none = evaluateSelfHealCandidates(anchor, []);
    assert.equal(none.healed, false);
  });

  it("NS-4: EvalWorkbench deterministic assertions & persistence", () => {
    const judged = evaluateCaseOutput('{"ok":true,"service":"tedcub"}', 120, [
      { kind: "json_valid" },
      { kind: "contains", value: "tedcub" },
      { kind: "not_contains", value: "ERROR" },
      { kind: "max_latency_ms", value: 1000 },
    ]);
    assert.equal(judged.passed, true);

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-eval-"));
    try {
      const store = new EvalWorkbenchStore(tmp);
      assert.ok(store.listSuites().length >= 2);
      const custom = store.createSuite({
        name: "Smoke Suite",
        cases: [{ id: "c1", name: "Say hi", prompt: "hi", assertions: [{ kind: "contains", value: "hi" }] }],
      });
      assert.equal(store.getSuite(custom.id)?.name, "Smoke Suite");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("NS-5: TedcubBundle SHA-256 verification catches tampering", () => {
    const catalog = getBuiltinHubCatalog();
    assert.ok(catalog.length >= 4);
    for (const b of catalog) {
      assert.equal(verifyTedcubBundle(b).ok, true);
    }

    const custom = createTedcubBundle({
      id: "test-bundle",
      name: "Test Bundle",
      version: "1.0.0",
      author: "Tester",
      category: "engineering",
      description: "Desc",
      tags: ["test"],
      capabilities: { requiresShell: true },
      payload: { sopMarkdown: "# Hi" },
    });
    const verified = verifyTedcubBundle(custom);
    assert.equal(verified.ok, true);
    assert.deepEqual(verified.highRiskCapabilities, ["shell"]);

    const tampered = { ...custom, description: "Tampered!" };
    assert.equal(verifyTedcubBundle(tampered).ok, false);
  });

  it("NS-6: E2EE Sync encrypts, decrypts, rejects wrong passphrase, and detects revision conflict", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-sync-"));
    try {
      const env = encryptSyncPayload({ rooms: [{ id: "r1", name: "Secret" }] }, "strong-passphrase-123");
      assert.ok(!JSON.stringify(env).includes("Secret"));

      const dec = decryptSyncPayload(env, "strong-passphrase-123");
      assert.deepEqual(dec.payload, { rooms: [{ id: "r1", name: "Secret" }] });

      assert.throws(() => decryptSyncPayload(env, "wrong-passphrase"), /Decryption failed/);

      const push1 = pushEncryptedSyncToDir(tmp, env);
      assert.equal(push1.ok, true);

      const env2 = encryptSyncPayload({ rooms: [{ id: "r1", name: "Updated" }] }, "strong-passphrase-123");
      const conflict = pushEncryptedSyncToDir(tmp, env2, "stale-rev-000");
      assert.equal(conflict.ok, false);

      const pulled = pullEncryptedSyncFromDir(tmp);
      assert.ok(pulled);
      assert.equal(pulled.revision, env.revision);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
