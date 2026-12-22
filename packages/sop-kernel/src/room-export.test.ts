import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatRoomExportHtml,
  formatRoomExportMarkdown,
  sanitizeExportFileName,
} from "./room-export.js";
import type { ChatDatasetRecord } from "./types.js";

function makeMsg(overrides: Partial<ChatDatasetRecord> & Pick<ChatDatasetRecord, "id" | "role" | "content">): ChatDatasetRecord {
  return {
    roomId: "room_test",
    roomName: "测试会话",
    roomKind: "direct",
    segmentId: "seg_001",
    createdAt: "2026-12-22T05:00:00.000Z",
    createdTs: Date.parse("2026-12-22T05:00:00.000Z"),
    ...overrides,
  };
}

describe("room-export", () => {
  it("sanitizes export filenames while preserving CJK and falling back safely", () => {
    assert.equal(sanitizeExportFileName("  架构评审: V2/方案* <draft>  "), "架构评审_-V2_方案_-_draft_");
    assert.equal(sanitizeExportFileName("report..."), "report");
    assert.equal(sanitizeExportFileName(""), "tedcub-chat");
    assert.equal(sanitizeExportFileName("   ", "fallback-name"), "fallback-name");
    assert.equal(sanitizeExportFileName("a".repeat(100)).length, 64);
  });

  it("filters system messages by default and includes them when requested", () => {
    const room = { id: "r1", name: "排查房间", kind: "direct" as const, description: "备注内容" };
    const messages: ChatDatasetRecord[] = [
      makeMsg({ id: "m1", role: "system", content: "INTERNAL_SYSTEM_NOTE" }),
      makeMsg({ id: "m2", role: "user", content: "你好" }),
      makeMsg({
        id: "m3",
        role: "assistant",
        personaName: "高致远",
        content: "已收到",
        attachments: [
          {
            id: "att_1",
            name: "log.txt",
            mimeType: "text/plain",
            size: 128,
            kind: "file",
            localPath: "/tmp/log.txt",
          },
        ],
      }),
    ];

    const mdDefault = formatRoomExportMarkdown(room, messages);
    assert.ok(!mdDefault.includes("INTERNAL_SYSTEM_NOTE"));
    assert.ok(mdDefault.includes("消息数：2"));
    assert.ok(mdDefault.includes("# 排查房间"));
    assert.ok(mdDefault.includes("> 备注：备注内容"));
    assert.ok(mdDefault.includes("你好"));
    assert.ok(mdDefault.includes("高致远"));
    assert.ok(mdDefault.includes("log.txt"));

    const mdWithSystem = formatRoomExportMarkdown(room, messages, { includeSystem: true });
    assert.ok(mdWithSystem.includes("INTERNAL_SYSTEM_NOTE"));
    assert.ok(mdWithSystem.includes("消息数：3"));
  });

  it("renders segment dividers and English empty state in Markdown", () => {
    const room = { id: "r2", name: "Empty Room", kind: "group" as const, description: "" };
    const mdEmpty = formatRoomExportMarkdown(room, [], { locale: "en" });
    assert.ok(mdEmpty.includes("Type: Group"));
    assert.ok(mdEmpty.includes("Messages: 0"));
    assert.ok(mdEmpty.includes("No messages to export"));

    const mdSeg = formatRoomExportMarkdown(room, [
      makeMsg({ id: "m1", role: "user", content: "first", segmentId: "seg_001" }),
      makeMsg({ id: "m2", role: "assistant", content: "second", segmentId: "seg_002" }),
    ], { locale: "en" });
    assert.ok(mdSeg.includes("Segment seg_002"));
  });

  it("escapes HTML special characters to prevent XSS in self-contained HTML export", () => {
    const room = {
      id: "r3",
      name: `<script>alert("title")</script>`,
      kind: "direct" as const,
      description: `<img src=x onerror=alert(1)>`,
    };
    const messages: ChatDatasetRecord[] = [
      makeMsg({ id: "m1", role: "system", content: "<b>hidden</b>" }),
      makeMsg({
        id: "m2",
        role: "user",
        content: `<script>alert('xss')</script> & "quoted"`,
        attachments: [
          {
            id: "att_2",
            name: `<svg onload=alert(2)>.png`,
            mimeType: "image/png",
            size: 256,
            kind: "image",
            localPath: "/tmp/a.png",
          },
        ],
      }),
    ];

    const html = formatRoomExportHtml(room, messages);
    assert.ok(!html.includes("<script>alert("));
    assert.ok(!html.includes("<img src=x onerror=alert(1)>"));
    assert.ok(!html.includes("<svg onload=alert(2)>"));
    assert.ok(!html.includes("<b>hidden</b>"));
    assert.ok(html.includes("&lt;script&gt;alert(&quot;title&quot;)&lt;/script&gt;"));
    assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;"));
    assert.ok(html.includes("&lt;svg onload=alert(2)&gt;.png"));
    assert.ok(html.includes("&amp; &quot;quoted&quot;"));
    assert.ok(!html.includes("https://"));
  });
});
