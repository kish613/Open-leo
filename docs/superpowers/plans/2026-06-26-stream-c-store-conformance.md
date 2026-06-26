# Stream C — `@open-leo/store-conformance` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A reusable Vitest suite (`@open-leo/store-conformance`) that certifies any `LeoStore` against the safety contract, applied to the memory, sqlite, and (gated) postgres stores.

**Architecture:** A new package exporting `runStoreConformance(makeStore, options)` which registers a vitest `describe` of contract assertions. `vitest` is a peer dependency. Each store package adds a `conformance.test.ts` that calls it; the postgres one is `skip`-gated on `DATABASE_URL`.

**Tech Stack:** TypeScript (ESM), pnpm workspaces, tsup, Vitest.

**Spec:** `docs/superpowers/specs/2026-06-26-stream-c-store-conformance-design.md`

**Invariants:** Purely additive. Asserts (never weakens) the existing contract. Offline-testable (memory + sqlite); postgres path opt-in. New package carries full publish metadata so the Stream E meta-test stays green.

**Build-before-test note:** cross-package imports resolve via `dist/`, so the kit must be **built** before consumer tests run (`pnpm run build` then `pnpm run test`; CI already does build→test).

**Commands (repo root):** full suite `pnpm run build && pnpm run test`; single file `pnpm exec vitest run <file>`. Commit trailer:
```
Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
```

---

## Task 1: Scaffold + implement the kit

**Files:** Create `packages/store-conformance/{package.json,tsconfig.json,tsup.config.ts,src/index.ts}`

- [ ] **Step 1: `package.json`**

```json
{
  "name": "@open-leo/store-conformance",
  "version": "0.1.0",
  "description": "Reusable Vitest suite that certifies any Open-leo LeoStore against the safety contract.",
  "keywords": ["ai", "agents", "llm", "human-in-the-loop", "approval", "open-leo"],
  "type": "module",
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": { ".": { "types": "./dist/index.d.ts", "import": "./dist/index.js" } },
  "files": ["dist", "LICENSE", "NOTICE"],
  "scripts": {
    "build": "tsup src/index.ts --format esm --dts --clean",
    "typecheck": "tsc -p tsconfig.json --noEmit"
  },
  "dependencies": { "@open-leo/core": "workspace:*" },
  "peerDependencies": { "vitest": ">=1.0.0" },
  "devDependencies": { "vitest": "^2.1.0" },
  "repository": { "type": "git", "url": "git+https://github.com/kish613/Open-leo.git", "directory": "packages/store-conformance" },
  "homepage": "https://github.com/kish613/Open-leo#readme",
  "bugs": "https://github.com/kish613/Open-leo/issues",
  "publishConfig": { "access": "public", "provenance": true },
  "author": "kiva",
  "license": "Apache-2.0"
}
```

- [ ] **Step 2: `tsconfig.json`** → `{ "extends": "../../tsconfig.base.json", "include": ["src"] }`

- [ ] **Step 3: `tsup.config.ts`**

```ts
import { defineConfig } from "tsup";
export default defineConfig({ entry: ["src/index.ts"], format: ["esm"], dts: true, clean: true });
```

- [ ] **Step 4: `src/index.ts`**

