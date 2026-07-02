import type { Json, LeoAuth } from "./types.js";
import type { LeoToolDef } from "./tools.js";

/** One completed turn handed to the skill engine so it can learn. */
export interface SkillTurn {
  query: string;
  auth: LeoAuth;
  /** Read tool calls the model made this turn (name + parsed args). */
  toolCalls: { name: string; args: Json }[];
  ok: boolean;
}

/**
 * Optional learning layer for runConversation. Both hooks are best-effort:
 * the loop guards every call and ignores throws, so wiring an engine can
 * never break a conversation.
 */
export interface SkillEngine {
  /** Pre-loop: extra read-macro tool defs to expose this turn (already role-filtered for auth). */
  select(query: string, auth: LeoAuth): Promise<LeoToolDef[]>;
  /** Post-loop: record what happened so the library can learn. */
  record(turn: SkillTurn): Promise<void>;
}
