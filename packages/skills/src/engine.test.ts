import { describe, it, expect } from "vitest";
import { createToolRegistry, defaultRolePolicy, type LeoToolDef, type ModelTransport } from "@open-leo/core";
import { createSkillEngine } from "./engine.js";
import { createMemorySkillStore } from "./store-memory.js";
import { createDefaultMatcher } from "./matcher.js";

const policy = defaultRolePolicy({ readRoles: ["admin"], mutateRoles: ["admin"] });
const tools: LeoToolDef[] = [
  { name: "list_deals", description: "list deals", kind: "read", parameters: {}, run: async () => ({ deals: [] }) },
];
const registry = createToolRegistry(tools, policy);
const auth = { userId: "u", role: "admin" };

const planJson = JSON.stringify({
  name: "skill_open_deals", description: "count open deals",
  parameters: { type: "object", properties: {} },
  steps: [{ tool: "list_deals", args: {}, as: "found" }],
  triggerExamples: ["how many open deals"],
});
const transport: ModelTransport = { async stream() { return { content: planJson, toolCalls: [] }; } };

describe("createSkillEngine", () => {
  it("learns a skill after the threshold of distinct episodes and then exposes it", async () => {
    const store = createMemorySkillStore();
    // similarityThreshold 0.5 so a realistic paraphrase (~0.67 Jaccard) matches deterministically;
    // the shipped default stays 0.8.
    const engine = createSkillEngine({ store, matcher: createDefaultMatcher(), registry, transport, learnThreshold: 3, similarityThreshold: 0.5 });

    // Before learning: nothing to select.
    expect(await engine.select("how many open deals", auth)).toHaveLength(0);

    for (let i = 0; i < 3; i += 1) {
      await engine.record({ query: "how many open deals", auth, toolCalls: [{ name: "list_deals", args: {} }], ok: true });
    }

    const active = await store.listActiveSkills();
    expect(active.map((s) => s.name)).toEqual(["skill_open_deals"]);

    // A paraphrase now matches and is exposed as a macro tool.
    const offered = await engine.select("count of open deals", auth);
    expect(offered.map((t) => t.name)).toEqual(["skill_open_deals"]);
  });

  it("does not learn from failed turns", async () => {
    const store = createMemorySkillStore();
    const engine = createSkillEngine({ store, matcher: createDefaultMatcher(), registry, transport, learnThreshold: 2 });
    await engine.record({ query: "how many open deals", auth, toolCalls: [], ok: false });
    await engine.record({ query: "how many open deals", auth, toolCalls: [], ok: false });
    expect(await store.listActiveSkills()).toEqual([]);
  });

  it("drops mutating tool calls from recorded episodes", async () => {
    const withMutate = createToolRegistry([
      ...tools,
      { name: "delete_deal", description: "", kind: "mutate", parameters: {}, preview: async () => ({ title: "", preview: { kind: "delete", summary: "" } }), execute: async () => ({}) },
    ], policy);
    const store = createMemorySkillStore();
    const engine = createSkillEngine({ store, matcher: createDefaultMatcher(), registry: withMutate, transport, learnThreshold: 1 });
    await engine.record({ query: "remove a deal", auth, toolCalls: [{ name: "delete_deal", args: { id: "1" } }], ok: true });
    const eps = await store.listEpisodes(createDefaultMatcher().signature("remove a deal"));
    expect(eps[0]!.toolCalls).toEqual([]); // mutation filtered out
  });

  it("bumps uses only on real invocation, not on mere exposure", async () => {
    const store = createMemorySkillStore();
    const engine = createSkillEngine({ store, matcher: createDefaultMatcher(), registry, transport, learnThreshold: 3, similarityThreshold: 0.5 });
    await store.saveSkill({ id: "skill_open_deals", name: "skill_open_deals", description: "", signature: "deals open", triggerExamples: ["how many open deals"], parameters: {}, steps: [{ tool: "list_deals", args: {} }], toolsUsed: ["list_deals"], status: "active", uses: 0, createdAt: "2026-07-01T00:00:00.000Z" });
    await engine.select("how many open deals", auth);
    expect((await store.listActiveSkills())[0]!.uses).toBe(0);
    await engine.record({ query: "how many open deals", auth, toolCalls: [{ name: "skill_open_deals", args: {} }], ok: true });
    expect((await store.listActiveSkills())[0]!.uses).toBe(1);
  });
});
