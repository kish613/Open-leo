import type { LeoAuth, LeoToolDef, ModelTransport, SkillEngine, SkillTurn, ToolRegistry } from "@open-leo/core";
import type { QueryMatcher } from "./matcher.js";
import type { SkillEvent, SkillStore } from "./types.js";
import { buildSkillTools } from "./executor.js";
import { distillSkill } from "./distill.js";

export interface SkillEngineOptions {
  store: SkillStore;
  matcher: QueryMatcher;
  registry: ToolRegistry;
  transport: ModelTransport;
  learnThreshold?: number;      // default 3
  similarityThreshold?: number; // default 0.8
  autoLearn?: boolean;          // default true
  onEvent?: (event: SkillEvent) => void;
}

export function createSkillEngine(opts: SkillEngineOptions): SkillEngine {
  const learnThreshold = opts.learnThreshold ?? 3;
  const similarityThreshold = opts.similarityThreshold ?? 0.8;
  const autoLearn = opts.autoLearn ?? true;
  const { store, matcher, registry, transport } = opts;

  const usableForRole = (toolsUsed: string[], role: string) =>
    toolsUsed.every((t) => registry.getTool(t) && !registry.isMutation(t) && registry.isToolAllowedForRole(t, role));

  return {
    async select(query: string, auth: LeoAuth): Promise<LeoToolDef[]> {
      const active = await store.listActiveSkills();
      const matched = active.filter((s) => {
        if (!usableForRole(s.toolsUsed, auth.role)) return false;
        const best = Math.max(matcher.similarity(query, s.signature), ...s.triggerExamples.map((e) => matcher.similarity(query, e)));
        return best >= similarityThreshold;
      });
      matched.forEach((s) => opts.onEvent?.({ type: "offered", name: s.name }));
      return buildSkillTools(matched, auth, registry);
    },

    async record(turn: SkillTurn): Promise<void> {
      // Count a skill "use" only when the model actually invoked it this turn.
      // (Macro tool names are ephemeral, so they never appear in the base registry's readCalls filter below.)
      const active = await store.listActiveSkills();
      const activeNames = new Set(active.map((s) => s.name));
      const invoked = turn.toolCalls.filter((c) => activeNames.has(c.name));
      await Promise.all(invoked.map((c) => store.bumpUse(c.name)));
      invoked.forEach((c) => opts.onEvent?.({ type: "used", name: c.name }));

      const signature = matcher.signature(turn.query);
      const readCalls = turn.toolCalls.filter((c) => registry.getTool(c.name) && !registry.isMutation(c.name));
      const { count, hasActiveSkill } = await store.recordEpisode({
        signature, query: turn.query, toolCalls: readCalls, ok: turn.ok, createdAt: new Date().toISOString(),
      });
      if (!turn.ok || hasActiveSkill || !autoLearn || count < learnThreshold) return;

      // NOTE (D1 — global library): episodes are pooled across all roles by signature. Distillation
      // uses the triggering role's read tools; the skill is still role-gated at select()/runSkill(),
      // so cross-role pooling cannot leak access.
      const episodes = await store.listEpisodes(signature);
      const availableTools = registry.buildModelTools(turn.auth.role).filter((t) => !registry.isMutation(t.function.name));
      const skill = await distillSkill({ episodes, availableTools, registry, transport, role: turn.auth.role });
      if (skill) {
        await store.saveSkill(skill);
        opts.onEvent?.({ type: "learned", skill });
      } else {
        opts.onEvent?.({ type: "rejected", signature });
      }
    },
  };
}
