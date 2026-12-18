import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createLlmConfigStore } from "./llm-config.js";
import { StandaloneProviderManager } from "./standalone-providers.js";
import { computeLineDiff } from "./diagnostics-export.js";
import {
  buildGithubCandidateUrls,
  buildSteerCueBlock,
  shouldTriggerSteerAutoContinue,
} from "@chat-sop/harness-pi";

test("StandaloneProviderManager supports multi-instance CRUD, reorder, duplicate & backup failover", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-standalone-"));
  const store = createLlmConfigStore(path.join(tmpDir, "llm.json"));
  const mgr = new StandaloneProviderManager(store);

  const a = mgr.upsert({ name: "Primary", baseUrl: "https://api.example.com/v1", apiKey: "sk-1", models: ["m1"] });
  const b = mgr.upsert({ name: "Backup", baseUrl: "https://backup.example.com/v1", apiKey: "sk-2", isBackup: true, models: ["m2"] });
  assert.equal(mgr.list().providers.length, 2);
  assert.equal(mgr.getBackup()?.id, b.provider.id);

  const copy = mgr.duplicate(a.provider.id);
  assert.ok(copy);
  assert.equal(mgr.list().providers.length, 3);

  mgr.reorder([b.provider.id, copy!.id, a.provider.id]);
  assert.equal(mgr.list().providers[0].id, b.provider.id);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("buildGithubCandidateUrls applies domestic mirrors and preserves non-GitHub URLs", () => {
  const cands = buildGithubCandidateUrls("https://github.com/aimod-cc/Agent2API/releases/latest");
  assert.ok(cands.length >= 3);
  assert.ok(cands.some((c) => c.url.startsWith("https://ghfast.top/https://github.com/")));
  const nonGh = buildGithubCandidateUrls("https://example.com/file.zip");
  assert.equal(nonGh.length, 1);
  assert.equal(nonGh[0].url, "https://example.com/file.zip");
});

test("steer-handler triggers auto-continue unless pause mode or explicit stop intent", () => {
  const cue = buildSteerCueBlock({
    isZhTurn: true,
    steerMode: "steer_and_continue",
    checkpoint: { timestamp: Date.now(), originalGoal: "实现功能A", summary: "read_file" },
  });
  assert.ok(cue.includes("实现功能A"));
  assert.equal(
    shouldTriggerSteerAutoContinue({
      steerContinuation: true,
      steerMode: "steer_and_continue",
      aborted: false,
      timedOut: false,
      toolCallCount: 0,
      checkpoint: { timestamp: Date.now(), originalGoal: "实现功能A", summary: "" },
      latestPlan: [],
      userText: "顺便把端口改成8080",
    }),
    true,
  );
  assert.equal(
    shouldTriggerSteerAutoContinue({
      steerContinuation: true,
      steerMode: "steer_and_continue",
      aborted: false,
      timedOut: false,
      toolCallCount: 0,
      checkpoint: { timestamp: Date.now(), originalGoal: "实现功能A", summary: "" },
      latestPlan: [],
      userText: "暂停，先别做了",
    }),
    false,
  );
});

test("computeLineDiff accurately detects added and removed lines", () => {
  const res = computeLineDiff("a\nb\nc", "a\nb2\nc\nd");
  assert.equal(res.added, 2);
  assert.equal(res.removed, 1);
});
