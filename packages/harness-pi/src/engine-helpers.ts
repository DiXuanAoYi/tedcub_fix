/**
 * Pure helpers split out of harness-pi engine.ts (P6 结构治理).
 * No class state, no kernel/engine access — safe to unit-test in isolation.
 */
import os from "node:os";
import path from "node:path";
import type { Message } from "@earendil-works/pi-ai";
import type { ChatAttachment, ChatMessage } from "@chat-sop/sop-kernel";
import type { ToolCapability } from "@chat-sop/harness-auth";
import {
  isApiProtocol,
  isClientCompatibilityProfile,
  isValidApiVersion,
  type ApiProtocol,
  type ProviderModuleConfig,
} from "@chat-sop/provider-plugins";
import {
  normalizeModelMetadata,
  sanitizeCustomHeaders,
  toPiProtocolBinding,
} from "./model-gateway.js";

export function pickConnectionFields(source: {
  apiProtocol?: unknown;
  apiVersion?: unknown;
  clientCompatibility?: unknown;
  headers?: unknown;
  modelMetadata?: unknown;
}): Partial<ProviderModuleConfig> {
  const out: Partial<ProviderModuleConfig> = {};
  if (isApiProtocol(source.apiProtocol)) out.apiProtocol = source.apiProtocol;
  if (typeof source.apiVersion === "string") {
    const version = source.apiVersion.trim();
    if (isValidApiVersion(version)) out.apiVersion = version;
  }
  if (isClientCompatibilityProfile(source.clientCompatibility)) {
    out.clientCompatibility = source.clientCompatibility;
  }
  if (source.headers && typeof source.headers === "object" && !Array.isArray(source.headers)) {
    const sanitized = sanitizeCustomHeaders(source.headers);
    if (Object.keys(sanitized.headers).length > 0) out.headers = sanitized.headers;
  }
  const metadata = normalizeModelMetadata(source.modelMetadata);
  if (metadata) out.modelMetadata = metadata;
  return out;
}

export function toPiHistory(
  windowMessages: ChatMessage[],
  currentUserMsgId: string,
  apiProtocol: ApiProtocol,
  resolveUploadPath?: (storageName: string) => string | null,
): Message[] {
  const history: Message[] = [];
  const binding = toPiProtocolBinding(apiProtocol);
  for (const msg of windowMessages) {
    if (msg.id === currentUserMsgId) continue;
    if (msg.role === "user") {
      history.push({
        role: "user",
        content: buildPromptTextWithAttachments(msg.content, msg.attachments, resolveUploadPath),
        timestamp: Date.parse(msg.createdAt) || Date.now(),
      });
    } else if (msg.role === "assistant") {
      history.push({
        role: "assistant",
        content: [{ type: "text", text: msg.content }],
        api: binding.api,
        provider: binding.provider,
        model: "history",
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: "stop",
        timestamp: Date.parse(msg.createdAt) || Date.now(),
      });
    }
  }
  return history;
}

export function buildPromptTextWithAttachments(
  userText: string,
  attachments?: ChatAttachment[],
  resolveUploadPath?: (storageName: string) => string | null,
): string {
  if (!attachments || attachments.length === 0) return userText;
  const blocks = attachments.map((a) => {
    const localPath =
      (typeof a.localPath === "string" && a.localPath.trim() ? a.localPath.trim() : null) ||
      (a.storageName && resolveUploadPath ? resolveUploadPath(a.storageName) : null);
    const pathHint = localPath ? ` · 本地路径: ${localPath}` : "";
    if (a.kind === "folder") {
      return `[文件夹路径: ${a.name}${pathHint}]`;
    }
    const kbPart = a.size > 0 ? `, ${Math.max(1, Math.round(a.size / 1024))}KB` : "";
    if (a.kind === "image") {
      return `[图片附件: ${a.name} (${a.mimeType}${kbPart}${pathHint})]`;
    }
    const excerpt = a.textExcerpt?.trim()
      ? `\n--- 文件内容摘录 (${a.name}) ---\n${a.textExcerpt.trim().slice(0, 3000)}\n--- 结束 ---`
      : "";
    return `[文件附件: ${a.name} (${a.mimeType || "file"}${kbPart}${pathHint})]${excerpt}`;
  });
  return [userText, "", ...blocks].filter(Boolean).join("\n");
}

export function expandPathForAuth(rawPath: string, baseDir?: string): string {
  const trimmed = rawPath.trim();
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.resolve(os.homedir(), trimmed.slice(2));
  }
  return baseDir ? path.resolve(baseDir, trimmed) : path.resolve(trimmed);
}

