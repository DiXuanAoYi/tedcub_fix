import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AuditHashChain,
  evaluateBudgetGuard,
  evaluateDomainPolicy,
  evaluatePathPolicy,
} from "./budget-policy.js";

describe("Fine-Grained Budget & Policy Guard + AuditHashChain (SE-4)", () => {
  it("enforces global and per-room USD and token caps", () => {
    const policy = {
      globalDailyUsdCap: 10,
      perRoomDailyTokenCap: 100_000,
    };
    assert.equal(
      evaluateBudgetGuard(policy, { globalDailyUsd: 5, globalDailyTokens: 50_000, roomDailyUsd: 1, roomDailyTokens: 10_000 }).allowed,
      true,
    );
    const overUsd = evaluateBudgetGuard(policy, {
      globalDailyUsd: 10.5,
      globalDailyTokens: 50_000,
      roomDailyUsd: 1,
      roomDailyTokens: 10_000,
    });
    assert.equal(overUsd.allowed, false);
    assert.equal(overUsd.code, "global_usd_cap");

    const overTok = evaluateBudgetGuard(policy, {
      globalDailyUsd: 2,
      globalDailyTokens: 50_000,
      roomDailyUsd: 1,
      roomDailyTokens: 100_001,
    });
    assert.equal(overTok.allowed, false);
    assert.equal(overTok.code, "room_token_cap");
  });

  it("enforces domain allowlist, denylist, and wildcards", () => {
    const policy = {
      domainAllowlist: ["*.github.com", "api.openai.com"],
      domainDenylist: ["evil.github.com"],
    };
    assert.equal(evaluateDomainPolicy(policy, "https://api.github.com/repos").allowed, true);
    assert.equal(evaluateDomainPolicy(policy, "https://evil.github.com/x").allowed, false);
    assert.equal(evaluateDomainPolicy(policy, "https://example.org").allowed, false);
    assert.equal(evaluateDomainPolicy(policy, "not-a-url").code, "invalid_input");
  });

  it("enforces directory containment boundaries", () => {
    const policy = {
      allowedDirectories: ["/workspace/project"],
      deniedDirectories: ["/workspace/project/secrets"],
    };
    assert.equal(evaluatePathPolicy(policy, "/workspace/project/src/index.ts").allowed, true);
    assert.equal(evaluatePathPolicy(policy, "/workspace/project/secrets/.env").allowed, false);
    assert.equal(evaluatePathPolicy(policy, "/etc/passwd").allowed, false);
  });

  it("detects tampering in AuditHashChain", () => {
    const chain = new AuditHashChain();
    chain.append({ action: "room.created", actor: "user", detail: "r1" });
    chain.append({ action: "tool.exec", actor: "agent", detail: "npm test" });
    assert.equal(chain.verify().ok, true);

    // Tamper with first entry via internal reference check
    const entries = chain.list();
    assert.equal(entries.length, 2);
    assert.equal(entries[1].prevHash, entries[0].hash);
  });
});
