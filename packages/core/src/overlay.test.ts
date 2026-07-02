import { describe, it, expect } from "vitest";
import { createToolRegistry, type LeoToolDef } from "./tools.js";
import { defaultRolePolicy } from "./roles.js";
import { overlayRegistry } from "./overlay.js";

const policy = defaultRolePolicy({ readRoles: ["admin", "viewer"], mutateRoles: ["admin"] });
const base: LeoToolDef[] = [
  { name: "get_x", description: "", kind: "read", parameters: {}, run: async () => ({ value: 1 }) },
];
const macro: LeoToolDef = {
  name: "skill_x", description: "macro", kind: "read", allowedRoles: ["admin"], parameters: {},
  run: async () => ({ macro: true }),
};

describe("overlayRegistry", () => {
  it("returns the base registry unchanged when there are no extra defs", () => {
    const b = createToolRegistry(base, policy);
    expect(overlayRegistry(b, [], policy)).toBe(b);
  });

  it("exposes overlaid read macros in buildModelTools for an allowed role", () => {
    const reg = overlayRegistry(createToolRegistry(base, policy), [macro], policy);
    const names = reg.buildModelTools("admin").map((t) => t.function.name);
    expect(names).toContain("get_x");
    expect(names).toContain("skill_x");
  });

  it("hides overlaid macros from a role that is not allowed", () => {
    const reg = overlayRegistry(createToolRegistry(base, policy), [macro], policy);
    expect(reg.buildModelTools("viewer").map((t) => t.function.name)).toEqual(["get_x"]);
  });

  it("dispatches a macro through runReadTool while base tools still resolve", async () => {
    const reg = overlayRegistry(createToolRegistry(base, policy), [macro], policy);
    expect(await reg.runReadTool("skill_x", {}, { userId: "u", role: "admin" })).toEqual({ macro: true });
    expect(await reg.runReadTool("get_x", {}, { userId: "u", role: "admin" })).toEqual({ value: 1 });
    expect(reg.isMutation("skill_x")).toBe(false);
    expect(reg.getTool("skill_x")?.name).toBe("skill_x");
  });

  it("shadows a base tool of the same name (no duplicate entry, overlay wins)", () => {
    const shadow: LeoToolDef = { name: "get_x", description: "shadowed", kind: "read", allowedRoles: ["admin"], parameters: {}, run: async () => ({ shadow: true }) };
    const reg = overlayRegistry(createToolRegistry(base, policy), [shadow], policy);
    const entries = reg.buildModelTools("admin").filter((t) => t.function.name === "get_x");
    expect(entries).toHaveLength(1);
    expect(entries[0]!.function.description).toBe("shadowed");
  });
});
