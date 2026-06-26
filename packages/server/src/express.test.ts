import { describe, it, expect } from "vitest";
import { createExpressRoute } from "./express.js";
import type { StreamEvent } from "@open-leo/core";

/** Minimal fake Express res capturing status/json/headers/writes. */
function fakeRes() {
  const calls = { status: 0, json: undefined as unknown, headers: {} as Record<string, string>, writes: [] as string[], ended: false };
  const res: any = {
    statusCode: 200,
    status(n: number) { calls.status = n; return res; },
    json(b: unknown) { calls.json = b; return res; },
    setHeader(k: string, v: string) { calls.headers[k] = v; },
    flushHeaders() {},
    write(s: string) { calls.writes.push(s); },
    end() { calls.ended = true; },
    on() {},
  };
  return { res, calls };
}

const okHandler = { handle: async (_b: unknown, _a: unknown, emit: (e: StreamEvent) => void) => { emit({ type: "done" }); } } as any;

describe("createExpressRoute (shim)", () => {
  it("returns 401 JSON when authenticate yields null", async () => {
    const route = createExpressRoute({ handler: okHandler, authenticate: async () => null });
    const { res, calls } = fakeRes();
    await route({ method: "POST", body: {} } as any, res);
    expect(calls.status).toBe(401);
    expect(calls.json).toEqual({ error: "Unauthorized" });
  });

  it("streams SSE frames on a valid POST", async () => {
    const route = createExpressRoute({ handler: okHandler, authenticate: async () => ({ userId: "u", role: "admin" }) });
    const { res, calls } = fakeRes();
    await route({ method: "POST", body: { messages: [] } } as any, res);
    expect(calls.headers["Content-Type"]).toBe("text/event-stream; charset=utf-8");
    expect(calls.headers["Connection"]).toBe("keep-alive");
    expect(calls.writes).toContain(`data: {"type":"done"}\n\n`);
    expect(calls.ended).toBe(true);
  });
});