export function resolvePiToolCapabilityAndPaths(
  toolName: string,
  args: Record<string, unknown>,
  baseDir?: string,
): { capability: ToolCapability; targetPaths?: string[]; command?: string } {
  const rawPath =
    typeof args.path === "string" && args.path.trim()
      ? expandPathForAuth(args.path, baseDir)
      : undefined;
  if (toolName === "run_command") {
    // Same bash gate external CLI agents go through: command rules + sensitive-path firewall + approvals.
    const cwd =
      typeof args.cwd === "string" && args.cwd.trim()
        ? expandPathForAuth(args.cwd, baseDir)
        : undefined;
    return {
      capability: "bash",
      command: typeof args.command === "string" ? args.command : "",
      targetPaths: cwd ? [cwd] : undefined,
    };
  }
  if (toolName === "dispatch_subagent") {
    const tasks = Array.isArray(args.tasks) ? args.tasks : [];
    const hasWorker = tasks.some(
      (t) => t && typeof t === "object" && (t as { role?: unknown }).role === "worker",
    );
    const hasVerify = tasks.some(
      (t) => t && typeof t === "object" && (t as { role?: unknown }).role === "verify",
    );
    if (hasWorker) return { capability: "edit" };
    if (hasVerify) return { capability: "bash" };
    return { capability: "read" };
  }
  if (
    toolName === "run_channel_action" ||
    toolName === "execute_channel_action" ||
    toolName === "tedcub_browser_control"
  ) {
    return { capability: "web" };
  }
  if (
    toolName === "tedcub_desktop_control" ||
    toolName === "tedcub_ios_sim_device" ||
    toolName === "tedcub_ios_sim_control" ||
    toolName === "tedcub_ios_sim_screenshot" ||
    toolName === "tedcub_restart_core"
  ) {
    return { capability: "bash" };
  }
  if (toolName === "tedcub_schedule") {
    const action = typeof args.action === "string" ? args.action.trim().toLowerCase() : "";
    if (action === "list") {
      return { capability: "read" };
    }
    return { capability: "edit" };
  }
  if (
    toolName === "write_file" ||
    toolName === "edit_file" ||
    toolName === "append_trail" ||
    toolName === "sop_backprop" ||
    toolName === "tedcub_append_trail" ||
    toolName === "tedcub_sop_backprop" ||
    toolName === "tedcub_update_sop_state" ||
    toolName === "tedcub_sop_update_run" ||
    toolName === "tedcub_register_asset" ||
    toolName === "tedcub_register_logical_asset"
  ) {
    return { capability: "edit", targetPaths: rawPath ? [rawPath] : undefined };
  }
  if (toolName === "read_file" || toolName === "list_dir") {
    return { capability: "read", targetPaths: rawPath ? [rawPath] : undefined };
  }
  if (
    toolName === "sop_hub_search" ||
    toolName === "sop_hub_read_node" ||
    toolName === "sop_validate_graph" ||
    toolName === "ask_user_question" ||
    toolName === "update_plan" ||
    toolName === "tedcub_get_hot_context" ||
    toolName === "tedcub_search_chat_history" ||
    toolName === "tedcub_query_chat_dataset" ||
    toolName === "tedcub_workspace"
  ) {
    return { capability: "read" };
  }
  return { capability: "mcp" };
}

export const COMPACT_DISCLAIMER_LINE_RE =
  /^\s*(?:[-*>•💡⚠️📌📝]\s*)*(?:\*\*(?:提示|注意|建议|注|Note|Tip|Reminder)[：:]?\*\*\s*|(?:提示|注意|建议|注|Note|Tip|Reminder)[：:]\s*)?[^\n]*(?:(?:建议|请|可以|推荐|执行|运行|输入|使用|consider|recommend|please|try|run|execute)[^\n]{0,36}`?\/compact`?|压缩上下文|压缩会话|压缩对话历史|新开(?:一个)?(?:会话|对话)[^\n]{0,20}(?:上下文|token)|start(?:ing)? a (?:new|fresh) (?:chat|session|conversation)[^\n]{0,25}(?:context|compact))[^\n]*$/i;

/**
 * Strips unsolicited trailing UX disclaimers advising the user to run `/compact` or open a new session,
 * without disturbing any legitimate mid-message code or technical discussion.
 */
export function stripContextCompactDisclaimers(text: string): string {
  if (!text) return text;
  const lines = text.split("\n");
  let end = lines.length;
  let strippedAny = false;
  while (end > 0) {
    const line = lines[end - 1];
    const trimmed = line.trim();
    if (!trimmed) {
      end -= 1;
      continue;
    }
    if (COMPACT_DISCLAIMER_LINE_RE.test(trimmed)) {
      end -= 1;
      strippedAny = true;
      continue;
    }
    if (strippedAny && /^[-*_]{3,}$/.test(trimmed)) {
      end -= 1;
      continue;
    }
    break;
  }
  if (!strippedAny) return text;
  return lines.slice(0, end).join("\n").trimEnd();
}
