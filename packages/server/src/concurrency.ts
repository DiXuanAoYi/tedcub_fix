import crypto from "node:crypto";
import type { Context } from "hono";

/**
 * Optimistic concurrency & HTTP ETag helpers (RFC 9110).
 *
 * - Strong quoted ETags are derived deterministically from an entity's id + updatedAt
 *   (or explicit version hint / full JSON payload when updatedAt is unavailable).
 * - Clients may send either the standard `If-Match` HTTP header (supporting comma-separated
 *   tags, optional `W/` prefix, and `*`) OR `expectedUpdatedAt` / `expectedVersion` in the
 *   JSON request body.
 * - Requests carrying neither precondition pass cleanly (100% backward compatible).
 */

export function computeEntityEtag(
  entityId: string,
  versionHint?: string | number | null,
  fallbackPayload?: unknown,
): string {
  const basis =
    versionHint !== undefined && versionHint !== null && String(versionHint).trim() !== ""
      ? `${entityId}:${String(versionHint).trim()}`
      : `${entityId}:${JSON.stringify(fallbackPayload ?? "")}`;
  const hash = crypto.createHash("sha1").update(basis).digest("hex").slice(0, 12);
  return `"v1-${hash}"`;
}

function normalizeTagToken(raw: string): string {
  const trimmed = raw.trim();
  const withoutWeak = trimmed.startsWith("W/") || trimmed.startsWith("w/") ? trimmed.slice(2).trim() : trimmed;
  if (withoutWeak.startsWith("\"") && withoutWeak.endsWith("\"") && withoutWeak.length >= 2) {
    return withoutWeak;
  }
  return `"${withoutWeak}"`;
}

export interface PreconditionCheckResult {
  ok: boolean;
  reason?: "if_match" | "expected_updated_at" | "expected_version";
  expected?: string;
  currentEtag: string;
  currentUpdatedAt?: string;
}

export function checkConcurrencyPrecondition(params: {
  ifMatchHeader?: string | null;
  body?: Record<string, unknown> | null;
  currentEtag: string;
  currentUpdatedAt?: string;
}): PreconditionCheckResult {
  const { ifMatchHeader, body, currentEtag, currentUpdatedAt } = params;

  const rawIfMatch = typeof ifMatchHeader === "string" ? ifMatchHeader.trim() : "";
  if (rawIfMatch) {
    if (rawIfMatch === "*") {
      return { ok: true, currentEtag, currentUpdatedAt };
    }
    const candidates = rawIfMatch
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    const normalizedCurrent = normalizeTagToken(currentEtag);
    const matched = candidates.some((cand) => {
      if (cand === "*") return true;
      return normalizeTagToken(cand) === normalizedCurrent;
    });
    if (!matched) {
      return {
        ok: false,
        reason: "if_match",
        expected: rawIfMatch,
        currentEtag,
        currentUpdatedAt,
      };
    }
    return { ok: true, currentEtag, currentUpdatedAt };
  }

  const bodyExpectedUpdatedAt =
    body && typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt.trim() : "";
  if (bodyExpectedUpdatedAt && currentUpdatedAt && bodyExpectedUpdatedAt !== currentUpdatedAt) {
    return {
      ok: false,
      reason: "expected_updated_at",
      expected: bodyExpectedUpdatedAt,
      currentEtag,
      currentUpdatedAt,
    };
  }

  const bodyExpectedVersion =
    body && (typeof body.expectedVersion === "string" || typeof body.expectedVersion === "number")
      ? String(body.expectedVersion).trim()
      : "";
  if (bodyExpectedVersion) {
    const normalizedCurrent = normalizeTagToken(currentEtag);
    const normalizedExpected = normalizeTagToken(bodyExpectedVersion);
    const matchesUpdatedAt = Boolean(currentUpdatedAt && bodyExpectedVersion === currentUpdatedAt);
    if (!matchesUpdatedAt && normalizedExpected !== normalizedCurrent) {
      return {
        ok: false,
        reason: "expected_version",
        expected: bodyExpectedVersion,
        currentEtag,
        currentUpdatedAt,
      };
    }
  }

  return { ok: true, currentEtag, currentUpdatedAt };
}

export function setConcurrencyHeaders(c: Context, etag: string, updatedAt?: string): void {
  c.header("ETag", etag);
  c.header("Cache-Control", "no-store");
  if (updatedAt) {
    c.header("X-Entity-Version", updatedAt);
  }
}

export function buildConflictPayload(params: {
  entityLabel: string;
  check: PreconditionCheckResult;
  extra?: Record<string, unknown>;
}): Record<string, unknown> {
  return {
    error: `${params.entityLabel}已被其他窗口或客户端更新，请刷新后重试`,
    errorEn: `${params.entityLabel} was modified by another window or client; reload and retry`,
    code: "CONFLICT_PRECONDITION_FAILED",
    currentEtag: params.check.currentEtag,
    ...(params.check.currentUpdatedAt ? { currentUpdatedAt: params.check.currentUpdatedAt } : {}),
    ...(params.check.expected ? { expected: params.check.expected } : {}),
    ...(params.extra || {}),
  };
}
