import type { TrailEntry } from "./types.js";

const INTERNAL_SAFE_MCP_SERVER_RE = /^(?:tedcub-memory|tedcub|sop-md|sop_md)$/i;

const LOCAL_ONLY_FILE_TOOL_RE =
  /^(?:read|view|write|edit|create|replace|multi_replace|patch|save|register_asset|register_logical_asset|write_to_file|read_file|write_file|edit_file|replace_file_content|multi_replace_file_content|list_dir|find_by_name|grep_search)$/i;

const ADVISORY_SAFE_TOOL_RE =
  /^(?:read_page|find|tabs_context|tab_close|tab_activate|wait|say|ping|read_console_messages|read_network_requests|form_input|computer|click|double_click|right_click|drag|type_text|press_key|hotkey|set_value|scroll|get_accessibility_tree|list_apps|list_windows|get_window_state|get_desktop_state|get_cursor_position|list_resources|read_resource|update_steps|update_focus|ask_question|manage_task|manage_subagents|schedule|search_web|run_workflow|search_chat_history|query_chat_dataset|get_hot_context|register_asset|register_logical_asset|update_sop_state|append_trail|tedcub_[a-z0-9_]+|sop_[a-z0-9_]+)$/i;

const BROWSER_NAV_TOOL_RE = /^(?:navigate|tab_new|open_url|open_browser_url|goto)$/i;
const BROWSER_SCRIPT_TOOL_RE = /^(?:javascript_eval|browser_batch|execute_browser_javascript)$/i;
const SHELL_TOOL_RE = /^(?:run_command|bash|shell|execute|terminal|exec)$/i;
const GENERIC_TOOL_NAME_RE = /^(?:|other|unknown|tool|action|operation)$/i;
const SHELL_NETWORK_CMD_RE =
  /^(?:(?:[a-z_][a-z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)\s+)*(?:env|nohup|time|timeout\s+\S+|nice\s+\S+|command|exec)\s+)*(?:curl|wget|http|xh|fetch|open|xdg-open|lynx|w3m|ab|wrk|hey|playwright|puppeteer|gh)\b/i;
const INLINE_SCRIPT_RUNNER_RE =
  /\b(?:node|tsx|python|python3|ruby|perl|php|deno|bun)\b[^\n]*?(?:\s-[a-z]*[ec]\b|\s--eval\b|<<)/i;
