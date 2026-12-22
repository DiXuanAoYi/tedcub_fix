import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildConflictPayload,
  checkConcurrencyPrecondition,
  computeEntityEtag,
} from "./concurrency.js";

test("computeEntityEtag produces deterministic strong quoted ETag", () => {
  const a = computeEntityEtag("room_1", "2026-12-22T01:00:00.000Z");
  const b = computeEntityEtag("room_1", "2026-12-22T01:00:00.000Z");
  const c = computeEntityEtag("room_1", "2026-12-22T02:00:00.000Z");
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^"v1-[0-9a-f]{12}"$/);
});

test("checkConcurrencyPrecondition supports If-Match, weak tags, list, wildcard and backward compatibility", () => {
  const currentEtag = computeEntityEtag("tpl_1", "2026-12-22T01:00:00.000Z");
  const currentUpdatedAt = "2026-12-22T01:00:00.000Z";

  assert.equal(
    checkConcurrencyPrecondition({ currentEtag, currentUpdatedAt }).ok,
    true,
  );
  assert.equal(
    checkConcurrencyPrecondition({ ifMatchHeader: "*", currentEtag, currentUpdatedAt }).ok,
    true,
  );
  assert.equal(
    checkConcurrencyPrecondition({ ifMatchHeader: currentEtag, currentEtag, currentUpdatedAt }).ok,
    true,
  );
  assert.equal(
    checkConcurrencyPrecondition({
      ifMatchHeader: `W/"other", W/${currentEtag}`,
      currentEtag,
      currentUpdatedAt,
    }).ok,
    true,
  );

  const mismatch = checkConcurrencyPrecondition({
    ifMatchHeader: '"v1-000000000000"',
    currentEtag,
    currentUpdatedAt,
  });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.reason, "if_match");

  const payload = buildConflictPayload({ entityLabel: "模板", check: mismatch });
  assert.equal(payload.code, "CONFLICT_PRECONDITION_FAILED");
  assert.equal(payload.currentEtag, currentEtag);
  assert.equal(payload.currentUpdatedAt, currentUpdatedAt);
});

test("checkConcurrencyPrecondition enforces expectedUpdatedAt and expectedVersion body fields", () => {
  const currentEtag = computeEntityEtag("wf_1", "2026-12-22T05:00:00.000Z");
  const currentUpdatedAt = "2026-12-22T05:00:00.000Z";

  assert.equal(
    checkConcurrencyPrecondition({
      body: { expectedUpdatedAt: currentUpdatedAt },
      currentEtag,
      currentUpdatedAt,
    }).ok,
    true,
  );
  const badTs = checkConcurrencyPrecondition({
    body: { expectedUpdatedAt: "2026-12-22T04:00:00.000Z" },
    currentEtag,
    currentUpdatedAt,
  });
  assert.equal(badTs.ok, false);
  assert.equal(badTs.reason, "expected_updated_at");

  assert.equal(
    checkConcurrencyPrecondition({
      body: { expectedVersion: currentEtag },
      currentEtag,
      currentUpdatedAt,
    }).ok,
    true,
  );
  const badVer = checkConcurrencyPrecondition({
    body: { expectedVersion: '"v1-deadbeef0000"' },
    currentEtag,
    currentUpdatedAt,
  });
  assert.equal(badVer.ok, false);
  assert.equal(badVer.reason, "expected_version");
});
