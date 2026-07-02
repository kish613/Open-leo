import { describe, it, expect } from "vitest";
import { runConversation, type ModelTransport } from "./agent.js";
import { createToolRegistry, type LeoToolDef } from "./tools.js";
import { defaultRolePolicy } from "./roles.js";
import type { SkillEngine, SkillTurn } from "./skills.js";
import type { StreamEvent } from "./types.js";

const policy = defaultRolePolicy({ readRoles: ["admin"], mutateRoles: ["admin"] });
const tools: LeoToolDef[] = [
  { name: "get_x", description: "", kind: "read", parameters: {}, run: async () => ({ value: 7 }) },
];
const auth = { userId: "u", role: "admin" };
const ac = new AbortController();

function scripted(script: Array<{ content: string; toolCalls?: any[] }>): ModelTransport {
  let i = 0;
  return { async stream({ emit }) { const t = script[i++] ?? { content: "", toolCalls: [] }; if (t.content) emit({ type: "delta", text: t.content }); return { content: t.content, toolCalls: t.toolCalls ?? [] }; } };
}
function collect() { const events: StreamEvent[] = []; return { emit: (e: StreamEvent) => events.push(e), events }; }

describe("runConversation + skillEngine", () => {
  it("exposes selected macro tools to the model", async () => {
    const macro: LeoToolDef = { name: "skill_x", description: "", kind: "read", allowedRoles: ["admin"], parameters: {}, run: async () => ({ ok: true }) };
    let offered: string[] = [];
    const engine: SkillEngine = { async select() { return [macro]; }, async record() {} };
    const transport: ModelTransport = { async stream({ tools, emit }) { offered = tools.map((t) => t.function.name); emit({ type: "delta", text: "" }); return { content: "", toolCalls: [] }; } };
    await runConversation({ systemPrompt: "sys", messages: [{ role: "user", content: "hi" }], auth, registry: createToolRegistry(tools, policy), policy, transport, store: {} as any, emit: () => {}, signal: ac.signal, skillEngine: engine });
    expect(offered).toContain("skill_x");
  });

  it("records the completed turn with the read calls that ran", async () => {
    const recorded: SkillTurn[] = [];
    const engine: SkillEngine = { async select() { return []; }, async record(t) { recorded.push(t); } };
    const transport = scripted([
      { content: "", toolCalls: [{ id: "1", type: "function", function: { name: "get_x", arguments: "{}" } }] },
      { content: "x is 7", toolCalls: [] },
    ]);
    await runConversation({ systemPrompt: "sys", messages: [{ role: "user", content: "what is x" }], auth, registry: createToolRegistry(tools, policy), policy, transport, store: {} as any, emit: () => {}, signal: ac.signal, skillEngine: engine });
    expect(recorded).toHaveLength(1);
    expect(recorded[0]!.query).toBe("what is x");
    expect(recorded[0]!.toolCalls).toEqual([{ name: "get_x", args: {} }]);
    expect(recorded[0]!.ok).toBe(true);
  });

  it("never lets a select/record throw break the conversation", async () => {
    const engine: SkillEngine = { async select() { throw new Error("boom"); }, async record() { throw new Error("boom"); } };
    const sink = collect();
    const transport = scripted([{ content: "hello", toolCalls: [] }]);
    await runConversation({ systemPrompt: "sys", messages: [{ role: "user", content: "hi" }], auth, registry: createToolRegistry(tools, policy), policy, transport, store: {} as any, emit: sink.emit, signal: ac.signal, skillEngine: engine });
    expect(sink.events.at(-1)).toEqual({ type: "done" });
  });
});
