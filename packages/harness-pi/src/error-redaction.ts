/**
 * Credential-safety helpers for error text and HTTP header values.
 *
 * `fetch` (undici) can throw a TypeError whose message echoes the offending header
 * value, e.g. `Headers.append: "Bearer sk-...\r\nX: y" is an invalid header value.`
 * when an API key is pasted with a line break. Such messages must never reach the
 * public channel-health `lastErrorMessage`, a turn banner, traces, or persisted chat.
 */

/** Header values must be non-empty single-line ISO-8859-1 (ByteString) with no controls. */
const INVALID_CREDENTIAL_CHAR_RE = /[\u0000-\u001f\u007f]|[^\u0000-\u00ff]/;

/**
 * True when a credential (API key, bearer token, ...) can be placed verbatim in an
 * HTTP header value without fetch rejecting it. Callers should fail with a generic
 * message that does not include the value when this returns false.
 */
export function isHeaderSafeCredential(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && !INVALID_CREDENTIAL_CHAR_RE.test(value);
}

/**
 * Removes credential material and control characters from an error message before it is
 * stored publicly or shown to a user.
 *
 * - Any explicitly supplied secret is replaced, including the trimmed form and each
 *   line/control-delimited fragment of it (fetch may split or truncate the echoed value).
 * - Generic `Bearer <token>` and common `sk-...`-style token shapes are redacted even when
 *   the caller could not pass the secret itself.
 * - CR/LF/NUL and other control characters are collapsed to single spaces.
 *
 * The function is idempotent and never includes the secret in its output.
 */
export function sanitizeErrorMessage(
  input: unknown,
  secrets: ReadonlyArray<string | null | undefined> = [],
): string {
  let text =
    typeof input === "string"
      ? input
      : input instanceof Error
        ? input.message
        : String(input ?? "");

  for (const raw of secrets) {
    if (typeof raw !== "string" || raw.length === 0) continue;
    const candidates = new Set<string>();
    for (const variant of [raw, raw.trim()]) {
      if (variant.length >= 4) candidates.add(variant);
      for (const fragment of variant.split(/[\u0000-\u001f\u007f]+/)) {
        const trimmed = fragment.trim();
        if (trimmed.length >= 4) candidates.add(trimmed);
      }
    }
    // Longest first so a fragment replacement never leaves the tail of a longer secret.
    for (const candidate of [...candidates].sort((a, b) => b.length - a.length)) {
      text = text.split(candidate).join("[REDACTED]");
    }
  }

  return text
    .replace(/\bBearer\s+[^\s"'<>]+/gi, "Bearer [REDACTED]")
    .replace(/\b(?:sk|pk|rk|ak)-[A-Za-z0-9_-]{6,}\b/g, "[REDACTED]")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
