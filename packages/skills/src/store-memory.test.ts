import { describe, it, expect } from "vitest";
import { createMemorySkillStore } from "./store-memory.js";
import type { LearnedSkill, SkillEpisode } from "./types.js";

function ep(signature: string): SkillEpisode {
  return { signature, query: "q", toolCalls: [], ok: true, createdAt: "2026-07-01T00:00:00.000Z" };
}
function skill(name: string, signature: string): LearnedSkill {
  return { id: name, name, description: "", signature, triggerExamples: [], parameters: {}, steps: [], toolsUsed: [], status: "active", uses: 0, createdAt: "2026-07-01T00:00:00.000Z" };
}

describe("createMemorySkillStore", () => {
  it("counts episodes per signature and reports no active skill initially", async () => {
    const s = createMemorySkillStore();
    expect(await s.recordEpisode(ep("deals open"))).toEqual({ count: 1, hasActiveSkill: false });
    expect(await s.recordEpisode(ep("deals open"))).toEqual({ count: 2, hasActiveSkill: false });
    expect((await s.listEpisodes("deals open")).length).toBe(2);
  });

  it("reports hasActiveSkill once a matching active skill is saved", async () => {
    const s = createMemorySkillStore();
    await s.saveSkill(skill("skill_deals", "deals open"));
    expect(await s.recordEpisode(ep("deals open"))).toEqual({ count: 1, hasActiveSkill: true });
    expect((await s.listActiveSkills()).map((x) => x.name)).toEqual(["skill_deals"]);
  });

  it("disabling a skill removes it from listActiveSkills and clears hasActiveSkill", async () => {
    const s = createMemorySkillStore();
    await s.saveSkill(skill("skill_deals", "deals open"));
    await s.setStatus("skill_deals", "disabled");
    expect(await s.listActiveSkills()).toEqual([]);
    expect(await s.recordEpisode(ep("deals open"))).toEqual({ count: 1, hasActiveSkill: false });
  });

  it("bumpUse increments the counter", async () => {
    const s = createMemorySkillStore();
    await s.saveSkill(skill("skill_deals", "deals open"));
    await s.bumpUse("skill_deals");
    await s.bumpUse("skill_deals");
    expect((await s.listActiveSkills())[0]!.uses).toBe(2);
  });
});
