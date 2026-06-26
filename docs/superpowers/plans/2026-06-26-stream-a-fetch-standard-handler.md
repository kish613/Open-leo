# Stream A — Fetch-Standard Server Handler Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a canonical Web Fetch (`Request → Response`) handler to `@open-leo/server` so the harness runs unchanged on Next.js App Router, Hono, Cloudflare Workers, Deno, and Bun — while Express + Vercel keep identical behavior.

**Architecture:** Extract the duplicated HTTP pipeline (precondition gate, SSE headers, SSE frame format, error event) from `express.ts`/`vercel.ts` into one internal `http.ts`. Add `fetch.ts` with `createFetchHandler` that streams SSE over a `ReadableStream`. Re-point Express and Vercel at the shared helpers as behavior-preserving shims. No change to `@open-leo/core`, the agent loop, the seams, or the SSE protocol.

**Tech Stack:** TypeScript (ESM), pnpm workspaces, tsup, Vitest. Zero new runtime dependencies — `Request`/`Response`/`ReadableStream`/`TextEncoder`/`AbortController` are global on Node ≥ 20, Workers, Deno, and Bun.

**Spec:** `docs/superpowers/specs/2026-06-26-stream-a-fetch-standard-handler-design.md`

**Invariants (do not violate):** I1 safety contract untouched · I2 existing Express+Postgres path and SSE bytes unchanged · I3 seams stay clean · I4 everything offline-testable (fake transport + memory store).

**Commands used throughout (run from repo root):**
- Single test file: `pnpm exec vitest run packages/server/src/<file>.test.ts`
- Package typecheck: `pnpm --filter @open-leo/server run typecheck`
- Package build: `pnpm --filter @open-leo/server run build`
- Full suite: `pnpm run test`

Every commit message ends with the trailer:
```
Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
```

---

## Task 1: Shared internal HTTP module (`http.ts`)

**Files:**
- Create: `packages/server/src/http.ts`
- Test: `packages/server/src/http.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/server/src/http.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { sseFrame, SSE_HEADERS, STREAM_ERROR_EVENT, checkChatPreconditions } from "./http.js";
import type { RateLimit } from "@open-leo/core";

describe("sseFrame", () => {
  it("encodes a StreamEvent as an SSE data line with a blank-line terminator", () => {
    expect(sseFrame({ type: "done" })).toBe(`data: {"type":"done"}\n\n`);
  });
});

describe("SSE_HEADERS", () => {
  it("declares the event-stream content type and disables buffering/caching", () => {
    expect(SSE_HEADERS["Content-Type"]).toBe("text/event-stream; charset=utf-8");
    expect(SSE_HEADERS["Cache-Control"]).toBe("no-cache, no-transform");
    expect(SSE_HEADERS["X-Accel-Buffering"]).toBe("no");
  });
});

describe("STREAM_ERROR_EVENT", () => {
  it("is the generic user-safe stream failure event", () => {
    expect(STREAM_ERROR_EVENT).toEqual({
      type: "error",
      message: "Something went wrong on my end. Please try again.",
    });
  });
});

describe("checkChatPreconditions", () => {
  const auth = { userId: "u", role: "admin" };

  it("rejects non-POST with 405", () => {
    expect(checkChatPreconditions({ method: "GET", auth })).toEqual({
      status: 405,
      body: { error: "Method not allowed" },
    });
  });

  it("rejects missing auth with 401", () => {
    expect(checkChatPreconditions({ method: "POST", auth: null })).toEqual({
      status: 401,
      body: { error: "Unauthorized" },
    });
  });

  it("rejects a rate-limited caller with 429 and the retry-after seconds", () => {
    const rl: RateLimit = { check: () => ({ ok: false, retryAfterSeconds: 5 }) };
    expect(checkChatPreconditions({ method: "POST", auth, rateLimit: rl })).toEqual({
      status: 429,
      body: { error: "Slow down — try again in 5s." },
    });
  });

  it("returns null when method, auth, and rate limit all pass", () => {
    const rl: RateLimit = { check: () => ({ ok: true }) };
    expect(checkChatPreconditions({ method: "POST", auth, rateLimit: rl })).toBeNull();
  });

  it("returns null when no rate limit is configured", () => {
    expect(checkChatPreconditions({ method: "POST", auth })).toBeNull();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm exec vitest run packages/server/src/http.test.ts`
Expected: FAIL — cannot resolve `./http.js` (module does not exist yet).

- [ ] **Step 3: Write the implementation**

Create `packages/server/src/http.ts`:

```ts
import type { LeoAuth, StreamEvent, RateLimit } from "@open-leo/core";

/** SSE response headers common to every runtime. (Node adapters additionally set Connection: keep-alive.) */
export const SSE_HEADERS: Record<string, string> = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  "X-Accel-Buffering": "no",
};

/** The single source of truth for the SSE wire format. */
export function sseFrame(e: StreamEvent): string {
  return `data: ${JSON.stringify(e)}\n\n`;
}

/** The generic, user-safe stream-time failure event. */
export const STREAM_ERROR_EVENT: StreamEvent = {
  type: "error",
  message: "Something went wrong on my end. Please try again.",
};

export interface ChatRejection {
  status: number;
  body: { error: string };
}

/** Pure precondition gate shared by every HTTP adapter. Returns a rejection, or null to proceed. */
export function checkChatPreconditions(args: {
  method: string | undefined;
  auth: LeoAuth | null;
  rateLimit?: RateLimit;
}): ChatRejection | null {
  if (args.method !== "POST") return { status: 405, body: { error: "Method not allowed" } };
  if (!args.auth) return { status: 401, body: { error: "Unauthorized" } };
  const rl = args.rateLimit?.check(args.auth.userId);
  if (rl && !rl.ok) {
    return { status: 429, body: { error: `Slow down — try again in ${rl.retryAfterSeconds ?? 30}s.` } };
  }
  return null;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm exec vitest run packages/server/src/http.test.ts`
Expected: PASS — all checks green.

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/http.ts packages/server/src/http.test.ts
git commit -m "feat(server): extract shared HTTP pipeline helpers (http.ts)

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 2: Canonical Fetch handler (`fetch.ts`)

**Files:**
- Create: `packages/server/src/fetch.ts`
- Test: `packages/server/src/fetch.test.ts`

- [ ] **Step 1: Write the failing test**

Create `packages/server/src/fetch.test.ts`:

```ts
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
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm exec vitest run packages/server/src/fetch.test.ts`
Expected: FAIL — cannot resolve `./fetch.js`.

- [ ] **Step 3: Write the implementation**

Create `packages/server/src/fetch.ts`:

```ts
import type { LeoAuth, ChatRequest, StreamEvent, RateLimit } from "@open-leo/core";
import type { createChatHandler } from "./handler.js";
import { SSE_HEADERS, sseFrame, STREAM_ERROR_EVENT, checkChatPreconditions } from "./http.js";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

export interface FetchHandlerOptions {
  handler: ReturnType<typeof createChatHandler>;
  authenticate: (req: Request) => Promise<LeoAuth | null>;
  rateLimit?: RateLimit;
}

/** Canonical Web Fetch handler. Runs on Next App Router, Hono, Cloudflare Workers, Deno, and Bun. */
export function createFetchHandler(opts: FetchHandlerOptions): (req: Request) => Promise<Response> {
  return async (req) => {
    const auth = req.method === "POST" ? await opts.authenticate(req) : null;
    const rejection = checkChatPreconditions({ method: req.method, auth, rateLimit: opts.rateLimit });
    if (rejection) return jsonResponse(rejection.status, rejection.body);

    let body: ChatRequest;
    try {
      body = (await req.json()) as ChatRequest;
    } catch {
      return jsonResponse(400, { error: "Invalid JSON body" });
    }

    const controller = new AbortController();
    if (req.signal) {
      if (req.signal.aborted) controller.abort();
      else req.signal.addEventListener("abort", () => controller.abort());
    }

    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(ctrl) {
        const emit = (e: StreamEvent) => ctrl.enqueue(encoder.encode(sseFrame(e)));
        try {
          await opts.handler.handle(body, auth as LeoAuth, emit, controller.signal);
        } catch {
          emit(STREAM_ERROR_EVENT);
          emit({ type: "done" });
        } finally {
          ctrl.close();
        }
      },
      cancel() {
        controller.abort();
      },
    });

    return new Response(stream, { headers: SSE_HEADERS });
  };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm exec vitest run packages/server/src/fetch.test.ts`
Expected: PASS — all six cases green (action+execute, 405, 401, 429, 400, abort).

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/fetch.ts packages/server/src/fetch.test.ts
git commit -m "feat(server): add createFetchHandler (Web Request→Response, SSE over ReadableStream)

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 3: Refactor Express + Vercel to shims (behavior-preserving)

**Files:**
- Modify: `packages/server/src/express.ts`
- Modify: `packages/server/src/vercel.ts`
- Test: `packages/server/src/express.test.ts` (new — locks shim behavior)
- Verify: `packages/server/src/handler.test.ts` still passes unchanged

- [ ] **Step 1: Write a failing shim test**

