import test from "node:test";
import assert from "node:assert/strict";
import {
  extractCtrlClickLinkUrl,
  resolveNavigableHttpUrl,
  type LinkLikeElement,
} from "./browser-ctrl-click.js";

test("resolves relative and absolute http(s) URLs and ignores javascript/hash-only links", () => {
  const base = "https://www.youtube.com/watch?v=abc";
  assert.equal(resolveNavigableHttpUrl("/shorts/xyz123", base), "https://www.youtube.com/shorts/xyz123");
  assert.equal(resolveNavigableHttpUrl("https://example.com/page#top", base), "https://example.com/page#top");
  assert.equal(resolveNavigableHttpUrl("#comments", base), "");
  assert.equal(resolveNavigableHttpUrl("javascript:void(0)", base), "");
  assert.equal(resolveNavigableHttpUrl("mailto:test@example.com", base), "");
});

test("extracts YouTube Shorts link across Shadow DOM composedPath", () => {
  const img: LinkLikeElement = { nodeType: 1, tagName: "IMG" };
  const anchor: LinkLikeElement = {
    nodeType: 1,
    tagName: "A",
    getAttribute: (n) => (n === "href" ? "/shorts/abc987" : null),
  };
  const host: LinkLikeElement = { nodeType: 1, tagName: "YTM-SHORTS-LOCKUP-VIEW-MODEL" };
  const url = extractCtrlClickLinkUrl(
    {
      type: "click",
      ctrlKey: true,
      button: 0,
      target: host,
      composedPath: () => [img, anchor, host],
    },
    { baseHref: "https://www.youtube.com/" },
  );
  assert.equal(url, "https://www.youtube.com/shorts/abc987");
});

test("extracts Pornhub recommended video link underneath a hover preview overlay via elementsFromPoint", () => {
  const videoOverlay: LinkLikeElement = { nodeType: 1, tagName: "VIDEO" };
  const underlyingAnchor: LinkLikeElement = {
    nodeType: 1,
    tagName: "A",
    getAttribute: (n) => (n === "href" ? "/view_video.php?viewkey=ph12345" : null),
  };
  const url = extractCtrlClickLinkUrl(
    {
      type: "click",
      ctrlKey: true,
      button: 0,
      clientX: 220,
      clientY: 640,
      target: videoOverlay,
      composedPath: () => [videoOverlay],
    },
    {
      baseHref: "https://www.pornhub.com/view_video.php?viewkey=current",
      elementsFromPoint: () => [videoOverlay, underlyingAnchor],
    },
  );
  assert.equal(url, "https://www.pornhub.com/view_video.php?viewkey=ph12345");
});

test("falls back to video card container link when overlay is a sibling inside .videoBox", () => {
  const overlayDiv: LinkLikeElement = { nodeType: 1, tagName: "DIV" };
  const cardLink: LinkLikeElement = {
    nodeType: 1,
    tagName: "A",
    getAttribute: (n) => (n === "href" ? "/view_video.php?viewkey=rec999" : null),
  };
  const card: LinkLikeElement = {
    nodeType: 1,
    tagName: "LI",
    matches: () => true,
    getBoundingClientRect: () => ({ width: 320, height: 220 }),
    querySelectorAll: () => [cardLink],
  };
  const url = extractCtrlClickLinkUrl(
    {
      type: "click",
      ctrlKey: true,
      button: 0,
      target: overlayDiv,
      composedPath: () => [overlayDiv, card],
    },
    { baseHref: "https://www.pornhub.com/view_video.php?viewkey=current" },
  );
  assert.equal(url, "https://www.pornhub.com/view_video.php?viewkey=rec999");
});

test("does NOT hijack Ctrl+Click on a non-link button inside a video card (e.g. Watch Later / menu)", () => {
  const icon: LinkLikeElement = { nodeType: 1, tagName: "SVG" };
  const watchLaterBtn: LinkLikeElement = { nodeType: 1, tagName: "BUTTON" };
  const cardLink: LinkLikeElement = {
    nodeType: 1,
    tagName: "A",
    getAttribute: (n) => (n === "href" ? "/shorts/abc987" : null),
  };
  const card: LinkLikeElement = {
    nodeType: 1,
    tagName: "YTD-REEL-ITEM-RENDERER",
    matches: () => true,
    querySelectorAll: () => [cardLink],
  };
  const url = extractCtrlClickLinkUrl(
    {
      type: "click",
      ctrlKey: true,
      button: 0,
      target: icon,
      composedPath: () => [icon, watchLaterBtn, card],
    },
    { baseHref: "https://www.youtube.com/" },
  );
  assert.equal(url, "");
});

test("supports data-href custom elements", () => {
  const customRow: LinkLikeElement = {
    nodeType: 1,
    tagName: "DIV",
    getAttribute: (n) => (n === "data-href" ? "https://news.ycombinator.com/item?id=42" : null),
  };
  const url = extractCtrlClickLinkUrl(
    { type: "click", metaKey: true, button: 0, composedPath: () => [customRow] },
    { baseHref: "https://news.ycombinator.com/" },
  );
  assert.equal(url, "https://news.ycombinator.com/item?id=42");
});
