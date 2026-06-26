# Stream B — `@open-leo/store-sqlite` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `@open-leo/store-sqlite` — a `LeoStore` over libSQL that runs on a local file (zero-infra default), in-memory (offline tests), Turso, or edge — with exact parity to the memory/Postgres stores.

**Architecture:** A new package depending only on `@open-leo/core`, with `@libsql/client` as a peer dependency. It maps the four `leo_*` tables to SQLite (TEXT ids via `crypto.randomUUID()`, TEXT JSON columns, ISO-8601 TEXT timestamps so `isPendingExpired` works) and implements the atomic single-use claim via `UPDATE ... WHERE status='pending'` + `rowsAffected`.

**Tech Stack:** TypeScript (ESM), pnpm workspaces, tsup, Vitest, `@libsql/client`.

**Spec:** `docs/superpowers/specs/2026-06-26-stream-b-store-sqlite-design.md`

**Invariants:** Purely additive (new package). Implements the existing `LeoStore` semantics byte-for-byte. Offline-testable against `:memory:` (no external DB). The package carries FULL publish metadata so the Stream E `publish-readiness` meta-test stays green.

**Commands (repo root):** single test `pnpm exec vitest run packages/store-sqlite/src/index.test.ts`; full suite `pnpm run test`; typecheck `pnpm --filter @open-leo/store-sqlite run typecheck`; build `pnpm --filter @open-leo/store-sqlite run build`. Commit trailer:
```
Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
```

---

## Task 1: Scaffold the package

**Files:**
- Create: `packages/store-sqlite/package.json`, `packages/store-sqlite/tsconfig.json`, `packages/store-sqlite/tsup.config.ts`, `packages/store-sqlite/src/index.ts` (placeholder)

- [ ] **Step 1: `packages/store-sqlite/package.json`**

```json
{
  "name": "@open-leo/store-sqlite",
  "version": "0.1.0",
  "description": "SQLite/libSQL-backed durable approvals & audit store for Open-leo (local, Turso, or edge).",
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
  "peerDependencies": { "@libsql/client": ">=0.14.0" },
  "devDependencies": { "@libsql/client": "^0.17.4" },
  "repository": { "type": "git", "url": "git+https://github.com/kish613/Open-leo.git", "directory": "packages/store-sqlite" },
  "homepage": "https://github.com/kish613/Open-leo#readme",
  "bugs": "https://github.com/kish613/Open-leo/issues",
  "publishConfig": { "access": "public", "provenance": true },
  "author": "kiva",
  "license": "Apache-2.0"
}
```

- [ ] **Step 2: `packages/store-sqlite/tsconfig.json`** → `{ "extends": "../../tsconfig.base.json", "include": ["src"] }`

- [ ] **Step 3: `packages/store-sqlite/tsup.config.ts`**

```ts
import { defineConfig } from "tsup";
export default defineConfig({ entry: ["src/index.ts"], format: ["esm"], dts: true, clean: true });
```

- [ ] **Step 4: `packages/store-sqlite/src/index.ts`** → `export {};`

- [ ] **Step 5: Install + commit**

Run: `pnpm install`
Expected: `@libsql/client` resolves (with its prebuilt native binding for this platform); `@open-leo/store-sqlite` is linked into the workspace.
```bash
git add packages/store-sqlite/package.json packages/store-sqlite/tsconfig.json packages/store-sqlite/tsup.config.ts packages/store-sqlite/src/index.ts pnpm-lock.yaml
git commit -m "chore(store-sqlite): scaffold @open-leo/store-sqlite package

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 2: Tests-first, then the store

**Files:**
- Create: `packages/store-sqlite/src/index.test.ts`
- Replace: `packages/store-sqlite/src/index.ts`

- [ ] **Step 1: Write the failing tests** — create `packages/store-sqlite/src/index.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { createClient, type Client } from "@libsql/client";
import { isPendingExpired } from "@open-leo/core";
import { createSqliteStore, migrate } from "./index.js";

async function freshStore() {
  const client: Client = createClient({ url: ":memory:" });
  await migrate(client);
  return createSqliteStore(client);
}

