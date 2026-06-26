# Stream C — `@open-leo/store-conformance` (Design)

> **Program:** Universal-Adoption Roadmap (`2026-06-26-universal-adoption-roadmap-design.md`), Stream C.
> **Status:** Detailed design, ready to convert to an implementation plan.
> **Scope:** a new `@open-leo/store-conformance` package + its application to the three existing stores.
> No change to `@open-leo/core` or the loop.

## 1. Goal

Turn "add a `LeoStore` adapter" from a risky hand-review into a **one-import self-certification**. A
reusable Vitest suite asserts the safety-critical contract; any store author (Prisma, Drizzle, Mongo, …)
runs it against their store and proves correctness. This is the breadth *multiplier*: the community
extends the store matrix without the maintainer reviewing subtle claim-atomicity bugs by hand.

## 2. Public API

```ts
import type { LeoStore } from "@open-leo/core";

export interface ConformanceOptions {
  /** Label suffix for the describe block, e.g. the store name. */
  name?: string;
  /** When true, register the suite with describe.skip (e.g. no DATABASE_URL for a live DB). */
  skip?: boolean;
}

/**
 * Registers a Vitest `describe` block asserting the LeoStore contract.
 * Call inside a *.test.ts file; `makeStore` must return a FRESH, empty store each call.
 */
export function runStoreConformance(
  makeStore: () => LeoStore | Promise<LeoStore>,
  options?: ConformanceOptions,
): void;
```

`vitest` is a **peerDependency** (the kit imports `describe/it/expect` from it; the consumer already runs
vitest). Dependency on `@open-leo/core` for `LeoStore` + `isPendingExpired`. Implementation file is
`src/index.ts` (NOT a `.test.ts`) — it's a library that *registers* tests when called.

Consumer usage (e.g. inside `packages/store-sqlite/src/conformance.test.ts`):

```ts
import { createClient } from "@libsql/client";
import { runStoreConformance } from "@open-leo/store-conformance";
import { createSqliteStore, migrate } from "./index.js";

runStoreConformance(async () => {
  const client = createClient({ url: ":memory:" });
  await migrate(client);
  return createSqliteStore(client);
}, { name: "store-sqlite" });
```

## 3. The contract the kit asserts

Each `it` calls `await makeStore()` for an isolated store. Assertions (the safety-critical surface):

1. **create → get round-trip.** `createPendingAction` returns an id; `getPendingAction` returns a row with
   `status: "pending"` and faithfully persisted `user_id`, `tool_name`, `conversation_id`, deep-equal
   `args_json` and `preview_json`. (The handler relies on `user_id` for its ownership check, so the store
   must persist it verbatim.)
2. **atomic single-use claim.** First `claimPendingAction(id)` → `true`; second → `false`; row status is
   `executed`. (The core safety property — prevents double-execution.)
3. **cancel semantics.** `cancelPendingAction` on a pending row → status `cancelled`. Cancel on an
   already-claimed (`executed`) row is a no-op (status stays `executed`).
4. **result recording.** `recordPendingResult(id, r)` then `getPendingAction(id).result_json` deep-equals
   `r`.
5. **expiry compatibility.** A fresh row's `created_at` is `Date.parse`-able; `isPendingExpired(row)` is
   `false`; a copy aged 31 min past `created_at` is `true`. (Guarantees the store's timestamp works with
   the core TTL — the postgres/sqlite stores write ISO strings for exactly this.)
6. **missing id.** `getPendingAction("nope")` → `null`.
7. **non-throwing writes.** `writeAudit`, `ensureConversation` (called twice with the same id — idempotent),
   and `logMessage` complete without throwing. (The `LeoStore` interface exposes no read-back for audit /
   conversations / messages, so "does not throw" is the assertable contract.)

## 4. Applying the kit

- `packages/store-memory/src/conformance.test.ts` → `runStoreConformance(() => createMemoryStore(), { name: "memory" })`. Offline.
- `packages/store-sqlite/src/conformance.test.ts` → fresh `:memory:` libSQL client + `migrate`. Offline.
- `packages/store-postgres/src/conformance.test.ts` → builds a `Pool` from `DATABASE_URL`, runs the bundled
  migration once (lazily), returns `createPostgresStore(pool)`; registered with
  `skip: !process.env.DATABASE_URL` so it is **skipped in the offline suite** and runs only where a Postgres
  is provided.

Each of the three store packages gains a devDependency `@open-leo/store-conformance: "workspace:*"`. The
existing bespoke tests (`store-memory`/`store-sqlite` `index.test.ts`) stay — they cover store-specific
concerns (e.g. sqlite JSON-text round-trip); the conformance suite is the canonical *contract* coverage.

## 5. Package shape (mirror the others, post–Stream E)

```
packages/store-conformance/
  package.json   # name @open-leo/store-conformance; dep @open-leo/core; peer+dev vitest;
                 # FULL publish metadata (publishConfig, repository.directory, files incl LICENSE/NOTICE)
  tsconfig.json  # extends base
  tsup.config.ts # esm + dts (vitest is external/peer)
  src/index.ts   # runStoreConformance + ConformanceOptions
```

Carries full publish metadata so the Stream E `publish-readiness` meta-test stays green. The kit has **no
test of its own** — it is validated by its application to memory + sqlite passing (and a manual
discrimination check during build: a deliberately-broken store must FAIL the suite).

## 6. Verification

- Full suite green: memory + sqlite conformance run and pass (postgres conformance shows as *skipped*).
- **Discrimination check (manual, during build, not committed):** temporarily break a store's
  `claimPendingAction` to always return `true`; confirm the conformance "atomic single-use claim" test
  FAILS; revert. Proves the kit actually catches contract violations.
- `tsc --noEmit` + `pnpm run build` clean for the new package; `npm pack --dry-run` ships LICENSE+NOTICE.

## 7. Backwards-compat & invariants

- Purely additive (a new package + new test files). No runtime/safety code changed.
- The kit asserts — never weakens — the existing contract.
- Offline-testable (memory + sqlite); the only live-DB path (postgres) is opt-in via `DATABASE_URL`.

## 8. Out of scope

- The scaffold (Stream D) and any new store adapter (Prisma/Drizzle/Mongo) — those are *consumers* of this
  kit, landed separately.
- A CLI/standalone runner — the kit is a Vitest suite registered from the consumer's test file.
