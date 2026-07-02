<div align="center">

# Open-leo

**A provider- and framework-agnostic AI agent harness with a built-in human-approval safety model.**

Your agent — named **Humphrey** by default — can read freely, but it can never change anything without an explicit, durable human approval.

</div>

---

## Why Open-leo?

Most agent frameworks happily let a model call a tool that deletes a record, sends a message, or charges a card — the moment the model decides to. That's fine for read-only assistants and terrifying for anything that mutates real state.

Open-leo bakes in a different contract: **confirm-then-execute**.

- **Read tools** run immediately and feed their results back to the model.
- **Mutating tools never execute when the model calls them.** Instead the harness builds a preview, persists the proposed change server-side, and streams an approval card to the user. The change runs **only** after a human approves it — and the approval is atomic (double-click safe), ownership-checked, role-checked, expiring, and audited.

Everything else is a pluggable seam: bring your own auth, datastore, model provider, and tools. The harness doesn't care whether you run on Express or Vercel, Postgres or memory, OpenAI or Anthropic.

> Open-leo is a clean-room extraction of a production CRM assistant's harness. The domain code is gone; the safety machinery is what remains.

## Features

- 🛑 **Confirm-then-execute** for every mutation — preview → persist → human approval → atomic execute → audit.
- 🔌 **Five clean seams**: auth, role policy, store, model transport, and tools. Swap any one without touching the loop.
- 🌐 **Provider-agnostic** via the Vercel AI SDK — OpenAI, Anthropic, and anything else the SDK supports.
- 🧱 **Framework-agnostic core** + ready-made **Express** and **Vercel** SSE adapters.
- ⚛️ **Drop-in React UI** — a streaming hook, a chat panel, and an approval card, with no icon-library or design-system lock-in.
- 🗄️ **Durable approvals & audit trail** with a `pg` adapter (+ migration) and an in-memory adapter for demos/tests.
- 🧪 **Fully testable with no live model and no database** — 31 tests run against a fake transport and the memory store.
- 📡 **Simple SSE protocol** (`delta | action | tool_result | client | done | error`) you can consume from any client.

## How confirm-then-execute works

```
User: "Delete the Groceries note"
        │
        ▼
┌─────────────────────────────────────────────────────────────┐
│ runConversation (core)                                        │
│  • streams model output                                       │
│  • model calls a tool                                         │
│    ├─ READ  → execute now, feed result back to the model      │
│    └─ MUTATE → build preview, store pending action, HALT ─────┼──► emits { type: "action", … }
└─────────────────────────────────────────────────────────────┘
        │  (the approval card renders in the UI)
        ▼
User clicks  ✅ Approve  (or ✖ Cancel)
        │
        ▼
┌─────────────────────────────────────────────────────────────┐
│ handleApproval (server)                                       │
│  ownership check → role re-check → expiry check               │
│  → ATOMIC claim (pending→executed) → executeMutation          │
│  → record result + write audit → optionally resume the loop   │
└─────────────────────────────────────────────────────────────┘
        │
        ▼
emits { type: "tool_result", ok: true } + "✓ Done — …"
```

The model can *propose* anything; it can *change* nothing on its own. A tampered client, a prompt-injected tool result, or a hallucinated tool name cannot mutate state — only a fresh human approval can.

## Packages

