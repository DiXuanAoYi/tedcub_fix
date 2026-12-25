import crypto from "node:crypto";
import { Agent } from "@earendil-works/pi-agent-core";
import { streamSimple } from "@earendil-works/pi-ai/compat";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import {
  resolveTurnLocale,
  type AppLocale,
  type ChatMessage,
  type Persona,
  type SopKernel,
  type VirtualRoom,
} from "@chat-sop/sop-kernel";
import type { HarnessAuthManager, ToolCapability } from "@chat-sop/harness-auth";
import { isExternalCliMode } from "@chat-sop/provider-plugins";
import { buildPiModel, isLiveModelApiConfig } from "./model-gateway.js";
import { createDemoStreamFn } from "./demo-stream.js";
import { sanitizeErrorMessage } from "./error-redaction.js";
import { runAgyCliTurn, type AgyCliRunOptions } from "./gemini-cli.js";
import {
  DEEPSEEK_HARNESS_DEFAULT_MODEL,
  runDeepSeekHarnessTurn,
} from "./deepseek-harness.js";
import { runExternalCliTurn } from "./external-cli.js";
import { resolveEffectiveRoomAuth } from "./room-auth.js";
import { CliAccountError, runWithCliAccountLease } from "./cli-account-manager.js";
import { canUseProviderInRoom, launchGenericExternalCliInRoom } from "./provider-access.js";
import { createNativeSopTools } from "./tools.js";
import { resolvePiToolCapabilityAndPaths, toPiHistory } from "./engine-helpers.js";
import type {
  EngineMode,
  GroupReviewResult,
  GroupReviewStreamEvent,
  LlmRuntimeConfig,
  SendMessageResult,
  StreamTurnEvent,
} from "./engine-types.js";

export interface GroupReviewRunnerDeps {
  kernel: SopKernel;
  authManager: HarnessAuthManager;
  createLinkedTurnController: (
    roomId: string,
    externalSignal?: AbortSignal,
  ) => { controller: AbortController; release: () => void };
  resolveTurnLlmConfig: (roomId?: string) => Promise<LlmRuntimeConfig>;
  resolveModelInfoFromConfig: (cfg: LlmRuntimeConfig) => { model: string; provider: EngineMode };
  isRoomStillEligibleForTurn: (roomId: string, startedAt: number) => boolean;
  sendGroupMemberTurnViaDirectRoom: (params: {
    groupRoom: VirtualRoom;
    targetPersona: Persona;
    userText: string;
    turnSignal: AbortSignal;
    onEvent?: (event: StreamTurnEvent<any>) => void;
    options?: {
      locale?: AppLocale;
      skipPersistUserMessage?: boolean;
      disabledContextPlugins?: string[];
    };
  }) => Promise<SendMessageResult>;
}

/**
 * Parallel Group Cross-Review (📢 群会审):
 * Broadcasts ONE review topic to all group members in parallel.
 * Each member independently produces 1 opinion grounded in their own persona,
 * personal context, and the group's lightweight SOP anchor — then stops (no looping chatter).
 */