describe("createSqliteStore", () => {
  it("creates, fetches, and atomically claims a pending action once", async () => {
    const store = await freshStore();
    const id = await store.createPendingAction({ userId: "u", toolName: "set_x", args: {}, preview: { kind: "update", summary: "x" } });
    expect((await store.getPendingAction(id))?.status).toBe("pending");
    expect(await store.claimPendingAction(id)).toBe(true);
    expect(await store.claimPendingAction(id)).toBe(false); // double-claim blocked
    expect((await store.getPendingAction(id))?.status).toBe("executed");
  });

  it("round-trips args and preview JSON faithfully", async () => {
    const store = await freshStore();
    const preview = { kind: "update", summary: "rename", before: { name: "a" }, after: { name: "b" }, changedFields: ["name"] } as const;
    const id = await store.createPendingAction({ userId: "u", toolName: "rename", args: { id: 7, deep: { x: [1, 2] } }, preview });
    const row = await store.getPendingAction(id);
    expect(row?.args_json).toEqual({ id: 7, deep: { x: [1, 2] } });
    expect(row?.preview_json).toEqual(preview);
  });

  it("records results and writes audit without throwing", async () => {
    const store = await freshStore();
    const id = await store.createPendingAction({ userId: "u", toolName: "t", args: {}, preview: { kind: "action", summary: "" } });
    await store.recordPendingResult(id, { ok: true });
    await store.writeAudit({ pendingActionId: id, userId: "u", toolName: "t", args: {}, result: { ok: true } });
    expect((await store.getPendingAction(id))?.result_json).toEqual({ ok: true });
  });

  it("cancel transitions pending→cancelled", async () => {
    const store = await freshStore();
    const id = await store.createPendingAction({ userId: "u", toolName: "t", args: {}, preview: { kind: "action", summary: "" } });
    await store.cancelPendingAction(id);
    expect((await store.getPendingAction(id))?.status).toBe("cancelled");
  });

  it("writes an ISO created_at that the core TTL helper understands", async () => {
    const store = await freshStore();
    const id = await store.createPendingAction({ userId: "u", toolName: "t", args: {}, preview: { kind: "action", summary: "" } });
    const row = (await store.getPendingAction(id))!;
    expect(Number.isNaN(Date.parse(row.created_at))).toBe(false);
    expect(isPendingExpired(row)).toBe(false);
    const aged = { ...row, created_at: new Date(Date.parse(row.created_at) - 31 * 60_000).toISOString() };
    expect(isPendingExpired(aged)).toBe(true);
  });

  it("ensureConversation is idempotent and logMessage inserts", async () => {
    const store = await freshStore();
    await store.ensureConversation("c1", "u", "Notes");
    await store.ensureConversation("c1", "u", "Notes"); // upsert — must not throw
    await store.logMessage("c1", "user", "hello");
    await store.logMessage("c1", "assistant", "hi", "some_tool");
  });
});
```

- [ ] **Step 2: Run to verify it FAILS** — `pnpm exec vitest run packages/store-sqlite/src/index.test.ts`
Expected: FAIL — `createSqliteStore`/`migrate` are not exported (index is `export {}`).

- [ ] **Step 3: Implement** — replace `packages/store-sqlite/src/index.ts` with:

```ts
import type { Client } from "@libsql/client";
import type {
  LeoStore, NewPendingAction, PendingActionRow, AuditInput, MessageRole, Json, ActionPreview,
} from "@open-leo/core";

export const MIGRATION_SQL = `
create table if not exists leo_conversations (
  conversation_id text primary key,
  user_id text not null,
  context_screen text not null default '',
  title text not null default '',
  created_at text not null,
  updated_at text not null
);
create index if not exists idx_leo_conversations_user on leo_conversations (user_id, updated_at desc);

create table if not exists leo_messages (
  message_id text primary key,
  conversation_id text not null,
  role text not null check (role in ('user','assistant','tool','system')),
  content text not null default '',
  tool_name text not null default '',
  created_at text not null
);
create index if not exists idx_leo_messages_conversation on leo_messages (conversation_id, created_at);

create table if not exists leo_pending_actions (
  pending_action_id text primary key,
  conversation_id text,
  user_id text not null,
  tool_name text not null,
  args_json text not null default '{}',
  preview_json text not null default '{}',
  status text not null default 'pending' check (status in ('pending','executed','cancelled','expired')),
  result_json text,
  created_at text not null,
  executed_at text
);
create index if not exists idx_leo_pending_actions_user on leo_pending_actions (user_id, status, created_at desc);

create table if not exists leo_audit (
  audit_id text primary key,
  pending_action_id text,
  user_id text not null,
  tool_name text not null,
  args_json text,
  result_json text,
  created_at text not null
);
create index if not exists idx_leo_audit_user on leo_audit (user_id, created_at desc);
`;

