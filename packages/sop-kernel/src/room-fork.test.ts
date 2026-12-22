import assert from "node:assert/strict";
import test from "node:test";
import {
  buildForkOrigin,
  buildForkRoomName,
  cloneMessagesForFork,
  sanitizeForkGoalState,
} from "./room-fork.js";
import type { ChatMessage } from "./types.js";

test("buildForkRoomName keeps title clean and avoids stacking suffixes", () => {
  assert.equal(buildForkRoomName("产品设计"), "产品设计 · 分叉");
  assert.equal(buildForkRoomName("产品设计 · 分叉"), "产品设计 · 分叉");
  assert.equal(buildForkRoomName("产品设计 · Fork #2"), "产品设计 · 分叉");
  assert.equal(buildForkRoomName("产品设计 · 分叉", undefined, "模型 B"), "产品设计 · 模型 B");
  assert.equal(buildForkRoomName("原房间", "自定义标题"), "自定义标题");
});

test("cloneMessagesForFork generates new ids, reassigns segment, and strips fileMutations", () => {
  let seq = 0;
  const source: ChatMessage[] = [
    {
      id: "msg_orig_1",
      segmentId: "seg_003",
      role: "user",
      content: "先帮我分析方案",
      createdAt: "2026-12-22T01:00:00.000Z",
      estimatedTokens: 12,
      attachments: [
        {
          id: "att_1",
          name: "spec.md",
          mimeType: "text/markdown",
          size: 42,
          kind: "file",
        },
      ],
    },
    {
      id: "msg_orig_2",
      segmentId: "seg_004",
      role: "assistant",
      personaId: "p1",
      personaName: "高致远",
      personaAvatar: "avatar",
      content: "方案如下",
      createdAt: "2026-12-22T01:01:00.000Z",
      estimatedTokens: 34,
      meta: {
        model: "gemini-2.5-pro",
        fileMutations: [
          {
            path: "a.ts",
            action: "modified",
            source: "builtin",
          },
        ],
      },
    },
  ];

  const cloned = cloneMessagesForFork(source, {
    targetSegmentId: "seg_001",
    makeId: () => `msg_new_${++seq}`,
  });

  assert.equal(cloned.length, 2);
  assert.equal(cloned[0].id, "msg_new_1");
  assert.equal(cloned[0].segmentId, "seg_001");
  assert.equal(cloned[1].id, "msg_new_2");
  assert.equal(cloned[1].meta?.model, "gemini-2.5-pro");
  assert.equal(cloned[1].meta?.fileMutations, undefined);

  // Source must remain completely intact (lossless)
  assert.equal(source[0].id, "msg_orig_1");
  assert.equal(source[0].segmentId, "seg_003");
  assert.equal(source[1].meta?.fileMutations?.length, 1);

  // Attachments must be deep-cloned
  cloned[0].attachments![0].name = "changed.md";
  assert.equal(source[0].attachments![0].name, "spec.md");
});

test("sanitizeForkGoalState disables autoContinue and resets hops", () => {
  const sanitized = sanitizeForkGoalState(
    {
      autoContinue: true,
      maxHops: 8,
      hopsUsed: 5,
      stagnantHops: 2,
      status: "active",
      pauseReason: "waiting",
      lastProgressSignature: "sig_1",
      updatedAt: "2026-12-22T00:00:00.000Z",
    },
    "2026-12-22T02:00:00.000Z",
  );
  assert.ok(sanitized);
  assert.equal(sanitized.autoContinue, false);
  assert.equal(sanitized.status, "idle");
  assert.equal(sanitized.hopsUsed, 0);
  assert.equal(sanitized.stagnantHops, 0);
  assert.equal(sanitized.pauseReason, undefined);
  assert.equal(sanitized.lastProgressSignature, undefined);
  assert.equal(sanitized.updatedAt, "2026-12-22T02:00:00.000Z");
});

test("buildForkOrigin records source room lineage cleanly", () => {
  const origin = buildForkOrigin({
    sourceRoom: { id: "room_1", name: "主线会话" },
    sourceSegmentId: "seg_002",
    sourceMessageId: "msg_5",
    mode: "after",
    copiedMessageCount: 10,
    label: "对比 A",
    nowIso: "2026-12-22T03:00:00.000Z",
  });
  assert.deepEqual(origin, {
    sourceRoomId: "room_1",
    sourceRoomName: "主线会话",
    sourceSegmentId: "seg_002",
    sourceMessageId: "msg_5",
    forkedAt: "2026-12-22T03:00:00.000Z",
    mode: "after",
    copiedMessageCount: 10,
    label: "对比 A",
  });
});
