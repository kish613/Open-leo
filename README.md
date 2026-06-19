# Open-leo

A **provider- and framework-agnostic agent harness** with a built-in **confirm-then-execute** safety model. The agent is named **Humphrey**.

Humphrey runs a multi-step tool-calling loop where read tools execute immediately, but **any mutating tool never runs without an explicit, durable human approval**: the model proposes a change, the harness persists it server-side and streams a preview card, and the change is applied only after the user clicks Approve. Approvals are atomic (double-click safe), audited, and survive across requests.

This repo packages that harness as small, composable libraries plus a runnable demo.

## Packages

| Package | What it is |
|---|---|
| [`@open-leo/core`](packages/core) | The harness: the agent loop, tool registry/dispatcher, `RolePolicy`, the `LeoStore` interface, and the system-prompt builder. No I/O, no framework, no model provider. |
| [`@open-leo/transport-ai-sdk`](packages/transport-ai-sdk) | A `ModelTransport` over the [Vercel AI SDK](https://sdk.vercel.ai) — pass any model (OpenAI, Anthropic, …). |
| [`@open-leo/store-postgres`](packages/store-postgres) | A `LeoStore` backed by `pg`, with a bundled migration. |
| [`@open-leo/store-memory`](packages/store-memory) | An in-memory `LeoStore` for demos and tests. |
| [`@open-leo/server`](packages/server) | `createChatHandler` + ready-made Express and Vercel SSE adapters. |
| [`@open-leo/react`](packages/react) | The chat UI: `useHumphreyChat` hook, `HumphreyPanel`/`Composer`/`MessageList`/`ActionCard`/`Launcher`, an SSE client, and base CSS. |

## Quickstart (backend)

```ts
import { createToolRegistry, defaultRolePolicy, buildSystemPrompt, createInMemoryRateLimit } from "@open-leo/core";
import { createMemoryStore } from "@open-leo/store-memory";
import { createAiSdkTransport } from "@open-leo/transport-ai-sdk";
import { createChatHandler, createExpressRoute } from "@open-leo/server";
import { createOpenAI } from "@ai-sdk/openai";
import express from "express";

const policy = defaultRolePolicy({ readRoles: ["admin", "viewer"], mutateRoles: ["admin"] });
const registry = createToolRegistry(myTools /* LeoToolDef[] */, policy);
const provider = createOpenAI({ apiKey: process.env.OPENAI_API_KEY });
const transport = createAiSdkTransport({ model: provider.chat("gpt-4o-mini") });

const handler = createChatHandler({
  store: createMemoryStore(),       // or createPostgresStore(pool)
  registry, policy, transport,
  buildSystemPrompt: (_req, auth) => buildSystemPrompt({
    assistantName: "Humphrey",
    productDescription: "the built-in assistant for my app",
    capabilities: ["looking things up", "making changes (with your approval)"],
    role: auth.role, displayName: auth.displayName, now: new Date().toISOString(),
  }),
});

const app = express();
app.use(express.json());
app.post("/api/humphrey", createExpressRoute({
  handler,
  authenticate: async (req) => ({ userId: "u1", role: "admin", displayName: "Ada" }), // your auth here
  rateLimit: createInMemoryRateLimit({ perMinute: 30 }),
}));
app.listen(3001);
```

## Quickstart (frontend)

```tsx
import { createHumphreyClient, useHumphreyChat, HumphreyPanel } from "@open-leo/react";
import "@open-leo/react/styles.css";

const client = createHumphreyClient({ endpoint: "/api/humphrey" });

function Chat() {
  const chat = useHumphreyChat(client, { contextScreen: "Notes" });
  return <HumphreyPanel items={chat.items} busy={chat.busy}
    onSend={chat.send} onApprove={chat.approve} onCancel={chat.cancel} onReset={chat.reset} />;
}
```

## Adding a tool

A tool is a `LeoToolDef`. Read tools run immediately; mutating tools provide a `preview` (side-effect free) and an `execute` (runs only after approval).

```ts
import { ToolError, type LeoToolDef } from "@open-leo/core";

const tools: LeoToolDef[] = [
  { name: "list_notes", description: "List all notes.", kind: "read",
    parameters: { type: "object", properties: {} },
    run: async () => ({ notes: db.list() }) },

  { name: "create_note", description: "Create a note.", kind: "mutate",
    parameters: { type: "object", properties: { title: { type: "string" } }, required: ["title"] },
    preview: async (args) => ({ title: "Create note", preview: { kind: "create", summary: `Create "${args.title}"`, after: { title: args.title } } }),
    execute: async (args) => ({ note: db.create({ title: args.title as string }) }) },
];
```

- Throw `ToolError("…")` for a user-safe error message.
- Tag a PII-exposing read with `allowedRoles: ["admin"]` to override the `RolePolicy` default.
- A read tool may set `clientEvent(result)` to emit a `{ type: "client", name, payload }` event for a custom rich card in the UI (handle it via `useHumphreyChat`'s `onClientEvent`). *(This is the generic extension point the original EnquiryKey "report card" was an instance of.)*

## Swapping the store or provider

- **Store:** pass any object implementing the `LeoStore` interface. Use `createMemoryStore()`, `createPostgresStore(pool)`, or your own (Prisma, Drizzle, etc.).
- **Provider:** `createAiSdkTransport({ model })` accepts any Vercel AI SDK model. Swap `@ai-sdk/openai` for `@ai-sdk/anthropic` (etc.) without touching the harness. Or implement the `ModelTransport` interface directly.

## SSE event protocol

The chat endpoint streams Server-Sent Events. The client consumes:

| Event | Meaning |
|---|---|
| `{ type: "delta", text }` | A chunk of assistant text. |
| `{ type: "action", action }` | A staged mutation awaiting approval (renders the approval card). |
| `{ type: "tool_result", toolName, ok }` | A tool finished (read result, or an approved mutation applied). |
| `{ type: "client", name, payload }` | A custom rich-card payload (see `clientEvent`). |
| `{ type: "done" }` | The turn is complete. |
| `{ type: "error", message }` | A user-safe error. |

## Develop

```bash
pnpm install
pnpm run build      # build all packages
pnpm run typecheck  # typecheck all
pnpm run test       # run the full Vitest suite (no live model / DB needed)
pnpm run dev        # run the demo backend (see examples/demo)
```

See [`examples/demo`](examples/demo) for an end-to-end Notes app.
</content>