```ts
import { describe, it, expect } from "vitest";
import { isPendingExpired, type LeoStore } from "@open-leo/core";

export interface ConformanceOptions {
  /** Label suffix for the describe block, e.g. the store name. */
  name?: string;
  /** When true, register with describe.skip (e.g. no DATABASE_URL for a live DB). */
  skip?: boolean;
}

/**
 * Registers a Vitest `describe` asserting the LeoStore contract. Call inside a *.test.ts file.
 * `makeStore` must return a FRESH, empty store each call.
 */
export function runStoreConformance(
  makeStore: () => LeoStore | Promise<LeoStore>,
  options: ConformanceOptions = {},
): void {
  const run = options.skip ? describe.skip : describe;
  const label = `LeoStore conformance${options.name ? `: ${options.name}` : ""}`;

  run(label, () => {
    it("persists a pending action and reads it back faithfully", async () => {
      const store = await makeStore();
      const args = { id: 7, nested: { a: [1, 2] } };
      const preview = { kind: "update" as const, summary: "rename", before: { n: "a" }, after: { n: "b" } };
      const id = await store.createPendingAction({ userId: "owner", conversationId: "c1", toolName: "rename", args, preview });
      const row = await store.getPendingAction(id);
      expect(row).not.toBeNull();
      expect(row!.status).toBe("pending");
      expect(row!.user_id).toBe("owner");
      expect(row!.tool_name).toBe("rename");
      expect(row!.conversation_id).toBe("c1");
      expect(row!.args_json).toEqual(args);
      expect(row!.preview_json).toEqual(preview);
    });

    it("claims a pending action exactly once (atomic single-use)", async () => {
      const store = await makeStore();
      const id = await store.createPendingAction({ userId: "u", toolName: "t", args: {}, preview: { kind: "action", summary: "" } });
      expect(await store.claimPendingAction(id)).toBe(true);
      expect(await store.claimPendingAction(id)).toBe(false);
      expect((await store.getPendingAction(id))!.status).toBe("executed");
    });

    it("cancels only a pending action", async () => {
      const store = await makeStore();
      const id = await store.createPendingAction({ userId: "u", toolName: "t", args: {}, preview: { kind: "action", summary: "" } });
      await store.cancelPendingAction(id);
      expect((await store.getPendingAction(id))!.status).toBe("cancelled");

      const id2 = await store.createPendingAction({ userId: "u", toolName: "t", args: {}, preview: { kind: "action", summary: "" } });
      await store.claimPendingAction(id2);
      await store.cancelPendingAction(id2); // no-op on an executed row
      expect((await store.getPendingAction(id2))!.status).toBe("executed");
    });

    it("records a result", async () => {
      const store = await makeStore();
      const id = await store.createPendingAction({ userId: "u", toolName: "t", args: {}, preview: { kind: "action", summary: "" } });
      await store.recordPendingResult(id, { ok: true, count: 3 });
      expect((await store.getPendingAction(id))!.result_json).toEqual({ ok: true, count: 3 });
    });

    it("writes a TTL-compatible created_at", async () => {
      const store = await makeStore();
      const id = await store.createPendingAction({ userId: "u", toolName: "t", args: {}, preview: { kind: "action", summary: "" } });
      const row = (await store.getPendingAction(id))!;
      expect(Number.isNaN(Date.parse(row.created_at))).toBe(false);
      expect(isPendingExpired(row)).toBe(false);
      const aged = { ...row, created_at: new Date(Date.parse(row.created_at) - 31 * 60_000).toISOString() };
      expect(isPendingExpired(aged)).toBe(true);
    });

    it("returns null for an unknown id", async () => {
      const store = await makeStore();
      expect(await store.getPendingAction("does-not-exist")).toBeNull();
    });

    it("audit, conversation, and message writes do not throw", async () => {
      const store = await makeStore();
      const id = await store.createPendingAction({ userId: "u", toolName: "t", args: {}, preview: { kind: "action", summary: "" } });
      await store.writeAudit({ pendingActionId: id, userId: "u", toolName: "t", args: {}, result: { ok: true } });
      await store.ensureConversation("c1", "u", "Notes");
      await store.ensureConversation("c1", "u", "Notes"); // idempotent
      await store.logMessage("c1", "user", "hello");
      await store.logMessage("c1", "assistant", "hi", "some_tool");
    });
  });
}
```

- [ ] **Step 5: Install, build, typecheck, commit**

```bash
pnpm install
pnpm --filter @open-leo/store-conformance run typecheck
pnpm --filter @open-leo/store-conformance run build   # emits dist so consumers can import it
git add packages/store-conformance/package.json packages/store-conformance/tsconfig.json packages/store-conformance/tsup.config.ts packages/store-conformance/src/index.ts pnpm-lock.yaml
git commit -m "feat(store-conformance): reusable LeoStore contract test kit

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 2: Apply to memory + sqlite

**Files:**
- Modify: `packages/store-memory/package.json`, `packages/store-sqlite/package.json` (add devDep)
- Create: `packages/store-memory/src/conformance.test.ts`, `packages/store-sqlite/src/conformance.test.ts`

- [ ] **Step 1: Add the devDependency to both stores**

In `packages/store-memory/package.json`, add a `devDependencies` block (it currently has none):
```json
"devDependencies": { "@open-leo/store-conformance": "workspace:*" },
```
In `packages/store-sqlite/package.json`, add `"@open-leo/store-conformance": "workspace:*"` to its existing `devDependencies` (alongside `@libsql/client`).

- [ ] **Step 2: `packages/store-memory/src/conformance.test.ts`**

```ts
import { runStoreConformance } from "@open-leo/store-conformance";
import { createMemoryStore } from "./index.js";

