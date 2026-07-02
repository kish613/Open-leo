import type { Json, ModelMessage, ModelTransport, ToolRegistry, ToolSchema } from "@open-leo/core";
import type { LearnedSkill, SkillEpisode, SkillStep } from "./types.js";

interface RawPlan {
  name?: unknown;
  description?: unknown;
  parameters?: unknown;
  steps?: unknown;
  triggerExamples?: unknown;
}

function collectRefs(value: unknown, acc: string[] = []): string[] {
  if (typeof value === "string") {
    for (const m of value.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)) acc.push(m[1]!);
  } else if (Array.isArray(value)) {
    for (const v of value) collectRefs(v, acc);
  } else if (value && typeof value === "object") {
    for (const v of Object.values(value as Record<string, unknown>)) collectRefs(v, acc);
  }
  return acc;
}

/** Pure validator: returns a LearnedSkill only if the plan is a safe, read-only, well-formed macro. */
export function validateSkillPlan(plan: RawPlan, signature: string, registry: ToolRegistry, createdAt: string): LearnedSkill | null {
  if (typeof plan.name !== "string" || !/^skill_[a-z0-9_]+$/.test(plan.name)) return null;
  if (typeof plan.description !== "string" || plan.description.length === 0) return null;
  if (!plan.parameters || typeof plan.parameters !== "object" || Array.isArray(plan.parameters)) return null;
  if (!Array.isArray(plan.steps) || plan.steps.length === 0) return null;

  const props = (plan.parameters as { properties?: unknown }).properties;
  const declaredParams = new Set(props && typeof props === "object" ? Object.keys(props as Record<string, unknown>) : []);
  const bindings = new Set<string>();
  const steps: SkillStep[] = [];

  for (const raw of plan.steps as unknown[]) {
    if (!raw || typeof raw !== "object") return null;
    const s = raw as { tool?: unknown; args?: unknown; as?: unknown };
    if (typeof s.tool !== "string") return null;
    if (!registry.getTool(s.tool) || registry.isMutation(s.tool)) return null; // G1
    const args = s.args && typeof s.args === "object" && !Array.isArray(s.args) ? (s.args as Record<string, unknown>) : {};
    for (const ref of collectRefs(args)) {
      const [root, key] = ref.split(".");
      if (root === "param") { if (!declaredParams.has(key ?? "")) return null; }
      else if (root === "steps") { if (!bindings.has(key ?? "")) return null; }
      else return null;
    }
    if (s.as !== undefined && typeof s.as !== "string") return null;
    if (typeof s.as === "string") bindings.add(s.as);
    steps.push({ tool: s.tool, args, ...(typeof s.as === "string" ? { as: s.as } : {}) });
  }

  const triggerExamples = Array.isArray(plan.triggerExamples)
    ? plan.triggerExamples.filter((t): t is string => typeof t === "string")
    : [];

  return {
    id: plan.name,
    name: plan.name,
    description: plan.description,
    signature,
    triggerExamples,
    parameters: plan.parameters as Json,
    steps,
    toolsUsed: Array.from(new Set(steps.map((s) => s.tool))),
    status: "active",
    uses: 0,
    createdAt,
  };
}

function safeJson(content: string): RawPlan | null {
  const fenced = content.replace(/```(?:json)?/gi, "").trim();
  const start = fenced.indexOf("{");
  const end = fenced.lastIndexOf("}");
  if (start === -1 || end === -1 || end < start) return null;
  try {
    const parsed: unknown = JSON.parse(fenced.slice(start, end + 1));
    return parsed && typeof parsed === "object" ? (parsed as RawPlan) : null;
  } catch {
    return null;
  }
}

const DISTILL_SYSTEM =
  "You convert a set of repeated user questions into ONE reusable macro over EXISTING read tools. " +
  "Respond with STRICT JSON only, matching: " +
  '{"name":"skill_<snake_case>","description":"<what it answers + when to use it>",' +
  '"parameters":{"type":"object","properties":{...}},"steps":[{"tool":"<read tool name>",' +
  '"args":{...},"as":"<binding>"}],"triggerExamples":["..."]}. ' +
  "Rules: use ONLY the listed read tools; never a tool not listed. " +
  "Reference macro inputs as {{param.<name>}} and earlier step outputs as {{steps.<binding>.<field>}}. " +
  "Keep the plan minimal. Output nothing but the JSON object.";

function buildDistillPrompt(episodes: SkillEpisode[], availableTools: ToolSchema[]): string {
  const toolList = availableTools.map((t) => `- ${t.function.name}: ${t.function.description}`).join("\n");
  const examples = episodes.slice(0, 8).map((e) => {
    const calls = e.toolCalls.map((c) => `${c.name}(${JSON.stringify(c.args)})`).join(", ");
    return `- "${e.query}" → [${calls}]`;
  }).join("\n");
  return `Available read tools:\n${toolList}\n\nRepeated questions and the read tools that answered them:\n${examples}\n\nProduce the macro JSON.`;
}

/** Model-assisted, one-time distillation. Returns null on any failure — no skill is saved. */
export async function distillSkill(opts: {
  episodes: SkillEpisode[];
  availableTools: ToolSchema[];
  registry: ToolRegistry;
  transport: ModelTransport;
  role?: string;
  signal?: AbortSignal;
}): Promise<LearnedSkill | null> {
  if (opts.episodes.length === 0) return null;
  const signature = opts.episodes[0]!.signature;
  const messages: ModelMessage[] = [
    { role: "system", content: DISTILL_SYSTEM },
    { role: "user", content: buildDistillPrompt(opts.episodes, opts.availableTools) },
  ];
  let content = "";
  try {
    const res = await opts.transport.stream({
      messages,
      tools: [],
      role: opts.role ?? "system",
      emit: () => {},
      signal: opts.signal ?? new AbortController().signal,
    });
    content = res.content;
  } catch {
    return null;
  }
  const parsed = safeJson(content);
  if (!parsed) return null;
  return validateSkillPlan(parsed, signature, opts.registry, new Date().toISOString());
}
