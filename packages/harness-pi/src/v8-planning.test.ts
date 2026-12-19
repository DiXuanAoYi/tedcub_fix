import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadProjectRules, PROJECT_RULES_MAX_CHARS } from "./project-rules.js";
import { isLikelyNetworkDisconnectError } from "./network-recovery.js";
import { filterToolsForSubagentRole } from "./subagent-runner.js";
import { resolveToolProfile } from "./tools.js";

test("loadProjectRules respects priority TEDCUB.md > CLAUDE.md > AGENTS.md and enforces 4000-char cap", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-rules-"));
  fs.writeFileSync(path.join(dir, "AGENTS.md"), "agents rule", "utf8");
  fs.writeFileSync(path.join(dir, "CLAUDE.md"), "claude rule", "utf8");

  const r1 = loadProjectRules(dir);
  assert.equal(r1?.fileName, "CLAUDE.md");
  assert.ok(r1?.promptBlock.includes("<project_conventions"));

  fs.writeFileSync(path.join(dir, "TEDCUB.md"), "X".repeat(5200), "utf8");
  const r2 = loadProjectRules(dir);
  assert.equal(r2?.fileName, "TEDCUB.md");
  assert.equal(r2?.truncated, true);
  assert.equal(r2?.originalChars, 5200);
  assert.ok((r2?.content.length ?? 0) < PROJECT_RULES_MAX_CHARS + 200);

  assert.equal(loadProjectRules(dir, { disabled: true }), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("isLikelyNetworkDisconnectError distinguishes transient disconnects from permanent auth/400 errors", () => {
  assert.equal(isLikelyNetworkDisconnectError(new Error("fetch failed: ECONNRESET")), true);
  assert.equal(isLikelyNetworkDisconnectError(new Error("HTTP 503 Service Unavailable")), true);
  assert.equal(isLikelyNetworkDisconnectError(new Error("HTTP 401 invalid_api_key")), false);
  assert.equal(isLikelyNetworkDisconnectError(new Error("HTTP 400 context_length exceeded")), false);
});

test("filterToolsForSubagentRole enforces read-only explore and prevents recursive subagent dispatch", () => {
  const fakeTools = [
    "read_file",
    "write_file",
    "edit_file",
    "list_dir",
    "run_command",
    "dispatch_subagent",
  ].map((name) => ({ name })) as any[];

  const exploreNames = filterToolsForSubagentRole("explore", fakeTools).map((t) => t.name);
  assert.deepEqual(exploreNames, ["read_file", "list_dir"]);

  const verifyNames = filterToolsForSubagentRole("verify", fakeTools).map((t) => t.name);
  assert.deepEqual(verifyNames, ["read_file", "list_dir", "run_command"]);

  const workerNames = filterToolsForSubagentRole("worker", fakeTools).map((t) => t.name);
  assert.ok(!workerNames.includes("dispatch_subagent"));
  assert.ok(workerNames.includes("write_file"));
});

test("resolveToolProfile keeps stable work core toolset to protect Prefix KV Cache", () => {
  assert.equal(resolveToolProfile("你好"), "work");
  assert.equal(resolveToolProfile("检查 sop trails 避坑"), "full");
});
