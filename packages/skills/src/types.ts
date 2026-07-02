import type { Json } from "@open-leo/core";

/** One read-tool call in a macro plan. `args` values may hold "{{param.x}}" / "{{steps.y.z}}" refs. */
export interface SkillStep {
  tool: string;
  args: Record<string, unknown>;
  as?: string;
}

export interface LearnedSkill {
  id: string;              // equals `name`
  name: string;            // model-facing tool name, e.g. "skill_open_deal_count"
  description: string;
  signature: string;       // matcher cluster key it was learned from
  triggerExamples: string[];
  parameters: Json;        // JSON schema for the macro's inputs
  steps: SkillStep[];      // declarative, model-free, read-only plan
  toolsUsed: string[];     // distinct steps[].tool
  status: "active" | "disabled";
  uses: number;
  createdAt: string;
}

export interface SkillEpisode {
  signature: string;
  query: string;
  toolCalls: { name: string; args: Json }[];
  ok: boolean;
  createdAt: string;
}

export interface SkillStore {
  /** Append an episode; returns the running count for its signature and whether an active skill already exists for it. */
  recordEpisode(ep: SkillEpisode): Promise<{ count: number; hasActiveSkill: boolean }>;
  listEpisodes(signature: string): Promise<SkillEpisode[]>;
  listActiveSkills(): Promise<LearnedSkill[]>;
  saveSkill(skill: LearnedSkill): Promise<string>;
  bumpUse(id: string): Promise<void>;
  setStatus(id: string, status: "active" | "disabled"): Promise<void>;
}

export type SkillEvent =
  | { type: "learned"; skill: LearnedSkill }
  | { type: "used"; name: string }
  | { type: "offered"; name: string }
  | { type: "rejected"; signature: string };