Create `packages/server/src/express.test.ts`:

```ts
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
```

- [ ] **Step 2: Run the test to verify it fails or is brittle, then refactor**

Run: `pnpm exec vitest run packages/server/src/express.test.ts`
Expected: PASS already is acceptable (current code produces the same output), but proceed to refactor so the literals live in `http.ts`. If it fails, it is because of an import path — fix before refactoring.

- [ ] **Step 3: Refactor `express.ts` to use the shared helpers**

Replace the body of `packages/server/src/express.ts` with:

```ts
import type { Request, Response } from "express";
import type { LeoAuth, ChatRequest, StreamEvent, RateLimit } from "@open-leo/core";
import type { createChatHandler } from "./handler.js";
import { SSE_HEADERS, sseFrame, STREAM_ERROR_EVENT, checkChatPreconditions } from "./http.js";

export function createExpressRoute(opts: {
  handler: ReturnType<typeof createChatHandler>;
  authenticate: (req: Request) => Promise<LeoAuth | null>;
  rateLimit?: RateLimit;
}) {
  return async function route(req: Request, res: Response): Promise<void> {
    const auth = req.method === "POST" ? await opts.authenticate(req) : null;
    const rejection = checkChatPreconditions({ method: req.method, auth, rateLimit: opts.rateLimit });
    if (rejection) { res.status(rejection.status).json(rejection.body); return; }

    for (const [k, v] of Object.entries(SSE_HEADERS)) res.setHeader(k, v);
    res.setHeader("Connection", "keep-alive"); // Node-only; forbidden in the Fetch standard
    (res as unknown as { flushHeaders?: () => void }).flushHeaders?.();

    const controller = new AbortController();
    res.on("close", () => controller.abort());
    const emit = (e: StreamEvent) => res.write(sseFrame(e));
    try { await opts.handler.handle(req.body as ChatRequest, auth as LeoAuth, emit, controller.signal); }
    catch { emit(STREAM_ERROR_EVENT); emit({ type: "done" }); }
    finally { res.end(); }
  };
}
```

- [ ] **Step 4: Refactor `vercel.ts` to use the shared helpers**

Replace the body of `packages/server/src/vercel.ts` with:

```ts
import type { LeoAuth, ChatRequest, StreamEvent, RateLimit } from "@open-leo/core";
import type { createChatHandler } from "./handler.js";
import { SSE_HEADERS, sseFrame, STREAM_ERROR_EVENT, checkChatPreconditions } from "./http.js";

interface VReq { method?: string; body?: unknown; }
interface VRes {
  setHeader(k: string, v: string): void; status(n: number): VRes; json(b: unknown): void;
  write(s: string): void; end(): void; flushHeaders?(): void; on(ev: string, cb: () => void): void;
}

export function createVercelHandler(opts: {
  handler: ReturnType<typeof createChatHandler>;
  authenticate: (req: VReq) => Promise<LeoAuth | null>;
  rateLimit?: RateLimit;
}) {
  return async function handler(req: VReq, res: VRes): Promise<void> {
    const auth = req.method === "POST" ? await opts.authenticate(req) : null;
    const rejection = checkChatPreconditions({ method: req.method, auth, rateLimit: opts.rateLimit });
    if (rejection) { res.status(rejection.status).json(rejection.body); return; }

    for (const [k, v] of Object.entries(SSE_HEADERS)) res.setHeader(k, v);
    res.flushHeaders?.();

    const controller = new AbortController();
    res.on("close", () => controller.abort());
    const emit = (e: StreamEvent) => res.write(sseFrame(e));
    try { await opts.handler.handle(req.body as ChatRequest, auth as LeoAuth, emit, controller.signal); }
    catch { emit(STREAM_ERROR_EVENT); emit({ type: "done" }); }
    finally { res.end(); }
  };
}
```

Note: the Vercel (Node) adapter keeps its original header set (no `Connection` line — it never set one) to preserve byte-for-byte behavior.

- [ ] **Step 5: Run the affected tests**

Run: `pnpm exec vitest run packages/server/src/express.test.ts packages/server/src/handler.test.ts`
Expected: PASS — shim behavior matches and the existing handler tests are unaffected.

- [ ] **Step 6: Commit**

