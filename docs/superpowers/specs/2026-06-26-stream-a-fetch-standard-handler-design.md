# Stream A — Fetch-Standard Core Handler (Design)

> **Program:** Universal-Adoption Roadmap (`2026-06-26-universal-adoption-roadmap-design.md`), Stream A — the keystone.
> **Status:** Detailed design, ready to convert to an implementation plan.
> **Scope:** `@open-leo/server` only. No change to `@open-leo/core`, the loop, the seams, or the SSE protocol.

## 1. Goal

Make `@open-leo/server` speak the **Web Fetch `Request → Response` contract** as its canonical
shape, so the same handler runs unchanged on **Next.js App Router, Hono, Cloudflare Workers, Deno,
and Bun** — while the existing **Express** and **Vercel (Node)** adapters keep working byte-for-byte.

This is the single highest-leverage breadth move in the roadmap: one handler unlocks ~5 runtimes
with no per-framework code, and it removes the real duplication between `express.ts` and `vercel.ts`.

## 2. Current state (grounded in the code)

- `createChatHandler(deps)` (`packages/server/src/handler.ts`) already returns a framework-neutral
  `handle(req: ChatRequest, auth: LeoAuth, emit: (e: StreamEvent) => void, signal: AbortSignal)`.
  **Nothing about the loop or approval flow is HTTP-aware.** Stream A does not touch it.
- `createExpressRoute` (`express.ts`) and `createVercelHandler` (`vercel.ts`) are **near-identical**.
  Both do, against a Node-style `req`/`res`:
  1. `req.method !== "POST"` → `405 {error}`
  2. `await authenticate(req)` → `null` → `401 {error}`
  3. `rateLimit?.check(auth.userId)` → `!ok` → `429 {error: "Slow down — …"}`
  4. set SSE headers, `flushHeaders()`
  5. `AbortController`; `res.on("close", abort)`
  6. `emit = (e) => res.write("data: " + JSON.stringify(e) + "\n\n")`
  7. `try handle(req.body, auth, emit, signal) catch → emit(error)+emit(done) finally res.end()`
- Body parsing today is **outside** the adapter: Express relies on `express.json()` middleware;
  Vercel relies on the platform pre-parsing `req.body`. The Fetch handler must own parsing
  (`await req.json()`).
- Relevant types are fixed and unchanged: `ChatRequest`, `StreamEvent`, `LeoAuth`,
  `RateLimit.check(userId) → { ok; retryAfterSeconds? }`.

## 3. Design

### 3.1 Extract a shared internal module — `packages/server/src/http.ts`

Single source of truth for the pieces all three adapters share. No exports from the package index
(internal).

```ts
import type { LeoAuth, StreamEvent, RateLimit } from "@open-leo/core";

/** SSE response headers common to every runtime. (Node adapters add Connection: keep-alive.) */
export const SSE_HEADERS: Record<string, string> = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  "X-Accel-Buffering": "no",
};

/** The one place that knows the SSE wire format. */
export function sseFrame(e: StreamEvent): string {
  return `data: ${JSON.stringify(e)}\n\n`;
}

/** The generic stream-time failure event (kept identical to today's wording). */
export const STREAM_ERROR_EVENT: StreamEvent = {
  type: "error",
  message: "Something went wrong on my end. Please try again.",
};

export interface ChatRejection { status: number; body: { error: string } }

/** Pure precondition gate shared by every adapter. Returns a rejection or null (proceed). */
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

### 3.2 New canonical adapter — `packages/server/src/fetch.ts`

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

/** Canonical handler: runs on Next App Router, Hono, Workers, Deno, Bun. */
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
    // Client disconnect → abort the loop.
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

Notes:
- `authenticate` runs only for POST (matches today's order; avoids auth work on a 405).
- `checkChatPreconditions` is called with the already-resolved `auth`, keeping the gate pure and
  identical across adapters.
- We own JSON parsing here (returns `400` on malformed/empty body — a new, safe behavior the Node
  adapters didn't need because middleware parsed for them).
- `Connection: keep-alive` is intentionally **not** set: it is a forbidden response header in the
  Fetch standard and is managed by the runtime. The Node adapters keep setting it (§3.3).

### 3.3 Refactor Express + Vercel to shims (behavior-preserving)

Both keep their Node `req`/`res` plumbing but call the shared helpers, deleting the duplicated
literals. The pipeline, status codes, messages, and SSE frames are now defined once.

```ts
// express.ts (shape; vercel.ts is the same against its VReq/VRes)
import { SSE_HEADERS, sseFrame, STREAM_ERROR_EVENT, checkChatPreconditions } from "./http.js";