/** Run the schema. Idempotent (every statement is `create … if not exists`). */
export async function migrate(client: Client): Promise<void> {
  await client.executeMultiple(MIGRATION_SQL);
}

function uid(): string {
  return crypto.randomUUID();
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (value == null) return fallback;
  return JSON.parse(String(value)) as T;
}

export function createSqliteStore(client: Client): LeoStore {
  return {
    async createPendingAction(input: NewPendingAction) {
      const id = uid();
      await client.execute({
        sql: `insert into leo_pending_actions
                (pending_action_id, conversation_id, user_id, tool_name, args_json, preview_json, status, created_at)
              values (?, ?, ?, ?, ?, ?, 'pending', ?)`,
        args: [
          id, input.conversationId ?? null, input.userId, input.toolName,
          JSON.stringify(input.args ?? {}), JSON.stringify(input.preview ?? {}),
          new Date().toISOString(),
        ],
      });
      return id;
    },

    async getPendingAction(id: string) {
      const res = await client.execute({
        sql: `select * from leo_pending_actions where pending_action_id = ? limit 1`,
        args: [id],
      });
      const r = res.rows[0];
      if (!r) return null;
      const row: PendingActionRow = {
        pending_action_id: String(r.pending_action_id),
        conversation_id: r.conversation_id == null ? null : String(r.conversation_id),
        user_id: String(r.user_id),
        tool_name: String(r.tool_name),
        args_json: parseJson<Json>(r.args_json, {}),
        preview_json: parseJson<ActionPreview>(r.preview_json, { kind: "action", summary: "" }),
        status: String(r.status) as PendingActionRow["status"],
        result_json: r.result_json == null ? null : parseJson<Json>(r.result_json, {}),
        created_at: String(r.created_at),
        executed_at: r.executed_at == null ? null : String(r.executed_at),
      };
      return row;
    },

    async claimPendingAction(id: string) {
      const res = await client.execute({
        sql: `update leo_pending_actions set status='executed', executed_at=?
              where pending_action_id = ? and status='pending'`,
        args: [new Date().toISOString(), id],
      });
      return res.rowsAffected > 0;
    },

    async recordPendingResult(id: string, result: Json) {
      await client.execute({
        sql: `update leo_pending_actions set result_json=? where pending_action_id=?`,
        args: [JSON.stringify(result ?? {}), id],
      });
    },

    async cancelPendingAction(id: string) {
      await client.execute({
        sql: `update leo_pending_actions set status='cancelled' where pending_action_id=? and status='pending'`,
        args: [id],
      });
    },

    async writeAudit(input: AuditInput) {
      await client.execute({
        sql: `insert into leo_audit (audit_id, pending_action_id, user_id, tool_name, args_json, result_json, created_at)
              values (?, ?, ?, ?, ?, ?, ?)`,
        args: [
          uid(), input.pendingActionId, input.userId, input.toolName,
          JSON.stringify(input.args ?? {}), JSON.stringify(input.result ?? {}),
          new Date().toISOString(),
        ],
      });
    },

    async ensureConversation(id: string, userId: string, contextScreen: string) {
      const now = new Date().toISOString();
      await client.execute({
        sql: `insert into leo_conversations (conversation_id, user_id, context_screen, created_at, updated_at)
              values (?, ?, ?, ?, ?)
              on conflict(conversation_id) do update set updated_at=excluded.updated_at`,
        args: [id, userId, contextScreen ?? "", now, now],
      });
    },

    async logMessage(id: string, role: MessageRole, content: string, toolName = "") {
      await client.execute({
        sql: `insert into leo_messages (message_id, conversation_id, role, content, tool_name, created_at)
              values (?, ?, ?, ?, ?, ?)`,
        args: [uid(), id, role, content, toolName, new Date().toISOString()],
      });
    },
  };
}
```

- [ ] **Step 4: Run to verify it PASSES** — `pnpm exec vitest run packages/store-sqlite/src/index.test.ts`
Expected: PASS — all 6 cases green.

- [ ] **Step 5: Commit**
```bash
git add packages/store-sqlite/src/index.ts packages/store-sqlite/src/index.test.ts
git commit -m "feat(store-sqlite): implement LeoStore over libSQL (local/Turso/edge)

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 3: Integration gate

