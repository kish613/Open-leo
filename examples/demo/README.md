# Humphrey demo — Notes app

A minimal end-to-end example of the Open-leo harness: an Express API exposing Humphrey over a toy **Notes** domain, plus a Vite + React UI. It exercises the full flow — read tools, a mutation preview, human approval, and post-approval resume — with an **in-memory store** (nothing persists between restarts).

## What it shows

- `@open-leo/server` (`createChatHandler` + `createExpressRoute`)
- `@open-leo/store-memory`, `@open-leo/transport-ai-sdk`
- `@open-leo/react` (`HumphreyPanel`, `useHumphreyChat`, `createHumphreyClient`)
- Tools: `list_notes`, `get_note` (read) and `create_note`, `update_note`, `delete_note` (mutate, gated by approval)

## Setup

From the repo root:

```bash
pnpm install
cp examples/demo/.env.example examples/demo/.env   # then add your key
```

`.env`:
```
OPENAI_API_KEY=sk-...
HUMPHREY_MODEL=gpt-4o-mini     # any AI SDK OpenAI chat model
```

## Run (two terminals)

```bash
# 1) API on http://localhost:3001
pnpm --filter @open-leo/demo run dev

# 2) UI (Vite dev server, proxies /api → :3001)
pnpm --filter @open-leo/demo run dev:ui
```

Open the Vite URL it prints.

## Smoke test

1. Type **"create a note called Groceries"** → Humphrey streams a reply and shows an **approval card** (kind: create).
2. Click **Approve** → the card flips to **Applied**.
3. Type **"list my notes"** → the new note comes back.
4. Type **"delete the Groceries note"** → another approval card; **Cancel** leaves it untouched.

## Auth note

`src/server.ts` uses a **dev-only stub**: it trusts `x-user-id` / `x-user-role` request headers (the UI sends `x-user-role: admin`). The `RolePolicy` gives `admin` read+mutate and `viewer` read-only — switch the header to `viewer` to see mutations correctly refused. **Replace this with real authentication before any production use.**

## Add your own tool

Edit `src/notesTools.ts` — add a `LeoToolDef` with `kind: "read"` (a `run`) or `kind: "mutate"` (a `preview` + `execute`). The confirmation card and approval flow come for free for any `mutate` tool. See the root [README](../../README.md#adding-a-tool).
</content>