export function createExpressRoute(opts) {
  return async function route(req, res) {
    const auth = req.method === "POST" ? await opts.authenticate(req) : null;
    const rejection = checkChatPreconditions({ method: req.method, auth, rateLimit: opts.rateLimit });
    if (rejection) { res.status(rejection.status).json(rejection.body); return; }

    for (const [k, v] of Object.entries(SSE_HEADERS)) res.setHeader(k, v);
    res.setHeader("Connection", "keep-alive"); // Node-only; valid here, forbidden in Fetch
    res.flushHeaders?.();

    const controller = new AbortController();
    res.on("close", () => controller.abort());
    const emit = (e) => res.write(sseFrame(e));
    try { await opts.handler.handle(req.body, auth, emit, controller.signal); }
    catch { emit(STREAM_ERROR_EVENT); emit({ type: "done" }); }
    finally { res.end(); }
  };
}
```

Observable behavior is unchanged (same 405/401/429 bodies, same SSE headers + `Connection`, same
frames, same abort-on-close). The only difference is internal: one definition instead of two copies.

### 3.4 `createNextRoute` — optional sugar (documentation-first)

`createFetchHandler` already **is** a Next.js App Router route handler — `(req: Request) => Response`.
The primary deliverable is therefore documentation:

```ts
// app/api/humphrey/route.ts
import { createFetchHandler } from "@open-leo/server";
export const runtime = "nodejs"; // or "edge" once an edge-capable store is wired (Stream B/libSQL)
export const POST = createFetchHandler({ handler, authenticate, rateLimit });
```

We add a one-line alias `export const createNextRoute = createFetchHandler;` for discoverability, and
nothing more. (YAGNI: no Next-specific wrapper type.)

### 3.5 Package exports

`packages/server/src/index.ts` gains two exports; the existing three are untouched:

```ts
export { createChatHandler, type ChatHandlerDeps } from "./handler.js";
export { createExpressRoute } from "./express.js";
export { createVercelHandler } from "./vercel.js";
export { createFetchHandler, createNextRoute, type FetchHandlerOptions } from "./fetch.js"; // NEW
```

No new runtime dependencies. `Request`/`Response`/`ReadableStream`/`TextEncoder`/`AbortController`
are global on every target runtime (Node ≥ 20, Workers, Deno, Bun), matching the project's
zero-runtime-dependency ethos.

## 4. Backwards-compatibility & invariants

- **I1 (safety):** untouched — `handle`, `handleApproval`, the atomic claim, role re-check, expiry,
  and audit are not modified. Stream A is pure transport plumbing.
- **I2 (existing path):** Express + Vercel keep identical observable behavior; existing
  `handler.test.ts` passes unmodified; the SSE protocol bytes are unchanged (`sseFrame` reproduces
  today's exact `data: …\n\n` format).
- **I3 (clean seams):** no coupling added; the new adapter depends only on `./handler` + `./http`.
- **I4 (offline-testable):** new tests run against the fake transport + memory store, no model/DB.

## 5. Test strategy

New file `packages/server/src/fetch.test.ts`, reusing the fake-transport + memory-store pattern from
`handler.test.ts`:

1. **Happy path / parity:** POST a `Request` with `{ messages:[{role:"user",content:"set x"}] }`,
   read `Response.body` (the `ReadableStream`), decode frames, assert an `action` event with a
   `pendingActionId`. Then POST a second `Request` with `{ pendingActionId, approve:true }` and
   assert a `tool_result {ok:true}` frame and that the store row is `executed`. Mirrors the existing
   handler test, proving the Fetch layer is a faithful wrapper.
2. **Rejections:** `GET` → `405`; `authenticate` returns `null` → `401`; a `rateLimit` whose `check`
   returns `{ok:false, retryAfterSeconds:5}` → `429` with the exact message; malformed JSON body →
   `400`. Assert status + JSON body for each.
3. **Headers:** the streaming response carries `Content-Type: text/event-stream`.
4. **Abort:** an already-aborted `req.signal` causes the loop to receive an aborted signal (assert the
   handler is invoked with `signal.aborted === true`, via a stub handler).
5. **Shim parity (regression):** keep/confirm `handler.test.ts` green; optionally add a tiny test that
   `createExpressRoute`/`createVercelHandler` still emit the same first frame given a fake `res`
   capturing `write` calls.

Definition of done: `pnpm run typecheck && pnpm run build && pnpm run test` all green; new tests
cover happy path + all four rejection codes + headers; README "SSE event protocol" and adapter
sections updated to present `createFetchHandler` as canonical with Express/Vercel as alternatives,
and a Next.js snippet added.

## 6. Out of scope (later streams)

- SQLite/libSQL store and the `runtime = "edge"` story (**Stream B**).
- `npm create open-leo` scaffold emitting the Next route (**Stream D**).
- Hono/Workers example apps and the compatibility matrix in docs (**Stream F**); Stream A only needs
  to *prove* the Fetch handler works — broad example apps come with docs.
