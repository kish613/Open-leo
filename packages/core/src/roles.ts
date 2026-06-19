export interface ToolLike { kind: "read" | "mutate"; allowedRoles?: string[]; }

export interface RolePolicy {
  readRoles: string[];
  mutateRoles: string[];
  maxSteps(role: string): number;
}

const STEP_FLOOR = 1;
const STEP_CEILING = 12;

export function defaultRolePolicy(opts: {
  readRoles: string[];
  mutateRoles: string[];
  /** per-role step budget; falls back to defaultSteps */
  stepBudget?: Record<string, number>;
  defaultSteps?: number;
}): RolePolicy {
  return {
    readRoles: opts.readRoles,
    mutateRoles: opts.mutateRoles,
    maxSteps(role: string): number {
      const raw = opts.stepBudget?.[role] ?? opts.defaultSteps ?? 6;
      return Math.min(STEP_CEILING, Math.max(STEP_FLOOR, Math.floor(raw)));
    },
  };
}

export function rolesForTool(tool: ToolLike, policy: RolePolicy): string[] {
  if (tool.allowedRoles) return tool.allowedRoles;
  return tool.kind === "mutate" ? policy.mutateRoles : policy.readRoles;
}

export function isRoleAllowed(tool: ToolLike, role: string, policy: RolePolicy): boolean {
  return rolesForTool(tool, policy).includes(role);
}

export function filterToolDefsForRole<T extends ToolLike>(defs: T[], role: string, policy: RolePolicy): T[] {
  return defs.filter((def) => isRoleAllowed(def, role, policy));
}
