import { describe, it, expect } from "vitest";
import { createFetchHandler } from "./fetch.js";
import { createChatHandler } from "./handler.js";
import { createToolRegistry, defaultRolePolicy, buildSystemPrompt, type LeoToolDef, type StreamEvent } from "@open-leo/core";
import { createMemoryStore } from "@open-leo/store-memory";

const policy = defaultRolePolicy({ readRoles: ["admin", "viewer"], mutateRoles: ["admin"] });
const tools: LeoToolDef[] = [
  {
    name: "set_x", description: "", kind: "mutate", parameters: {},
    preview: async () => ({ title: "Set X", preview: { kind: "update", summary: "x→1" } }),
    execute: async () => ({ done: true }),
  },
];

function transportThatCalls(name: string) {
  return {
    async stream({ emit }: any) {
      emit({ type: "delta", text: "" });
      return { content: "", toolCalls: [{ id: "1", type: "function", function: { name, arguments: "{}" } }] };
    },
  };
}

function realHandler() {
  const store = createMemoryStore();
  const registry = createToolRegistry(tools, policy);
  const handler = createChatHandler({
    store, registry, policy, transport: transportThatCalls("set_x") as any,
    buildSystemPrompt: () => buildSystemPrompt({ assistantName: "Humphrey", productDescription: "x", capabilities: [], role: "admin", now: "t" }),
  });
  return { handler, store };
}

function post(body: unknown): Request {
  return new Request("http://localhost/api/humphrey", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function readFrames(res: Response): Promise<StreamEvent[]> {
  const raw = await res.text();
  return raw.split("\n\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice("data: ".length)));
}

const authOk = async () => ({ userId: "u", role: "admin" });

describe("createFetchHandler", () => {
  it("streams an approval action then executes it on approval", async () => {
    const { handler, store } = realHandler();
    const route = createFetchHandler({ handler, authenticate: authOk });

    const res1 = await route(post({ messages: [{ role: "user", content: "set x" }], conversationId: null }));
    expect(res1.status).toBe(200);
    expect(res1.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    const frames1 = await readFrames(res1);
    const action = frames1.find((e) => e.type === "action") as any;
    expect(action?.action?.pendingActionId).toBeTruthy();

    const res2 = await route(post({ messages: [{ role: "user", content: "set x" }], pendingActionId: action.action.pendingActionId, approve: true, resume: false }));
    const frames2 = await readFrames(res2);
    expect(frames2.some((e) => e.type === "tool_result" && e.ok)).toBe(true);
    expect((await store.getPendingAction(action.action.pendingActionId))?.status).toBe("executed");
  });

  it("returns 405 for non-POST", async () => {
    const { handler } = realHandler();
    const route = createFetchHandler({ handler, authenticate: authOk });
    const res = await route(new Request("http://localhost/api/humphrey", { method: "GET" }));
    expect(res.status).toBe(405);
    expect(await res.json()).toEqual({ error: "Method not allowed" });
  });

  it("returns 401 when authenticate returns null", async () => {
    const { handler } = realHandler();
    const route = createFetchHandler({ handler, authenticate: async () => null });
    const res = await route(post({ messages: [] }));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Unauthorized" });
  });

  it("returns 429 with the retry hint when rate-limited", async () => {
    const { handler } = realHandler();
    const route = createFetchHandler({ handler, authenticate: authOk, rateLimit: { check: () => ({ ok: false, retryAfterSeconds: 5 }) } });
    const res = await route(post({ messages: [] }));
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "Slow down — try again in 5s." });
  });

  it("returns 400 for a malformed JSON body", async () => {
    const { handler } = realHandler();
    const route = createFetchHandler({ handler, authenticate: authOk });
    const res = await route(new Request("http://localhost/api/humphrey", { method: "POST", headers: { "content-type": "application/json" }, body: "{not json" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Invalid JSON body" });
  });

  it("passes an aborted signal through to the handler", async () => {
    let sawAborted: boolean | null = null;
    const fakeHandler = {
      handle: async (_body: unknown, _auth: unknown, emit: (e: StreamEvent) => void, signal: AbortSignal) => {
        sawAborted = signal.aborted;
        emit({ type: "done" });
      },
    };
    const route = createFetchHandler({ handler: fakeHandler as any, authenticate: authOk });
    const ac = new AbortController();
    ac.abort();
    const req = new Request("http://localhost/api/humphrey", { method: "POST", headers: { "content-type": "application/json" }, body: "{}", signal: ac.signal });
    const res = await route(req);
    await res.text();
    expect(sawAborted).toBe(true);
  });

  it("makes emit a no-op after the client cancels mid-stream (does not throw on the closed controller)", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let emitThrew: boolean | null = null;
    const slow = {
      handle: async (_b: unknown, _a: unknown, emit: (e: StreamEvent) => void) => {
        emit({ type: "delta", text: "first" });
        await gate;
        try {
          emit({ type: "delta", text: "second" }); // arrives AFTER the consumer cancelled
          emit({ type: "done" });
          emitThrew = false;
        } catch {
          emitThrew = true; // buggy code: enqueue on a cancelled controller throws
        }
      },
    };
    const route = createFetchHandler({ handler: slow as any, authenticate: authOk });
    const res = await route(post({ messages: [] }));
    const reader = res.body!.getReader();
    await reader.read();   // consume "first"
    await reader.cancel(); // client disconnects → stream cancel() runs
    release();             // handler resumes and emits into the cancelled stream
    await new Promise((r) => setTimeout(r, 20));
    expect(emitThrew).toBe(false);
  });
});
