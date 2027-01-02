import type {
  ChatAttachment,
  ChatMessage,
  ExecutionStep,
  InteractivePromptPayload,
  Persona,
  RolloverEvent,
  SopActivationSummary,
  TaskPlanStep,
  TurnTrace,
  VirtualRoom,
} from "@chat-sop/sop-kernel";
import type {
  AuthorizationResult,
  PendingApprovalRequest,
} from "@chat-sop/harness-auth";
import type {
  ApiProtocol,
  ClientCompatibilityProfile,
  ModelMetadataEntry,
  ProviderModuleConfig,
  ProviderModulePublicState,
  ProviderPluginId,
} from "@chat-sop/provider-plugins";
import type { ModelGatewayConfig } from "./model-gateway.js";
import type { ZenGateModelInfo } from "./zengate.js";
import type { FallbackRouteStatus } from "./provider-routing.js";

export type EngineMode = ProviderPluginId;
export type { ApiProtocol, ClientCompatibilityProfile, ModelMetadataEntry };

/** Public name kept for existing imports; the shape + pure resolver live in provider-routing.ts. */
export type FallbackPolicyStatus = FallbackRouteStatus;

export interface LlmRuntimeConfig extends ModelGatewayConfig {
  mode: EngineMode;
  apiKey: string;
  fastMode?: boolean;
  nineRouterRunning?: boolean;
  zenGateRunning?: boolean;
  ollamaRunning?: boolean;
  availableModels?: ZenGateModelInfo[];
}

/**
 * Patch accepted by `updateLlmConfig`; `clearApiKey` is a command, never persisted as config.
 */
export type LlmConfigUpdatePatch = Partial<LlmRuntimeConfig> & {
  clearApiKey?: boolean;
};

/**
 * Patch accepted by `updateProviderModule`; `clearApiKey` is a command, never persisted as config.
 */
export type ProviderModuleUpdatePatch = Partial<ProviderModuleConfig> & {
  clearApiKey?: boolean;
};

export interface EngineModelDiscoveryRequest {
  apiProtocol?: ApiProtocol;
  baseUrl?: string;
  apiKey?: string;
  apiVersion?: string;
  headers?: Record<string, string>;
  clientCompatibility?: ClientCompatibilityProfile;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export type StreamTurnEvent<TPublicLlmConfig = Record<string, unknown>> =
  | { type: "room_created"; room: VirtualRoom }
  | { type: "speaker_resolved"; persona: Persona; room: VirtualRoom }
  | { type: "persona_initialized"; persona: Persona; room: VirtualRoom }
  | {
      type: "llm_switched";
      roomId: string;
      mode: EngineMode;
      model: string;
      previousMode: EngineMode;
      previousModel: string;
      reason: "fallback";
      /** True when fallback is temporary for this turn only (user's primary model stays selected). */
      temporary?: boolean;
      room?: VirtualRoom;
      llm?: TPublicLlmConfig;
      modules?: ProviderModulePublicState[];
    }
  | { type: "status"; text: string }
  | { type: "step_upsert"; step: ExecutionStep }
  | { type: "plan_update"; steps: TaskPlanStep[] }
  | { type: "interactive_prompt"; prompt: InteractivePromptPayload }
  | { type: "delta"; text: string }
  | { type: "tool_start"; toolName: string; detail?: string }
  | { type: "tool_end"; toolName: string; status: "allowed" | "blocked" | "error"; durationMs: number }
  | { type: "permission_request"; request: PendingApprovalRequest }
  | {
      type: "permission_resolved";
      requestId: string;
      roomId?: string;
      allowed: boolean;
      decision: AuthorizationResult["decision"];
      reason: string;
    }
  | {
      type: "aborted";
      roomId: string;
      partialSaved: boolean;
      userMessage?: ChatMessage;
      assistantMessage?: ChatMessage;
      restoredUserText?: string;
      restoredAttachments?: ChatAttachment[];
      room?: VirtualRoom;
    }
  | { type: "done"; result: SendMessageResult };

export type GroupReviewStreamEvent =
  | {
      type: "review_started";
      reviewId: string;
      topicMessage: ChatMessage;
      members: Array<{ personaId: string; name: string; avatar: string; role: string; focus?: string }>;
      sopActivation?: SopActivationSummary;
    }
  | {
      type: "review_member_start";
      reviewId: string;
      personaId: string;
      personaName: string;
      personaAvatar: string;
      personaRole: string;
    }
  | {
      type: "review_member_delta";
      reviewId: string;
      personaId: string;
      text: string;
    }
  | {
      type: "review_member_done";
      reviewId: string;
      personaId: string;
      message: ChatMessage;
      durationMs: number;
      error?: string;
    }
  | {
      type: "review_lead_start";
      reviewId: string;
      personaId: string;
      personaName: string;
      personaAvatar: string;
      personaRole: string;
    }
  | {
      type: "review_lead_delta";
      reviewId: string;
      personaId: string;
      text: string;
    }
  | {
      type: "review_lead_done";
      reviewId: string;
      personaId: string;
      message?: ChatMessage;
      error?: string;
    }
  | {
      type: "review_aborted";
      reviewId: string;
      room: VirtualRoom;
      topicMessage: ChatMessage;
      opinions: ChatMessage[];
    }
  | {
      type: "review_done";
      reviewId: string;
      room: VirtualRoom;
      topicMessage: ChatMessage;
      opinions: ChatMessage[];
      leadSummaryMessage?: ChatMessage;
    };

export interface GroupReviewResult {
  reviewId: string;
  room: VirtualRoom;
  topicMessage: ChatMessage;
  opinions: ChatMessage[];
  leadSummaryMessage?: ChatMessage;
  sopActivation?: SopActivationSummary;
  aborted?: boolean;
}

export interface SendMessageResult {
  userMessage: ChatMessage;
  assistantMessage: ChatMessage;
  rollover: RolloverEvent;
  room: VirtualRoom;
  toolAudit: Array<{ name: string; status: "allowed" | "blocked"; summary: string }>;
  steps: ExecutionStep[];
  plan?: TaskPlanStep[];
  interactivePrompt?: InteractivePromptPayload;
  sopActivation?: SopActivationSummary;
  engineMode: EngineMode;
  trace: TurnTrace;
  aborted?: boolean;
  timedOut?: boolean;
  timeoutReason?: "idle" | "tool_idle" | "max_wall_clock" | "loop_detected" | "context_rollover";
  error?: string;
}
