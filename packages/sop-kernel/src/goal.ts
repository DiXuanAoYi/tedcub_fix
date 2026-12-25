/**
 * Minimal Room Goal State Machine & Append-Only Audit Contract (Layer 2A).
 *
 * Design discipline:
 * - Zero heavy workflow DAGs, zero external infra (lives directly in local SQLite `chat.db`).
 * - Strict 7-state finite automaton (`active | waiting_job | paused_approval | paused | done | stopped | failed`).
 * - Every state mutation MUST pass through the single atomic transition gate (`transitionRoomGoal`),
 *   which validates legal edges and appends an immutable `goal_events` audit entry.
 */

export type GoalState =
  | "active"
  | "waiting_job"
  | "paused_approval"
  | "paused"
  | "done"
  | "stopped"
  | "failed";

export type GoalActor = "user" | "ai" | "system" | "verify";

export interface GoalActiveJob {
  pid?: number;
  logPath?: string;
  step?: string;
  startedAt?: string;
}

export interface RoomGoal {
  id: string;
  roomId: string;
  objective: string;
  /** Optional 0-token shell verification command run by the Stop Hook before closing. */
  verifyCmd?: string;
  state: GoalState;
  hopCount: number;
  maxHops: number;
  consecutiveErrors: number;
  activeJob?: GoalActiveJob;
  pauseReason?: string;
  lastEvidence?: string;
  deadlineAt?: string;
  createdAt: string;
  updatedAt: string;
  closedAt?: string;
}

export interface GoalEvent {
  id?: number;
  goalId: string;
  roomId: string;
  fromState: GoalState | null;
  toState: GoalState;
  actor: GoalActor;
  reason: string;
  evidence?: string;
  ts: string;
}

export const TERMINAL_GOAL_STATES: ReadonlySet<GoalState> = new Set<GoalState>([
  "done",
  "stopped",
  "failed",
]);

export const OPEN_GOAL_STATES: ReadonlySet<GoalState> = new Set<GoalState>([
  "active",
  "waiting_job",
  "paused_approval",
  "paused",
]);

export const LEGAL_GOAL_TRANSITIONS: Readonly<Record<GoalState, ReadonlySet<GoalState>>> = {
  active: new Set<GoalState>([
    "active",
    "waiting_job",
    "paused_approval",
    "paused",
    "done",
    "stopped",
    "failed",
  ]),
  waiting_job: new Set<GoalState>([
    "active",
    "waiting_job",
    "paused_approval",
    "paused",
    "done",
    "stopped",
    "failed",
  ]),
  paused_approval: new Set<GoalState>([
    "active",
    "paused",
    "stopped",
    "failed",
  ]),
  paused: new Set<GoalState>([
    "active",
    "stopped",
    "failed",
  ]),
  // Terminal states cannot resurrect; start a new goal instead.
  done: new Set<GoalState>(),
  stopped: new Set<GoalState>(),
  failed: new Set<GoalState>(),
};

export const DEFAULT_GOAL_MAX_HOPS = 40;
export const DEFAULT_GOAL_MAX_HOURS = 12;

export function isTerminalGoalState(state: GoalState): boolean {
  return TERMINAL_GOAL_STATES.has(state);
}

export function isOpenGoalState(state: GoalState): boolean {
  return OPEN_GOAL_STATES.has(state);
}

export function canTransitionGoal(fromState: GoalState, toState: GoalState): boolean {
  const allowed = LEGAL_GOAL_TRANSITIONS[fromState];
  return Boolean(allowed && allowed.has(toState));
}

export interface CreateRoomGoalInput {
  roomId: string;
  objective: string;
  verifyCmd?: string;
  maxHops?: number;
  maxHours?: number;
  actor?: GoalActor;
  reason?: string;
}

export interface TransitionRoomGoalInput {
  goalId: string;
  toState: GoalState;
  actor: GoalActor;
  reason: string;
  evidence?: string;
  pauseReason?: string | null;
  activeJob?: GoalActiveJob | null;
  incrementHop?: boolean;
  consecutiveErrors?: number;
}
