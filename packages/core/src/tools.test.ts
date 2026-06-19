import { describe, it, expect } from "vitest";
import { createToolRegistry, type LeoToolDef } from "./tools.js";
import { defaultRolePolicy } from "./roles.js";

const policy = defaultRolePolicy({ readRoles: ["admin", "viewer"], mutateRoles: ["admin"] });

const defs: LeoToolDef[] = [
  { name: "get_x", description: "", kind: "read", parameters: {}, run: async () => ({ ok: true }) },
  { name: "set_x", description: "", kind: "mutate", parameters: {},
    preview: async () => ({ title: "Set X", preview: { kind: "update", summary: "x→1" } }),
    execute: async () => ({ done: true }) },
];

describe("tool registry", () => {
  const reg = createToolRegistry(defs, policy);
  it("classifies mutation vs read", () => {
    expect(reg.isMutation("set_x")).toBe(true);
    expect(reg.isMutation("get_x")).toBe(false);
  });
  it("gates tools by role", () => {
    expect(reg.isToolAllowedForRole("set_x", "viewer")).toBe(false);
    expect(reg.isToolAllowedForRole("get_x", "viewer")).toBe(true);
  });
  it("builds role-filtered model schemas", () => {
    expect(reg.buildModelTools("viewer").map((t) => t.function.name)).toEqual(["get_x"]);
  });
  it("runs reads and previews/executes mutations", async () => {
    const auth = { userId: "u", role: "admin" };
    expect(await reg.runReadTool("get_x", {}, auth)).toEqual({ ok: true });
    expect((await reg.buildToolPreview("set_x", {}, auth)).title).toBe("Set X");
    expect(await reg.executeMutation("set_x", {}, auth)).toEqual({ done: true });
  });
});