const INLINE_HTTP_CLIENT_RE =
  /\b(?:fetch\s*\(|axios\b|got\s*\(|undici\b|superagent\b|https?\.request\s*\(|https?\.get\s*\(|urllib\.request\b|requests\.(?:get|post|put|patch|delete|head|request)\s*\(|httpx\.|aiohttp\.|net::http\b|faraday\.|playwright\b|puppeteer\b)/i;

export const FILE_TOOL_RE =
  /^(?:read|view|write|edit|create|replace|multi_replace|patch|save|register_asset|write_to_file|read_file|write_file|edit_file|list_dir|find_by_name|grep_search|run_command|bash|shell)/i;

export function splitShellSegments(cmd: string): string[] {
  const segments: string[] = [];
  let cur = "";
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < cmd.length; i += 1) {
    const ch = cmd[i]!;
    const next = cmd[i + 1] || "";
    if (inSingle) {
      cur += ch;
      if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      cur += ch;
      if (ch === "\\" && i + 1 < cmd.length) {
        cur += cmd[i + 1]!;
        i += 1;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      cur += ch;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      cur += ch;
      continue;
    }
    if ((ch === "&" && next === "&") || (ch === "|" && next === "|")) {
      if (cur.trim()) segments.push(cur.trim());
      cur = "";
      i += 1;
      continue;
    }
    if (ch === ";" || ch === "|" || ch === "\n") {
      if (cur.trim()) segments.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) segments.push(cur.trim());
  return segments;
}

export function stripQuotedShellStrings(segment: string): string {
  let out = "";
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i]!;
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === "\\" && i + 1 < segment.length) {
        i += 1;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      out += " ";
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      out += " ";
      continue;
    }
    out += ch;
  }
  return out;
}

export function matchesDomainOrUrlTarget(textLower: string, slugLower: string): boolean {
  const escaped = slugLower.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Match explicit URL host containing the inhibited target (e.g. https://www.linkedin.com, https://old.reddit.com, https://forbidden-spam-channel.example.com)
  const urlHostRe = new RegExp(
    `https?:\\/\\/(?:[a-z0-9-]+\\.)*${escaped}(?:\\.[a-z0-9-]+|\\/|:\\d|$|\\s|["'\\)])`,
    "i",
  );
  return urlHostRe.test(textLower);
}

export function shellCommandTargetsInhibitedSlug(cmdText: string, tgt: string): boolean {
  const escaped = tgt.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const flagRe = new RegExp(
    `(?:--(?:target|channel|platform|endpoint|site|host|provider|dest)|\\b(?:target|channel|platform|endpoint)\\s*=)\\s*=*\\s*["']?${escaped}(?![a-z0-9_-])`,
    "i",
  );
  const segments = splitShellSegments(cmdText);
  const toCheck = segments.length > 0 ? segments : [cmdText];
  for (const seg of toCheck) {
    const segLower = seg.toLowerCase();
    // 1. Direct network / browser / open shell command targeting the inhibited domain URL (e.g. curl https://reddit.com/...)
    if (SHELL_NETWORK_CMD_RE.test(seg) && matchesDomainOrUrlTarget(segLower, tgt)) {
      return true;
    }
    // 2. Explicit CLI publishing/channel flag targeting the inhibited slug (e.g. --endpoint=legacy-spam-gateway, --target reddit)
    //    For inline script runners (`node -e '...'`, `python3 -c '...'`), ignore quoted test-fixture string bodies.
    const isInlineScript = INLINE_SCRIPT_RUNNER_RE.test(seg);
    const flagSurface = isInlineScript ? stripQuotedShellStrings(seg).toLowerCase() : segLower;
    if (flagRe.test(flagSurface)) {
      return true;
    }
    // 3. Inline script explicitly invoking an HTTP/browser client against the inhibited domain URL
    if (isInlineScript && INLINE_HTTP_CLIENT_RE.test(seg) && matchesDomainOrUrlTarget(segLower, tgt)) {
      return true;
    }
  }
  return false;
}

export function resolveEffectiveToolContext(
  toolName: string,
  args: Record<string, unknown>,
): {
  effectiveToolName: string;
  effectiveServerName: string;
  effectiveArgs: Record<string, unknown>;
  serializedArgsLower: string;
} {
  let effectiveToolName = toolName.trim();
  let effectiveServerName = "";
  let effectiveArgs: unknown = args;

  if (effectiveToolName === "call_mcp_tool") {
    const rawServer = args.ServerName ?? args.serverName ?? args.server_name ?? args.server;
    if (typeof rawServer === "string" && rawServer.trim()) {
      effectiveServerName = rawServer.trim();
    }
    const rawTool = args.ToolName ?? args.toolName ?? args.tool_name ?? args.name;
    if (typeof rawTool === "string" && rawTool.trim()) {
      effectiveToolName = rawTool.trim();
    }
    const rawNestedArgs = args.Arguments ?? args.arguments ?? args.args;
    if (rawNestedArgs !== undefined) {
      effectiveArgs = rawNestedArgs;
    }
  } else if (effectiveToolName.startsWith("mcp__")) {
    const parts = effectiveToolName.split("__");
    if (parts.length >= 3) {
      effectiveServerName = parts[1] || "";
      effectiveToolName = parts.slice(2).join("__");
    }
  } else if (effectiveToolName.includes(":")) {
    const idx = effectiveToolName.indexOf(":");
    effectiveServerName = effectiveToolName.slice(0, idx).trim();
    effectiveToolName = effectiveToolName.slice(idx + 1).trim();
  }

  const effectiveArgsObj =
    effectiveArgs && typeof effectiveArgs === "object" && !Array.isArray(effectiveArgs)
      ? (effectiveArgs as Record<string, unknown>)
      : {};

  // Defensive fallback: if an ACP/CLI permission event passed a generic kind ("other"/"")
  // while carrying a shell command payload, classify it as a shell tool rather than falling into blunt substring matching.
  if (
    GENERIC_TOOL_NAME_RE.test(effectiveToolName) &&
    typeof (effectiveArgsObj.CommandLine ?? effectiveArgsObj.command ?? effectiveArgsObj.cmd) === "string" &&
    String(effectiveArgsObj.CommandLine ?? effectiveArgsObj.command ?? effectiveArgsObj.cmd).trim().length > 0
  ) {
    effectiveToolName = "run_command";
  }

  return {
    effectiveToolName,
    effectiveServerName,
    effectiveArgs: effectiveArgsObj,
    serializedArgsLower: JSON.stringify(effectiveArgs ?? {}).toLowerCase(),
  };
}

export function extractHardInhibitedTargets(
  routing: { inhibited?: Array<{ target: string; status?: string; latest?: string }> } | undefined,
  fallbackTargets: string[] | undefined,
  trails: TrailEntry[],
): string[] {
  if (Array.isArray(routing?.inhibited) && routing.inhibited.length > 0) {
    return routing.inhibited
      .filter((r) => {
        if (typeof r.latest === "string" && /\[\d{4}-\d{2}-\d{2}\s+x\]/.test(r.latest)) {
          return true;
        }
        if (typeof r.status === "string" && /\b(?:HARD INHIBITED|OLD INHIBIT)\b/i.test(r.status)) {
          return true;
        }
        return false;
      })
      .map((r) => r.target);
  }
  const hardSet = new Set(trails.filter((t) => t.sign === "x").map((t) => t.target.toLowerCase()));
  if (hardSet.size > 0 && Array.isArray(fallbackTargets) && fallbackTargets.length > 0) {
    return fallbackTargets.filter((t) => hardSet.has(t.toLowerCase()));
  }
  return Array.from(new Set(trails.filter((t) => t.sign === "x").map((t) => t.target)));
}

export function matchesInhibitedTrailTarget(
  toolName: string,
  effectiveArgs: Record<string, unknown>,
  serializedArgsLower: string,
  rawTarget: string,
  serverName = "",
): boolean {
  const tgt = rawTarget.trim().toLowerCase();
  if (!tgt) return false;

  const isPathTarget = tgt.includes("/") || tgt.startsWith("~") || tgt.startsWith(".");

  // Internal Tedcub memory & SOP servers are strictly read/audit/state tools — never block on external platform slugs
  if (!isPathTarget && serverName && INTERNAL_SAFE_MCP_SERVER_RE.test(serverName)) {
    return false;
  }

  // Pure local file tools & read-only/internal/form-input tools should not be blocked by external social/channel slugs
  if (!isPathTarget && (LOCAL_ONLY_FILE_TOOL_RE.test(toolName) || ADVISORY_SAFE_TOOL_RE.test(toolName))) {
    return false;
  }

  // Unwrapped call_mcp_tool without resolved ToolName yet (partial streaming frame): never false-block on platform slugs
  if (!isPathTarget && toolName === "call_mcp_tool") {
    return false;
  }

  if (!isPathTarget && BROWSER_NAV_TOOL_RE.test(toolName)) {
    const urlStr = String(
      effectiveArgs.url ?? effectiveArgs.Url ?? effectiveArgs.uri ?? effectiveArgs.href ?? "",
    ).toLowerCase();
    if (!urlStr) return false;
    return matchesDomainOrUrlTarget(urlStr, tgt);
  }

  if (!isPathTarget && BROWSER_SCRIPT_TOOL_RE.test(toolName)) {
    // Allow operating on legitimate websites (e.g., filling a "linkedin" field on workatastartup.com with GitHub URL);
    // only block if the browser script explicitly navigates/fetches the inhibited platform domain itself.
    return matchesDomainOrUrlTarget(serializedArgsLower, tgt);
  }

  if (!isPathTarget && SHELL_TOOL_RE.test(toolName)) {
    const cmdText = String(
      effectiveArgs.CommandLine ??
        effectiveArgs.command ??
        effectiveArgs.cmd ??
        effectiveArgs.target ??
        serializedArgsLower,
    );
    return shellCommandTargetsInhibitedSlug(cmdText, tgt);
  }

  if (/^[a-z0-9][a-z0-9._-]*$/.test(tgt)) {
    const escaped = tgt.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // Short slugs (<=3 chars, e.g. `hn`) require strict identifier/domain boundary (not inside `technology` or `probe_hn_zed.py`)
    const rx =
      tgt.length <= 3
        ? new RegExp(`(?<![a-z0-9_-])${escaped}(?![a-z0-9_-])`, "i")
        : new RegExp(`(?<![a-z0-9_])${escaped}(?![a-z0-9_])`, "i");
    return rx.test(serializedArgsLower);
  }

  return serializedArgsLower.includes(tgt);
}

export function extractCandidatePathsFromToolArgs(args: Record<string, unknown>): string[] {
  const candidatePaths: string[] = [];
  for (const key of [
    "path",
    "file",
    "filePath",
    "AbsolutePath",
    "Path",
    "TargetFile",
    "DirectoryPath",
    "SearchPath",
  ]) {
    const val = args[key];
    if (typeof val === "string" && val.trim()) {
      candidatePaths.push(val.trim());
    }
  }
  if (Array.isArray(args.paths)) {
    for (const item of args.paths) {
      if (typeof item === "string" && item.trim()) {
        candidatePaths.push(item.trim());
      }
    }
  }
  return Array.from(new Set(candidatePaths));
}
