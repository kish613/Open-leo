import { ToolError } from "./errors.js";
import { filterToolDefsForRole, isRoleAllowed, type RolePolicy } from "./roles.js";
import type { LeoToolDef, ToolRegistry } from "./tools.js";

/**
 * Wrap a base ToolRegistry so that a set of extra (read-only) tool defs is
 * visible for a single request, without mutating the shared registry.
 * Extra defs shadow base tools of the same name. Returns the base registry
 * untouched when there are no extras.
 */
export function overlayRegistry(base: ToolRegistry, defs: LeoToolDef[], policy: RolePolicy): ToolRegistry {
  if (defs.length === 0) return base;
  const extra = new Map(defs.map((d) => [d.name, d]));
  return {
    getTool: (name) => extra.get(name) ?? base.getTool(name),
    isMutation: (name) => (extra.has(name) ? extra.get(name)!.kind === "mutate" : base.isMutation(name)),
    isToolAllowedForRole: (name, role) =>
      extra.has(name) ? isRoleAllowed(extra.get(name)!, role, policy) : base.isToolAllowedForRole(name, role),
    buildModelTools: (role) => {
      const overlay = filterToolDefsForRole(defs, role, policy).map((t) => ({
        type: "function" as const,
        function: { name: t.name, description: t.description, parameters: t.parameters },
      }));
      const overlayNames = new Set(overlay.map((t) => t.function.name));
      return [...base.buildModelTools(role).filter((t) => !overlayNames.has(t.function.name)), ...overlay];
    },
    runReadTool: (name, args, auth) => {
      const t = extra.get(name);
      if (t) {
        if (t.kind !== "read" || !t.run) throw new ToolError(`Unknown read tool "${name}".`);
        return t.run(args, auth);
      }
      return base.runReadTool(name, args, auth);
    },
    // Skill macros are read-only, so previews/mutations always belong to the base registry.
    buildToolPreview: (name, args, auth) => base.buildToolPreview(name, args, auth),
    executeMutation: (name, args, auth) => base.executeMutation(name, args, auth),
  };
}
