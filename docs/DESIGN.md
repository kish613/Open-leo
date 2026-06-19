# Open-leo — Design Spec

**Date:** 2026-06-19
**Status:** Approved (design); implementation plan to follow.

## 1. Purpose

Open-leo is a **provider-agnostic, framework-agnostic agent harness** extracted from
"Leo", the in-app AI assistant in the EnquiryKey CRM. It packages the genuinely
reusable parts of that agent — the **confirm-then-execute** flow, durable
cross-request approvals, role gating, audit trail, and the streaming agent loop —
as installable libraries, with every CRM/EnquiryKey-specific trace removed.

The default agent name is **Humphrey** (configurable via `assistantName`).

### Goals

- A backend core that runs a multi-step tool-calling loop where **mutating tools
  never execute without an explicit, durable human approval**.
- Pluggable seams for auth, persistence, model transport, tools, and the system
  prompt — so the harness drops into any TypeScript backend and any model provider.
- A genericized React chat UI (panel, composer, streaming hook, approval card)
  that renders the confirm-then-execute card out of the box.
- A runnable demo that exercises the whole flow with **no live model and no DB**
  required for tests.

### Non-goals

- Porting any EnquiryKey domain tools (SMS, leads, reports, team, viewings,
  automations). These are deleted and replaced by toy demo tools.
- Multi-tenant org modelling, billing, or auth provider integrations (the host app
  owns auth; Open-leo only consumes an authenticated identity).
- A hosted service. Open-leo is libraries + an example, not a SaaS.

## 2. Monorepo layout

pnpm workspaces. TypeScript ESM. `tsup` build per package with `exports` maps.

```
Open-leo/
├─ package.json                # root: workspaces, shared scripts
├─ pnpm-workspace.yaml
├─ tsconfig.base.json
├─ vitest.workspace.ts
├─ README.md
├─ docs/DESIGN.md              # this file
├─ packages/
│  ├─ core/                    # @open-leo/core   — harness, no I/O, no framework, no provider
│  │  └─ src/
│  │     ├─ agent.ts           #   runConversation loop + buildResumeMessages (transport-agnostic)
│  │     ├─ tools.ts           #   LeoToolDef contract + registry/dispatcher
│  │     ├─ roles.ts           #   RolePolicy: role gating + step budget
│  │     ├─ store.ts           #   LeoStore interface + row/preview types
│  │     ├─ prompt.ts          #   buildSystemPrompt() — generic backbone
│  │     ├─ ratelimit.ts       #   optional in-memory limiter (pluggable)
│  │     ├─ types.ts           #   HumphreyMessage, StreamEvent, ActionPreview, etc.
│  │     ├─ errors.ts          #   ToolError
│  │     └─ index.ts           #   public API
│  ├─ transport-ai-sdk/        # @open-leo/transport-ai-sdk — ModelTransport via Vercel AI SDK
│  ├─ store-postgres/          # @open-leo/store-postgres — LeoStore on `pg` + migration SQL
│  ├─ store-memory/            # @open-leo/store-memory   — in-memory LeoStore (demo + tests)
│  ├─ server/                  # @open-leo/server — createChatHandler() + Node/Express + Vercel adapters
│  └─ react/                   # @open-leo/react — useHumphreyChat hook, Panel/Composer/MessageList/ActionCard/Launcher, base CSS, SSE client
└─ examples/demo/              # runnable: Express API (toy Notes tools, memory store) + Vite React UI
```

## 3. The seams (genericization contracts)

These are the boundaries that decouple the harness from EnquiryKey. Concrete
signatures are illustrative; final names settled during implementation.

### 3.1 Auth

Core never imports Clerk or a fixed role union. The host authenticates and passes
an identity in.

```ts
export interface LeoAuth {
  userId: string;
  role: string;            // free-form; meaning defined by RolePolicy
  displayName?: string;
  [key: string]: unknown;  // host extras (email, orgId…) passed through to tools
}

// supplied to the server adapter by the host
export type Authenticate = (req: unknown) => Promise<LeoAuth | null>;
```

### 3.2 Role policy

Replaces the hardcoded `admin`/`staff` logic in `roles.ts` with declared policy.

