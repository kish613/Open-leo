# Open-leo — Universal-Adoption Roadmap (Design)

> **Status:** Program-level design / roadmap. Living document.
> Each stream (A–H) below gets its own detailed spec → plan → implementation cycle.
> **This document is the trunk; it does not itself authorize any code change.**

## 1. Context & the positioning decision

Open-leo is a provider- and framework-agnostic AI agent harness whose one differentiating
idea is **confirm-then-execute**: the model may *propose* any mutation, but nothing changes
state without a fresh, durable, ownership-/role-/expiry-checked, atomic, audited human approval.

The project was extracted clean-room from a production CRM assistant, and the previous roadmap
(`docs/superpowers/plans/2026-06-19-universal-crm-entities.md`) bent the whole effort toward a
*universal CRM*. A positioning review reframed this:

> **The product is the confirm-then-execute safety primitive for ANY app — not a CRM.**
> A backend developer who is afraid to let an LLM mutate real state (records, messages, money,
> infrastructure) is the target user. CRM is merely the first *recipe* on top of the harness.

Consequently, the CRM entity-schema-registry work is **demoted from the trunk to one recipe**
(a sibling of Stream H), and the trunk becomes: *make the harness itself universal and trivially
adoptable.*

### Priorities (chosen, in order)

1. **Distribution & onboarding** — nobody can adopt what they cannot start. The harness is not
   even on npm; there is no scaffold, no docs site, no playground.
2. **Breadth / stack-fit** — "doesn't work with my stack." Only Express + Vercel adapters, only
   the Vercel AI SDK transport, only `pg` + memory stores.

Explicitly **deferred** for now (still on the long-term horizon, not this program):
*production-trust* hardening (OpenTelemetry hooks, written threat model, idempotency keys, fuzz
tests, external audit) and *net-new safety features beyond MCP* (out-of-band approval channels,
plan/batch approval, undo/rollback, declarative policy, field-level security).

## 2. Invariants — what must never break

Every stream below is constrained by these. A change that violates one is wrong by definition.

- **I1 — The safety contract is sacred.** Mutating tools never execute during the loop; execution
  happens only after a fresh human approval that is ownership-checked, role-re-checked, expiry-checked,
  atomically claimed (`pending → executed`, single-use), and audited. No stream weakens this.
- **I2 — The existing path keeps working.** The current **Express + Postgres + AI-SDK** wiring, the
  SSE event protocol (`delta | action | tool_result | client | done | error`), and every public
  export listed in the README API reference continue to work unchanged. New capability is additive;
  refactors preserve behavior and are covered by the existing 31-test suite plus new tests.
- **I3 — The five seams stay clean.** auth, role policy, store, transport, tools. No stream couples
  the core loop to a framework, provider, or datastore.
- **I4 — Offline-testable.** The full confirm-then-execute flow remains verifiable with a fake
  transport and the memory store — no live model, no database — in CI.

## 3. The streams

Package names are proposals; all are `@open-leo/*`, ESM, Apache-2.0, `"author": "kiva"`,
mirroring the existing package shape.

### A. Fetch-standard core handler *(keystone — everything rides on it)*

**Problem.** `packages/server/src/handler.ts` already exposes a framework-neutral
`handle(req: ChatRequest, auth, emit, signal)`. But the two HTTP adapters — `express.ts` and
`vercel.ts` — are **near-identical duplicates** of the same pipeline (method check → `authenticate`
→ `rateLimit` → SSE headers → `emit = res.write("data: …\n\n")` → `handle(...)` → `end`), and both
target a **Node-style `res`**. Neither speaks the Web Fetch `Request`/`Response` contract, which is
what Next.js App Router, Hono, Cloudflare Workers, Deno, and Bun all use.

**Deliverable.**
1. Extract the shared pipeline (auth, rate-limit, error envelope, the SSE wire format) into one
   internal module so there is a single source of truth.
