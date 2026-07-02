import { ToolError, type LeoAuth, type LeoToolDef, type ToolRegistry } from "@open-leo/core";
import type { LearnedSkill } from "./types.js";

function getPath(obj: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>(
    (acc, key) => (acc && typeof acc === "object" ? (acc as Record<string, unknown>)[key] : undefined),
    obj,
  );
}

function resolve(value: unknown, ctx: { param: Record<string, unknown>; steps: Record<string, unknown> }): unknown {
  if (typeof value === "string") {
    const full = value.match(/^\{\{\s*([\w.]+)\s*\}\}$/);
    if (full) return getPath(ctx, full[1]!);
    return value.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, p: string) => {
      const r = getPath(ctx, p);
      return r === undefined || r === null ? "" : String(r);
    });
  }
  if (Array.isArray(value)) return value.map((v) => resolve(v, ctx));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = resolve(v, ctx);
    return out;
  }
  return value;
}

/** Execute a macro plan over registered read tools. Pure — no model involved. */
export async function runSkill(
  skill: LearnedSkill,
  args: Record<string, unknown>,
  auth: LeoAuth,
  registry: ToolRegistry,
): Promise<Record<string, unknown>> {
  const steps: Record<string, unknown> = {};
  for (let i = 0; i < skill.steps.length; i += 1) {
    const step = skill.steps[i]!;
    // G1 defense-in-depth: only allowed, non-mutating reads may run inside a macro.
    if (registry.isMutation(step.tool) || !registry.isToolAllowedForRole(step.tool, auth.role)) {
      throw new ToolError(`Skill step "${step.tool}" is not an allowed read tool.`);
    }
    const resolvedArgs = resolve(step.args, { param: args, steps }) as Record<string, unknown>;
    const out = await registry.runReadTool(step.tool, resolvedArgs, auth);
    steps[step.as ?? `step_${i}`] = out;
  }
  return steps;
}

/** Turn learned skills into ephemeral read-tool defs for a single request. */
export function buildSkillTools(skills: LearnedSkill[], auth: LeoAuth, registry: ToolRegistry): LeoToolDef[] {
  return skills.map((skill) => ({
    name: skill.name,
    description: skill.description,
    kind: "read" as const,
    allowedRoles: [auth.role],
    parameters: skill.parameters,
    run: (a: Record<string, unknown>, au: LeoAuth) => runSkill(skill, a, au, registry),
  }));
}