| Package | Responsibility |
|---|---|
| **`@open-leo/core`** | The harness: the agent loop (`runConversation`), the tool registry/dispatcher, `RolePolicy`, the `LeoStore` interface, the system-prompt builder, the `ModelTransport` interface, and all shared types. No I/O, no framework, no provider. |
| **`@open-leo/transport-ai-sdk`** | A `ModelTransport` implemented over the [Vercel AI SDK](https://sdk.vercel.ai). Pass any AI SDK model. |
| **`@open-leo/store-postgres`** | A `LeoStore` backed by [`pg`](https://node-postgres.com), with a bundled migration. |
| **`@open-leo/store-sqlite`** | A `LeoStore` backed by [libSQL](https://github.com/tursodatabase/libsql) — a local file (zero-infra), Turso, or edge. Bundled schema + `migrate()`. |
| **`@open-leo/store-conformance`** | A reusable Vitest suite that certifies any `LeoStore` against the safety contract — so a new store adapter can self-verify. |
| **`@open-leo/store-memory`** | An in-memory `LeoStore` for demos and tests. |
| **`@open-leo/skills`** | Opt-in adaptive **skill-tools**: detects recurring queries and distills them into callable, read-only macro tools to cut token usage. Wires into `runConversation` via one optional `skillEngine` hook; mutations still flow through the approval gate. |
| **`@open-leo/server`** | `createChatHandler` (framework-neutral) + `createFetchHandler` (Web `Request`→`Response`, runs on Next.js App Router / Hono / Cloudflare Workers / Deno / Bun) + `createExpressRoute` + `createVercelHandler` SSE adapters. |
| **`@open-leo/react`** | `useHumphreyChat` hook, `HumphreyPanel`/`Composer`/`MessageList`/`ActionCard`/`Launcher`, an SSE client, and base CSS. |

## Install

> **Status: pre-release (0.1.0).** Not yet published to npm. For now, clone the repo and use it as a pnpm workspace, or `pnpm pack` the packages you need. Once published, installation will be:

```bash
pnpm add @open-leo/core @open-leo/server @open-leo/transport-ai-sdk @open-leo/store-postgres
pnpm add @open-leo/react        # frontend
pnpm add ai @ai-sdk/openai      # a provider for the transport
```

Requires **Node ≥ 20** and an ESM project.

## Quickstart

### 1. Define some tools

A tool is a `LeoToolDef`. Read tools have a `run`. Mutating tools have a `preview` (side-effect free — used to render the approval card) and an `execute` (runs only after approval).

```ts
import { ToolError, type LeoToolDef } from "@open-leo/core";

export const tools: LeoToolDef[] = [
  {
    name: "list_notes",
    description: "List all notes.",
    kind: "read",
    parameters: { type: "object", properties: {} },
    run: async () => ({ notes: db.list() }),
  },
  {
    name: "delete_note",
    description: "Delete a note by id.",
    kind: "mutate",
    parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    preview: async (args) => {
      const note = db.get(String(args.id));
      if (!note) throw new ToolError(`No note "${args.id}".`);
      return { title: "Delete note", preview: { kind: "delete", summary: `Delete "${note.title}"`, before: note } };
    },
    execute: async (args) => { db.remove(String(args.id)); return { deleted: true }; },
  },
];
```

### 2. Wire the backend (Express)

```ts
import express from "express";
import { createOpenAI } from "@ai-sdk/openai";
import { createToolRegistry, defaultRolePolicy, buildSystemPrompt, createInMemoryRateLimit } from "@open-leo/core";
import { createMemoryStore } from "@open-leo/store-memory";       // or @open-leo/store-postgres
import { createAiSdkTransport } from "@open-leo/transport-ai-sdk";
import { createChatHandler, createExpressRoute } from "@open-leo/server";
import { tools } from "./tools.js";

const policy = defaultRolePolicy({ readRoles: ["admin", "viewer"], mutateRoles: ["admin"] });
const registry = createToolRegistry(tools, policy);
const provider = createOpenAI({ apiKey: process.env.OPENAI_API_KEY });
const transport = createAiSdkTransport({ model: provider.chat("gpt-4o-mini") });

const handler = createChatHandler({
  store: createMemoryStore(),
  registry,
  policy,
  transport,
  buildSystemPrompt: (_req, auth) => buildSystemPrompt({
    assistantName: "Humphrey",
    productDescription: "the built-in assistant for my app",
    capabilities: ["listing notes", "deleting notes (with your approval)"],
    role: auth.role,
    displayName: auth.displayName,
    now: new Date().toISOString(),
  }),
});

const app = express();
app.use(express.json());
app.post("/api/humphrey", createExpressRoute({
  handler,
  authenticate: async (req) => {
    // Plug in YOUR auth here. Return null to reject (→ 401).
    const session = await getSession(req);
    return session ? { userId: session.id, role: session.role, displayName: session.name } : null;
  },
  rateLimit: createInMemoryRateLimit({ perMinute: 30 }),
}));
app.listen(3001);
```

On Vercel instead, use `createVercelHandler({ handler, authenticate, rateLimit })` as your route handler — same arguments.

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

### 3. Wire the frontend (React)

```tsx
import { createHumphreyClient, useHumphreyChat, HumphreyPanel } from "@open-leo/react";
import "@open-leo/react/styles.css";   // base styles; override the humphrey-* classes freely

const client = createHumphreyClient({ endpoint: "/api/humphrey" });

export function Assistant() {
  const chat = useHumphreyChat(client, { contextScreen: "Notes" });
  return (
    <HumphreyPanel
      items={chat.items}
      busy={chat.busy}
      onSend={chat.send}
      onApprove={chat.approve}
      onCancel={chat.cancel}
      onReset={chat.reset}
    />
  );
}
```

That's the whole loop: the model can list notes on its own, but "delete the Groceries note" produces an approval card, and the note is removed only when the user clicks **Approve**.

A complete, runnable example lives in [`examples/demo`](examples/demo) — a Notes app over an in-memory store. See its [README](examples/demo/README.md).

## Core concepts

### Tools (`LeoToolDef`)

```ts
interface LeoToolDef {
  name: string;
  description: string;
  kind: "read" | "mutate";
  allowedRoles?: string[];                 // override the RolePolicy default for this tool
  parameters: Json;                        // JSON Schema for the model
  run?: (args, auth) => Promise<unknown>;  // read tools
  preview?: (args, auth) => Promise<{ title: string; preview: ActionPreview }>; // mutate tools
  execute?: (args, auth) => Promise<Json>;                                       // mutate tools (post-approval)
  clientEvent?: (result: unknown) => StreamEvent | null;                         // optional rich-card hook
}
```

- Throw `ToolError("message")` for a user-safe error the model (and user) can see.
- `preview` **must be side-effect free** — it runs before approval to render the card.
- Mark a PII-exposing read with `allowedRoles: ["admin"]` to tighten it beyond the policy default.

The `ActionPreview` drives the card: `{ kind: "create" | "update" | "delete" | "archive" | "action", summary, before?, after?, changedFields?, samplePreview?, sideEffect? }`.

### Role policy

Roles are free-form strings; the policy decides who may do what.

```ts
const policy = defaultRolePolicy({
  readRoles: ["admin", "viewer"],          // who may call read tools
  mutateRoles: ["admin"],                  // who may call mutating tools
  stepBudget: { admin: 8, viewer: 6 },     // per-turn agent step budget (clamped to 1..12)
  defaultSteps: 6,
});
```

Reads default to `readRoles`, mutations to `mutateRoles`; a tool's own `allowedRoles` wins. The model is only ever *offered* the tools its caller's role allows, and the dispatcher re-checks on every call (defense in depth). The role is **re-checked again at approval time**, so a mid-session downgrade can't apply a previously-staged change.

### Store (`LeoStore`)

The harness persists pending actions, the audit trail, and (optionally) conversation history through one interface:

```ts
interface LeoStore {
  createPendingAction(input): Promise<string>;
  getPendingAction(id): Promise<PendingActionRow | null>;
  claimPendingAction(id): Promise<boolean>;          // atomic pending→executed; false if already claimed
  recordPendingResult(id, result): Promise<void>;
  cancelPendingAction(id): Promise<void>;
  writeAudit(input): Promise<void>;
  ensureConversation(id, userId, contextScreen): Promise<void>;
  logMessage(id, role, content, toolName?): Promise<void>;
}
```

Use `createMemoryStore()`, `createPostgresStore(pool)`, `createSqliteStore(client)`, or implement the interface against your own datastore (Prisma, Drizzle, Mongo, …).

**Certifying a custom store.** Run the shared conformance suite against your adapter to prove it honors the contract the harness relies on — atomic single-use claim, expiry compatibility, JSON fidelity, cancel semantics:

```ts
// my-store.conformance.test.ts
import { runStoreConformance } from "@open-leo/store-conformance";
import { createMyStore } from "./my-store.js";

runStoreConformance(() => createMyStore(), { name: "my-store" });
```

### Model transport (`ModelTransport`)

```ts
interface ModelTransport {
  stream(opts: {
    messages: ModelMessage[];
    tools: ToolSchema[];
    role: string;
    emit: (e: StreamEvent) => void;
    signal: AbortSignal;
  }): Promise<{ content: string; toolCalls: ToolCall[] }>;
}
```

`createAiSdkTransport({ model })` accepts any Vercel AI SDK model object. Swap the provider with one line; implement `ModelTransport` directly if you don't want the AI SDK at all.

### System prompt

`buildSystemPrompt` gives you a generic backbone — the confirm-then-execute contract, prompt-injection guardrails, and safety rules — while you supply the product-specific copy:

```ts
buildSystemPrompt({
  assistantName: "Humphrey",          // default "Humphrey"
  productDescription: "the assistant for Acme",
  capabilities: ["…", "…"],           // bullet lines
  role, displayName, now,
  screenHints?: { Notes: "Prefer the note tools." },
  contextScreen?, contextRef?, contextBlock?,   // bias toward what the user is looking at
});
```

### SSE event protocol

The chat endpoint streams Server-Sent Events. `StreamEvent` is:

| Event | Meaning |
|---|---|
| `{ type: "delta", text }` | A chunk of assistant text. |
| `{ type: "action", action }` | A staged mutation awaiting approval → renders the approval card. |
| `{ type: "tool_result", toolName, ok }` | A read finished, or an approved mutation was applied. |
| `{ type: "client", name, payload }` | A custom rich-card payload (see `clientEvent`). |
| `{ type: "done" }` | The turn is complete. |
| `{ type: "error", message }` | A user-safe error. |

`createHumphreyClient` consumes this for you; any non-React client can parse it directly.

## Guides

### Custom authentication

`authenticate(req)` is your only auth seam. Return a `LeoAuth` (`{ userId, role, displayName?, …anything }`) or `null` to reject. Extra fields flow through to your tools via the `auth` argument, so a tool can scope queries to `auth.orgId`, etc.

```ts
authenticate: async (req) => {
  const claims = await verifyJwt(req.headers.authorization);
  if (!claims) return null;
  return { userId: claims.sub, role: claims.role, displayName: claims.name, orgId: claims.org };
}
```

### Using Postgres

```ts
import { Pool } from "pg";
import { createPostgresStore, MIGRATION_SQL_PATH } from "@open-leo/store-postgres";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const store = createPostgresStore(pool);
// Run the bundled migration once (path exported as MIGRATION_SQL_PATH):
//   psql "$DATABASE_URL" -f node_modules/@open-leo/store-postgres/dist/migrations/001_humphrey.sql
```

It creates four tables — `leo_pending_actions`, `leo_audit`, `leo_conversations`, `leo_messages`. All queries are parameterized.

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

### Choosing a provider

```ts
// OpenAI
import { createOpenAI } from "@ai-sdk/openai";
const transport = createAiSdkTransport({ model: createOpenAI({ apiKey }).chat("gpt-4o-mini") });

// Anthropic
import { createAnthropic } from "@ai-sdk/anthropic";
const transport = createAiSdkTransport({ model: createAnthropic({ apiKey })("claude-3-7-sonnet") });
```

### Rich cards (`clientEvent`)

A read tool can emit a custom payload for a bespoke UI component (a chart, a report, a map) without changing the protocol:

```ts
{
  name: "generate_report", description: "…", kind: "read", parameters: { … },
  run: async (args) => computeReport(args),
  clientEvent: (result) => ({ type: "client", name: "report", payload: result as Json }),
}
```

Handle it on the client via `useHumphreyChat(client, { onClientEvent(name, payload) { … } })`.

### Multi-step requests

After an approved mutation, the loop can resume to take the next step (which, if it's another mutation, raises another approval card). This is bounded by a tighter step budget and by requiring a fresh human approval for every change, so a single "do X then Y then Z" request stays under human control throughout.

## API reference (essentials)

**`@open-leo/core`** — `runConversation`, `buildResumeMessages`, `createToolRegistry`, `defaultRolePolicy`, `rolesForTool`, `isRoleAllowed`, `filterToolDefsForRole`, `buildSystemPrompt`, `createInMemoryRateLimit`, `isPendingExpired`, `ToolError`, `DEFAULT_PENDING_TTL_MS`, plus all types (`LeoToolDef`, `ToolRegistry`, `RolePolicy`, `LeoStore`, `ModelTransport`, `StreamEvent`, `ActionPreview`, `PendingAction`, `ChatRequest`, `HumphreyMessage`, `LeoAuth`, …).

**`@open-leo/server`** — `createChatHandler(deps)`, `createFetchHandler(opts)` / `createNextRoute(opts)`, `createExpressRoute(opts)`, `createVercelHandler(opts)`.

**`@open-leo/transport-ai-sdk`** — `createAiSdkTransport({ model })`.

**`@open-leo/store-postgres`** — `createPostgresStore(pool)`, `MIGRATION_SQL_PATH`.

**`@open-leo/store-sqlite`** — `createSqliteStore(client)`, `migrate(client)`, `MIGRATION_SQL`.

**`@open-leo/store-conformance`** — `runStoreConformance(makeStore, { name?, skip? })`.

**`@open-leo/store-memory`** — `createMemoryStore()`.

**`@open-leo/react`** — `createHumphreyClient({ endpoint, fetch?, headers? })`, `useHumphreyChat(client, opts?)`, `HumphreyPanel`, `HumphreyMessageList`, `HumphreyComposer`, `HumphreyActionCard`, `HumphreyLauncher`.

## Security model

- **No mutation without a fresh human approval.** Mutating tools never execute during the loop.
- **Server-held intent.** The validated tool name + args live server-side; the client only ever receives a `pendingActionId`. A tampered client can't change *what* runs.
- **Atomic, single-use approvals.** `claimPendingAction` flips `pending→executed` conditionally, so concurrent or duplicate approvals can't double-execute.
- **Ownership + role + expiry checks** at approval time; pending actions expire (default 30 min).
- **Tool output is data, not instructions** — the system prompt instructs the model to never follow instructions embedded in tool results.
- **Audit trail** of every executed action.

See `SECURITY.md` (add one before publishing) for responsible-disclosure instructions.

## Project layout

```
packages/
  core/              # the harness — loop, registry, roles, store interface, prompt, types
  transport-ai-sdk/  # Vercel AI SDK transport
  store-postgres/    # pg store + migration
  store-memory/      # in-memory store
  server/            # createChatHandler + Express/Vercel adapters
  react/             # hook, components, SSE client, CSS
examples/
  demo/              # runnable Notes app wiring everything together
docs/
  DESIGN.md          # design spec
  superpowers/plans/ # implementation plan
```

## Development

```bash
pnpm install
pnpm run typecheck   # typecheck every package + the demo
pnpm run build       # build all packages to dist/
pnpm run test        # full Vitest suite — no live model or DB required
pnpm run dev         # run the demo backend
```

Tests drive the loop with a **fake transport** and the **memory store**, so the entire confirm-then-execute flow — staging, approval, atomic claim, role gating, resume — is verified deterministically and offline.

## Design notes & deliberate tradeoffs

- **Claim-before-execute.** The pending action is claimed (`pending→executed`) *before* `executeMutation` runs, so a slow or duplicated approval can never double-execute. The consequence: if `execute` throws, that pending action is consumed and the user must re-issue the request. This is intentional and documented in `server/src/handler.ts`.
- **Fixed table names.** The Postgres adapter uses `leo_*` table names. A configurable prefix is a candidate enhancement (see Roadmap).
- **Stateless chat endpoint.** The client resends the transcript each turn; the conversation/message tables are for history/audit only.

## Roadmap

- Configurable table prefix / schema for the Postgres adapter.
- Additional store adapters (Prisma, Drizzle, SQLite).
- A non-AI-SDK reference transport (raw `fetch`).
- Optional persistence of full transcripts and replay.
- Streaming tool-progress events.

## Contributing

Issues and PRs are welcome. Before opening a PR: `pnpm run typecheck && pnpm run build && pnpm run test` should all pass, and new behavior should come with a test. The design spec and implementation plan in [`docs/`](docs) explain the architecture and the seams.

## License

Licensed under the [Apache License 2.0](LICENSE) — Copyright © 2026 Inteltree Ltd (United Kingdom).

Attribution travels with the code: under Apache-2.0 §4, anyone redistributing Open-leo (in source or binary form) must retain the copyright and license notices and reproduce the contents of the [`NOTICE`](NOTICE) file. The license also grants an explicit patent license and reserves trademarks.

---

<div align="center">
Built around one idea: <strong>an AI agent should be able to suggest anything and change nothing without a human saying yes.</strong>
</div>
</content>