2. Add the canonical **`createFetchHandler(opts): (req: Request) => Promise<Response>`**, returning a
   `Response` whose body is a `ReadableStream<Uint8Array>` that emits the same SSE frames via a
   `TextEncoder`, aborting on stream cancel.
3. Add a thin **`createNextRoute`** convenience (`export const POST = createNextRoute({...})`).
4. Re-implement `createExpressRoute` and `createVercelHandler` as **shims** over the shared pipeline
   (Node `req`/`res` ↔ shared logic) — behavior identical, duplication gone.

**Contract sketch.**
```ts
// new, canonical — runs on Next App Router, Hono, Workers, Deno, Bun
createFetchHandler(opts: {
  handler: ReturnType<typeof createChatHandler>;
  authenticate: (req: Request) => Promise<LeoAuth | null>;
  rateLimit?: RateLimit;
}): (req: Request) => Promise<Response>;
```

**Why it matters.** This is the entire breadth story in one move: a Fetch-API handler unlocks
~5 runtimes with zero per-framework code, and it cleans up genuine duplication (improving the code
we are working in). **Backwards-compat risk is low because the new handler is additive and the shim
refactor is behavior-preserving**, guarded by the existing `handler.test.ts`.

**Depends on:** nothing. **Unblocks:** D (scaffold emits a Next route), F/G (docs/playground),
and the credibility of the whole "universal" claim.

### B. `@open-leo/store-sqlite` — zero-infra default store

**Deliverable.** A `LeoStore` over SQLite (Node: `better-sqlite3` or `node:sqlite`; edge/Turso:
libSQL), with a bundled migration mirroring the four `leo_*` tables, all queries parameterized.

**Why it matters.** The scaffold must run with **no database to provision** — `npm create open-leo`
→ `pnpm dev` → working approval flow, full stop. SQLite is also the natural default for local-first
apps and the libSQL variant covers Turso/edge deployments of the golden path.

**Depends on:** nothing (implements the existing `LeoStore`). **Unblocks:** D.

### C. Store conformance kit

**Deliverable.** A reusable Vitest suite (exported, e.g. `@open-leo/store-conformance` or a
`testkit` subpath) that takes a store factory and asserts the `LeoStore` semantics that *matter for
safety*: atomic single-use claim (`claimPendingAction` returns `true` exactly once under concurrency),
expiry, ownership isolation, audit write, conversation/message logging. Run it against memory + pg +
sqlite as part of CI.

**Why it matters.** This is what converts **breadth from a maintenance burden into a multiplier**:
a contributor can add a Prisma/Drizzle/Mongo store and *prove it correct* by importing one suite,
without you reviewing subtle claim-atomicity bugs by hand. It also locks I1/I2 for every store.

**Depends on:** B (to validate against it). **Unblocks:** community store adapters.

### D. `npm create open-leo` — scaffold CLI

**Deliverable.** `npm create open-leo@latest`, interactive: **framework** (Next App Router / Express /
Cloudflare Workers), **store** (sqlite / postgres / memory), **provider** (Anthropic / OpenAI). Emits a
runnable app with one example mutating tool, the system prompt wired, and the React approval card
rendering — i.e. *first approval in ~5 minutes*. **Default = the golden path: Next + SQLite + Anthropic.**

**Why it matters.** This is the onboarding funnel made concrete; it is the artifact most directly
responsible for "thousands of developers." It also dogfoods A + B and pins the public API.

**Depends on:** A (Next route), B (sqlite default), E (consumes published packages).

### E. npm release pipeline

**Deliverable.** Changesets + a GitHub Action publishing all `@open-leo/*` scoped packages with
semver and npm provenance; a documented versioning/stability policy; `0.1.x` published.

**Why it matters.** Adoption cannot begin until `npm install @open-leo/core` works. **This can and
should ship first, decoupled from everything else** — publishing what exists *today* starts gathering
real users and signal while the rest is built. It is finalized alongside D (which consumes the
published packages).

**Depends on:** nothing to start. **Unblocks:** D and all external adoption.