runStoreConformance(() => createMemoryStore(), { name: "memory" });
```

- [ ] **Step 3: `packages/store-sqlite/src/conformance.test.ts`**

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

- [ ] **Step 4: Install, build, run the suite**

```bash
pnpm install
pnpm run build
pnpm run test
```
Expected: green. Two new conformance describe blocks appear (`memory`, `store-sqlite`), each with 7 passing assertions.

- [ ] **Step 5: Discrimination check (manual — proves the kit catches violations; do NOT commit the break)**

Temporarily edit `packages/store-sqlite/src/index.ts` `claimPendingAction` to `return true;` (ignoring `rowsAffected`). Run:
```bash
pnpm exec vitest run packages/store-sqlite/src/conformance.test.ts -t "atomic single-use"
```
Expected: the "claims a pending action exactly once" test FAILS (second claim returns true). Then `git checkout packages/store-sqlite/src/index.ts` to revert. Re-run to confirm PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/store-memory/package.json packages/store-sqlite/package.json packages/store-memory/src/conformance.test.ts packages/store-sqlite/src/conformance.test.ts pnpm-lock.yaml
git commit -m "test(stores): run conformance kit against memory + sqlite

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 3: Apply to postgres (gated on DATABASE_URL)

**Files:**
- Modify: `packages/store-postgres/package.json` (add devDep)
- Create: `packages/store-postgres/src/conformance.test.ts`

- [ ] **Step 1: Add the devDependency** — in `packages/store-postgres/package.json`, add `"@open-leo/store-conformance": "workspace:*"` to its existing `devDependencies` (alongside `pg`/`@types/pg`).

- [ ] **Step 2: `packages/store-postgres/src/conformance.test.ts`**

```ts
import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { runStoreConformance } from "@open-leo/store-conformance";
import { createPostgresStore, MIGRATION_SQL_PATH } from "./index.js";

const url = process.env.DATABASE_URL;
let pool: Pool | null = null;

async function makePgStore() {
  if (!pool) {
    pool = new Pool({ connectionString: url });
    await pool.query(readFileSync(MIGRATION_SQL_PATH, "utf8")); // idempotent (create … if not exists)
  }
  return createPostgresStore(pool);
}

// Skipped unless DATABASE_URL is set (no live Postgres in the offline suite).
runStoreConformance(makePgStore, { name: "store-postgres", skip: !url });
```

- [ ] **Step 3: Install, build, run — confirm it is SKIPPED offline**

```bash
pnpm install
pnpm run build
pnpm exec vitest run packages/store-postgres/src/conformance.test.ts 2>&1 | grep -E "skipped|passed|conformance"
```
Expected: the `LeoStore conformance: store-postgres` block is reported as **skipped** (DATABASE_URL unset); no DB connection attempted.

- [ ] **Step 4: Commit**

```bash
git add packages/store-postgres/package.json packages/store-postgres/src/conformance.test.ts pnpm-lock.yaml
git commit -m "test(store-postgres): conformance suite gated on DATABASE_URL

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 4: README + final gate

**Files:** Modify `README.md`

- [ ] **Step 1: Add the package to the Packages table** — after the `@open-leo/store-sqlite` row:

```md
| **`@open-leo/store-conformance`** | A reusable Vitest suite that certifies any `LeoStore` against the safety contract — so a new store adapter can self-verify. |
```

- [ ] **Step 2: Add a short note after the "Custom store" / store section** (near the `LeoStore` interface docs), insert:

````md
**Certifying a custom store.** Run the shared conformance suite against your adapter:

```ts
// my-store.conformance.test.ts
import { runStoreConformance } from "@open-leo/store-conformance";
import { createMyStore } from "./my-store.js";

runStoreConformance(() => createMyStore(), { name: "my-store" });
```

It asserts the safety-critical contract — atomic single-use claim, expiry compatibility, JSON fidelity,
cancel semantics — that the harness relies on.
````

- [ ] **Step 3: Final gate**

```bash
pnpm run typecheck && pnpm run build && pnpm run test
node scripts/sync-license.mjs && (cd packages/store-conformance && npm pack --dry-run 2>&1 | grep -E "LICENSE|NOTICE|dist/index.js")
```
Expected: all green; the publish-readiness meta-test now covers `@open-leo/store-conformance`; tarball ships LICENSE+NOTICE.

- [ ] **Step 4: Commit**

```bash
git add README.md
git commit -m "docs: document the store conformance kit

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Definition of done

- `@open-leo/store-conformance` exports `runStoreConformance` + `ConformanceOptions`; builds + typechecks.
- Conformance runs against memory + sqlite (14 new assertions, 7 each) and is **skipped** for postgres offline.
- Discrimination check confirmed the kit FAILS a deliberately-broken claim (done in Task 2 Step 5, reverted).
- Full suite green; publish-readiness meta-test covers the new package; tarball ships LICENSE+NOTICE.
- README documents the kit + how to certify a custom store.

## Self-review notes (completed)

- **Spec coverage:** §2 API → Task 1 Step 4; §3 contract → the 7 `it`s in Task 1; §4 application → Tasks 2+3; §5 package shape/metadata → Task 1 Step 1; §6 verification (incl. discrimination) → Task 2 Step 5 + Task 4 Step 3; README → Task 4. No gaps.
- **Name consistency:** `runStoreConformance`, `ConformanceOptions`, `makeStore`, `skip` used identically throughout.
- **Placeholder scan:** none — all code/commands concrete.
- **Build ordering:** kit built before consumer tests (Task 1 builds it; Tasks 2-4 run `pnpm run build` before `pnpm run test`).