```bash
git add packages/server/src/express.ts packages/server/src/vercel.ts packages/server/src/express.test.ts
git commit -m "refactor(server): make Express/Vercel adapters shims over shared http helpers

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 4: Export the new adapter + `createNextRoute` alias

**Files:**
- Modify: `packages/server/src/index.ts`

- [ ] **Step 1: Add the exports**

Replace `packages/server/src/index.ts` with:

```ts
export { createChatHandler, type ChatHandlerDeps } from "./handler.js";
export { createExpressRoute } from "./express.js";
export { createVercelHandler } from "./vercel.js";
export { createFetchHandler, createNextRoute, type FetchHandlerOptions } from "./fetch.js";
```

- [ ] **Step 2: Add the `createNextRoute` alias to `fetch.ts`**

Append to `packages/server/src/fetch.ts`:

```ts
/**
 * Alias for `createFetchHandler`, for discoverability in Next.js App Router routes:
 *   export const POST = createNextRoute({ handler, authenticate, rateLimit });
 */
export const createNextRoute = createFetchHandler;
```

- [ ] **Step 3: Typecheck the package**

Run: `pnpm --filter @open-leo/server run typecheck`
Expected: PASS — no type errors.

- [ ] **Step 4: Build the package**

Run: `pnpm --filter @open-leo/server run build`
Expected: PASS — `dist/index.js` + `dist/index.d.ts` emitted, exporting `createFetchHandler`, `createNextRoute`, `FetchHandlerOptions`.

- [ ] **Step 5: Run the full suite**

Run: `pnpm run test`
Expected: PASS — the original 31 tests plus the new `http`/`fetch`/`express` tests, all green, offline.

- [ ] **Step 6: Commit**

```bash
git add packages/server/src/index.ts packages/server/src/fetch.ts
git commit -m "feat(server): export createFetchHandler + createNextRoute

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 5: Document the Fetch handler as canonical

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Update the Packages table row for `@open-leo/server`**

In `README.md`, change the `@open-leo/server` row to mention the Fetch handler:

```md
| **`@open-leo/server`** | `createChatHandler` (framework-neutral) + `createFetchHandler` (Web `Request`→`Response`, runs on Next.js App Router / Hono / Cloudflare Workers / Deno / Bun) + `createExpressRoute` + `createVercelHandler` SSE adapters. |
```

- [ ] **Step 2: Add a Next.js App Router snippet after the Express backend example**

In `README.md`, immediately after the line "On Vercel instead, use `createVercelHandler(...)` …", add:

````md
On **Next.js App Router** (or Hono / Cloudflare Workers / Deno / Bun), use the Web-standard handler — it *is* a route handler:

```ts
// app/api/humphrey/route.ts
import { createFetchHandler } from "@open-leo/server";

export const runtime = "nodejs"; // use "edge" once your store is edge-capable
export const POST = createFetchHandler({
  handler,                       // same createChatHandler(...) as above
  authenticate: async (req) => { /* read headers/cookies from the Web Request */ return /* LeoAuth | null */; },
  rateLimit,                     // optional
});
```
````

- [ ] **Step 3: Update the API reference line for `@open-leo/server`**

In `README.md`, change the server API-reference bullet to:

```md
**`@open-leo/server`** — `createChatHandler(deps)`, `createFetchHandler(opts)` / `createNextRoute(opts)`, `createExpressRoute(opts)`, `createVercelHandler(opts)`.
```

- [ ] **Step 4: Commit**

```bash
git add README.md
git commit -m "docs: present createFetchHandler as the canonical adapter (Next/Hono/Workers/Deno/Bun)

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Definition of done

- `pnpm run typecheck && pnpm run build && pnpm run test` all green.
- New tests cover: `sseFrame`/headers/precondition gate (Task 1), Fetch happy-path + 405/401/429/400 + headers + abort (Task 2), Express shim 401 + SSE streaming (Task 3).
- Existing `handler.test.ts` unchanged and passing (I2).
- `@open-leo/server` exports `createFetchHandler`, `createNextRoute`, `FetchHandlerOptions`; Express/Vercel behavior byte-for-byte unchanged.
- README presents the Fetch handler as canonical with a Next.js snippet.
- No new runtime dependencies added.

## Self-review notes (completed)

- **Spec coverage:** §3.1 http.ts → Task 1; §3.2 createFetchHandler → Task 2; §3.3 Express/Vercel shims → Task 3; §3.4 createNextRoute → Task 4 Step 2; §3.5 exports → Task 4; §5 test strategy → Tasks 1–3 tests + Task 4 full-suite run; README updates → Task 5. No gaps.
- **Type consistency:** `sseFrame`, `SSE_HEADERS`, `STREAM_ERROR_EVENT`, `checkChatPreconditions`, `ChatRejection`, `FetchHandlerOptions`, `createFetchHandler`, `createNextRoute` are named identically everywhere they appear.
- **Placeholder scan:** none — every code/command step is concrete.
