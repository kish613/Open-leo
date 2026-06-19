import { describe, it, expect } from "vitest";
import { createChatHandler } from "./handler.js";
import { createToolRegistry, defaultRolePolicy, buildSystemPrompt, type LeoToolDef, type StreamEvent } from "@open-leo/core";
import { createMemoryStore } from "@open-leo/store-memory";

const policy = defaultRolePolicy({ readRoles: ["admin", "viewer"], mutateRoles: ["admin"] });
const tools: LeoToolDef[] = [
  { name: "set_x", description: "", kind: "mutate", parameters: {},
    preview: async () => ({ title: "Set X", preview: { kind: "update", summary: "x→1" } }),
    execute: async () => ({ done: true }) },
];

function transportThatCalls(name: string) {
  return { async stream({ emit }: any) { emit({ type: "delta", text: "" }); return { content: "", toolCalls: [{ id: "1", type: "function", function: { name, arguments: "{}" } }] }; } };
}

describe("createChatHandler", () => {
  const auth = { userId: "u", role: "admin" };
  it("stages a pending action on a new turn, then executes it on approval", async () => {
    const store = createMemoryStore();
    const registry = createToolRegistry(tools, policy);
    const handler = createChatHandler({
      store, registry, policy, transport: transportThatCalls("set_x") as any,
      buildSystemPrompt: () => buildSystemPrompt({ assistantName: "Humphrey", productDescription: "x", capabilities: [], role: "admin", now: "t" }),
    });

    const e1: StreamEvent[] = [];
    await handler.handle({ messages: [{ role: "user", content: "set x" }], conversationId: null }, auth, (e) => e1.push(e), new AbortController().signal);
    const action = e1.find((e) => e.type === "action") as any;
    expect(action?.action?.pendingActionId).toBeTruthy();

    const e2: StreamEvent[] = [];
    await handler.handle({ messages: [{ role: "user", content: "set x" }], pendingActionId: action.action.pendingActionId, approve: true, resume: false }, auth, (e) => e2.push(e), new AbortController().signal);
    expect(e2.some((e) => e.type === "tool_result" && e.ok)).toBe(true);
    expect((await store.getPendingAction(action.action.pendingActionId))?.status).toBe("executed");
  });

  it("blocks approval when approver's role has been downgraded below mutate", async () => {
    const store = createMemoryStore();
    const registry = createToolRegistry(tools, policy);
    // Stage a pending action as admin
    const id = await store.createPendingAction({ userId: "u", toolName: "set_x", args: {}, preview: { kind: "update", summary: "x→1" } });
    const handler = createChatHandler({
      store, registry, policy, transport: {} as any,
      buildSystemPrompt: () => "sys",
    });
    // Try to approve as same userId but now with role "viewer" (not in mutateRoles)
    const events: StreamEvent[] = [];
    await handler.handle(
      { messages: [], pendingActionId: id, approve: true },
      { userId: "u", role: "viewer" },
      (e) => events.push(e),
      new AbortController().signal,
    );
    expect(events.some((e) => e.type === "error")).toBe(true);
    expect((await store.getPendingAction(id))?.status).toBe("pending"); // untouched — not claimed/executed
  });

  it("rejects approving someone else's pending action", async () => {
    const store = createMemoryStore();
    const registry = createToolRegistry(tools, policy);
    const id = await store.createPendingAction({ userId: "owner", toolName: "set_x", args: {}, preview: { kind: "update", summary: "" } });
    const handler = createChatHandler({ store, registry, policy, transport: {} as any, buildSystemPrompt: () => "sys" });
    const events: StreamEvent[] = [];
    await handler.handle({ messages: [], pendingActionId: id, approve: true }, { userId: "intruder", role: "admin" }, (e) => events.push(e), new AbortController().signal);
    expect(events.some((e) => e.type === "error")).toBe(true);
    expect((await store.getPendingAction(id))?.status).toBe("pending"); // untouched
  });
});
