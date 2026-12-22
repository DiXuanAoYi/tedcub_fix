import assert from "node:assert/strict";
import test from "node:test";
import type { ChatMessage } from "../api";
import {
  deriveNextStepSuggestions,
  extractNextStepTopic,
  isRecentAssistantMessage,
  pickNextStepFiles,
  shouldSkipAutoNextSteps,
} from "./NextStepSuggestions";

const mut = (path: string) => ({
  path,
  action: "modified" as const,
  source: "builtin" as const,
});

function makeMsg(partial: Partial<ChatMessage>): ChatMessage {
  return {
    id: "m1",
    role: "assistant",
    content: "",
    createdAt: "2026-12-19T20:00:00.000Z",
    ...partial,
  } as ChatMessage;
}

test("pickNextStepFiles basenames, dedupes and caps the changed files", () => {
  const msg = makeMsg({
    meta: {
      fileMutations: [
        mut("C:\\repo\\packages\\web-chat\\src\\styles.css"),
        mut("packages/server/src/index.ts"),
        mut("styles.css"),
        mut("/a/b/c.tsx"),
        mut("/a/b/d.tsx"),
        mut("/a/b/e.tsx"),
      ],
    },
  });
  assert.deepEqual(pickNextStepFiles(msg), ["styles.css", "index.ts", "c.tsx", "d.tsx"]);
  assert.deepEqual(pickNextStepFiles(null), []);
});

test("mutating replies get concrete templates mentioning the changed files", () => {
  const msg = makeMsg({
    content: "改完了，类型检查通过。",
    meta: {
      fileMutations: [mut("packages/web-chat/src/styles.css"), mut("src/App.tsx")],
    },
  });
  const items = deriveNextStepSuggestions(msg);
  assert.equal(items.length, 3);
  assert.ok(items.every((i) => i.prompt.includes("styles.css、App.tsx")), "every prompt names the files");
  assert.ok(items[0].prompt.includes("dispatch_subagent"));
  assert.ok(!items[0].prompt.includes("本次改动的高置信度 Bug"), "generic wording replaced");

  const en = deriveNextStepSuggestions(msg, true);
  assert.ok(en.every((i) => i.prompt.includes("styles.css、App.tsx")));
});

test("plain text replies use the reply topic instead of one-size-fits-all wording", () => {
  const msg = makeMsg({ content: "## max_tokens 截断排查结论\n\n把上限调到 32768 后验证通过。" });
  assert.equal(extractNextStepTopic(msg.content), "max_tokens 截断排查结论");
  const items = deriveNextStepSuggestions(msg);
  assert.equal(items.length, 3);
  assert.ok(items[0].prompt.includes("「max_tokens 截断排查结论」"));
  assert.ok(items[1].prompt.includes("max_tokens 截断排查结论"));
  // 第三条按方案直接落地保持通用（不强行塞主题）
  assert.ok(items[2].prompt.startsWith("按你推荐的方案直接实施"));
});

test("aborted / errored replies keep the recovery set and name the touched files in verify", () => {
  const msg = makeMsg({
    content: "",
    meta: { aborted: true, fileMutations: [mut("src/file-refs.tsx")] },
  });
  const items = deriveNextStepSuggestions(msg);
  assert.equal(items.length, 3);
  assert.ok(items.every((i) => i.tone === "recovery"));
  assert.ok(items[2].prompt.includes("file-refs.tsx"));
});

test("visual follow-ups trigger on inline svg/html blocks, not on a hand-written 交付成果 heading", () => {
  const visual = makeMsg({ content: "方案如下：\n\n```html\n<div>hi</div>\n```" });
  assert.equal(deriveNextStepSuggestions(visual)[0].id, "polish");

  const handWritten = makeMsg({ content: "已完成。\n\n### 交付成果\n- context-usage-prototype.html" });
  const items = deriveNextStepSuggestions(handWritten);
  assert.equal(items[0].id, "plan", "hand-written 交付成果 heading no longer counts as a deliverable");
});

test("non-assistant or missing messages yield no suggestions", () => {
  assert.deepEqual(deriveNextStepSuggestions(null), []);
  assert.deepEqual(deriveNextStepSuggestions(makeMsg({ role: "user", content: "hi" })), []);
});

test("isRecentAssistantMessage and shouldSkipAutoNextSteps gate automatic smart calls", () => {
  const now = Date.parse("2026-12-22T10:00:00.000Z");
  assert.equal(isRecentAssistantMessage(makeMsg({ createdAt: "2026-12-22T09:59:30.000Z" }), now), true);
  assert.equal(isRecentAssistantMessage(makeMsg({ createdAt: "2026-12-22T09:50:00.000Z" }), now), false);
  assert.equal(isRecentAssistantMessage(null, now), false);

  assert.equal(shouldSkipAutoNextSteps("收到"), true);
  assert.equal(shouldSkipAutoNextSteps("short reply"), true);
  assert.equal(shouldSkipAutoNextSteps("x".repeat(140)), false);
});