```ts
export interface RolePolicy {
  /** roles allowed to call read tools by default */
  readRoles: string[];
  /** roles allowed to call mutating tools by default */
  mutateRoles: string[];
  /** per-role agent step budget for one turn */
  maxSteps(role: string): number;
}
```

A tool may still override with `allowedRoles`. Reads default to `readRoles`,
mutates to `mutateRoles`; a PII-exposing read is tagged explicitly.

### 3.3 Store

The `LeoStore` interface is the exact method set from the current `store.ts`,
minus the Neon binding. Two adapters implement it.

```ts
export interface LeoStore {
  createPendingAction(input: NewPendingAction): Promise<string>;
  getPendingAction(id: string): Promise<PendingActionRow | null>;
  claimPendingAction(id: string): Promise<boolean>;   // atomic pending→executed
  recordPendingResult(id: string, result: Json): Promise<void>;
  cancelPendingAction(id: string): Promise<void>;
  writeAudit(input: AuditInput): Promise<void>;
  ensureConversation(id: string, userId: string, contextScreen: string): Promise<void>;
  logMessage(id: string, role: MessageRole, content: string, toolName?: string): Promise<void>;
}
export function isPendingExpired(row: PendingActionRow, ttlMs?: number): boolean;
```

- `store-postgres`: `pg`-backed; ships migration SQL (the `leo_pending_actions`,
  `leo_audit`, `leo_conversations`, `leo_messages` tables — self-contained, with
  `gen_random_uuid()` and a local `updated_at` trigger; configurable table prefix).
- `store-memory`: Maps; the atomic claim is a guarded status flip. For demo/tests.

### 3.4 Model transport

One interface, one adapter. The raw-`fetch`/OpenAI-pinned path is dropped.

```ts
export interface ModelTransport {
  stream(opts: {
    messages: ModelMessage[];
    tools: ToolSchema[];
    role: string;
    emit: (e: StreamEvent) => void;
    signal: AbortSignal;
  }): Promise<{ content: string; toolCalls: ToolCall[] }>;
}
```

`@open-leo/transport-ai-sdk` implements it with `streamText` over any AI SDK
model the consumer passes (`createOpenAI(...).chat(model)`,
`createAnthropic(...)`, etc.). It preserves the existing invariant: **no
temperature / max-token params** in the outbound request.

### 3.5 Tools

