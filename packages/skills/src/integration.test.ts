import { describe, it, expect } from "vitest";
import { runConversation, createToolRegistry, defaultRolePolicy, type LeoToolDef, type ModelTransport, type StreamEvent } from "@open-leo/core";
import { createSkillEngine } from "./engine.js";
import { createMemorySkillStore } from "./store-memory.js";
import { createDefaultMatcher } from "./matcher.js";

const policy = defaultRolePolicy({ readRoles: ["admin"], mutateRoles: ["admin"] });
const tools: LeoToolDef[] = [
  { name: "list_deals", description: "list deals", kind: "read", parameters: {}, run: async () => ({ deals: [1, 2, 3] }) },
];
const registry = createToolRegistry(tools, policy);
const auth = { userId: "u", role: "admin" };
const ac = new AbortController();

const planJson = JSON.stringify({
  name: "skill_open_deals", description: "list the open deals",
  parameters: { type: "object", properties: {} },
  steps: [{ tool: "list_deals", args: {}, as: "found" }],
  triggerExamples: ["how many open deals"],
});

/** Transport that (a) always answers a "how many open deals" turn by calling list_deals then replying,
 *  and (b) returns the distillation plan when asked for JSON (system prompt starts with "You convert"). */
function smartTransport(): ModelTransport {
  return {
    async stream({ messages }) {
      const sys = messages[0];
      if (sys && sys.role === "system" && sys.content.startsWith("You convert")) {
        return { content: planJson, toolCalls: [] };
      }
      const alreadyRead = messages.some((m) => m.role === "tool");
      if (!alreadyRead) {
        return { content: "", toolCalls: [{ id: "1", type: "function", function: { name: "list_deals", arguments: "{}" } }] };
      }
      return { content: "there are 3 open deals", toolCalls: [] };
    },
  };
}

describe("skills end-to-end", () => {
  it("learns skill_open_deals after 3 turns and then exposes it to the model", async () => {
    const store = createMemorySkillStore();
    const engine = createSkillEngine({ store, matcher: createDefaultMatcher(), registry, transport: smartTransport(), learnThreshold: 3, similarityThreshold: 0.5 });

    for (let i = 0; i < 3; i += 1) {
      await runConversation({
        systemPrompt: "sys", messages: [{ role: "user", content: "how many open deals" }],
        auth, registry, policy, transport: smartTransport(), store: {} as any,
        emit: () => {}, signal: ac.signal, skillEngine: engine,
      });
    }

    expect((await store.listActiveSkills()).map((s) => s.name)).toEqual(["skill_open_deals"]);

    // On the next matching turn, the macro is offered as a tool.
    let offered: string[] = [];
    const spyTransport: ModelTransport = {
      async stream({ tools: t, emit }) { offered = t.map((x) => x.function.name); emit({ type: "delta", text: "" }); return { content: "done", toolCalls: [] }; },
    };
    const events: StreamEvent[] = [];
    await runConversation({
      systemPrompt: "sys", messages: [{ role: "user", content: "count of open deals" }],
      auth, registry, policy, transport: spyTransport, store: {} as any,
      emit: (e) => events.push(e), signal: ac.signal, skillEngine: engine,
    });
    expect(offered).toContain("skill_open_deals");
    expect(events.at(-1)).toEqual({ type: "done" });
  });
});
