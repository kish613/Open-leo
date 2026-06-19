import { describe, it, expect } from "vitest";
import { rolesForTool, isRoleAllowed, filterToolDefsForRole, defaultRolePolicy } from "./roles.js";

const policy = defaultRolePolicy({ readRoles: ["admin", "viewer"], mutateRoles: ["admin"] });

describe("roles", () => {
  it("reads default to readRoles, mutates to mutateRoles", () => {
    expect(rolesForTool({ kind: "read" }, policy)).toEqual(["admin", "viewer"]);
    expect(rolesForTool({ kind: "mutate" }, policy)).toEqual(["admin"]);
  });
  it("explicit allowedRoles override the policy", () => {
    expect(rolesForTool({ kind: "read", allowedRoles: ["admin"] }, policy)).toEqual(["admin"]);
  });
  it("isRoleAllowed and filter honour the policy", () => {
    expect(isRoleAllowed({ kind: "mutate" }, "viewer", policy)).toBe(false);
    const defs = [{ kind: "read" as const }, { kind: "mutate" as const }];
    expect(filterToolDefsForRole(defs, "viewer", policy)).toHaveLength(1);
  });
  it("maxSteps clamps to [1,12]", () => {
    expect(policy.maxSteps("admin")).toBeGreaterThanOrEqual(1);
    expect(defaultRolePolicy({ readRoles: [], mutateRoles: [], stepBudget: { admin: 99 } }).maxSteps("admin")).toBe(12);
  });
});