The `LeoToolDef` contract is kept as-is (it's already generic): `name`,
`description`, `kind: "read" | "mutate"`, optional `allowedRoles`, `parameters`
(JSON Schema), and `run` / `preview` / `execute` / `clientEvent`. The consumer
passes an array of tool defs; core builds the registry/dispatcher
(`getTool`, `isMutation`, `runReadTool`, `buildToolPreview`, `executeMutation`,
`buildModelTools`, `isToolAllowedForRole`).

`clientEvent` stays as the generic "rich card" hook (the EnquiryKey report card
becomes a documented example of it, not core).

### 3.6 System prompt

`buildSystemPrompt` becomes a templated builder. The confirm-then-execute
contract, prompt-injection guardrails, and safety rules are the fixed backbone;
the product-specific copy is supplied by the caller.

```ts
buildSystemPrompt({
  assistantName,         // default "Humphrey"
  productDescription,    // e.g. "the built-in assistant for Acme"
  capabilities,          // string[] bullet lines
  screenHints,           // optional Record<string,string>
  contextScreen, contextRef, contextBlock,
  role, displayName, now,
})
```

## 4. Agent loop & confirm-then-execute (preserved behaviour)

Lifted from `agent.ts` / `chat.ts` verbatim in behaviour, rewired to the seams:

1. `runConversation` streams a completion via the `ModelTransport`. Role-filtered
   tools and the per-role step budget come from `RolePolicy`.
2. Read tools execute immediately; results feed back into the model.
3. The first **mutating** tool call builds a preview, persists a pending action via
   `LeoStore.createPendingAction`, emits an `action` event, and **halts**.
4. Approval re-enters through the chat handler with a `pendingActionId`:
   ownership check → expiry check → **atomic `claimPendingAction`** (double-approve
   safe) → `executeMutation` → `recordPendingResult` + `writeAudit` → emit success.
5. `buildResumeMessages` lets multi-step requests continue after approval, bounded
   by a tighter step override and another human approval for any further mutation.

### Event protocol (unchanged)

SSE events: `delta` | `action` | `tool_result` | `done` | `error`. The React
client and any custom client consume this contract.

## 5. Server adapter

`@open-leo/server` exposes:

```ts
createChatHandler({ store, transport, tools, rolePolicy, buildSystemPrompt,
                    authenticate, rateLimit?, historyLog? })
```

returning a runtime-neutral handler, plus thin adapters:
- **Node/Express** (used by the demo) — writes SSE, wires `req.on("close")` abort.
- **Vercel** — `VercelRequest/Response` + `config.maxDuration`.

This replaces `api/leo/chat.ts`; the approval branch, rate-limit gate, and
best-effort history logging move here behind the seams.

## 6. React package

`@open-leo/react` genericizes the existing components:
- `useHumphreyChat(client, { contextScreen, contextRef, contextData })` — the
  streaming state machine (`send`, `approve`, `cancel`, `reset`, `items`, `busy`).
- `HumphreyPanel`, `HumphreyComposer`, `HumphreyMessageList`, `HumphreyActionCard`,
  `HumphreyLauncher`.
- A small SSE client (`createHumphreyClient({ endpoint, fetch? })`) implementing
  the `streamChat(request, onEvent, signal)` contract the hook expects.
- Base CSS (un-prefixed, class-namespaced) the consumer can override; no EnquiryKey
  design tokens, no `lucide-react` hard dependency (icons passed as props or a
  minimal inline set).

The report card and any domain-specific rich cards are **not** included; the
`clientEvent` extension point is documented with the report card as an example.

## 7. Demo (`examples/demo`)

End-to-end, minimal, runnable:
- **Domain:** Notes. Tools: `list_notes`, `get_note` (read); `create_note`,
  `update_note`, `delete_note` (mutate). Enough to show read → mutation preview →
  approval → resume.
- **Server:** Express using `@open-leo/server` + `@open-leo/store-memory` +
  `@open-leo/transport-ai-sdk`. Provider/model chosen via env
  (`OPENAI_API_KEY` / `ANTHROPIC_API_KEY` + `HUMPHREY_MODEL`). Stub
  `authenticate` (header/dev identity) with a 2-role policy (`admin`/`viewer`).
- **UI:** Vite + React using `@open-leo/react`.
- **README:** how to run; how to add a tool; how to swap store/provider.

## 8. Testing

Vitest workspace. Port the existing harness tests to the generic core:
- `agent` loop: read dispatch, mutation halt, role filtering, step budget,
  resume-after-approval — driven by a **fake transport** + `store-memory`.
- `roles`: policy gating + step clamp.
- `store`: the memory adapter's atomic claim, TTL/expiry, status transitions.
- `transport-ai-sdk`: the "minimal params" invariant (no temperature/max-tokens),
  via an injected fake fetch.

No live model and no Postgres required for the suite. A Postgres adapter
integration test is optional/gated behind a `DATABASE_URL`.

## 9. Build & packaging

- TypeScript ESM; `tsup` per package; `exports` + `types` maps.
- `ai` and provider SDKs are **peer deps** of `transport-ai-sdk`; `pg` a peer/dep
  of `store-postgres`; `react` a peer dep of `@open-leo/react`.
- Root scripts: `build`, `typecheck`, `test`, `dev` (demo).

## 10. Removed (no traces of the source repo)

`@enquirykey/*` imports · EnquiryKey/lettings-agency copy · Neon
(`@neondatabase/serverless`) · Clerk · Vercel-only types in core · all domain
repositories, reporting, PDF, SMS gateway · `gpt-5.4-mini` default and OpenAI
raw-`fetch` transport · the report card in the UI (kept only as a documented
`clientEvent` example).

## 11. Open defaults (chosen; change on request)

- Package scope `@open-leo/*`; agent name default **Humphrey**.
- Postgres reference adapter on `pg` (not Neon).
- Demo domain = Notes; demo server = Express; demo UI = Vite + React.
- Vitest; tsup; pnpm workspaces.
</content>
</invoke>
