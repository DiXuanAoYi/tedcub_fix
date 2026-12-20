import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildPromptTextWithAttachments,
  resolvePiToolCapabilityAndPaths,
  stripContextCompactDisclaimers,
} from "./engine-helpers.js";

test("buildPromptTextWithAttachments passes plain text through untouched", () => {
  assert.equal(buildPromptTextWithAttachments("hello"), "hello");
});

test("buildPromptTextWithAttachments annotates file and image attachments", () => {
  const out = buildPromptTextWithAttachments("look", [
    { kind: "image", name: "a.png", mimeType: "image/png", size: 2048 } as never,
    { kind: "file", name: "b.txt", mimeType: "text/plain", size: 10, textExcerpt: "hi" } as never,
  ]);
  assert.match(out, /\[图片附件: a\.png \(image\/png, 2KB\)\]/);
  assert.match(out, /\[文件附件: b\.txt \(text\/plain, 1KB\)\]/);
  assert.match(out, /hi/);
});

test("stripContextCompactDisclaimers trims trailing /compact advice", () => {
  const text = "答案在这里。\n\n💡 提示：建议你运行 /compact 压缩上下文后继续。";
  assert.equal(stripContextCompactDisclaimers(text), "答案在这里。");
  assert.equal(stripContextCompactDisclaimers("讨论 /compact 命令本身"), "讨论 /compact 命令本身");
});

test("resolvePiToolCapabilityAndPaths maps tool names to capabilities", () => {
  assert.deepEqual(resolvePiToolCapabilityAndPaths("run_command", { command: "ls" }), {
    capability: "bash",
    command: "ls",
    targetPaths: undefined,
  });
  assert.equal(resolvePiToolCapabilityAndPaths("write_file", { path: "C:/x.txt" }).capability, "edit");
  assert.equal(resolvePiToolCapabilityAndPaths("read_file", { path: "C:/x.txt" }).capability, "read");
  assert.equal(resolvePiToolCapabilityAndPaths("tedcub_register_asset", {}).capability, "edit");
  assert.equal(resolvePiToolCapabilityAndPaths("tedcub_schedule", { action: "create" }).capability, "edit");
  assert.equal(resolvePiToolCapabilityAndPaths("tedcub_schedule", { action: "list" }).capability, "read");
  assert.equal(resolvePiToolCapabilityAndPaths("tedcub_get_hot_context", {}).capability, "read");
  // Unknown tools must fail closed to "mcp" rather than auto-allowing as "read"
  assert.equal(resolvePiToolCapabilityAndPaths("unknown_tool", {}).capability, "mcp");
});
