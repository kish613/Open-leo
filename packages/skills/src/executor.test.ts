import { describe, it, expect } from "vitest";
import { createToolRegistry, type LeoToolDef } from "@open-leo/core";
import { defaultRolePolicy } from "@open-leo/core";
import { runSkill, buildSkillTools } from "./executor.js";
import type { LearnedSkill } from "./types.js";

const policy = defaultRolePolicy({ readRoles: ["admin"], mutateRoles: ["admin"] });
const tools: LeoToolDef[] = [
  { name: "list_deals", description: "", kind: "read", parameters: {}, run: async (args) => ({ deals: [{ status: args.status }, { status: args.status }] }) },
  { name: "count", description: "", kind: "read", parameters: {}, run: async (args) => ({ n: (args.items as unknown[]).length }) },
  { name: "delete_deal", description: "", kind: "mutate", parameters: {}, preview: async () => ({ title: "", preview: { kind: "delete", summary: "" } }), execute: async () => ({ done: true }) },
];
const registry = createToolRegistry(tools, policy);
const auth = { userId: "u", role: "admin" };

const skill: LearnedSkill = {
  id: "skill_open_deals", name: "skill_open_deals", description: "count open deals", signature: "deals open",
  triggerExamples: [], parameters: { type: "object", properties: { status: { type: "string" } } },
  steps: [
    { tool: "list_deals", args: { status: "{{param.status}}" }, as: "found" },
    { tool: "count", args: { items: "{{steps.found.deals}}" }, as: "total" },
  ],
  toolsUsed: ["list_deals", "count"], status: "active", uses: 0, createdAt: "2026-07-01T00:00:00.000Z",
};

describe("runSkill", () => {
  it("threads params and prior-step outputs through read tools", async () => {
    const out = await runSkill(skill, { status: "open" }, auth, registry);
    expect(out).toEqual({ found: { deals: [{ status: "open" }, { status: "open" }] }, total: { n: 2 } });
  });

  it("aborts if a step references a mutating tool (G1)", async () => {
    const bad: LearnedSkill = { ...skill, steps: [{ tool: "delete_deal", args: {} }] };
    await expect(runSkill(bad, {}, auth, registry)).rejects.toThrow(/not an allowed read tool/);
  });

  it("aborts if a step tool is not allowed for the role", async () => {
    const viewer = { userId: "v", role: "viewer" };
    await expect(runSkill(skill, { status: "open" }, viewer, registry)).rejects.toThrow(/not an allowed read tool/);
  });
});

describe("buildSkillTools", () => {
  it("makes a read tool def whose run executes the plan", async () => {
    const [def] = buildSkillTools([skill], auth, registry);
    expect(def!.name).toBe("skill_open_deals");
    expect(def!.kind).toBe("read");
    expect(def!.allowedRoles).toEqual(["admin"]);
    expect(await def!.run!({ status: "open" }, auth)).toEqual({ found: { deals: [{ status: "open" }, { status: "open" }] }, total: { n: 2 } });
  });
});
