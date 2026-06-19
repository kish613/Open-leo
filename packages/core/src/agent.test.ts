import { describe, it, expect } from "vitest";
import { runConversation, buildResumeMessages } from "./agent.js";
import { createToolRegistry, type LeoToolDef } from "./tools.js";
import { defaultRolePolicy } from "./roles.js";
import type { ModelTransport } from "./agent.js";
import type { StreamEvent } from "./types.js";

const policy = defaultRolePolicy({ readRoles: ["admin", "viewer"], mutateRoles: ["admin"] });

const tools: LeoToolDef[] = [
  { name: "get_x", description: "", kind: "read", parameters: {}, run: async () => ({ value: 7 }) },
  { name: "set_x", description: "", kind: "mutate", parameters: {},
    preview: async () => ({ title: "Set X", preview: { kind: "update", summary: "x→1" } }),
    execute: async () => ({ done: true }) },
];

/** Scripted transport: returns a queued response per call. */
function scriptedTransport(script: Array<{ content: string; toolCalls?: any[] }>): ModelTransport {
  let i = 0;
  return {
    async stream({ emit }) {
      const turn = script[i++] ?? { content: "", toolCalls: [] };
      if (turn.content) emit({ type: "delta", text: turn.content });
      return { content: turn.content, toolCalls: turn.toolCalls ?? [] };
    },
  };
}

function collect() {
  const events: StreamEvent[] = [];
  return { emit: (e: StreamEvent) => events.push(e), events };
}

describe("runConversation", () => {
  const auth = { userId: "u", role: "admin" };
  const ac = new AbortController();

  it("runs a read tool then finishes", async () => {
    const reg = createToolRegistry(tools, policy);
    const sink = collect();
    const created: string[] = [];
    const store: any = { createPendingAction: async () => { created.push("x"); return "p1"; } };
    const transport = scriptedTransport([
      { content: "", toolCalls: [{ id: "1", type: "function", function: { name: "get_x", arguments: "{}" } }] },
      { content: "x is 7", toolCalls: [] },
    ]);
    await runConversation({
      systemPrompt: "sys", messages: [{ role: "user", content: "what is x" }],
      auth, registry: reg, policy, transport, store, emit: sink.emit, signal: ac.signal,
    });
    expect(sink.events.find((e) => e.type === "tool_result" && e.ok)).toBeTruthy();
    expect(created).toHaveLength(0); // no mutation persisted
    expect(sink.events.at(-1)).toEqual({ type: "done" });
  });

  it("halts and persists a pending action on the first mutation", async () => {
    const reg = createToolRegistry(tools, policy);
    const sink = collect();
    const store: any = { createPendingAction: async () => "pending-123" };
    const transport = scriptedTransport([
      { content: "", toolCalls: [{ id: "1", type: "function", function: { name: "set_x", arguments: "{}" } }] },
    ]);
    await runConversation({
      systemPrompt: "sys", messages: [{ role: "user", content: "set x to 1" }],
      auth, registry: reg, policy, transport, store, emit: sink.emit, signal: ac.signal,
    });
    const action = sink.events.find((e) => e.type === "action");
    expect(action).toMatchObject({ type: "action", action: { pendingActionId: "pending-123", toolName: "set_x" } });
  });

  it("never offers mutate tools to a viewer", async () => {
    const reg = createToolRegistry(tools, policy);
    let offered: string[] = [];
    const transport: ModelTransport = {
      async stream({ tools, emit }) { offered = tools.map((t) => t.function.name); emit({ type: "delta", text: "" }); return { content: "", toolCalls: [] }; },
    };
    await runConversation({
      systemPrompt: "sys", messages: [{ role: "user", content: "hi" }],
      auth: { userId: "u", role: "viewer" }, registry: reg, policy, transport,
      store: {} as any, emit: () => {}, signal: ac.signal,
    });
    expect(offered).toEqual(["get_x"]);
  });
});

describe("buildResumeMessages", () => {
  it("appends an applied-marker assistant turn and a continue prompt", () => {
    const out = buildResumeMessages({ transcript: [{ role: "user", content: "do it" }], toolName: "set_x", summary: "x set", result: { done: true } });
    expect(out).toHaveLength(3);
    expect(out[1]!.role).toBe("assistant");
    expect(out[2]!.content.toLowerCase()).toContain("continue");
  });
});