export async function runGroupReviewTask(
  deps: GroupReviewRunnerDeps,
  groupId: string,
  topic: string,
  onEvent?: (event: GroupReviewStreamEvent) => void,
  options?: {
    memberPersonaIds?: string[];
    memberFocusById?: Record<string, string>;
    leadPersonaId?: string;
    skipTopicMessage?: boolean;
    signal?: AbortSignal;
    locale?: AppLocale;
  },
): Promise<GroupReviewResult> {
  const turnLocale = resolveTurnLocale(topic, options?.locale);
  const isZhTurn = turnLocale === "zh-CN";
  const group = deps.kernel.getRoom(groupId);
  if (!group || group.kind !== "group") {
    throw new Error("目标不是有效的群聊");
  }

  const selectedMembers =
    options?.memberPersonaIds && options.memberPersonaIds.length > 0
      ? group.personas.filter((p) => options.memberPersonaIds!.includes(p.id))
      : group.personas;

  if (selectedMembers.length === 0) {
    throw new Error("群聊中没有可参与会审的成员");
  }

  const reviewStartedAt = Date.now();
  const { controller: turnController, release: releaseTurn } = deps.createLinkedTurnController(
    groupId,
    options?.signal,
  );
  const turnSignal = turnController.signal;

  try {
    const reviewId = `rev_${crypto.randomBytes(4).toString("hex")}`;
    const reviewLlmConfig = await deps.resolveTurnLlmConfig(groupId);
    const reviewModelInfo = deps.resolveModelInfoFromConfig(reviewLlmConfig);
    const reviewCliAccess: { allowed: boolean; reason?: string } = isExternalCliMode(
      reviewLlmConfig.mode,
    )
      ? canUseProviderInRoom(
          deps.kernel,
          deps.authManager.getPolicy(),
          groupId,
          reviewLlmConfig.mode,
        )
      : { allowed: true };
    const reviewCliDeniedReason = reviewCliAccess.allowed
      ? undefined
      : reviewCliAccess.reason || `当前房间不允许使用 ${reviewLlmConfig.mode}。`;
    const { summary: sopActivation, promptBlock: sopPromptBlock } =
      await deps.kernel.activateSopForQuery(topic, options?.locale);

    if (turnSignal.aborted || !deps.isRoomStillEligibleForTurn(groupId, reviewStartedAt)) {
      const latestGroup = deps.kernel.getRoom(groupId) || group;
      const abortedTopicMessage: ChatMessage = {
        id: `aborted_review_topic_${Date.now()}`,
        segmentId: latestGroup.activeSegmentId || "seg_001",
        role: "user",
        content: topic,
        createdAt: new Date().toISOString(),
        estimatedTokens: 0,
        meta: { kind: "group_review_topic", reviewId },
      };
      onEvent?.({
        type: "review_aborted",
        reviewId,
        room: latestGroup,
        topicMessage: abortedTopicMessage,
        opinions: [],
      });
      return {
        reviewId,
        room: latestGroup,
        topicMessage: abortedTopicMessage,
        opinions: [],
        sopActivation,
        aborted: true,
      };
    }

    const topicMessage: ChatMessage = options?.skipTopicMessage
      ? {
          id: `review_topic_virtual_${reviewId}`,
          segmentId: group.activeSegmentId || "seg_001",
          role: "user",
          content: topic,
          createdAt: new Date().toISOString(),
          estimatedTokens: 0,
          meta: { kind: "group_review_topic", reviewId, sopActivation },
        }
      : deps.kernel.recordGroupReviewTopic(
          groupId,
          topic,
          reviewId,
          sopActivation,
          reviewModelInfo,
        ).topicMessage;

    onEvent?.({
      type: "review_started",
      reviewId,
      topicMessage,
      members: selectedMembers.map((p) => {
        const focus = options?.memberFocusById?.[p.id]?.trim();
        return {
          personaId: p.id,
          name: p.name,
          avatar: p.avatar,
          role: p.role,
          ...(focus ? { focus } : {}),
        };
      }),
      sopActivation,
    });

    const participatingNames = selectedMembers.map((m) => m.name);

    const runOneMember = async (persona: Persona): Promise<ChatMessage | null> => {
      if (turnSignal.aborted) return null;
      const mStart = Date.now();
      onEvent?.({
        type: "review_member_start",
        reviewId,
        personaId: persona.id,
        personaName: persona.name,
        personaAvatar: persona.avatar,
        personaRole: persona.role,
      });

      const memberFocus = options?.memberFocusById?.[persona.id]?.trim();
      const effectiveMemberPrompt = memberFocus
        ? isZhTurn
          ? `【本轮专属审阅焦点】${memberFocus}\n\n【总议题】${topic}`
          : `[Your Assigned Focus] ${memberFocus}\n\n[Topic] ${topic}`
        : topic;

      const ctx = deps.kernel.buildMemberReviewContext(groupId, persona.id, {
        sopActivation,
        sopPromptBlock,
        locale: turnLocale,
        focus: memberFocus,
        participatingNames,
      });

      let text = "";
      let streamedText = "";
      let errMsg: string | undefined;
      let memberAborted = false;

      try {
        if (isExternalCliMode(reviewLlmConfig.mode)) {
          const reviewCliMode = reviewLlmConfig.mode;
          if (reviewCliDeniedReason) {
            errMsg = reviewCliDeniedReason;
            text = `⚠️ 评审生成失败：${errMsg}`;
          } else {
            const cliPrompt = [
              ctx.systemPrompt,
              "",
              ctx.windowMessages.length > 0
                ? [
                    isZhTurn
                      ? "=== 你近期与用户的关键对话背景（仅供参考） ==="
                      : "=== Recent Context With User (For Reference Only) ===",
                    ...ctx.windowMessages
                      .slice(-4)
                      .map(
                        (m) =>
                          `[${m.role === "user" ? (isZhTurn ? "用户" : "User") : persona.name}] ${m.content.slice(0, 300)}`,
                      ),
                    "",
                  ].join("\n")
                : "",
              isZhTurn ? "=== 本次群会审评审议题 ===" : "=== Group Cross-Review Topic ===",
              effectiveMemberPrompt,
            ].join("\n");

            const reviewOpts: AgyCliRunOptions = {
              model:
                reviewLlmConfig.model ||
                (reviewCliMode === "gemini-cli"
                  ? "gemini-4-hydrogen-high"
                  : reviewCliMode === "deepseek-harness"
                    ? DEEPSEEK_HARNESS_DEFAULT_MODEL
                    : ""),
              prompt: cliPrompt,
              roomId: groupId,
              daemonScopeKey: `${groupId}::${persona.id}`,
              existingSessionId: undefined,
              cwd: deps.kernel.resolveDefaultWorkDir(),
              locale: turnLocale,
              signal: turnSignal,
              onPermissionRequest: async (req) => {
                const sopDecision = deps.kernel.guardToolCall(ctx.room.id, req.toolName, {
                  ...(req.rawInput || {}),
                  target: req.command || req.targetPaths?.[0] || req.detail || req.title,
                  command: req.command,
                  path: req.targetPaths?.[0],
                });
                if (!sopDecision.allowed) {
                  return {
                    allowed: false,
                    decision: "deny_policy" as const,
                    reason: sopDecision.reason || "命中 SOP [x] 硬抑制护栏拦截",
                    capability: "read" as ToolCapability,
                    sopGuardBlocked: true,
                  };
                }
                return deps.authManager.authorize(
                  {
                    roomId: ctx.room.id,
                    source: "agy-acp",
                    toolName: req.toolName,
                    title: req.title,
                    detail: req.detail,
                    command: req.command,
                    targetPaths: req.targetPaths,
                    rawOptions: req.rawOptions,
                  },
                  { signal: turnSignal },
                );
              },
              onDelta: (delta: string) => {
                streamedText += delta;
                onEvent?.({
                  type: "review_member_delta",
                  reviewId,
                  personaId: persona.id,
                  text: delta,
                });
              },
            };

            const groupRoomPref = deps.kernel.getRoom(groupId)?.preferredLlm;
            const boundAccountId =
              groupRoomPref?.mode === reviewCliMode ? groupRoomPref.accountId : undefined;
            const reviewCliPolicy =
              resolveEffectiveRoomAuth(deps.kernel, deps.authManager.getPolicy(), groupId)?.effectivePolicy ??
              deps.authManager.getPolicy();
            const runReviewCliOnce = (opts: AgyCliRunOptions) =>
              runWithCliAccountLease(reviewCliMode, boundAccountId, turnSignal, (cliAccount) => {
                const withAccount: AgyCliRunOptions = {
                  ...opts,
                  cliAccount,
                  authPolicy: {
                    preset: reviewCliPolicy.preset,
                    sandboxMode: reviewCliPolicy.sandboxMode,
                    approvalPolicy: reviewCliPolicy.approvalPolicy,
                    allowedDirectories: reviewCliPolicy.allowedDirectories,
                  },
                };
                return reviewCliMode === "gemini-cli"
                  ? runAgyCliTurn(withAccount)
                  : reviewCliMode === "deepseek-harness"
                    ? runDeepSeekHarnessTurn(withAccount)
                    : launchGenericExternalCliInRoom(
                        deps.kernel,
                        deps.authManager.getPolicy(),
                        groupId,
                        reviewCliMode,
                        () => runExternalCliTurn(reviewCliMode, withAccount),
                      );
              });

            try {
              let cliRes = await runReviewCliOnce(reviewOpts);
              if (
                !cliRes.ok &&
                cliRes.sopGuardBlocked &&
                cliRes.sessionId &&
                !cliRes.aborted &&
                !cliRes.timedOut &&
                !turnSignal.aborted
              ) {
                const blockedReason = cliRes.sopGuardReason || cliRes.error || "命中 SOP [x] 硬抑制红线";
                const continueOpts: AgyCliRunOptions = {
                  ...reviewOpts,
                  existingSessionId: cliRes.sessionId,
                  prompt:
                    turnLocale !== "en"
                      ? `[系统护栏自动续跑] 上一步单个工具调用因命中 SOP trails [x] 红线已被安全拦截（未执行）。原因：${blockedReason}。请跳过该受限单项，继续完成剩余评审与答复。`
                      : `[System Guardrail Auto-Continue] Previous tool call blocked by SOP [x] guardrail: ${blockedReason}. Skip that restricted item and finish the review.`,
                };
                const nextRes = await runReviewCliOnce(continueOpts);
                cliRes = {
                  ...nextRes,
                  inputTokens: cliRes.inputTokens + nextRes.inputTokens,
                  outputTokens: cliRes.outputTokens + nextRes.outputTokens,
                  cacheReadTokens: cliRes.cacheReadTokens + nextRes.cacheReadTokens,
                  cacheWriteTokens: cliRes.cacheWriteTokens + nextRes.cacheWriteTokens,
                  durationMs: cliRes.durationMs + nextRes.durationMs,
                  steps: [...cliRes.steps, ...nextRes.steps],
                };
              }

              if (cliRes.aborted || turnSignal.aborted) {
                memberAborted = true;
                text = (cliRes.text || streamedText).trim();
              } else if (cliRes.ok) {
                text = cliRes.text.trim();
              } else {
                errMsg =
                  sanitizeErrorMessage(cliRes.error || `${reviewCliMode} 会审调用失败`, [
                    reviewLlmConfig.apiKey,
                  ]) || `${reviewCliMode} 会审调用失败`;
                text = `⚠️ 评审生成失败：${errMsg}`;
              }
            } catch (err) {
              if (err instanceof CliAccountError && err.code === "aborted") {
                memberAborted = true;
                text = streamedText.trim();
              } else if (err instanceof CliAccountError) {
                errMsg = err.message;
                text = `⚠️ 评审生成失败：${errMsg}`;
              } else {
                throw err;
              }
            }
          }
        } else {
          const model = buildPiModel(reviewLlmConfig);
          const useLive = isLiveModelApiConfig(reviewLlmConfig);

          const agent = new Agent({
            sessionId: `review:${reviewId}:${persona.id}`,
            initialState: {
              systemPrompt: ctx.systemPrompt,
              model,
              thinkingLevel: "off",
              tools: createNativeSopTools(deps.kernel, ctx.room.id),
              messages: toPiHistory(ctx.windowMessages.slice(-4), "", reviewLlmConfig.apiProtocol),
            },
            getApiKey: useLive ? () => reviewLlmConfig.apiKey : undefined,
            streamFn: useLive ? streamSimple : createDemoStreamFn(ctx),
            beforeToolCall: async ({ toolCall, args }) => {
              const safeArgs = (args ?? {}) as Record<string, unknown>;
              const decision = deps.kernel.guardToolCall(ctx.room.id, toolCall.name, safeArgs);
              if (!decision.allowed) {
                return { block: true, reason: decision.reason };
              }
              const { capability, targetPaths, command } = resolvePiToolCapabilityAndPaths(
                toolCall.name,
                safeArgs,
                deps.kernel.resolveDefaultWorkDir(ctx.room.id),
              );
              const authDecision = await deps.authManager.authorize(
                {
                  roomId: ctx.room.id,
                  source: "harness-pi",
                  toolName: toolCall.name,
                  capability,
                  title: toolCall.name,
                  targetPaths,
                  command,
                  detail: JSON.stringify(safeArgs).slice(0, 140),
                },
                { signal: turnSignal },
              );
              if (!authDecision.allowed) {
                return { block: true, reason: authDecision.reason };
              }
              return undefined;
            },
          });

          const unsub = agent.subscribe((ev) => {
            if (ev.type === "message_update") {
              const ame = ev.assistantMessageEvent;
              if (ame.type === "text_delta" && ame.delta) {
                streamedText += ame.delta;
                onEvent?.({
                  type: "review_member_delta",
                  reviewId,
                  personaId: persona.id,
                  text: ame.delta,
                });
              }
            }
          });

          const onMemberAbort = () => {
            try {
              agent.abort();
            } catch {
              // ignore
            }
          };
          turnSignal.addEventListener("abort", onMemberAbort, { once: true });
          try {
            if (!turnSignal.aborted) {
              await agent.prompt(effectiveMemberPrompt);
            }
          } finally {
            turnSignal.removeEventListener("abort", onMemberAbort);
            unsub();
          }

          if (turnSignal.aborted) {
            memberAborted = true;
            text = streamedText.trim();
          } else {
            const assistantMessages = agent.state.messages.filter(
              (m): m is AssistantMessage => m.role === "assistant",
            );
            const last = assistantMessages[assistantMessages.length - 1];
            if (last?.errorMessage) {
              errMsg =
                sanitizeErrorMessage(last.errorMessage, [reviewLlmConfig.apiKey]) ||
                "评审生成失败";
              text = `⚠️ 评审生成失败：${errMsg}`;
            } else if (last) {
              text = last.content
                .filter((c): c is { type: "text"; text: string } => c.type === "text")
                .map((c) => c.text)
                .join("\n")
                .trim();
            }
          }
        }
      } catch (err) {
        if (turnSignal.aborted) {
          memberAborted = true;
          text = streamedText.trim();
        } else {
          errMsg =
            sanitizeErrorMessage((err as Error).message, [reviewLlmConfig.apiKey]) ||
            "评审生成异常";
          text = `⚠️ 评审生成异常：${errMsg}`;
        }
      }

      if (memberAborted && !text) {
        return null;
      }
      if (!deps.isRoomStillEligibleForTurn(groupId, reviewStartedAt)) {
        return null;
      }

      if (!text) {
        text = "（本轮未产出评审正文）";
      }

      const durationMs = Date.now() - mStart;
      const savedMsg = deps.kernel.recordGroupReviewOpinion(groupId, {
        reviewId,
        persona,
        content: memberAborted ? `${text}\n\n*（已手动停止）*` : text,
        durationMs,
        status: errMsg ? "error" : "done",
        model: reviewModelInfo.model,
        provider: reviewModelInfo.provider,
      });

      onEvent?.({
        type: "review_member_done",
        reviewId,
        personaId: persona.id,
        message: savedMsg,
        durationMs,
        error: errMsg,
      });

      return savedMsg;
    };

    // Cap parallel external CLI child processes to avoid local CPU/rate-limit spikes while preserving true parallelism
    const maxConcurrency = isExternalCliMode(reviewLlmConfig.mode) ? 3 : selectedMembers.length;
    const rawOpinions: Array<ChatMessage | null> = new Array(selectedMembers.length).fill(null);
    let nextIdx = 0;
    const workers = Array.from(
      { length: Math.min(maxConcurrency, selectedMembers.length) },
      async () => {
        while (nextIdx < selectedMembers.length && !turnSignal.aborted) {
          const i = nextIdx;
          nextIdx += 1;
          rawOpinions[i] = await runOneMember(selectedMembers[i]);
        }
      },
    );
    await Promise.all(workers);
    const opinions = rawOpinions.filter((m): m is ChatMessage => m !== null);
    if (!deps.isRoomStillEligibleForTurn(groupId, reviewStartedAt)) {
      onEvent?.({
        type: "review_aborted",
        reviewId,
        room: group,
        topicMessage,
        opinions,
      });
      return {
        reviewId,
        room: group,
        topicMessage,
        opinions,
        aborted: true,
      };
    }

    let updatedGroup = deps.kernel.finishGroupReview(groupId, topic);

    if (turnSignal.aborted) {
      onEvent?.({
        type: "review_aborted",
        reviewId,
        room: updatedGroup,
        topicMessage,
        opinions,
      });
      return {
        reviewId,
        room: updatedGroup,
        topicMessage,
        opinions,
        sopActivation,
        aborted: true,
      };
    }

    // Main-line Lead Synthesis: return to the sticky/main-line partner to report consolidated conclusions
    let leadSummaryMessage: ChatMessage | undefined;
    const leadPersona = options?.leadPersonaId
      ? updatedGroup.personas.find((p) => p.id === options.leadPersonaId)
      : undefined;
    if (leadPersona && opinions.length > 0 && !turnSignal.aborted) {
      onEvent?.({
        type: "review_lead_start",
        reviewId,
        personaId: leadPersona.id,
        personaName: leadPersona.name,
        personaAvatar: leadPersona.avatar,
        personaRole: leadPersona.role,
      });

      const opinionLines = opinions.map((op) => {
        const roleLabel = op.meta?.personaRole ? `（${op.meta.personaRole}）` : "";
        const focus = op.personaId ? options?.memberFocusById?.[op.personaId] : undefined;
        const focusLabel = focus ? `[视角: ${focus}] ` : "";
        return `- ${op.personaName || "成员"}${roleLabel}：${focusLabel}${op.content.trim()}`;
      });
      const synthPrompt = isZhTurn
        ? [
            `你刚才围绕「${topic}」拉起群内成员从各自专业视角完成了一轮讨论，以下是大家的独立意见：`,
            ...opinionLines,
            "",
            "请你作为用户的单线主控回到主线汇报：用自然、通俗、简洁的语言汇总各方的核心共识、关键风险/冲突点，以及最建议用户先拍板或动手的下一步（不必逐字复述卡片，不要输出 ```tedcub-review 或 ```tedcub-squad 代码块）。",
          ].join("\n")
        : [
            `The team just completed their focused discussion on "${topic}". Here are their independent inputs:`,
            ...opinionLines,
            "",
            "As the user's main-line coordinator, wrap up concisely in plain language: synthesize key consensus, conflicts/risks, and recommended next decisions/actions without repeating cards verbatim or emitting any ```tedcub-review / ```tedcub-squad block.",
          ].join("\n");

      let leadErr: string | undefined;
      try {
        const leadRes = await deps.sendGroupMemberTurnViaDirectRoom({
          groupRoom: updatedGroup,
          targetPersona: leadPersona,
          userText: synthPrompt,
          turnSignal,
          onEvent: (ev) => {
            if (ev.type === "delta") {
              onEvent?.({
                type: "review_lead_delta",
                reviewId,
                personaId: leadPersona.id,
                text: ev.text,
              });
            }
          },
          options: {
            locale: turnLocale,
            skipPersistUserMessage: true,
            disabledContextPlugins: ["squad-dispatch"],
          },
        });
        if (!leadRes.aborted) {
          leadSummaryMessage = leadRes.assistantMessage;
          updatedGroup =
            deps.kernel.updateRoom(groupId, { activePersonaId: leadPersona.id }) ||
            leadRes.room ||
            updatedGroup;
        }
      } catch (err) {
        leadErr =
          sanitizeErrorMessage((err as Error).message, [reviewLlmConfig.apiKey]) ||
          "主控汇总失败";
      }

      onEvent?.({
        type: "review_lead_done",
        reviewId,
        personaId: leadPersona.id,
        message: leadSummaryMessage,
        error: leadErr,
      });

      if (turnSignal.aborted || !deps.isRoomStillEligibleForTurn(groupId, reviewStartedAt)) {
        const latestGroup = deps.kernel.getRoom(groupId) || updatedGroup;
        onEvent?.({
          type: "review_aborted",
          reviewId,
          room: latestGroup,
          topicMessage,
          opinions,
        });
        return {
          reviewId,
          room: latestGroup,
          topicMessage,
          opinions,
          leadSummaryMessage,
          sopActivation,
          aborted: true,
        };
      }
    }

    onEvent?.({
      type: "review_done",
      reviewId,
      room: updatedGroup,
      topicMessage,
      opinions,
      ...(leadSummaryMessage ? { leadSummaryMessage } : {}),
    });

    return {
      reviewId,
      room: updatedGroup,
      topicMessage,
      opinions,
      ...(leadSummaryMessage ? { leadSummaryMessage } : {}),
      sopActivation,
    };
  } finally {
    releaseTurn();
  }
}
