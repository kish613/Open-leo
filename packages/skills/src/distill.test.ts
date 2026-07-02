import { describe, it, expect } from "vitest";
import { createToolRegistry, defaultRolePolicy, type LeoToolDef, type ModelTransport } from "@open-leo/core";
import { validateSkillPlan, distillSkill } from "./distill.js";
import type { SkillEpisode } from "./types.js";

const policy = defaultRolePolicy({ readRoles: ["admin"], mutateRoles: ["admin"] });
const tools: LeoToolDef[] = [
  { name: "list_deals", description: "list deals", kind: "read", parameters: {}, run: async () => ({}) },
  { name: "delete_deal", description: "", kind: "mutate", parameters: {}, preview: async () => ({ title: "", preview: { kind: "delete", summary: "" } }), execute: async () => ({}) },
];
const registry = createToolRegistry(tools, policy);
const CREATED = "2026-07-01T00:00:00.000Z";

const goodPlan = {
  name: "skill_open_deals",
  description: "count open deals",
  parameters: { type: "object", properties: { status: { type: "string" } } },
  steps: [{ tool: "list_deals", args: { status: "{{param.status}}" }, as: "found" }],
  triggerExamples: ["how many open deals"],
};

describe("validateSkillPlan", () => {
  it("accepts a well-formed read-only plan", () => {
    const skill = validateSkillPlan(goodPlan, "deals open", registry, CREATED);
    expect(skill).not.toBeNull();
    expect(skill!.id).toBe("skill_open_deals");
    expect(skill!.toolsUsed).toEqual(["list_deals"]);
    expect(skill!.status).toBe("active");
  });

  it("rejects a plan that references a mutating tool (G1)", () => {
    const plan = { ...goodPlan, steps: [{ tool: "delete_deal", args: {} }] };
    expect(validateSkillPlan(plan, "deals open", registry, CREATED)).toBeNull();
  });

  it("rejects an unknown tool, a bad name, or an unresolved ref", () => {
    expect(validateSkillPlan({ ...goodPlan, steps: [{ tool: "nope", args: {} }] }, "s", registry, CREATED)).toBeNull();
    expect(validateSkillPlan({ ...goodPlan, name: "BadName" }, "s", registry, CREATED)).toBeNull();
    expect(validateSkillPlan({ ...goodPlan, steps: [{ tool: "list_deals", args: { x: "{{param.missing}}" } }] }, "s", registry, CREATED)).toBeNull();
    expect(validateSkillPlan({ ...goodPlan, steps: [{ tool: "list_deals", args: { x: "{{steps.ghost.y}}" } }] }, "s", registry, CREATED)).toBeNull();
  });
});

function fakeTransport(content: string): ModelTransport {
  return { async stream() { return { content, toolCalls: [] }; } };
}
const episodes: SkillEpisode[] = [
  { signature: "deals open", query: "how many open deals", toolCalls: [{ name: "list_deals", args: {} }], ok: true, createdAt: CREATED },
];

describe("distillSkill", () => {
  it("returns a validated skill when the model emits a good plan (even fenced)", async () => {
    const transport = fakeTransport("```json\n" + JSON.stringify(goodPlan) + "\n```");
    const skill = await distillSkill({ episodes, availableTools: registry.buildModelTools("admin"), registry, transport });
    expect(skill!.name).toBe("skill_open_deals");
  });

  it("returns null on unparseable model output", async () => {
    const skill = await distillSkill({ episodes, availableTools: registry.buildModelTools("admin"), registry, transport: fakeTransport("sorry, no idea") });
    expect(skill).toBeNull();
  });

  it("returns null for an empty episode list", async () => {
    expect(await distillSkill({ episodes: [], availableTools: [], registry, transport: fakeTransport("{}") })).toBeNull();
  });
});
