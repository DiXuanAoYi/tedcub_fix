import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import {
  BUILTIN_PROVIDER_PLUGINS,
  isExternalCliMode,
} from "@chat-sop/provider-plugins";
import {
  DEEPSEEK_HARNESS_DEFAULT_MODEL,
  mapDshReasoningEffort,
  toDshModelConfigValue,
} from "./dsh-protocol.js";
import {
  extractRawPathsFromToolInput,
  normalizeDeepSeekHarnessToolName,
} from "./agy-acp-client.js";
import { isGenericExternalCliProvider } from "./provider-access.js";

test("deepseek-harness: registry exposes the official ACP external-agent module", () => {
  const desc = BUILTIN_PROVIDER_PLUGINS.find((p) => p.id === "deepseek-harness");
  assert.ok(desc);
  assert.equal(desc.kind, "external-agent");
  assert.equal(desc.requiresBinary, "dsh");
  assert.equal(desc.defaultModel, "deepseek-account/deepseek-flash");
  assert.ok(desc.presetModels?.includes("deepseek-account/deepseek-v4-pro"));
  assert.equal(desc.capabilities.streamingThought, true);
  assert.equal(desc.capabilities.permissionBridge, true);
  assert.equal(isExternalCliMode("deepseek-harness"), true);
  assert.equal(isGenericExternalCliProvider("deepseek-harness"), false);
});

test("deepseek-harness: ACP model tuple conversion and reasoning mapping", () => {
  assert.equal(
    toDshModelConfigValue("deepseek-account/deepseek-flash"),
    JSON.stringify(["deepseek-account", "deepseek-flash"]),
  );
  assert.equal(
    toDshModelConfigValue('["deepseek-official","deepseek-v4-pro"]'),
    JSON.stringify(["deepseek-official", "deepseek-v4-pro"]),
  );
  assert.equal(toDshModelConfigValue(""), null);
  assert.equal(toDshModelConfigValue("no-provider"), null);
  assert.equal(toDshModelConfigValue('["only-one"]'), null);
  assert.equal(DEEPSEEK_HARNESS_DEFAULT_MODEL, "deepseek-account/deepseek-flash");
  assert.equal(mapDshReasoningEffort("low"), "low");
  assert.equal(mapDshReasoningEffort("medium"), "high");
  assert.equal(mapDshReasoningEffort("xhigh"), "max");
  assert.equal(mapDshReasoningEffort("max"), "max");
  assert.equal(mapDshReasoningEffort(""), undefined);
});

test("deepseek-harness: DSH tool names normalize and file_path targets enter the policy guard", () => {
  assert.equal(normalizeDeepSeekHarnessToolName("pwsh"), "run_command");
  assert.equal(normalizeDeepSeekHarnessToolName("write"), "write_file");
  assert.equal(normalizeDeepSeekHarnessToolName("edit"), "edit_file");
  assert.equal(normalizeDeepSeekHarnessToolName("read"), "read_file");
  assert.equal(normalizeDeepSeekHarnessToolName("mcp__other__tool"), "mcp__other__tool");

  const cwd = path.join(os.tmpdir(), "tedcub-dsh-path-test");
  const absolute = path.join(cwd, "nested", "note.txt");
  assert.deepEqual(extractRawPathsFromToolInput({ file_path: absolute, content: "hi" }), [absolute]);
  assert.deepEqual(
    extractRawPathsFromToolInput({ file_path: "nested/note.txt", content: "hi" }, undefined, cwd),
    [path.resolve(cwd, "nested/note.txt")],
  );
});
