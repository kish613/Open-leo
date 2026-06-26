# Stream B — `@open-leo/store-sqlite` (Design)

> **Program:** Universal-Adoption Roadmap (`2026-06-26-universal-adoption-roadmap-design.md`), Stream B.
> **Status:** Detailed design, ready to convert to an implementation plan.
> **Scope:** a new `@open-leo/store-sqlite` package. No change to `@open-leo/core`, the loop, or any existing package.

## 1. Goal

A `LeoStore` over **libSQL** — the zero-infra default that makes `npm create open-leo` (Stream D) run with
no database to provision. One adapter covers four deployment shapes via the libSQL client the host
constructs:

- **Local file** (`file:leo.db`) — the zero-infra default.
- **In-memory** (`:memory:`) — used by this package's own offline tests.
- **Turso** (`libsql://…`, with an auth token) — managed/edge SQLite.
- **Edge runtimes** — the host imports `@libsql/client/web` (pure HTTP, no native binding).

## 2. Why libSQL (vs better-sqlite3 / node:sqlite)

- `node:sqlite` requires Node ≥ 22.5; the repo's floor is Node ≥ 20 — ruled out.
- `better-sqlite3` is synchronous + local-only; no edge/Turso story.
- `@libsql/client` has an **async** API (matches the `Promise`-returning `LeoStore` exactly), works
  local *and* remote *and* edge, and is the path to the roadmap's Turso/edge story. Local/`:memory:`
  use prebuilt native bindings (available on linux-x64 + darwin-arm64, i.e. CI + dev); edge uses the
  `/web` HTTP client.

## 3. Public API

Mirrors `@open-leo/store-postgres` (which takes a `pg` `Pool`): this takes a libSQL `Client`.

```ts
import type { Client } from "@libsql/client";
import type { LeoStore } from "@open-leo/core";

export function createSqliteStore(client: Client): LeoStore;
export function migrate(client: Client): Promise<void>;   // runs the schema (idempotent)
export const MIGRATION_SQL: string;                        // the schema, for custom runners
```

Host usage (the golden-path default):

```ts
import { createClient } from "@libsql/client";
import { createSqliteStore, migrate } from "@open-leo/store-sqlite";

const client = createClient({ url: "file:leo.db" });   // or libsql://… + authToken, or :memory:
await migrate(client);
const store = createSqliteStore(client);
```

`@libsql/client` is a **peerDependency** (like `pg` for store-postgres) + a devDependency for tests.

## 4. Schema (SQLite dialect) — `MIGRATION_SQL`

Same four tables as the Postgres adapter, translated to SQLite. Differences that matter:

- **Ids are `TEXT`**, generated in JS with `crypto.randomUUID()` (SQLite has no `uuid`/`gen_random_uuid`).
- **JSON columns are `TEXT`** holding `JSON.stringify(...)`; parsed on read.
- **Timestamps are ISO-8601 `TEXT`** written from JS (`new Date().toISOString()`), NOT SQLite
  `CURRENT_TIMESTAMP` — because `core`'s `isPendingExpired` does `Date.parse(created_at)` and needs a
  Z-suffixed ISO string to compute TTL correctly.
- `status` keeps its `CHECK (status in ('pending','executed','cancelled','expired'))`.

```sql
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
```

`migrate(client)` runs this via `client.executeMultiple(MIGRATION_SQL)`.

## 5. Behavior — exact `LeoStore` parity

Each method mirrors the memory + Postgres semantics:

- `createPendingAction(input)` → generate `id = crypto.randomUUID()`, insert with `status='pending'` and
  `created_at = new Date().toISOString()`; return `id`.
- `getPendingAction(id)` → select; map columns to `PendingActionRow`, `JSON.parse` the `args_json` /
  `preview_json` / `result_json` (null stays null), pass timestamps through as strings. Returns `null`
  if absent.
- `claimPendingAction(id)` → **atomic single-use claim**:
  `update … set status='executed', executed_at=? where pending_action_id=? and status='pending'`; return
  `result.rowsAffected > 0`. SQLite serializes writers, so two concurrent claims → exactly one `true`.
- `recordPendingResult(id, result)` → `update … set result_json=?`.
- `cancelPendingAction(id)` → `update … set status='cancelled' where … and status='pending'`.
- `writeAudit(input)` → insert a row (id via `crypto.randomUUID()`).
- `ensureConversation(id, userId, contextScreen)` → upsert:
  `insert … on conflict(conversation_id) do update set updated_at=excluded.updated_at`.
- `logMessage(id, role, content, toolName='')` → insert a row.

All SQL is parameterized (`?` placeholders + `args: [...]`).

## 6. Package shape (mirror store-postgres, post–Stream E)

```
packages/store-sqlite/
  package.json   # name @open-leo/store-sqlite; dep @open-leo/core; peer+dev @libsql/client;
                 # FULL publish metadata (publishConfig, repository.directory, files incl LICENSE/NOTICE)
  tsconfig.json  # { "extends": "../../tsconfig.base.json", "include": ["src"] }
  tsup.config.ts # esm + dts
  src/index.ts   # createSqliteStore, migrate, MIGRATION_SQL
  src/index.test.ts
```

The package **must** ship full publish metadata from the start — the Stream E `publish-readiness`
meta-test globs every `packages/*` and will fail otherwise (a feature, not a bug: it forces new packages
to be release-ready). `@libsql/client` peer range `>=0.14.0`; devDependency `^0.17.4`.

## 7. Tests (offline, against `:memory:`) — satisfies I4

`packages/store-sqlite/src/index.test.ts`, each test building a fresh `createClient({ url: ":memory:" })`,
`await migrate(client)`, then `createSqliteStore(client)`:

1. **claim once**: create → status `pending`; first `claimPendingAction` → `true`; second → `false`; row
   status `executed`. (The core safety property.)
2. **JSON round-trip**: create with non-trivial `args`/`preview`; `getPendingAction` returns deep-equal
   objects (proves stringify/parse fidelity).
3. **result + audit**: `recordPendingResult` then `getPendingAction().result_json` matches; `writeAudit`
   does not throw.
4. **cancel**: pending → `cancelPendingAction` → status `cancelled`.
5. **expiry interplay**: a freshly created row's `created_at` parses and `isPendingExpired(row)` is
   `false`; `isPendingExpired(row, 0)` is `true` (proves the ISO timestamp is TTL-compatible).
6. **conversation + message**: `ensureConversation` twice with the same id does not throw (upsert);
   `logMessage` inserts without throwing.

## 8. Backwards-compat & invariants

- Purely additive — a new package; nothing else changes. Safety contract untouched.
- Implements the existing `LeoStore` byte-for-byte in semantics (same claim atomicity, expiry, statuses).
- Offline-testable with no external DB (`:memory:`).

## 9. README (small)

Add an `@open-leo/store-sqlite` row to the Packages table and a short "Using SQLite (zero-infra / Turso /
edge)" guide snippet next to the Postgres guide.

## 10. Out of scope

- The store **conformance kit** (Stream C) — a shared suite all stores run; this stream just writes
  package-local tests. When C lands, store-sqlite adopts it.
- The scaffold wiring (Stream D).
