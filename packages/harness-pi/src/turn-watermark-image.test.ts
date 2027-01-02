import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  IMAGE_EQUIVALENT_CHARS,
  InTurnWatermark,
  estimateWatermarkChars,
} from "./turn-watermark.js";
import { createDefaultProviderRegistry } from "@chat-sop/provider-plugins";

describe("turn-watermark image base64 & provider window accounting", () => {
  it("replaces ACP image content parts and data URIs with IMAGE_EQUIVALENT_CHARS instead of raw base64 length", () => {
    const fakePngBase64 = "iVBORw0KGgoAAAANSUhEUgAA" + "A".repeat(600_000);

    const acpPart = {
      type: "image",
      mimeType: "image/png",
      data: fakePngBase64,
    };
    assert.equal(estimateWatermarkChars(acpPart), IMAGE_EQUIVALENT_CHARS);

    const dataUri = `data:image/png;base64,${fakePngBase64}`;
    assert.equal(estimateWatermarkChars(dataUri), IMAGE_EQUIVALENT_CHARS);

    const streamJsonLine = JSON.stringify({
      type: "tool_result",
      content: [{ type: "text", text: "ok" }, { type: "image", mimeType: "image/png", data: fakePngBase64 }],
    });
    const lineChars = estimateWatermarkChars(streamJsonLine);
    assert.ok(lineChars < IMAGE_EQUIVALENT_CHARS + 500, `expected compact chars, got ${lineChars}`);
  });

  it("does not trigger false mid-turn rollover after reading 7 large PNGs", () => {
    const watermark = new InTurnWatermark(518_401, "继续迭代钢铁侠模型");
    const fakePngBase64 = "iVBORw0KGgoAAAANSUhEUgAA" + "B".repeat(680_000);

    for (let i = 0; i < 7; i += 1) {
      watermark.add(
        estimateWatermarkChars([
          { type: "text", text: `<path>C:/renders/v${i}.png</path>` },
          { type: "image", mimeType: "image/png", data: fakePngBase64 },
        ]),
      );
    }

    const est = watermark.estimateTokens();
    assert.ok(est < 20_000, `expected <20k tokens for 7 images, got ${est}`);
    assert.equal(watermark.shouldWarnSoft(0, 7), false);
    assert.equal(watermark.shouldRotate(0, 7), false);
  });

  it("prefers provider-reported live window occupancy when observeProviderWindowTokens is called", () => {
    const watermark = new InTurnWatermark(518_401, "hello");
    watermark.add(1000);
    watermark.observeProviderWindowTokens(256_228);
    assert.equal(watermark.estimateTokens(), 256_228);
    assert.equal(watermark.shouldRotate(0, 10), false);

    watermark.observeProviderWindowTokens(520_000);
    assert.equal(watermark.estimateTokens(), 520_000);
    assert.equal(watermark.shouldRotate(0, 10), true);
  });

  it("marks deepseek-harness and gemini-cli (Antigravity ACP) as per-step usageSemantics", () => {
    const registry = createDefaultProviderRegistry();
    assert.equal(registry.get("deepseek-harness")?.capabilities.usageSemantics, "per-step");
    assert.equal(registry.get("gemini-cli")?.capabilities.usageSemantics, "per-step");
  });
});
