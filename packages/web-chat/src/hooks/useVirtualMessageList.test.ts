import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ChatMessage } from "../api.js";
import {
  binarySearchOffset,
  computeTopSpacerScrollDelta,
  computeVirtualRange,
  estimateMessageHeight,
  VIRTUAL_SCROLL_THRESHOLD,
} from "./useVirtualMessageList.js";

function makeMsg(id: string, role: ChatMessage["role"], content: string, extra?: Partial<ChatMessage>): ChatMessage {
  return {
    id,
    role,
    content,
    createdAt: "2026-12-22T04:00:00.000Z",
    ...extra,
  } as ChatMessage;
}

describe("useVirtualMessageList pure helpers", () => {
  it("estimates differentiated heights for system, code, tool steps, and attachments", () => {
    const sys = makeMsg("s1", "system", "System notice");
    const short = makeMsg("u1", "user", "hi");
    const code = makeMsg("a1", "assistant", "Intro\n```ts\nconst x = 1;\nconst y = 2;\n```\nDone");
    const withSteps = makeMsg("a2", "assistant", "Checked files", {
      meta: {
        steps: [
          { id: "1", type: "tool", label: "read_file", status: "done" },
          { id: "2", type: "tool", label: "edit_file", status: "done" },
          { id: "3", type: "tool", label: "run_command", status: "done" },
        ] as any,
      },
    });
    const withAttachments = makeMsg("u2", "user", "See images", {
      attachments: [
        { id: "att1", name: "a.png", mimeType: "image/png", size: 100, url: "/a.png" },
        { id: "att2", name: "b.png", mimeType: "image/png", size: 100, url: "/b.png" },
      ] as any,
    });

    assert.ok(estimateMessageHeight(sys) < estimateMessageHeight(short));
    assert.ok(estimateMessageHeight(code) > estimateMessageHeight(short));
    assert.ok(estimateMessageHeight(withSteps) > estimateMessageHeight(short));
    assert.ok(estimateMessageHeight(withAttachments) > estimateMessageHeight(short) + 180);
  });

  it("binarySearchOffset locates matching item in O(log n) boundaries", () => {
    const heights = [100, 120, 80, 200];
    const offsets = [0, 116, 252, 348];
    assert.equal(binarySearchOffset(offsets, heights, -10), 0);
    assert.equal(binarySearchOffset(offsets, heights, 0), 0);
    assert.equal(binarySearchOffset(offsets, heights, 99), 0);
    assert.equal(binarySearchOffset(offsets, heights, 116), 1);
    assert.equal(binarySearchOffset(offsets, heights, 250), 2);
    assert.equal(binarySearchOffset(offsets, heights, 348), 3);
    assert.equal(binarySearchOffset(offsets, heights, 9999), 4);
  });

  it("disables virtualization below threshold and renders all items with zero spacers", () => {
    const messages = Array.from({ length: VIRTUAL_SCROLL_THRESHOLD - 1 }, (_, i) =>
      makeMsg(`m${i}`, i % 2 === 0 ? "user" : "assistant", `message ${i}`),
    );
    const result = computeVirtualRange({
      messages,
      scrollTop: 500,
      viewportHeight: 600,
      measuredHeights: new Map(),
    });
    assert.equal(result.isVirtualized, false);
    assert.equal(result.visibleIndices.length, messages.length);
    assert.equal(result.topSpacerHeight, 0);
    assert.equal(result.bottomSpacerHeight, 0);
  });

  it("virtualizes long lists, computes spacers, and deduplicates pinned indices", () => {
    const messages = Array.from({ length: 200 }, (_, i) =>
      makeMsg(`m${i}`, i % 2 === 0 ? "user" : "assistant", `line ${i}`),
    );
    const measured = new Map<string, number>();
    for (const msg of messages) measured.set(msg.id, 100);

    // At scrollTop 5000 (around item 43), pin item 5 (outside window) and item 45 (inside window).
    const result = computeVirtualRange({
      messages,
      scrollTop: 5000,
      viewportHeight: 800,
      measuredHeights: measured,
      overscan: 3,
      tailPinCount: 2,
      pinnedIndices: [5, 45, 5, 199],
      gapPx: 16,
    });

    assert.equal(result.isVirtualized, true);
    assert.ok(result.startIndex > 20 && result.startIndex < 45);
    assert.ok(result.endIndex > 45 && result.endIndex < 70);
    assert.ok(result.topSpacerHeight > 0);
    assert.ok(result.bottomSpacerHeight > 0);

    // No duplicate indices in visibleIndices or pinnedOutsideWindow
    assert.equal(new Set(result.visibleIndices).size, result.visibleIndices.length);
    assert.equal(new Set(result.pinnedOutsideWindow).size, result.pinnedOutsideWindow.length);
    assert.ok(result.pinnedOutsideWindow.includes(5));
    assert.ok(result.pinnedOutsideWindow.includes(198));
    assert.ok(result.pinnedOutsideWindow.includes(199));
    assert.ok(!result.pinnedOutsideWindow.includes(45));
  });

  it("computeTopSpacerScrollDelta compensates only when above-viewport heights shift under the same startIndex", () => {
    // Same room, same startIndex > 0, topSpacerHeight grew by +48px -> compensate +48
    assert.equal(
      computeTopSpacerScrollDelta({
        prevVirtualized: true,
        nextVirtualized: true,
        prevTopSpacerHeight: 1200,
        nextTopSpacerHeight: 1248,
        prevStartIndex: 12,
        nextStartIndex: 12,
        currentScrollTop: 1500,
        sameRoom: true,
      }),
      48,
    );

    // Same room, startIndex changed (normal user scrolling across window boundary) -> no double compensation
    assert.equal(
      computeTopSpacerScrollDelta({
        prevVirtualized: true,
        nextVirtualized: true,
        prevTopSpacerHeight: 1200,
        nextTopSpacerHeight: 1310,
        prevStartIndex: 12,
        nextStartIndex: 13,
        currentScrollTop: 1610,
        sameRoom: true,
      }),
      0,
    );

    // Different room -> no compensation
    assert.equal(
      computeTopSpacerScrollDelta({
        prevVirtualized: true,
        nextVirtualized: true,
        prevTopSpacerHeight: 1200,
        nextTopSpacerHeight: 1400,
        prevStartIndex: 12,
        nextStartIndex: 12,
        currentScrollTop: 1500,
        sameRoom: false,
      }),
      0,
    );

    // At very top (scrollTop === 0 or startIndex === 0) -> no compensation
    assert.equal(
      computeTopSpacerScrollDelta({
        prevVirtualized: true,
        nextVirtualized: true,
        prevTopSpacerHeight: 1200,
        nextTopSpacerHeight: 1250,
        prevStartIndex: 12,
        nextStartIndex: 12,
        currentScrollTop: 0,
        sameRoom: true,
      }),
      0,
    );
  });
});
