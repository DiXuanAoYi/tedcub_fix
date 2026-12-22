import { buildTopicSummary } from "./persona-init.js";
import { buildWorkingContext, estimateTokens } from "./rollover.js";
import { formatMessagePreview, type LocalSopStorage } from "./storage.js";
import type { SopHubAdapter } from "./hub.js";
import { makeId } from "./asset-helpers.js";
import type {
  AppLocale,
  ChatMessage,
  Persona,
  SopActivationSummary,
  TrailEntry,
  VirtualRoom,
  WorkingContext,
} from "./types.js";

export interface GroupReviewOpsContext {
  storage: LocalSopStorage;
  hub: SopHubAdapter;
  requireRoom: (roomId: string) => VirtualRoom;
  requireActiveSegment: (room: VirtualRoom) => VirtualRoom["segments"][number];
  ensureDirectRoomForPersona: (
    personaId: string,
    parentGroupId?: string,
    options?: { repackIfUnsetOnly?: boolean; skipRepack?: boolean },
  ) => VirtualRoom;
  smellTrails: (filter?: string) => TrailEntry[];
  maybeAutoRollover?: (roomId: string) => void;
}

export function recordGroupReviewTopicOp(
  ctx: GroupReviewOpsContext,
  groupId: string,
  topic: string,
  reviewId: string,
  sopActivation?: SopActivationSummary,
  options?: { model?: string; provider?: string },
): { topicMessage: ChatMessage; group: VirtualRoom } {
  const group = ctx.requireRoom(groupId);
  if (group.kind !== "group") {
    throw new Error("仅群聊支持发起群会审");
  }
  const now = new Date().toISOString();
  const tokens = estimateTokens(topic);
  const topicMessage: ChatMessage = {
    id: makeId("msg"),
    segmentId: group.activeSegmentId,
    role: "user",
    content: topic,
    createdAt: now,
    estimatedTokens: tokens,
    meta: {
      kind: "group_review_topic",
      reviewId,
      sopActivation,
      ...(options?.model ? { model: options.model } : {}),
      ...(options?.provider ? { provider: options.provider } : {}),
    },
  };
  ctx.storage.appendMessage(groupId, topicMessage);
  const activeSeg = ctx.requireActiveSegment(group);
  activeSeg.messageCount += 1;
  activeSeg.estimatedTokens += tokens;
  const summary = buildTopicSummary(topic, 26);
  if (summary && !activeSeg.topicSummary) {
    activeSeg.topicSummary = `会审：${summary}`;
  }
  group.latestTopicSummary = `📢 会审：${summary || topic.slice(0, 22)}`;
  group.lastMessagePreview = formatMessagePreview(topicMessage, true) || group.lastMessagePreview;
  group.runState.currentStep = `群会审进行中：${summary || "评审议题"}`;
  group.runState.updatedAt = now;
  group.updatedAt = now;
  ctx.storage.saveRoom(group);

  return { topicMessage, group };
}

export function recordGroupReviewOpinionOp(
  ctx: GroupReviewOpsContext,
  groupId: string,
  params: {
    reviewId: string;
    persona: Persona;
    content: string;
    durationMs: number;
    status: "done" | "error";
    model?: string;
    provider?: string;
  },
): ChatMessage {
  const group = ctx.requireRoom(groupId);
  const now = new Date().toISOString();
  const tokens = estimateTokens(params.content);
  const opinionMessage: ChatMessage = {
    id: makeId("msg"),
    segmentId: group.activeSegmentId,
    role: "assistant",
    personaId: params.persona.id,
    personaName: params.persona.name,
    personaAvatar: params.persona.avatar,
    content: params.content,
    createdAt: now,
    estimatedTokens: tokens,
    meta: {
      kind: "group_review_opinion",
      reviewId: params.reviewId,
      personaRole: params.persona.role,
      reviewStatus: params.status,
      durationMs: params.durationMs,
      ...(params.model ? { model: params.model } : {}),
      ...(params.provider ? { provider: params.provider } : {}),
    },
  };
  ctx.storage.appendMessage(groupId, opinionMessage);
  const activeSeg = ctx.requireActiveSegment(group);
  activeSeg.messageCount += 1;
  activeSeg.estimatedTokens += tokens;
  group.lastMessagePreview = formatMessagePreview(opinionMessage, true) || group.lastMessagePreview;
  group.updatedAt = now;
  ctx.storage.saveRoom(group);
  return opinionMessage;
}

export function finishGroupReviewOp(
  ctx: GroupReviewOpsContext,
  groupId: string,
  topic: string,
): VirtualRoom {
  const group = ctx.requireRoom(groupId);
  const now = new Date().toISOString();
  const summary = buildTopicSummary(topic, 26);
  group.runState.currentStep = `群会审已完成：${summary || "议题评审"}`;
  group.runState.updatedAt = now;
  group.updatedAt = now;
  ctx.storage.saveRoom(group);
  ctx.maybeAutoRollover?.(groupId);
  return ctx.requireRoom(groupId);
}

