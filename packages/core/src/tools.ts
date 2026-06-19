import { ToolError } from "./errors.js";
import { filterToolDefsForRole, isRoleAllowed, type RolePolicy } from "./roles.js";
import type { ActionPreview, Json, LeoAuth, StreamEvent, ToolSchema } from "./types.js";

export type LeoToolKind = "read" | "mutate";
type Args = Record<string, unknown>;

export interface LeoToolDef {
  name: string;
  description: string;
  kind: LeoToolKind;
  /** Override the RolePolicy default for this tool (e.g. PII reads). */
  allowedRoles?: string[];
  parameters: Json;
  run?: (args: Args, auth: LeoAuth) => Promise<unknown>;
  clientEvent?: (result: unknown) => StreamEvent | null;
  preview?: (args: Args, auth: LeoAuth) => Promise<{ title: string; preview: ActionPreview }>;
  execute?: (args: Args, auth: LeoAuth) => Promise<Json>;
}

function toModelTool(t: LeoToolDef): ToolSchema {
  return { type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } };
}

export interface ToolRegistry {
  getTool(name: string): LeoToolDef | undefined;
  isMutation(name: string): boolean;
  isToolAllowedForRole(name: string, role: string): boolean;
  buildModelTools(role: string): ToolSchema[];
  runReadTool(name: string, args: Args, auth: LeoAuth): Promise<unknown>;
  buildToolPreview(name: string, args: Args, auth: LeoAuth): Promise<{ title: string; preview: ActionPreview }>;
  executeMutation(name: string, args: Args, auth: LeoAuth): Promise<Json>;
}

export function createToolRegistry(defs: LeoToolDef[], policy: RolePolicy): ToolRegistry {
  const map = new Map(defs.map((d) => [d.name, d]));
  return {
    getTool: (name) => map.get(name),
    isMutation: (name) => map.get(name)?.kind === "mutate",
    isToolAllowedForRole(name, role) {
      const t = map.get(name);
      return t ? isRoleAllowed(t, role, policy) : false;
    },
    buildModelTools: (role) => filterToolDefsForRole(defs, role, policy).map(toModelTool),
    async runReadTool(name, args, auth) {
      const t = map.get(name);
      if (!t || t.kind !== "read" || !t.run) throw new ToolError(`Unknown read tool "${name}".`);
      return t.run(args, auth);
    },
    async buildToolPreview(name, args, auth) {
      const t = map.get(name);
      if (!t || t.kind !== "mutate" || !t.preview) throw new ToolError(`Unknown action "${name}".`);
      return t.preview(args, auth);
    },
    async executeMutation(name, args, auth) {
      const t = map.get(name);
      if (!t || t.kind !== "mutate" || !t.execute) throw new ToolError(`Unknown action "${name}".`);
      return t.execute(args, auth);
    },
  };
}
