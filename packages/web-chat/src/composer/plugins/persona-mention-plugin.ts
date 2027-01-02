import type { Persona, VirtualRoom } from "../../api";
import { filterWorkspaceFiles, filterWorkspaceFolders } from "../../utils/composer-assists";
import type {
  ComposerHighlightSpan,
  ComposerPluginContext,
  ComposerSuggestion,
  ComposerTriggerMatch,
  ComposerTriggerPlugin,
} from "../types";

const MENTION_BOUNDARY_CHAR = /[\s，。！？,.;:：()（）]/;

function maskCodeSpansPreserveOffsets(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, (m) => " ".repeat(m.length))
    .replace(/`[^`\n]*`/g, (m) => " ".repeat(m.length));
}

function extractShortName(fullName: string): string {
  const cleaned = fullName.trim();
  const parts = cleaned.split(/\s*[·•・|\-—/]\s*/);
  return (parts[0] || cleaned).trim() || cleaned;
}

interface RecentMentionEntry {
  kind: "direct" | "group";
  persona?: Persona;
  room: VirtualRoom;
  fullName: string;
  shortName: string;
  updatedTs: number;
  pinnedTs: number;
  isPinned: boolean;
  isRunning: boolean;
}

function collectRecentMentionTargets(
  rooms: VirtualRoom[],
  runningRoomIds?: string[],
): RecentMentionEntry[] {
  const runningSet = new Set(runningRoomIds || []);
  const seenPersonaIds = new Set<string>();
  const seenRoomIds = new Set<string>();
  const entries: RecentMentionEntry[] = [];

  for (const room of rooms) {
    if (room.archived || room.deletedAt) continue;
    if (seenRoomIds.has(room.id)) continue;

    const updatedTs = Date.parse(room.updatedAt || room.createdAt || "") || 0;
    const isPinned = Boolean(room.pinned);
    const pinnedTs = Math.max(updatedTs, Date.parse(room.pinnedAt || "") || 0);
    // Only mark live streaming/active turns as `运行中` (not stale SOP runState.status)
    const isRunning = runningSet.has(room.id);

    if (room.kind === "group") {
      const groupName = (room.name || "").trim();
      if (!groupName) continue;
      seenRoomIds.add(room.id);
      entries.push({
        kind: "group",
        room,
        fullName: groupName,
        shortName: extractShortName(groupName),
        updatedTs,
        pinnedTs,
        isPinned,
        isRunning,
      });
      continue;
    }

    if (room.kind !== "direct") continue;
    // Exclude auto-spawned ephemeral squad sub-rooms unless pinned or explicitly opened
    if (!isPinned && room.parentGroupId && !room.userInitiatedDirect) continue;
    const primary =
      room.personas.find((p) => p.id === room.primaryPersonaId) || room.personas[0];
    if (!primary) continue;
    if (primary.profileInitialized === false || primary.name === "新搭档" || primary.name === "New Partner") {
      continue;
    }
    if (
      !isPinned &&
      primary.inContacts !== true &&
      (primary.id.startsWith("persona_host_") ||
        (primary.systemPrompt || "").includes("<!-- tedcub:squad-delegate -->"))
    ) {
      continue;
    }
    if (seenPersonaIds.has(primary.id)) continue;
    seenPersonaIds.add(primary.id);
    seenRoomIds.add(room.id);

    entries.push({
      kind: "direct",
      persona: primary,
      room,
      fullName: primary.name,
      shortName: extractShortName(primary.name),
      updatedTs,
      pinnedTs,
      isPinned,
      isRunning,
    });
  }

  // Pinned rooms ALWAYS stay anchored at the top, followed by live-running rooms, then recent activity
  entries.sort((a, b) => {
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
    if (a.isRunning !== b.isRunning) return a.isRunning ? -1 : 1;
    if (a.isPinned && b.isPinned && b.pinnedTs !== a.pinnedTs) {
      return b.pinnedTs - a.pinnedTs;
    }
    return b.updatedTs - a.updatedTs;
  });
  return entries;
}

/**
 * Context references (`@终端输出` / `@git diff` / `@历史消息` / `@网页 URL`).
 * The actual content is fetched by ChatComposer when the item is picked — the plugin only
 * advertises the entries so they show up in the same `@` popup as partners and files.
 * `id` prefix `ctx:` is the contract ChatComposer checks before inserting.
 */
export const CONTEXT_REF_ITEMS: Array<{
  id: "ctx:terminal" | "ctx:gitdiff" | "ctx:history" | "ctx:url" | "ctx:workspace";
  label: string;
  sublabel: string;
  avatar: string;
  keywords: string[];
}> = [
  {
    id: "ctx:terminal",
    label: "终端输出",
    sublabel: "引用最近一次终端会话的真实输出",
    avatar: "💻",
    keywords: ["终端", "终端输出", "terminal", "shell", "命令输出", "@terminal"],
  },
  {
    id: "ctx:gitdiff",
    label: "git diff",
    sublabel: "引用工作区未提交的 git 变更（含未跟踪文件清单）",
    avatar: "🌿",
    keywords: ["git", "diff", "gitdiff", "变更", "改动", "未提交", "@git", "@diff"],
  },
  {
    id: "ctx:workspace",
    label: "工作区",
    sublabel: "引用当前工作区的目录结构与文件概览",
    avatar: "🗂️",
    keywords: ["工作区", "目录", "结构", "workspace", "files", "tree", "@workspace"],
  },
  {
    id: "ctx:history",
    label: "历史消息",
    sublabel: "搜索本会话历史消息并引用为上下文",
    avatar: "🕘",
    keywords: ["历史", "历史消息", "history", "搜索", "聊天记录", "@history"],
  },
  {
    id: "ctx:url",
    label: "网页 URL",
    sublabel: "抓取网页正文并引用（输入链接后自动提取文本）",
    avatar: "🌐",
    keywords: ["网页", "url", "链接", "link", "web", "@url", "http"],
  },
];

export function filterContextRefItems(query: string): ComposerSuggestion[] {
  const q = String(query || "")
    .trim()
    .replace(/^@/, "")
    .toLowerCase();
  const items = CONTEXT_REF_ITEMS.filter((item) => {
    if (!q) return true;
    if (item.label.toLowerCase().includes(q)) return true;
    return item.keywords.some((k) => {
      const kw = k.toLowerCase();
      return kw.includes(q) || q.includes(kw);
    });
  });
  return items.map((item) => ({
    id: item.id,
    label: item.label,
    // Placeholder text; ChatComposer intercepts `ctx:*` ids and replaces the trigger with fetched content.
    insertText: `@${item.label} `,
    sublabel: item.sublabel,
    avatar: item.avatar,
    badge: "上下文引用",
    searchText: item.keywords.join(" "),
    disableMultiSelect: true,
  }));
}

export const personaMentionPlugin: ComposerTriggerPlugin = {
  id: "persona-mention",
  trigger: "@",
  headerText: "@ 搭档接入摘要 / 文件名补全 / @终端 · @git diff · @历史 · @网页 引用上下文",
  headerTextEn: "Select partners · files · @terminal / @git diff / @history / @url context refs",
  multiSelect: true,
  emptyText: (query) =>
    query
      ? `未找到名为「${query}」的搭档或群聊`
      : "先聊出几位搭档或协作群后，输入 @ 即可随时引入近期摘要",

  match(beforeCaret: string, caretIndex: number): ComposerTriggerMatch | null {
    const m = beforeCaret.match(/(?:^|[\s，。！？,.;:：()（）])@([^\s@]{0,64})$/);
    if (!m) return null;
    const query = m[1] || "";
    const tokenLen = query.length + 1; // "@" + query
    return {
      pluginId: this.id,
      trigger: "@",
      startIndex: caretIndex - tokenLen,
      query,
    };
  },

  getSuggestions(rawQuery: string, ctx: ComposerPluginContext): ComposerSuggestion[] {
    const q = rawQuery.trim().toLowerCase();
    const list: ComposerSuggestion[] = [];
    const addedPersonaIds = new Set<string>();

    const recentEntries = collectRecentMentionTargets(ctx.rooms, ctx.runningRoomIds);
    const shortNameCounts = new Map<string, number>();
    for (const e of recentEntries) {
      const k = e.shortName.toLowerCase();
      shortNameCounts.set(k, (shortNameCounts.get(k) || 0) + 1);
    }

    const pickInsertName = (fullName: string) => {
      const short = extractShortName(fullName);
      return (shortNameCounts.get(short.toLowerCase()) || 0) > 1 ? fullName : short;
    };

    // 1. Inside a group chat: `@所有人` + current group members come first
    if (ctx.isGroup && ctx.groupMembers.length > 0) {
      list.push({
        id: "mention_all",
        label: "所有人",
        insertText: "@所有人 ",
        sublabel: `并行交叉审核（${ctx.groupMembers.length} 位群成员独立给意见）`,
        avatar: "📢",
        badge: "群聊",
        disableMultiSelect: true,
      });
      for (const m of ctx.groupMembers) {
        if (m.profileInitialized === false || m.name === "新搭档") continue;
        addedPersonaIds.add(m.id);
        const insertName = pickInsertName(m.name);
        list.push({
          id: `group_member_${m.id}`,
          label: m.name,
          insertText: `@${insertName} `,
          sublabel: m.role || m.bio || "群成员",
          avatar: m.avatar || "🤖",
          badge: "群成员",
        });
      }
    }

    // 2. Pinned + running + all visible personas & collaboration groups (never truncated at 12)
    for (const entry of recentEntries) {
      if (ctx.currentRoomId && entry.room.id === ctx.currentRoomId) {
        continue;
      }
      if (entry.kind === "direct" && entry.persona) {
        if (addedPersonaIds.has(entry.persona.id)) continue;
        addedPersonaIds.add(entry.persona.id);

        const insertName = pickInsertName(entry.persona.name);
        const topicHint =
          entry.room.latestTopicSummary?.trim() ||
          entry.persona.bio?.trim() ||
          entry.persona.role ||
          "近期搭档";

        list.push({
          id: `persona_${entry.persona.id}`,
          label: entry.persona.name,
          insertText: `@${insertName} `,
          sublabel: topicHint,
          avatar: entry.persona.avatar || "🤖",
          pinned: entry.isPinned,
          searchText: [
            entry.persona.name,
            entry.persona.role || "",
            entry.persona.bio || "",
            entry.room.latestTopicSummary || "",
          ].join(" "),
          badge: entry.isPinned
            ? entry.isRunning
              ? "置顶 · 运行中"
              : "置顶"
            : entry.isRunning
              ? "运行中"
              : "接入摘要",
        });
      } else if (entry.kind === "group") {
        const insertName = pickInsertName(entry.fullName);
        let groupHint =
          entry.room.latestTopicSummary?.trim() ||
          entry.room.description?.trim() ||
          `协作群（${entry.room.personas.length} 人）`;
        const squadNodes = entry.room.squadState?.nodes || [];
        if (squadNodes.length > 0) {
          const doneCount = squadNodes.filter((n) => n.status === "done").length;
          const runCount = squadNodes.filter((n) => n.status === "running").length;
          const progressTag = `进度 ${doneCount}/${squadNodes.length}${runCount > 0 ? ` · ${runCount}运行中` : ""}`;
          groupHint = `${progressTag}${entry.room.latestTopicSummary ? ` · ${entry.room.latestTopicSummary}` : ""}`;
        }

        list.push({
          id: `group_${entry.room.id}`,
          label: entry.fullName,
          insertText: `@${insertName} `,
          sublabel: groupHint,
          avatar: entry.room.icon || "👥",
          pinned: entry.isPinned,
          searchText: [
            entry.fullName,
            entry.room.description || "",
            entry.room.latestTopicSummary || "",
            ...entry.room.personas.map((p) => p.name),
          ].join(" "),
          badge: entry.isPinned
            ? entry.isRunning
              ? "置顶 · 群运行中"
              : "置顶 · 群聊"
            : entry.isRunning
              ? "群·运行中"
              : "群聊摘要",
        });
      }
    }

    // Context references (`@终端输出` / `@git diff` / `@工作区` / `@历史消息` / `@网页 URL`):
    const ctxItems = filterContextRefItems(rawQuery);
    if (!q) return [...ctxItems, ...list];

    const folderHits: ComposerSuggestion[] = filterWorkspaceFolders(ctx.workspaceFiles, rawQuery, 6).map(
      (d) => ({
        id: `dir:${d.path}`,
        label: `${d.base}/`,
        insertText: `@${d.path}/ `,
        sublabel: d.parent ? `${d.parent}/ · ${d.fileCount} 个文件` : `工作区目录 · ${d.fileCount} 个文件`,
        avatar: "📁",
        badge: "文件夹",
        searchText: d.path,
        disableMultiSelect: true,
      }),
    );

    const fileHits: ComposerSuggestion[] = filterWorkspaceFiles(ctx.workspaceFiles, rawQuery, 8).map(
      (f) => ({
        id: `file:${f.path}`,
        label: f.base,
        insertText: `\`${f.path}\` `,
        sublabel: f.dir ? `${f.dir}/` : "工作区根目录",
        avatar: "📄",
        badge: "文件",
        searchText: f.path,
        disableMultiSelect: true,
      }),
    );

    // Direct `@/` or `@.` path browsing: prioritize folders and files right at the top
    if (q === "/" || q === "." || q === "./") {
      return [...folderHits, ...fileHits, ...ctxItems];
    }

    const partnerHits = list.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        c.sublabel.toLowerCase().includes(q) ||
        c.insertText.toLowerCase().includes(q) ||
        (c.searchText ? c.searchText.toLowerCase().includes(q) : false),
    );

    return [
      ...ctxItems,
      ...partnerHits,
      ...folderHits,
      ...fileHits,
    ];
  },

  findActiveHighlights(text: string, ctx: ComposerPluginContext): ComposerHighlightSpan[] {
    if (!text || !text.includes("@")) return [];
    const masked = maskCodeSpansPreserveOffsets(text);
    const candidates = this.getSuggestions("", ctx);

    const nameSet = new Set<string>(["所有人", "everyone", "all"]);
    for (const cand of candidates) {
      const token = cand.insertText.trim();
      if (token.startsWith("@") && token.length > 1) {
        nameSet.add(token.slice(1));
      }
      const label = cand.label.trim();
      if (label && !cand.id.startsWith("ctx:") && !cand.id.startsWith("dir:")) nameSet.add(label);
    }
    const sortedNames = Array.from(nameSet).sort((a, b) => b.length - a.length);

    // Matches `@path/to/file`, `@path/to/dir/`, `@path/to/file:10-50`, or `@file.ext:10-50`
    const FILE_OR_DIR_REF_RE =
      /^@(?:(?:[A-Za-z0-9._-]+\/)+[A-Za-z0-9._-]*(?::\d+(?:-\d+)?)?|[A-Za-z0-9._-]+\.[A-Za-z0-9]{1,8}:\d+(?:-\d+)?)(?=$|[\s，。！？,.;:：()（）])/;

    const spans: ComposerHighlightSpan[] = [];
    let i = 0;
    while (i < masked.length) {
      const atIdx = masked.indexOf("@", i);
      if (atIdx === -1) break;
      const prevChar = atIdx > 0 ? masked[atIdx - 1] : "";
      if (prevChar && !MENTION_BOUNDARY_CHAR.test(prevChar)) {
        i = atIdx + 1;
        continue;
      }
      let matchedLen = 0;
      const pathMatch = FILE_OR_DIR_REF_RE.exec(masked.slice(atIdx));
      if (pathMatch) {
        matchedLen = pathMatch[0].length;
      } else {
        for (const name of sortedNames) {
          const end = atIdx + 1 + name.length;
          if (end > masked.length) continue;
          if (masked.slice(atIdx + 1, end).toLowerCase() !== name.toLowerCase()) continue;
          const nextChar = end < masked.length ? masked[end] : "";
          if (nextChar && !MENTION_BOUNDARY_CHAR.test(nextChar)) continue;
          matchedLen = 1 + name.length;
          break;
        }
      }
      if (matchedLen > 0) {
        const end = atIdx + matchedLen;
        spans.push({
          pluginId: this.id,
          start: atIdx,
          end,
          text: text.slice(atIdx, end),
        });
        i = end;
      } else {
        i = atIdx + 1;
      }
    }
    return spans;
  },
};