### F. Docs site

**Deliverable.** A docs site (Starlight / Nextra / VitePress, deployed to Pages or Vercel): the
confirm-then-execute concept, the SSE protocol spec, an API reference for every package, and a
recipes/cookbook ("add Humphrey to an existing Next.js app", "approvals over Postgres in 5 min",
"choosing a provider", "implement a custom store").

**Depends on:** A (so docs describe the stable Fetch-first API). **Parallel with:** G.

### G. Live in-browser playground

**Deliverable.** An embedded, no-install demo of confirm-then-execute — the **fake transport + memory
store** compiled to run client-side (or in a Worker) — so a visitor watches "delete the Groceries
note" produce an approval card and execute only on click, in ~10 seconds, on the docs home.

**Why it matters.** The single best artifact for making someone *get* the primitive without reading.
Reuses the exact fake-transport + memory machinery the tests already use (I4).

**Depends on:** A. **Parallel with:** F.

### H. `@open-leo/mcp` — MCP client bridge *(marquee differentiator)*

**Deliverable.** Connect to MCP servers, map their tools into the `ToolRegistry`, **classify each as
read vs mutate** (heuristic + explicit per-tool override), and route every mutating MCP tool through
the existing approval gate (preview built from tool metadata/args). Read tools run inline as today.

**Why it matters.** It positions Open-leo as **"the safe way to let an agent use *any* MCP tool"** —
riding the fastest-growing tool surface in the ecosystem, and turning the safety primitive into a
universal value prop rather than a CRM detail. Independent of A–G; high marketing leverage.

**Depends on:** nothing in this program (uses the public registry + approval flow). **Slots anytime.**

## 4. Sequencing & dependency graph

```
        E (publish now) ───────────────┐
                                        ▼
A (Fetch core, keystone) ──► D (scaffold) ──► external adoption
   │                            ▲
   ├─► B (sqlite) ──► C (conformance kit)
   │        └────────────────┘ (B feeds D's default)
   ├─► F (docs)   ─┐
   └─► G (playground) ┘ (parallel, after A settles the API)

H (MCP bridge) — independent, slot anytime
```

**Recommended order:** **E now** (publish 0.1.x as-is) → **A** (keystone) → **B + C** in parallel →
**D** (needs A + B + E) → **F + G** in parallel → **H** whenever. Each is independently shippable.

## 5. Success metrics

- **Time-to-first-approval** from a cold machine ≤ 5 minutes via `npm create open-leo` (golden path).
- **Stack coverage:** one Fetch handler demonstrably runs the demo on Next App Router, a Node server,
  and Cloudflare Workers from the *same* core, with Express + Postgres still green (I2).
- **Community-extensible breadth:** a new store adapter passes the conformance kit with no core changes.
- **Adoption signal:** packages live on npm with provenance; docs + playground public.

## 6. Relationship to the prior CRM roadmap

`2026-06-19-universal-crm-entities.md` (Phases 1–8) is **not deleted but re-scoped**: its
entity-schema-registry / connectors / bulk / undo work becomes an *optional recipe layer* (a sibling
of Stream H) that sits on top of the now-universal harness, rather than the project's trunk. It is
revisited after the trunk (A–H) lands, as its own spec → plan cycle.

## 7. Out of scope for this program

- Production-trust hardening (OpenTelemetry, threat model, idempotency keys, fuzz/property tests,
  external audit) — a separate future program.
- Out-of-band approval channels (Slack/email/mobile), plan/batch approval, undo/rollback,
  declarative policy, field-level security — future "net-new capability" work.
- The CRM vertical recipe (see §6).

## 8. Next step

Write the full detailed spec for **Stream A (Fetch-standard core handler)** — the keystone — covering
the `Request → Response` contract, SSE over `ReadableStream`, the Express/Vercel/Next shims, the
backwards-compat invariants (I1–I4), and the test strategy. Then turn that spec into an implementation
plan via the writing-plans skill.
