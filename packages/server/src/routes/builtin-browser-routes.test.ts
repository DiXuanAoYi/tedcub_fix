import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { validateExternalBrowserUrl } from "./builtin-browser-routes.js";

describe("validateExternalBrowserUrl", () => {
  it("accepts valid http and https URLs", () => {
    const r1 = validateExternalBrowserUrl("https://github.com/DiXuanAoYi/tedcub_fix?tab=readme&v=1");
    assert.equal(r1.ok, true);
    if (r1.ok) assert.match(r1.url, /^https:\/\/github\.com\//);

    const r2 = validateExternalBrowserUrl("  http://localhost:3000/demo  ");
    assert.equal(r2.ok, true);
    if (r2.ok) assert.equal(r2.url, "http://localhost:3000/demo");
  });

  it("rejects dangerous schemes, control chars, empty, and oversized URLs", () => {
    for (const bad of [
      "",
      "   ",
      null,
      123,
      "javascript:alert(1)",
      "file:///C:/Windows/System32/calc.exe",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "https://example.com/\r\ncalc.exe",
      "https://example.com/" + "a".repeat(4100),
      "not a url",
    ]) {
      const res = validateExternalBrowserUrl(bad);
      assert.equal(res.ok, false, `expected rejection for ${String(bad).slice(0, 40)}`);
    }
  });
});
