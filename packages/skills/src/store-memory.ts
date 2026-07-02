import type { LearnedSkill, SkillEpisode, SkillStore } from "./types.js";

export function createMemorySkillStore(): SkillStore {
  const episodes = new Map<string, SkillEpisode[]>();
  const skills = new Map<string, LearnedSkill>();
  const hasActive = (signature: string) =>
    Array.from(skills.values()).some((s) => s.signature === signature && s.status === "active");
  return {
    async recordEpisode(ep) {
      const list = episodes.get(ep.signature) ?? [];
      list.push(ep);
      episodes.set(ep.signature, list);
      return { count: list.length, hasActiveSkill: hasActive(ep.signature) };
    },
    async listEpisodes(signature) {
      return episodes.get(signature) ?? [];
    },
    async listActiveSkills() {
      return Array.from(skills.values()).filter((s) => s.status === "active");
    },
    async saveSkill(skill) {
      skills.set(skill.id, skill);
      return skill.id;
    },
    async bumpUse(id) {
      const s = skills.get(id);
      if (s) s.uses += 1;
    },
    async setStatus(id, status) {
      const s = skills.get(id);
      if (s) s.status = status;
    },
  };
}
