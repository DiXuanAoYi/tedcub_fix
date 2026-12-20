import assert from "node:assert/strict";
import test from "node:test";
import {
  computeHtmlViewportLayout,
  injectHtmlMeasureScript,
  parseSvgIntrinsicDimensions,
  resolveSvgNaturalSize,
} from "./preview-viewport.js";

test("parseSvgIntrinsicDimensions extracts explicit px and viewBox dimensions", () => {
  assert.deepEqual(
    parseSvgIntrinsicDimensions('<svg width="1440" height="900" viewBox="0 0 1440 900"></svg>'),
    { w: 1440, h: 900, hasPercentSize: false },
  );
  assert.deepEqual(
    parseSvgIntrinsicDimensions('<svg width="100%" height="100%" viewBox="0 0 1200 720"></svg>'),
    { w: 1200, h: 720, hasPercentSize: true },
  );
  assert.deepEqual(
    parseSvgIntrinsicDimensions('<svg viewBox="0, 0, 800, 600"></svg>'),
    { w: 800, h: 600, hasPercentSize: false },
  );
  assert.equal(parseSvgIntrinsicDimensions("<div>not svg</div>"), null);
});

test("resolveSvgNaturalSize overrides Chromium 300x150 / percent-sized fallback with viewBox", () => {
  const percentSvg = '<svg width="100%" viewBox="0 0 1280 720"><rect /></svg>';
  assert.deepEqual(resolveSvgNaturalSize({ w: 300, h: 150 }, percentSvg), { w: 1280, h: 720 });
  assert.deepEqual(resolveSvgNaturalSize({ w: 480, h: 270 }, percentSvg), { w: 1280, h: 720 });
  assert.deepEqual(resolveSvgNaturalSize(null, percentSvg), { w: 1280, h: 720 });

  const fixedSvg = '<svg width="640" height="480" viewBox="0 0 640 480"></svg>';
  assert.deepEqual(resolveSvgNaturalSize({ w: 640, h: 480 }, fixedSvg), { w: 640, h: 480 });
});

test("injectHtmlMeasureScript inserts before closing body/html tags with nonce token", () => {
  const html = "<!doctype html><html><body><div>Hello</div></body></html>";
  const out = injectHtmlMeasureScript(html, "tok-123");
  assert.match(out, /data-tedcub-measure="1"/);
  assert.match(out, /"tok-123"/);
  assert.ok(out.indexOf("data-tedcub-measure") < out.lastIndexOf("</body>"));

  const fragment = "<div>No body tag</div>";
  const outFrag = injectHtmlMeasureScript(fragment, "tok-456");
  assert.match(outFrag, /"tok-456"/);
});

test("computeHtmlViewportLayout scales fixed wide HTML to fit drawer and keeps responsive HTML at 100%", () => {
  const wide = computeHtmlViewportLayout({
    containerWidth: 500,
    containerHeight: 700,
    scaleMode: "fit",
    manualScale: 1,
    measured: { scrollWidth: 1200, scrollHeight: 800, viewportWidth: 482 },
    overflowWidth: 1200,
  });
  assert.equal(wide.useFluidFallback, false);
  assert.equal(wide.iframeWidth, 1200);
  assert.ok(wide.fitScale < 0.42 && wide.fitScale > 0.39);
  assert.equal(wide.scaledWidth, 482);

  const responsive = computeHtmlViewportLayout({
    containerWidth: 500,
    containerHeight: 700,
    scaleMode: "fit",
    manualScale: 1,
    measured: { scrollWidth: 482, scrollHeight: 1100, viewportWidth: 482 },
    overflowWidth: null,
  });
  assert.equal(responsive.fitScale, 1);
  assert.equal(responsive.iframeWidth, 482);
  assert.equal(responsive.iframeHeight, 1100);
  assert.equal(responsive.scaledWidth, 482);
});
