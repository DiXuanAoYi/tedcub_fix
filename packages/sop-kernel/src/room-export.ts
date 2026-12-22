import type { ChatAttachment, ChatDatasetRecord, VirtualRoom } from "./types.js";

export type RoomExportFormat = "markdown" | "html" | "json";

export interface RoomExportOptions {
  /** Include system/internal messages (default false). */
  includeSystem?: boolean;
  /** Locale for section labels (default "zh-CN"). */
  locale?: "zh-CN" | "en";
}

/**
 * Produces a filesystem-safe download filename stem (preserving Chinese/ASCII characters).
 */
export function sanitizeExportFileName(raw: string, fallback = "tedcub-chat"): string {
  const cleaned = String(raw || "")
    .trim()
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, "_")
    .replace(/\s+/g, "-")
    .replace(/\.+$/g, "")
    .trim();
  const clipped = cleaned.slice(0, 64).replace(/^-+|-+$/g, "");
  return clipped || fallback;
}

function escapeHtml(raw: string): string {
  return String(raw || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatIsoTime(iso?: string): string {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso;
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatAttachmentsMarkdown(attachments?: ChatAttachment[]): string {
  if (!attachments || attachments.length === 0) return "";
  const items = attachments.map((att) => {
    const label = att.kind === "image" ? "🖼" : att.kind === "folder" ? "📁" : "📎";
    return `- ${label} \`${att.name || "attachment"}\``;
  });
  return `\n\n${items.join("\n")}`;
}

function filterExportMessages(
  messages: ChatDatasetRecord[],
  includeSystem: boolean,
): ChatDatasetRecord[] {
  return messages.filter((m) => {
    if (!includeSystem && m.role === "system") return false;
    return true;
  });
}

function resolveSpeakerLabel(
  msg: ChatDatasetRecord,
  isZh: boolean,
): string {
  if (msg.role === "user") return isZh ? "用户" : "User";
  if (msg.role === "system") return isZh ? "系统" : "System";
  return msg.personaName?.trim() || (isZh ? "助手" : "Assistant");
}

/**
 * Formats a room's full conversation transcript as clean, portable Markdown.
 */
export function formatRoomExportMarkdown(
  room: Pick<VirtualRoom, "id" | "name" | "kind" | "description">,
  messages: ChatDatasetRecord[],
  options: RoomExportOptions = {},
): string {
  const isZh = (options.locale || "zh-CN") !== "en";
  const rows = filterExportMessages(messages, Boolean(options.includeSystem));
  const exportedAt = formatIsoTime(new Date().toISOString());

  const headerLines = [
    `# ${room.name || room.id}`,
    "",
    isZh
      ? `> 导出时间：${exportedAt} · 会话类型：${room.kind === "group" ? "群聊" : "单聊"} · 消息数：${rows.length}`
      : `> Exported: ${exportedAt} · Type: ${room.kind === "group" ? "Group" : "Direct"} · Messages: ${rows.length}`,
  ];
  if (room.description?.trim()) {
    headerLines.push(
      isZh ? `> 备注：${room.description.trim()}` : `> Notes: ${room.description.trim()}`,
    );
  }
  headerLines.push("", "---", "");

  if (rows.length === 0) {
    headerLines.push(isZh ? "_（暂无可导出的对话记录）_" : "_(No messages to export)_");
    return `${headerLines.join("\n")}\n`;
  }

  let prevSeg = "";
  const bodyBlocks: string[] = [];
  for (const msg of rows) {
    if (msg.segmentId && msg.segmentId !== prevSeg) {
      if (prevSeg) {
        bodyBlocks.push(`---\n\n*${isZh ? `分段 ${msg.segmentId}` : `Segment ${msg.segmentId}`}*`);
      }
      prevSeg = msg.segmentId;
    }
    const speaker = resolveSpeakerLabel(msg, isZh);
    const time = formatIsoTime(msg.createdAt);
    const heading = time ? `### ${speaker} · ${time}` : `### ${speaker}`;
    const content = (msg.content || "").trim() || (isZh ? "（空内容）" : "(empty)");
    const attBlock = formatAttachmentsMarkdown(msg.attachments);
    bodyBlocks.push(`${heading}\n\n${content}${attBlock}`);
  }

  return `${headerLines.join("\n")}${bodyBlocks.join("\n\n")}\n`;
}

/**
 * Formats a room's full conversation transcript as a self-contained HTML file
 * with zero external CDN dependencies and automatic light/dark theming.
 */
export function formatRoomExportHtml(
  room: Pick<VirtualRoom, "id" | "name" | "kind" | "description">,
  messages: ChatDatasetRecord[],
  options: RoomExportOptions = {},
): string {
  const isZh = (options.locale || "zh-CN") !== "en";
  const rows = filterExportMessages(messages, Boolean(options.includeSystem));
  const title = escapeHtml(room.name || room.id);
  const exportedAt = escapeHtml(formatIsoTime(new Date().toISOString()));
  const kindLabel = isZh
    ? room.kind === "group"
      ? "群聊"
      : "单聊"
    : room.kind === "group"
      ? "Group"
      : "Direct";
  const descHtml = room.description?.trim()
    ? `<p class="desc">${escapeHtml(room.description.trim())}</p>`
    : "";

  const messageHtml =
    rows.length === 0
      ? `<p class="empty">${isZh ? "暂无可导出的对话记录。" : "No messages to export."}</p>`
      : rows
          .map((msg) => {
            const roleClass =
              msg.role === "user" ? "user" : msg.role === "system" ? "system" : "assistant";
            const speaker = escapeHtml(resolveSpeakerLabel(msg, isZh));
            const time = escapeHtml(formatIsoTime(msg.createdAt));
            const body = escapeHtml(msg.content || "");
            const atts =
              msg.attachments && msg.attachments.length > 0
                ? `<div class="atts">${msg.attachments
                    .map((a) => `<span class="att">${escapeHtml(a.name || "attachment")}</span>`)
                    .join("")}</div>`
                : "";
            return `<article class="msg ${roleClass}">
  <header class="msg-meta"><span class="speaker">${speaker}</span><span class="time">${time}</span></header>
  <div class="msg-body">${body}</div>${atts}
</article>`;
          })
          .join("\n");

  return `<!doctype html>
<html lang="${isZh ? "zh-CN" : "en"}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title} · Tedcub Export</title>
<style>
  :root { color-scheme: light dark; --bg:#f8fafc; --card:#fff; --text:#0f172a; --muted:#64748b; --border:#e2e8f0; --user:#eff6ff; --user-border:#bfdbfe; --sys:#f1f5f9; }
  @media (prefers-color-scheme: dark) {
    :root { --bg:#0b1220; --card:#111827; --text:#e2e8f0; --muted:#94a3b8; --border:#1f2937; --user:#172554; --user-border:#1d4ed8; --sys:#1e293b; }
  }
  * { box-sizing: border-box; }
  body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif; background:var(--bg); color:var(--text); line-height:1.65; }
  main { max-width:860px; margin:0 auto; padding:32px 20px 64px; }
  .doc-header { border-bottom:1px solid var(--border); padding-bottom:16px; margin-bottom:24px; }
  .doc-header h1 { margin:0 0 6px; font-size:22px; }
  .meta { margin:0; color:var(--muted); font-size:13px; }
  .desc { margin:6px 0 0; color:var(--muted); font-size:13px; }
  .msg { background:var(--card); border:1px solid var(--border); border-radius:14px; padding:14px 16px; margin-bottom:12px; }
  .msg.user { background:var(--user); border-color:var(--user-border); }
  .msg.system { background:var(--sys); font-size:13px; }
  .msg-meta { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:6px; font-size:12px; color:var(--muted); }
  .speaker { font-weight:600; color:var(--text); }
  .msg-body { white-space:pre-wrap; word-break:break-word; font-size:14px; }
  .atts { margin-top:8px; display:flex; flex-wrap:wrap; gap:6px; }
  .att { font-size:12px; padding:2px 8px; border-radius:999px; border:1px solid var(--border); color:var(--muted); }
  .empty { color:var(--muted); font-style:italic; }
</style>
</head>
<body>
<main>
  <header class="doc-header">
    <h1>${title}</h1>
    <p class="meta">${isZh ? `导出时间：${exportedAt} · ${kindLabel} · ${rows.length} 条消息` : `Exported: ${exportedAt} · ${kindLabel} · ${rows.length} messages`}</p>
    ${descHtml}
  </header>
  ${messageHtml}
</main>
</body>
</html>
`;
}
