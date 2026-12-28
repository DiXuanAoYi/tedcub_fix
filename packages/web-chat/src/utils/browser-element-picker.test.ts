import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  formatPickedElementForChat,
  parseElementPickerPollResult,
  START_ELEMENT_PICKER_SCRIPT,
  POLL_ELEMENT_PICKER_SCRIPT,
  STOP_ELEMENT_PICKER_SCRIPT,
  type PickedDomElement,
} from "./browser-element-picker.js";

const SAMPLE_ELEMENT: PickedDomElement = {
  tag: "button",
  id: "submit-btn",
  selector: "#submit-btn",
  text: "提交订单",
  htmlSnippet: '<button id="submit-btn" class="primary">提交订单</button>',
  rect: { x: 120, y: 340, w: 96, h: 36 },
  url: "https://example.com/checkout",
  title: "结账页",
  pickedAt: 1700000000000,
};

describe("browser-element-picker", () => {
  it("parses picked, picking, cancelled, and malformed poll payloads safely", () => {
    assert.deepEqual(parseElementPickerPollResult(null), { status: "idle" });
    assert.deepEqual(parseElementPickerPollResult("not-json"), { status: "idle" });
    assert.deepEqual(
      parseElementPickerPollResult(JSON.stringify({ status: "picking" })),
      { status: "picking" },
    );
    assert.deepEqual(
      parseElementPickerPollResult({ result: JSON.stringify({ status: "cancelled" }) }),
      { status: "cancelled" },
    );
    const picked = parseElementPickerPollResult({
      result: JSON.stringify({ status: "picked", element: SAMPLE_ELEMENT }),
    });
    assert.equal(picked.status, "picked");
    assert.equal(picked.element?.selector, "#submit-btn");
    assert.equal(picked.element?.tag, "button");
  });

  it("formats picked element with comment in Chinese and English", () => {
    const zh = formatPickedElementForChat(SAMPLE_ELEMENT, "把按钮颜色改成翡翠绿", false);
    assert.match(zh, /【网页选中元素】结账页 \(https:\/\/example\.com\/checkout\)/);
    assert.match(zh, /`<button>`/);
    assert.match(zh, /`#submit-btn`/);
    assert.match(zh, /96×36 @\(120, 340\)/);
    assert.match(zh, /我的评论\/要求：把按钮颜色改成翡翠绿/);

    const en = formatPickedElementForChat(SAMPLE_ELEMENT, "Change hover contrast", true);
    assert.match(en, /Selected Webpage Element — 结账页/);
    assert.match(en, /Comment: Change hover contrast/);
  });

  it("omits comment line when comment is empty or whitespace", () => {
    const zh = formatPickedElementForChat(SAMPLE_ELEMENT, "   ", false);
    assert.doesNotMatch(zh, /我的评论\/要求/);
  });

  it("provides syntactically valid self-contained picker scripts", () => {
    assert.doesNotThrow(() => new Function(START_ELEMENT_PICKER_SCRIPT));
    assert.doesNotThrow(() => new Function(POLL_ELEMENT_PICKER_SCRIPT));
    assert.doesNotThrow(() => new Function(STOP_ELEMENT_PICKER_SCRIPT));
  });
});