- [ ] **Step 1: Typecheck + build the package**
```bash
pnpm --filter @open-leo/store-sqlite run typecheck
pnpm --filter @open-leo/store-sqlite run build
```
Expected: both succeed; `dist/index.js` + `dist/index.d.ts` emitted exporting `createSqliteStore`, `migrate`, `MIGRATION_SQL`.

- [ ] **Step 2: Full suite (publish-readiness meta-test now covers the new package)**
```bash
pnpm run test
```
Expected: green. The `publish-readiness` meta-test gains 4 assertions for `@open-leo/store-sqlite` (publishConfig/repository/license-files/scoped) and passes because Task 1 set them.

- [ ] **Step 3: Confirm tarball contents include LICENSE/NOTICE**
```bash
node scripts/sync-license.mjs
cd packages/store-sqlite && npm pack --dry-run 2>&1 | grep -E "LICENSE|NOTICE|dist/index.js" ; cd ../..
```
Expected: lists `LICENSE`, `NOTICE`, `dist/index.js`.

(No commit — verification only; `dist/` and the copied license files are git-ignored.)

---

## Task 4: Document the SQLite store

**Files:** Modify `README.md`

- [ ] **Step 1: Add the package to the Packages table** — after the `@open-leo/store-postgres` row, add:

```md
| **`@open-leo/store-sqlite`** | A `LeoStore` backed by [libSQL](https://github.com/tursodatabase/libsql) — a local file (zero-infra), Turso, or edge. Bundled schema + `migrate()`. |
```

- [ ] **Step 2: Add a guide after the "Using Postgres" section** — insert:

````md
### Using SQLite / libSQL

Zero-infra default — a local file, Turso, or an edge runtime, all via the libSQL client:

```ts
import { createClient } from "@libsql/client";
import { createSqliteStore, migrate } from "@open-leo/store-sqlite";

const client = createClient({ url: "file:leo.db" });   // or libsql://… + authToken, or ":memory:"
await migrate(client);                                   // idempotent; creates the leo_* tables
const store = createSqliteStore(client);
```

On an edge runtime, import the HTTP client instead: `import { createClient } from "@libsql/client/web"`.
````

- [ ] **Step 3: Commit**
```bash
git add README.md
git commit -m "docs: add @open-leo/store-sqlite (libSQL) to packages + usage guide

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Definition of done

- `pnpm --filter @open-leo/store-sqlite run typecheck && ... run build` succeed.
- `pnpm run test` green; the suite gains 6 store-sqlite tests + 4 publish-readiness assertions for it.
- `createSqliteStore`, `migrate`, `MIGRATION_SQL` exported; atomic single-use claim verified; JSON
  round-trips; `created_at` is TTL-compatible with `isPendingExpired`.
- `@open-leo/store-sqlite` carries full publish metadata (meta-test green); `npm pack --dry-run` shows
  LICENSE+NOTICE.
- README documents the SQLite/libSQL store.

## Self-review notes (completed)

- **Spec coverage:** §3 API → Task 2 impl/exports; §4 schema → `MIGRATION_SQL` in Task 2; §5 behavior → each method in Task 2; §6 package shape + publish metadata → Task 1; §7 tests → Task 2 Step 1; §9 README → Task 4. No gaps.
- **Name consistency:** `createSqliteStore`, `migrate`, `MIGRATION_SQL`, `parseJson`, `uid` used identically across plan; peer dep `@libsql/client` consistent.
- **Placeholder scan:** none — all code/commands concrete.
- **Type consistency:** `PendingActionRow` constructed with exactly its interface fields; `status` cast via `PendingActionRow["status"]` (no reliance on a separately-exported `PendingStatus`).
