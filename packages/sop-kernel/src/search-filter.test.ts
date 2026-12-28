import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { matchesStructuredSearch, parseStructuredSearchQuery } from "./search-filter.js";

describe("Structured Search Filter (QW-4)", () => {
  it("parses qualifiers, dates, quoted phrases, and free-text terms", () => {
    const q = parseStructuredSearchQuery(
      'from:@Claude role:assistant has:artifact after:2026-12-01 before:2026-12-31 model:sonnet "deploy gate" bug',
    );
    assert.equal(q.from, "claude");
    assert.equal(q.role, "assistant");
    assert.equal(q.hasArtifact, true);
    assert.equal(q.model, "sonnet");
    assert.ok(typeof q.afterMs === "number");
    assert.ok(typeof q.beforeMs === "number");
    assert.deepEqual(q.terms, ["deploy gate", "bug"]);
  });

  it("ignores malformed dates without throwing", () => {
    const q = parseStructuredSearchQuery("after:not-a-date before:2026-99-99 hello");
    assert.equal(q.afterMs, undefined);
    assert.equal(q.beforeMs, undefined);
    assert.deepEqual(q.terms, ["hello"]);
  });

  it("matches and rejects messages accurately across all qualifiers", () => {
    const q = parseStructuredSearchQuery("from:agent has:artifact after:2026-12-10 model:claude release");
    const goodMsg = {
      roomId: "r1",
      roomName: "Release Room",
      roomModel: "anthropic/claude-sonnet",
      messageId: "m1",
      role: "assistant",
      senderName: "Agent Alpha",
      content: "Completed release build in `packages/server/dist/server.mjs`",
      createdAt: Date.UTC(2026, 11, 15, 10, 0, 0),
    };
    assert.equal(matchesStructuredSearch(goodMsg, q), true);
    assert.equal(matchesStructuredSearch({ ...goodMsg, createdAt: Date.UTC(2026, 11, 1) }, q), false);
    assert.equal(matchesStructuredSearch({ ...goodMsg, content: "just plain chat release" }, q), false);
    assert.equal(matchesStructuredSearch({ ...goodMsg, roomModel: "ollama/llama3" }, q), false);
  });
});
