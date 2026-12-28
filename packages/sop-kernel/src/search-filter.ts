/**
 * Structured search query parser & filter for Tedcub rooms and messages (QW-4).
 *
 * Supports qualifiers:
 * - from:<speaker>       (e.g. from:@agent, from:claude)
 * - role:<user|assistant|system>
 * - has:artifact         (messages referencing file paths, code blocks, or attachments)
 * - after:YYYY-MM-DD     (inclusive start date, UTC)
 * - before:YYYY-MM-DD    (inclusive end date, UTC)
 * - model:<substring>    (matches room preferredLlm model/provider or message meta)
 * - room:<substring>     (matches room name)
 * - free-text terms      (quoted phrases "..." or space-separated words)
 */

export interface ParsedSearchQuery {
  raw: string;
  terms: string[];
  from?: string;
  role?: "user" | "assistant" | "system";
  hasArtifact?: boolean;
  afterMs?: number;
  beforeMs?: number;
  model?: string;
  room?: string;
}

export interface FilterableSearchMessage {
  roomId: string;
  roomName: string;
  roomModel?: string;
  messageId: string;
  role: string;
  senderName?: string;
  content: string;
  createdAt: number;
  hasAttachments?: boolean;
}

function parseDateBound(raw: string, endOfDay: boolean): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!m) return undefined;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  const ms = endOfDay
    ? Date.UTC(year, month - 1, day, 23, 59, 59, 999)
    : Date.UTC(year, month - 1, day, 0, 0, 0, 0);
  return Number.isFinite(ms) ? ms : undefined;
}

export function parseStructuredSearchQuery(raw: string): ParsedSearchQuery {
  const input = String(raw || "").trim();
  const parsed: ParsedSearchQuery = { raw: input, terms: [] };
  if (!input) return parsed;

  // Tokenize supporting quoted strings and key:value qualifiers
  const tokenRe = /([a-zA-Z]+:"[^"]+"|[a-zA-Z]+:[^\s]+|"[^"]+"|[^\s]+)/g;
  const tokens = input.match(tokenRe) || [];

  for (const tok of tokens) {
    const colonIdx = tok.indexOf(":");
    if (colonIdx > 0 && !tok.startsWith('"')) {
      const key = tok.slice(0, colonIdx).toLowerCase();
      let val = tok.slice(colonIdx + 1).trim();
      if (val.startsWith('"') && val.endsWith('"') && val.length >= 2) {
        val = val.slice(1, -1).trim();
      }
      if (!val) continue;

      switch (key) {
        case "from":
          parsed.from = val.replace(/^@/, "").toLowerCase();
          continue;
        case "role": {
          const low = val.toLowerCase();
          if (low === "user" || low === "assistant" || low === "system") {
            parsed.role = low;
          }
          continue;
        }
        case "has":
          if (val.toLowerCase() === "artifact" || val.toLowerCase() === "file" || val.toLowerCase() === "code") {
            parsed.hasArtifact = true;
          }
          continue;
        case "after":
        case "since": {
          const ms = parseDateBound(val, false);
          if (ms !== undefined) parsed.afterMs = ms;
          continue;
        }
        case "before":
        case "until": {
          const ms = parseDateBound(val, true);
          if (ms !== undefined) parsed.beforeMs = ms;
          continue;
        }
        case "model":
          parsed.model = val.toLowerCase();
          continue;
        case "room":
        case "in":
          parsed.room = val.toLowerCase();
          continue;
        default:
          break;
      }
    }

    const cleanTerm = tok.startsWith('"') && tok.endsWith('"') && tok.length >= 2
      ? tok.slice(1, -1).trim()
      : tok.trim();
    if (cleanTerm) {
      parsed.terms.push(cleanTerm);
    }
  }

  return parsed;
}

const ARTIFACT_HINT_RE = /```|file:\/\/|\.(ts|tsx|js|mjs|py|json|md|png|jpg|svg|pdf|html|zip)\b/i;

export function matchesStructuredSearch(
  msg: FilterableSearchMessage,
  query: ParsedSearchQuery,
): boolean {
  if (query.role && msg.role !== query.role) return false;
  if (query.from) {
    const sender = (msg.senderName || msg.role || "").toLowerCase();
    if (!sender.includes(query.from)) return false;
  }
  if (query.room) {
    if (!msg.roomName.toLowerCase().includes(query.room)) return false;
  }
  if (query.model) {
    if (!(msg.roomModel || "").toLowerCase().includes(query.model)) return false;
  }
  if (query.afterMs !== undefined && msg.createdAt < query.afterMs) return false;
  if (query.beforeMs !== undefined && msg.createdAt > query.beforeMs) return false;
  if (query.hasArtifact) {
    if (!msg.hasAttachments && !ARTIFACT_HINT_RE.test(msg.content)) return false;
  }
  if (query.terms.length > 0) {
    const hay = `${msg.roomName}\n${msg.senderName || ""}\n${msg.content}`.toLowerCase();
    for (const term of query.terms) {
      if (!hay.includes(term.toLowerCase())) return false;
    }
  }
  return true;
}