/**
 * Builds an isolated, lightweight WorkingContext for a single member participating in
 * a parallel Group Review (`📢 群会审`): combines their persona + their own recent context
 * + the group's shared SOP anchor + activated SOP guardrails + optional tailored focus angle.
 * No cross-member looping.
 */
export function buildMemberReviewContextOp(
  ctx: GroupReviewOpsContext,
  groupId: string,
  personaId: string,
  options?: {
    sopActivation?: SopActivationSummary;
    sopPromptBlock?: string;
    locale?: AppLocale;
    focus?: string;
    participatingNames?: string[];
  },
): WorkingContext {
  const group = ctx.requireRoom(groupId);
  const persona = group.personas.find((p) => p.id === personaId);
  if (!persona) throw new Error(`Member ${personaId} not in group ${groupId}`);

  const directRoom = ctx.ensureDirectRoomForPersona(
    persona.id,
    group.archived ? undefined : group.id,
    {
      repackIfUnsetOnly: true,
      skipRepack: Boolean(group.archived),
    },
  );
  const directMsgs = ctx.storage.loadSegmentMessages(directRoom.id, directRoom.activeSegmentId);
  const trails = ctx.smellTrails();
  const hubSnapshot = ctx.hub.getSnapshot();
  const reviewLocale: AppLocale = options?.locale ?? "en";
  const isZh = reviewLocale === "zh-CN";

  const baseCtx = buildWorkingContext({
    room: directRoom,
    persona,
    activeSegmentMessages: directMsgs,
    previousSegmentTail: [],
    trails,
    windowTurns: 3,
    maxActiveMessages: 6,
    hubSnapshot,
    sopActivation: options?.sopActivation,
    sopPromptBlock: options?.sopPromptBlock,
    personaNeedsInit: false,
    parentGroup: group,
    locale: reviewLocale,
  });

  const participants =
    options?.participatingNames && options.participatingNames.length > 0
      ? options.participatingNames
      : group.personas.map((p) => p.name);
  const otherNames = participants.filter((n) => n !== persona.name);
  const focusClean = (options?.focus || "").trim();

  const reviewInstruction = isZh
    ? [
        "",
        "=== 📢 群会审模式（单轮独立评审，审完即止） ===",
        `用户正在协作群「${group.name}」发起一轮并行交叉会审，参与评审成员：${participants.join("、")}。`,
        ...(focusClean
          ? [
              `本轮主控分配给你的专属审阅焦点：「${focusClean}」。`,
              `请你严格围绕这一专属焦点展开，立足自己「${persona.name}（${persona.role}）」的专业视角与人设，给出 1 份独立、直击要害、可执行的评审意见（核心判断 / 风险盲区 / 具体改进建议）${otherNames.length > 0 ? `，避免重复其他成员（${otherNames.join("、")}）负责的方向` : ""}。`,
            ]
          : [
              `请你严格立足自己「${persona.name}（${persona.role}）」的专业视角与人设，结合你自己的上下文记忆与群共享 SOP 锚点，给出 1 份独立、直击要害、可执行的评审意见（建议包含：核心判断 / 风险或盲区 / 具体改进建议）。`,
            ]),
        "注意：不要与其他成员寒暄或互相追问，输出完你的独立评审意见即止，保持精炼高信息密度（简体中文）。",
      ].join("\n")
    : [
        "",
        "=== Group Cross-Review Mode (Single-Turn Independent Review) ===",
        `The user started a parallel cross-review in group "${group.name}". Participating members: ${participants.join(", ")}.`,
        ...(focusClean
          ? [
              `Your assigned focus angle for this review: "${focusClean}".`,
              `Stay strictly on your assigned lane as "${persona.name} (${persona.role})" and deliver 1 independent, concise, actionable review (key judgment / risks or blind spots / concrete recommendations)${otherNames.length > 0 ? ` without duplicating what ${otherNames.join(", ")} cover` : ""}.`,
            ]
          : [
              `Respond strictly from your persona's expertise as "${persona.name} (${persona.role})", drawing on your own context memory and the shared group SOP anchor. Deliver 1 independent, concise, actionable review (key judgment / risks or blind spots / concrete recommendations).`,
            ]),
        "Rule: Do not greet or cross-question other members; stop after your independent review. Reply concisely in English (matching the user's language).",
      ].join("\n");

  return {
    ...baseCtx,
    systemPrompt: `${baseCtx.systemPrompt}\n${reviewInstruction}`,
  };
}
