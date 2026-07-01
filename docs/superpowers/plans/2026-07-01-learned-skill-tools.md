# Learned Skill-Tools (Adaptive Macros) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Auto-distill recurring user queries into callable, read-only "macro" tools so repeated questions cost far fewer tokens while still returning fresh data.

**Architecture:** A new opt-in `packages/skills` workspace folder holds a pluggable `QueryMatcher`, a `SkillStore` (+ memory impl), a deterministic `SkillExecutor`, a model-assisted `distillSkill`, and a `createSkillEngine` that implements a tiny `SkillEngine` interface defined in core. `runConversation` gains one optional `skillEngine` field: before the loop it exposes matching macros as read tools (via a pure `overlayRegistry` helper), and after the loop it records the turn so the library can learn. Mutations are never inside a macro; anything that mutates still flows through the unchanged approval gate.

**Tech Stack:** TypeScript (ESM, `verbatimModuleSyntax`, `noUncheckedIndexedAccess`, `strict`), pnpm workspaces, tsup, vitest. No new runtime dependencies.

---

## Decisions baked in (from the spec + proposed defaults)

- `learnThreshold` default **3**; `similarityThreshold` default **0.8**; `autoLearn` default **true**.
- Distillation runs **inline** in `record()` for the MVP (deferred/out-of-band is future work).
- Repeat **counting** clusters by exact normalized `signature`; **retrieval** matches by token-set `similarity`.
- `compose` result-shaping and `suggestedFollowUp` hints are **deferred** (not in this plan).
- A learned skill's `id` **equals** its `name` (`skill_<slug>`), so no id generator is needed.
- No npm publishing is involved; this is source in a workspace folder.

## File structure

**New package `packages/skills/`:**
- `package.json`, `tsconfig.json`, `tsup.config.ts` — package scaffold (mirror `packages/store-memory`).
- `src/index.ts` — public re-exports.
- `src/types.ts` — `SkillStep`, `LearnedSkill`, `SkillEpisode`, `SkillStore`, `SkillEvent`.
- `src/matcher.ts` (+ `src/matcher.test.ts`) — `QueryMatcher` interface + `createDefaultMatcher()`.
- `src/store-memory.ts` (+ `src/store-memory.test.ts`) — `createMemorySkillStore()`.
- `src/executor.ts` (+ `src/executor.test.ts`) — `runSkill()`, `buildSkillTools()`.
- `src/distill.ts` (+ `src/distill.test.ts`) — `validateSkillPlan()`, `distillSkill()`.
- `src/engine.ts` (+ `src/engine.test.ts`) — `createSkillEngine()`.
- `src/integration.test.ts` — end-to-end learn→use through `runConversation`.

**Modified `packages/core/`:**
- `src/skills.ts` (new) — `SkillTurn`, `SkillEngine` interfaces only.
- `src/overlay.ts` (new) + `src/overlay.test.ts` — `overlayRegistry()`.
- `src/agent.ts` — add optional `skillEngine` hook (pre-loop select+overlay, post-loop record).
- `src/agent.skills.test.ts` (new) — hook behavior + backwards-compat.
- `src/index.ts` — export `./skills.js` and `./overlay.js`.

`packages/*` is already globbed by `pnpm-workspace.yaml` and `vitest.workspace.ts`, so no workspace-config edits are needed.

---

## Task 1: Scaffold the `packages/skills` package

**Files:**
- Create: `packages/skills/package.json`
- Create: `packages/skills/tsconfig.json`
- Create: `packages/skills/tsup.config.ts`
- Create: `packages/skills/src/index.ts`

- [ ] **Step 1: Create `packages/skills/package.json`**

```json
{
  "name": "@open-leo/skills",
  "version": "0.1.0",
  "description": "Adaptive skill-tools: auto-distill recurring queries into callable read-only macros for Open-leo.",
  "keywords": ["ai", "agents", "llm", "human-in-the-loop", "approval", "open-leo", "skills"],
  "type": "module",
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "import": "./dist/index.js"
    }
  },
  "files": ["dist", "LICENSE", "NOTICE"],
  "scripts": {
    "build": "tsup src/index.ts --format esm --dts --clean",
    "typecheck": "tsc -p tsconfig.json --noEmit"
  },
  "dependencies": {
    "@open-leo/core": "workspace:*"
  },
  "repository": {
    "type": "git",
    "url": "git+https://github.com/kish613/Open-leo.git",
    "directory": "packages/skills"
  },
  "homepage": "https://github.com/kish613/Open-leo#readme",
  "bugs": "https://github.com/kish613/Open-leo/issues",
  "publishConfig": { "access": "public", "provenance": true },
  "author": "kiva",
  "license": "Apache-2.0"
}
```

- [ ] **Step 2: Create `packages/skills/tsconfig.json`**

```json
{ "extends": "../../tsconfig.base.json", "include": ["src"] }
```

- [ ] **Step 3: Create `packages/skills/tsup.config.ts`**

```ts
import { defineConfig } from "tsup";
export default defineConfig({ entry: ["src/index.ts"], format: ["esm"], dts: true, clean: true });
```

- [ ] **Step 4: Create a placeholder `packages/skills/src/index.ts`**

```ts
// Public surface is re-exported here as each unit lands (types, matcher, store, executor, distill, engine).
export {};
```

- [ ] **Step 5: Install so pnpm links the new workspace package**

Run: `pnpm install`
Expected: completes without error; `@open-leo/skills` is linked into the workspace.

- [ ] **Step 6: Commit**

```bash
git add packages/skills/package.json packages/skills/tsconfig.json packages/skills/tsup.config.ts packages/skills/src/index.ts pnpm-lock.yaml
git commit -m "chore(skills): scaffold @open-leo/skills workspace package"
```

---

## Task 2: Core `SkillEngine` / `SkillTurn` interfaces

**Files:**
- Create: `packages/core/src/skills.ts`
- Modify: `packages/core/src/index.ts`

- [ ] **Step 1: Create `packages/core/src/skills.ts` (interfaces only, no runtime)**

```ts
import type { Json, LeoAuth } from "./types.js";
import type { LeoToolDef } from "./tools.js";

/** One completed turn handed to the skill engine so it can learn. */
export interface SkillTurn {
  query: string;
  auth: LeoAuth;
  /** Read tool calls the model made this turn (name + parsed args). */
  toolCalls: { name: string; args: Json }[];
  ok: boolean;
}

/**
 * Optional learning layer for runConversation. Both hooks are best-effort:
 * the loop guards every call and ignores throws, so wiring an engine can
 * never break a conversation.
 */
export interface SkillEngine {
  /** Pre-loop: extra read-macro tool defs to expose this turn (already role-filtered for auth). */
  select(query: string, auth: LeoAuth): Promise<LeoToolDef[]>;
  /** Post-loop: record what happened so the library can learn. */
  record(turn: SkillTurn): Promise<void>;
}
```

- [ ] **Step 2: Export it from `packages/core/src/index.ts`**

Add these two lines after the existing `export * from "./agent.js";` line:

```ts
export * from "./skills.js";
export * from "./overlay.js";
```

(`./overlay.js` is created in Task 3; adding the export now keeps the two edits together — the file lands before any test runs against core.)

- [ ] **Step 3: Verify core still typechecks after Task 3 creates overlay.ts**

This step is completed at the end of Task 3 (core won't compile until `overlay.ts` exists). Proceed to Task 3.

- [ ] **Step 4: Commit (after Task 3 compiles)** — folded into Task 3's commit.

---

## Task 3: Core `overlayRegistry` helper

**Files:**
- Create: `packages/core/src/overlay.ts`
- Test: `packages/core/src/overlay.test.ts`

- [ ] **Step 1: Write the failing test `packages/core/src/overlay.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { createToolRegistry, type LeoToolDef } from "./tools.js";
import { defaultRolePolicy } from "./roles.js";
import { overlayRegistry } from "./overlay.js";

const policy = defaultRolePolicy({ readRoles: ["admin", "viewer"], mutateRoles: ["admin"] });
const base: LeoToolDef[] = [
  { name: "get_x", description: "", kind: "read", parameters: {}, run: async () => ({ value: 1 }) },
];
const macro: LeoToolDef = {
  name: "skill_x", description: "macro", kind: "read", allowedRoles: ["admin"], parameters: {},
  run: async () => ({ macro: true }),
};

describe("overlayRegistry", () => {
  it("returns the base registry unchanged when there are no extra defs", () => {
    const b = createToolRegistry(base, policy);
    expect(overlayRegistry(b, [], policy)).toBe(b);
  });

  it("exposes overlaid read macros in buildModelTools for an allowed role", () => {
    const reg = overlayRegistry(createToolRegistry(base, policy), [macro], policy);
    const names = reg.buildModelTools("admin").map((t) => t.function.name);
    expect(names).toContain("get_x");
    expect(names).toContain("skill_x");
  });

  it("hides overlaid macros from a role that is not allowed", () => {
    const reg = overlayRegistry(createToolRegistry(base, policy), [macro], policy);
    expect(reg.buildModelTools("viewer").map((t) => t.function.name)).toEqual(["get_x"]);
  });

  it("dispatches a macro through runReadTool while base tools still resolve", async () => {
    const reg = overlayRegistry(createToolRegistry(base, policy), [macro], policy);
    expect(await reg.runReadTool("skill_x", {}, { userId: "u", role: "admin" })).toEqual({ macro: true });
    expect(await reg.runReadTool("get_x", {}, { userId: "u", role: "admin" })).toEqual({ value: 1 });
    expect(reg.isMutation("skill_x")).toBe(false);
    expect(reg.getTool("skill_x")?.name).toBe("skill_x");
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm exec vitest run packages/core/src/overlay.test.ts`
Expected: FAIL — cannot find module `./overlay.js` / `overlayRegistry` is not defined.

- [ ] **Step 3: Implement `packages/core/src/overlay.ts`**

```ts
import { ToolError } from "./errors.js";
import { filterToolDefsForRole, isRoleAllowed, type RolePolicy } from "./roles.js";
import type { LeoToolDef, ToolRegistry } from "./tools.js";

/**
 * Wrap a base ToolRegistry so that a set of extra (read-only) tool defs is
 * visible for a single request, without mutating the shared registry.
 * Extra defs shadow base tools of the same name. Returns the base registry
 * untouched when there are no extras.
 */
export function overlayRegistry(base: ToolRegistry, defs: LeoToolDef[], policy: RolePolicy): ToolRegistry {
  if (defs.length === 0) return base;
  const extra = new Map(defs.map((d) => [d.name, d]));
  return {
    getTool: (name) => extra.get(name) ?? base.getTool(name),
    isMutation: (name) => (extra.has(name) ? extra.get(name)!.kind === "mutate" : base.isMutation(name)),
    isToolAllowedForRole: (name, role) =>
      extra.has(name) ? isRoleAllowed(extra.get(name)!, role, policy) : base.isToolAllowedForRole(name, role),
    buildModelTools: (role) => [
      ...base.buildModelTools(role),
      ...filterToolDefsForRole(defs, role, policy).map((t) => ({
        type: "function" as const,
        function: { name: t.name, description: t.description, parameters: t.parameters },
      })),
    ],
    runReadTool: (name, args, auth) => {
      const t = extra.get(name);
      if (t) {
        if (t.kind !== "read" || !t.run) throw new ToolError(`Unknown read tool "${name}".`);
        return t.run(args, auth);
      }
      return base.runReadTool(name, args, auth);
    },
    // Skill macros are read-only, so previews/mutations always belong to the base registry.
    buildToolPreview: (name, args, auth) => base.buildToolPreview(name, args, auth),
    executeMutation: (name, args, auth) => base.executeMutation(name, args, auth),
  };
}
```

- [ ] **Step 4: Run the overlay test to verify it passes**

Run: `pnpm exec vitest run packages/core/src/overlay.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Typecheck core (validates Task 2 + Task 3 together)**

Run: `pnpm --filter @open-leo/core run typecheck`
Expected: no errors.

- [ ] **Step 6: Commit (covers Tasks 2 and 3)**

```bash
git add packages/core/src/skills.ts packages/core/src/overlay.ts packages/core/src/overlay.test.ts packages/core/src/index.ts
git commit -m "feat(core): SkillEngine interface + overlayRegistry helper"
```

---

## Task 4: Wire the optional `skillEngine` hook into `runConversation`

**Files:**
- Modify: `packages/core/src/agent.ts`
- Test: `packages/core/src/agent.skills.test.ts`

- [ ] **Step 1: Write the failing test `packages/core/src/agent.skills.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { runConversation, type ModelTransport } from "./agent.js";
import { createToolRegistry, type LeoToolDef } from "./tools.js";
import { defaultRolePolicy } from "./roles.js";
import type { SkillEngine, SkillTurn } from "./skills.js";
import type { StreamEvent } from "./types.js";

const policy = defaultRolePolicy({ readRoles: ["admin"], mutateRoles: ["admin"] });
const tools: LeoToolDef[] = [
  { name: "get_x", description: "", kind: "read", parameters: {}, run: async () => ({ value: 7 }) },
];
const auth = { userId: "u", role: "admin" };
const ac = new AbortController();

function scripted(script: Array<{ content: string; toolCalls?: any[] }>): ModelTransport {
  let i = 0;
  return { async stream({ emit }) { const t = script[i++] ?? { content: "", toolCalls: [] }; if (t.content) emit({ type: "delta", text: t.content }); return { content: t.content, toolCalls: t.toolCalls ?? [] }; } };
}
function collect() { const events: StreamEvent[] = []; return { emit: (e: StreamEvent) => events.push(e), events }; }

describe("runConversation + skillEngine", () => {
  it("exposes selected macro tools to the model", async () => {
    const macro: LeoToolDef = { name: "skill_x", description: "", kind: "read", allowedRoles: ["admin"], parameters: {}, run: async () => ({ ok: true }) };
    let offered: string[] = [];
    const engine: SkillEngine = { async select() { return [macro]; }, async record() {} };
    const transport: ModelTransport = { async stream({ tools, emit }) { offered = tools.map((t) => t.function.name); emit({ type: "delta", text: "" }); return { content: "", toolCalls: [] }; } };
    await runConversation({ systemPrompt: "sys", messages: [{ role: "user", content: "hi" }], auth, registry: createToolRegistry(tools, policy), policy, transport, store: {} as any, emit: () => {}, signal: ac.signal, skillEngine: engine });
    expect(offered).toContain("skill_x");
  });

  it("records the completed turn with the read calls that ran", async () => {
    const recorded: SkillTurn[] = [];
    const engine: SkillEngine = { async select() { return []; }, async record(t) { recorded.push(t); } };
    const transport = scripted([
      { content: "", toolCalls: [{ id: "1", type: "function", function: { name: "get_x", arguments: "{}" } }] },
      { content: "x is 7", toolCalls: [] },
    ]);
    await runConversation({ systemPrompt: "sys", messages: [{ role: "user", content: "what is x" }], auth, registry: createToolRegistry(tools, policy), policy, transport, store: {} as any, emit: () => {}, signal: ac.signal, skillEngine: engine });
    expect(recorded).toHaveLength(1);
    expect(recorded[0]!.query).toBe("what is x");
    expect(recorded[0]!.toolCalls).toEqual([{ name: "get_x", args: {} }]);
    expect(recorded[0]!.ok).toBe(true);
  });

  it("never lets a select/record throw break the conversation", async () => {
    const engine: SkillEngine = { async select() { throw new Error("boom"); }, async record() { throw new Error("boom"); } };
    const sink = collect();
    const transport = scripted([{ content: "hello", toolCalls: [] }]);
    await runConversation({ systemPrompt: "sys", messages: [{ role: "user", content: "hi" }], auth, registry: createToolRegistry(tools, policy), policy, transport, store: {} as any, emit: sink.emit, signal: ac.signal, skillEngine: engine });
    expect(sink.events.at(-1)).toEqual({ type: "done" });
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm exec vitest run packages/core/src/agent.skills.test.ts`
Expected: FAIL — `skillEngine` is not an accepted option / macro not offered / record never called.

- [ ] **Step 3: Update the imports at the top of `packages/core/src/agent.ts`**

Replace the existing import block (lines 1–5) with:

```ts
import { ToolError } from "./errors.js";
import { overlayRegistry } from "./overlay.js";
import type { RolePolicy } from "./roles.js";
import type { SkillEngine } from "./skills.js";
import type { LeoStore } from "./store.js";
import type { ToolRegistry } from "./tools.js";
import type { HumphreyMessage, Json, LeoAuth, ModelMessage, StreamEvent, ToolCall, ToolSchema } from "./types.js";
```

- [ ] **Step 4: Add a `latestUserText` helper near the top of `agent.ts`**

Add just below the `type Emit = ...` line:

```ts
function latestUserText(messages: HumphreyMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]!.role === "user") return messages[i]!.content;
  }
  return "";
}
```

- [ ] **Step 5: Add the `skillEngine` option to the `runConversation` signature**

In the `opts` object type, add this line after `maxStepsOverride?: number;`:

```ts
  skillEngine?: SkillEngine;
```

- [ ] **Step 6: Do the pre-loop select + overlay**

Replace the current line `const tools = opts.registry.buildModelTools(opts.auth.role);` with:

```ts
  const query = latestUserText(opts.messages);
  let registry = opts.registry;
  if (opts.skillEngine) {
    try {
      const skillDefs = await opts.skillEngine.select(query, opts.auth);
      registry = overlayRegistry(opts.registry, skillDefs, opts.policy);
    } catch {
      /* skills are best-effort; fall back to the base registry */
    }
  }
  const allCalls: { name: string; args: Json }[] = [];
  const tools = registry.buildModelTools(opts.auth.role);
```

- [ ] **Step 7: Point the loop body at the overlaid `registry` and capture successful reads**

Inside the `for (let step ...)` loop, replace every `opts.registry.` with `registry.` (there are six references: `getTool`, `isToolAllowedForRole`, `isMutation`, `buildToolPreview`, `runReadTool`, and `getTool(name)?.clientEvent`). Then, in the read-tool success branch, after `opts.emit({ type: "tool_result", toolName: name, ok: true });`, add:

```ts
        allCalls.push({ name, args });
```

The read success branch should now read:

```ts
      try {
        const result = await registry.runReadTool(name, args, opts.auth);
        modelMessages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result ?? null) });
        opts.emit({ type: "tool_result", toolName: name, ok: true });
        allCalls.push({ name, args });
        const clientEvent = registry.getTool(name)?.clientEvent?.(result);
        if (clientEvent) opts.emit(clientEvent);
      } catch (err) {
        const message = err instanceof ToolError ? err.message : "That lookup failed.";
        modelMessages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify({ error: message }) });
        opts.emit({ type: "tool_result", toolName: name, ok: false });
      }
```

- [ ] **Step 8: Record on the natural-completion path**

Replace the completion branch `if (toolCalls.length === 0) { opts.emit({ type: "done" }); return; }` with:

```ts
    if (toolCalls.length === 0) {
      opts.emit({ type: "done" });
      if (opts.skillEngine) {
        try { await opts.skillEngine.record({ query, auth: opts.auth, toolCalls: allCalls, ok: true }); }
        catch { /* learning is best-effort */ }
      }
      return;
    }
```

- [ ] **Step 9: Run the skills-hook test to verify it passes**

Run: `pnpm exec vitest run packages/core/src/agent.skills.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 10: Run the full core suite to confirm backwards-compat (I2)**

Run: `pnpm exec vitest run packages/core`
Expected: PASS — all existing agent/tool/store/prompt tests still green, plus the new ones.

- [ ] **Step 11: Commit**

```bash
git add packages/core/src/agent.ts packages/core/src/agent.skills.test.ts
git commit -m "feat(core): optional skillEngine hook in runConversation (select + record)"
```

---

## Task 5: Skills data model (`types.ts`)

**Files:**
- Create: `packages/skills/src/types.ts`
- Modify: `packages/skills/src/index.ts`

- [ ] **Step 1: Create `packages/skills/src/types.ts`**

```ts
import type { Json } from "@open-leo/core";

/** One read-tool call in a macro plan. `args` values may hold "{{param.x}}" / "{{steps.y.z}}" refs. */
export interface SkillStep {
  tool: string;
  args: Record<string, unknown>;
  as?: string;
}

export interface LearnedSkill {
  id: string;              // equals `name`
  name: string;            // model-facing tool name, e.g. "skill_open_deal_count"
  description: string;
  signature: string;       // matcher cluster key it was learned from
  triggerExamples: string[];
  parameters: Json;        // JSON schema for the macro's inputs
  steps: SkillStep[];      // declarative, model-free, read-only plan
  toolsUsed: string[];     // distinct steps[].tool
  status: "active" | "disabled";
  uses: number;
  createdAt: string;
}

export interface SkillEpisode {
  signature: string;
  query: string;
  toolCalls: { name: string; args: Json }[];
  ok: boolean;
  createdAt: string;
}

export interface SkillStore {
  /** Append an episode; returns the running count for its signature and whether an active skill already exists for it. */
  recordEpisode(ep: SkillEpisode): Promise<{ count: number; hasActiveSkill: boolean }>;
  listEpisodes(signature: string): Promise<SkillEpisode[]>;
  listActiveSkills(): Promise<LearnedSkill[]>;
  saveSkill(skill: LearnedSkill): Promise<string>;
  bumpUse(id: string): Promise<void>;
  setStatus(id: string, status: "active" | "disabled"): Promise<void>;
}

export type SkillEvent =
  | { type: "learned"; skill: LearnedSkill }
  | { type: "used"; name: string }
  | { type: "rejected"; signature: string };
```

- [ ] **Step 2: Re-export from `packages/skills/src/index.ts`**

Replace the placeholder contents with:

```ts
export * from "./types.js";
```

- [ ] **Step 3: Typecheck the package**

Run: `pnpm --filter @open-leo/skills run typecheck`
Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add packages/skills/src/types.ts packages/skills/src/index.ts
git commit -m "feat(skills): core data model (SkillStep, LearnedSkill, SkillEpisode, SkillStore)"
```

---

## Task 6: Default `QueryMatcher`

**Files:**
- Create: `packages/skills/src/matcher.ts`
- Test: `packages/skills/src/matcher.test.ts`
- Modify: `packages/skills/src/index.ts`

- [ ] **Step 1: Write the failing test `packages/skills/src/matcher.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { createDefaultMatcher } from "./matcher.js";

const m = createDefaultMatcher();

describe("createDefaultMatcher", () => {
  it("produces an order-independent, stopword-free signature", () => {
    expect(m.signature("How many open deals?")).toBe(m.signature("open deals — how many"));
    expect(m.signature("How many open deals?")).toBe("deals open");
  });

  it("scores paraphrases high and unrelated queries low", () => {
    expect(m.similarity("list open deals", "open deals list")).toBe(1);
    expect(m.similarity("how many open deals", "count of open deals")).toBeGreaterThanOrEqual(0.5);
    expect(m.similarity("open deals", "weather today")).toBe(0);
  });

  it("treats two empty queries as identical and returns 1", () => {
    expect(m.similarity("the a of", "to is are")).toBe(1);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm exec vitest run packages/skills/src/matcher.test.ts`
Expected: FAIL — cannot find module `./matcher.js`.

- [ ] **Step 3: Implement `packages/skills/src/matcher.ts`**

```ts
export interface QueryMatcher {
  /** Stable cluster key for counting repeats (order- and duplicate-independent). */
  signature(query: string): string;
  /** Token-set similarity in [0,1] for retrieval matching. */
  similarity(a: string, b: string): number;
}

const STOPWORDS = new Set([
  "the", "a", "an", "of", "to", "is", "are", "how", "what", "many", "much", "do", "does",
  "i", "you", "please", "can", "could", "would", "in", "on", "for", "and", "or", "my", "me",
]);

function tokenize(query: string): string[] {
  return query
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 0 && !STOPWORDS.has(t));
}

export function createDefaultMatcher(): QueryMatcher {
  return {
    signature(query) {
      return Array.from(new Set(tokenize(query))).sort().join(" ");
    },
    similarity(a, b) {
      const A = new Set(tokenize(a));
      const B = new Set(tokenize(b));
      if (A.size === 0 && B.size === 0) return 1;
      let inter = 0;
      for (const t of A) if (B.has(t)) inter += 1;
      const union = A.size + B.size - inter;
      return union === 0 ? 0 : inter / union;
    },
  };
}
```

- [ ] **Step 4: Run the matcher test to verify it passes**

Run: `pnpm exec vitest run packages/skills/src/matcher.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Add the export to `packages/skills/src/index.ts`**

```ts
export * from "./types.js";
export * from "./matcher.js";
```

- [ ] **Step 6: Commit**

```bash
git add packages/skills/src/matcher.ts packages/skills/src/matcher.test.ts packages/skills/src/index.ts
git commit -m "feat(skills): zero-dependency default QueryMatcher"
```

---

## Task 7: In-memory `SkillStore`

**Files:**
- Create: `packages/skills/src/store-memory.ts`
- Test: `packages/skills/src/store-memory.test.ts`
- Modify: `packages/skills/src/index.ts`

- [ ] **Step 1: Write the failing test `packages/skills/src/store-memory.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { createMemorySkillStore } from "./store-memory.js";
import type { LearnedSkill, SkillEpisode } from "./types.js";

function ep(signature: string): SkillEpisode {
  return { signature, query: "q", toolCalls: [], ok: true, createdAt: "2026-07-01T00:00:00.000Z" };
}
function skill(name: string, signature: string): LearnedSkill {
  return { id: name, name, description: "", signature, triggerExamples: [], parameters: {}, steps: [], toolsUsed: [], status: "active", uses: 0, createdAt: "2026-07-01T00:00:00.000Z" };
}

describe("createMemorySkillStore", () => {
  it("counts episodes per signature and reports no active skill initially", async () => {
    const s = createMemorySkillStore();
    expect(await s.recordEpisode(ep("deals open"))).toEqual({ count: 1, hasActiveSkill: false });
    expect(await s.recordEpisode(ep("deals open"))).toEqual({ count: 2, hasActiveSkill: false });
    expect((await s.listEpisodes("deals open")).length).toBe(2);
  });

  it("reports hasActiveSkill once a matching active skill is saved", async () => {
    const s = createMemorySkillStore();
    await s.saveSkill(skill("skill_deals", "deals open"));
    expect(await s.recordEpisode(ep("deals open"))).toEqual({ count: 1, hasActiveSkill: true });
    expect((await s.listActiveSkills()).map((x) => x.name)).toEqual(["skill_deals"]);
  });

  it("disabling a skill removes it from listActiveSkills and clears hasActiveSkill", async () => {
    const s = createMemorySkillStore();
    await s.saveSkill(skill("skill_deals", "deals open"));
    await s.setStatus("skill_deals", "disabled");
    expect(await s.listActiveSkills()).toEqual([]);
    expect(await s.recordEpisode(ep("deals open"))).toEqual({ count: 1, hasActiveSkill: false });
  });

  it("bumpUse increments the counter", async () => {
    const s = createMemorySkillStore();
    await s.saveSkill(skill("skill_deals", "deals open"));
    await s.bumpUse("skill_deals");
    await s.bumpUse("skill_deals");
    expect((await s.listActiveSkills())[0]!.uses).toBe(2);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm exec vitest run packages/skills/src/store-memory.test.ts`
Expected: FAIL — cannot find module `./store-memory.js`.

- [ ] **Step 3: Implement `packages/skills/src/store-memory.ts`**

```ts
import type { LearnedSkill, SkillEpisode, SkillStore } from "./types.js";

export function createMemorySkillStore(): SkillStore {
  const episodes = new Map<string, SkillEpisode[]>();
  const skills = new Map<string, LearnedSkill>();
  const hasActive = (signature: string) =>
    Array.from(skills.values()).some((s) => s.signature === signature && s.status === "active");
  return {
    async recordEpisode(ep) {
      const list = episodes.get(ep.signature) ?? [];
      list.push(ep);
      episodes.set(ep.signature, list);
      return { count: list.length, hasActiveSkill: hasActive(ep.signature) };
    },
    async listEpisodes(signature) {
      return episodes.get(signature) ?? [];
    },
    async listActiveSkills() {
      return Array.from(skills.values()).filter((s) => s.status === "active");
    },
    async saveSkill(skill) {
      skills.set(skill.id, skill);
      return skill.id;
    },
    async bumpUse(id) {
      const s = skills.get(id);
      if (s) s.uses += 1;
    },
    async setStatus(id, status) {
      const s = skills.get(id);
      if (s) s.status = status;
    },
  };
}
```

- [ ] **Step 4: Run the store test to verify it passes**

Run: `pnpm exec vitest run packages/skills/src/store-memory.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Add the export to `packages/skills/src/index.ts`**

```ts
export * from "./types.js";
export * from "./matcher.js";
export * from "./store-memory.js";
```

- [ ] **Step 6: Commit**

```bash
git add packages/skills/src/store-memory.ts packages/skills/src/store-memory.test.ts packages/skills/src/index.ts
git commit -m "feat(skills): in-memory SkillStore"
```

---

## Task 8: `SkillExecutor` — run a macro plan, build macro tool defs

**Files:**
- Create: `packages/skills/src/executor.ts`
- Test: `packages/skills/src/executor.test.ts`
- Modify: `packages/skills/src/index.ts`

- [ ] **Step 1: Write the failing test `packages/skills/src/executor.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { createToolRegistry, type LeoToolDef } from "@open-leo/core";
import { defaultRolePolicy } from "@open-leo/core";
import { runSkill, buildSkillTools } from "./executor.js";
import type { LearnedSkill } from "./types.js";

const policy = defaultRolePolicy({ readRoles: ["admin"], mutateRoles: ["admin"] });
const tools: LeoToolDef[] = [
  { name: "list_deals", description: "", kind: "read", parameters: {}, run: async (args) => ({ deals: [{ status: args.status }, { status: args.status }] }) },
  { name: "count", description: "", kind: "read", parameters: {}, run: async (args) => ({ n: (args.items as unknown[]).length }) },
  { name: "delete_deal", description: "", kind: "mutate", parameters: {}, preview: async () => ({ title: "", preview: { kind: "delete", summary: "" } }), execute: async () => ({ done: true }) },
];
const registry = createToolRegistry(tools, policy);
const auth = { userId: "u", role: "admin" };

const skill: LearnedSkill = {
  id: "skill_open_deals", name: "skill_open_deals", description: "count open deals", signature: "deals open",
  triggerExamples: [], parameters: { type: "object", properties: { status: { type: "string" } } },
  steps: [
    { tool: "list_deals", args: { status: "{{param.status}}" }, as: "found" },
    { tool: "count", args: { items: "{{steps.found.deals}}" }, as: "total" },
  ],
  toolsUsed: ["list_deals", "count"], status: "active", uses: 0, createdAt: "2026-07-01T00:00:00.000Z",
};

describe("runSkill", () => {
  it("threads params and prior-step outputs through read tools", async () => {
    const out = await runSkill(skill, { status: "open" }, auth, registry);
    expect(out).toEqual({ found: { deals: [{ status: "open" }, { status: "open" }] }, total: { n: 2 } });
  });

  it("aborts if a step references a mutating tool (G1)", async () => {
    const bad: LearnedSkill = { ...skill, steps: [{ tool: "delete_deal", args: {} }] };
    await expect(runSkill(bad, {}, auth, registry)).rejects.toThrow(/not an allowed read tool/);
  });

  it("aborts if a step tool is not allowed for the role", async () => {
    const viewer = { userId: "v", role: "viewer" };
    await expect(runSkill(skill, { status: "open" }, viewer, registry)).rejects.toThrow(/not an allowed read tool/);
  });
});

describe("buildSkillTools", () => {
  it("makes a read tool def whose run executes the plan", async () => {
    const [def] = buildSkillTools([skill], auth, registry);
    expect(def!.name).toBe("skill_open_deals");
    expect(def!.kind).toBe("read");
    expect(def!.allowedRoles).toEqual(["admin"]);
    expect(await def!.run!({ status: "open" }, auth)).toEqual({ found: { deals: [{ status: "open" }, { status: "open" }] }, total: { n: 2 } });
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm exec vitest run packages/skills/src/executor.test.ts`
Expected: FAIL — cannot find module `./executor.js`.

- [ ] **Step 3: Implement `packages/skills/src/executor.ts`**

```ts
import { ToolError, type LeoAuth, type LeoToolDef, type ToolRegistry } from "@open-leo/core";
import type { LearnedSkill } from "./types.js";

function getPath(obj: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>(
    (acc, key) => (acc && typeof acc === "object" ? (acc as Record<string, unknown>)[key] : undefined),
    obj,
  );
}

function resolve(value: unknown, ctx: { param: Record<string, unknown>; steps: Record<string, unknown> }): unknown {
  if (typeof value === "string") {
    const full = value.match(/^\{\{\s*([\w.]+)\s*\}\}$/);
    if (full) return getPath(ctx, full[1]!);
    return value.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, p: string) => {
      const r = getPath(ctx, p);
      return r === undefined || r === null ? "" : String(r);
    });
  }
  if (Array.isArray(value)) return value.map((v) => resolve(v, ctx));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = resolve(v, ctx);
    return out;
  }
  return value;
}

/** Execute a macro plan over registered read tools. Pure — no model involved. */
export async function runSkill(
  skill: LearnedSkill,
  args: Record<string, unknown>,
  auth: LeoAuth,
  registry: ToolRegistry,
): Promise<Record<string, unknown>> {
  const steps: Record<string, unknown> = {};
  for (let i = 0; i < skill.steps.length; i += 1) {
    const step = skill.steps[i]!;
    // G1 defense-in-depth: only allowed, non-mutating reads may run inside a macro.
    if (registry.isMutation(step.tool) || !registry.isToolAllowedForRole(step.tool, auth.role)) {
      throw new ToolError(`Skill step "${step.tool}" is not an allowed read tool.`);
    }
    const resolvedArgs = resolve(step.args, { param: args, steps }) as Record<string, unknown>;
    const out = await registry.runReadTool(step.tool, resolvedArgs, auth);
    steps[step.as ?? `step_${i}`] = out;
  }
  return steps;
}

/** Turn learned skills into ephemeral read-tool defs for a single request. */
export function buildSkillTools(skills: LearnedSkill[], auth: LeoAuth, registry: ToolRegistry): LeoToolDef[] {
  return skills.map((skill) => ({
    name: skill.name,
    description: skill.description,
    kind: "read" as const,
    allowedRoles: [auth.role],
    parameters: skill.parameters,
    run: (a: Record<string, unknown>, au: LeoAuth) => runSkill(skill, a, au, registry),
  }));
}
```

- [ ] **Step 4: Run the executor test to verify it passes**

Run: `pnpm exec vitest run packages/skills/src/executor.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Add the export to `packages/skills/src/index.ts`**

```ts
export * from "./types.js";
export * from "./matcher.js";
export * from "./store-memory.js";
export * from "./executor.js";
```

- [ ] **Step 6: Commit**

```bash
git add packages/skills/src/executor.ts packages/skills/src/executor.test.ts packages/skills/src/index.ts
git commit -m "feat(skills): deterministic macro executor + buildSkillTools"
```

---

## Task 9: Distillation — `validateSkillPlan` + `distillSkill`

**Files:**
- Create: `packages/skills/src/distill.ts`
- Test: `packages/skills/src/distill.test.ts`
- Modify: `packages/skills/src/index.ts`

- [ ] **Step 1: Write the failing test `packages/skills/src/distill.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { createToolRegistry, defaultRolePolicy, type LeoToolDef, type ModelTransport } from "@open-leo/core";
import { validateSkillPlan, distillSkill } from "./distill.js";
import type { SkillEpisode } from "./types.js";

const policy = defaultRolePolicy({ readRoles: ["admin"], mutateRoles: ["admin"] });
const tools: LeoToolDef[] = [
  { name: "list_deals", description: "list deals", kind: "read", parameters: {}, run: async () => ({}) },
  { name: "delete_deal", description: "", kind: "mutate", parameters: {}, preview: async () => ({ title: "", preview: { kind: "delete", summary: "" } }), execute: async () => ({}) },
];
const registry = createToolRegistry(tools, policy);
const CREATED = "2026-07-01T00:00:00.000Z";

const goodPlan = {
  name: "skill_open_deals",
  description: "count open deals",
  parameters: { type: "object", properties: { status: { type: "string" } } },
  steps: [{ tool: "list_deals", args: { status: "{{param.status}}" }, as: "found" }],
  triggerExamples: ["how many open deals"],
};

describe("validateSkillPlan", () => {
  it("accepts a well-formed read-only plan", () => {
    const skill = validateSkillPlan(goodPlan, "deals open", registry, CREATED);
    expect(skill).not.toBeNull();
    expect(skill!.id).toBe("skill_open_deals");
    expect(skill!.toolsUsed).toEqual(["list_deals"]);
    expect(skill!.status).toBe("active");
  });

  it("rejects a plan that references a mutating tool (G1)", () => {
    const plan = { ...goodPlan, steps: [{ tool: "delete_deal", args: {} }] };
    expect(validateSkillPlan(plan, "deals open", registry, CREATED)).toBeNull();
  });

  it("rejects an unknown tool, a bad name, or an unresolved ref", () => {
    expect(validateSkillPlan({ ...goodPlan, steps: [{ tool: "nope", args: {} }] }, "s", registry, CREATED)).toBeNull();
    expect(validateSkillPlan({ ...goodPlan, name: "BadName" }, "s", registry, CREATED)).toBeNull();
    expect(validateSkillPlan({ ...goodPlan, steps: [{ tool: "list_deals", args: { x: "{{param.missing}}" } }] }, "s", registry, CREATED)).toBeNull();
    expect(validateSkillPlan({ ...goodPlan, steps: [{ tool: "list_deals", args: { x: "{{steps.ghost.y}}" } }] }, "s", registry, CREATED)).toBeNull();
  });
});

function fakeTransport(content: string): ModelTransport {
  return { async stream() { return { content, toolCalls: [] }; } };
}
const episodes: SkillEpisode[] = [
  { signature: "deals open", query: "how many open deals", toolCalls: [{ name: "list_deals", args: {} }], ok: true, createdAt: CREATED },
];

describe("distillSkill", () => {
  it("returns a validated skill when the model emits a good plan (even fenced)", async () => {
    const transport = fakeTransport("```json\n" + JSON.stringify(goodPlan) + "\n```");
    const skill = await distillSkill({ episodes, availableTools: registry.buildModelTools("admin"), registry, transport });
    expect(skill!.name).toBe("skill_open_deals");
  });

  it("returns null on unparseable model output", async () => {
    const skill = await distillSkill({ episodes, availableTools: registry.buildModelTools("admin"), registry, transport: fakeTransport("sorry, no idea") });
    expect(skill).toBeNull();
  });

  it("returns null for an empty episode list", async () => {
    expect(await distillSkill({ episodes: [], availableTools: [], registry, transport: fakeTransport("{}") })).toBeNull();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm exec vitest run packages/skills/src/distill.test.ts`
Expected: FAIL — cannot find module `./distill.js`.

- [ ] **Step 3: Implement `packages/skills/src/distill.ts`**

```ts
import type { Json, ModelMessage, ModelTransport, ToolRegistry, ToolSchema } from "@open-leo/core";
import type { LearnedSkill, SkillEpisode, SkillStep } from "./types.js";

interface RawPlan {
  name?: unknown;
  description?: unknown;
  parameters?: unknown;
  steps?: unknown;
  triggerExamples?: unknown;
}

function collectRefs(value: unknown, acc: string[] = []): string[] {
  if (typeof value === "string") {
    for (const m of value.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)) acc.push(m[1]!);
  } else if (Array.isArray(value)) {
    for (const v of value) collectRefs(v, acc);
  } else if (value && typeof value === "object") {
    for (const v of Object.values(value as Record<string, unknown>)) collectRefs(v, acc);
  }
  return acc;
}

/** Pure validator: returns a LearnedSkill only if the plan is a safe, read-only, well-formed macro. */
export function validateSkillPlan(plan: RawPlan, signature: string, registry: ToolRegistry, createdAt: string): LearnedSkill | null {
  if (typeof plan.name !== "string" || !/^skill_[a-z0-9_]+$/.test(plan.name)) return null;
  if (typeof plan.description !== "string" || plan.description.length === 0) return null;
  if (!plan.parameters || typeof plan.parameters !== "object" || Array.isArray(plan.parameters)) return null;
  if (!Array.isArray(plan.steps) || plan.steps.length === 0) return null;

  const props = (plan.parameters as { properties?: unknown }).properties;
  const declaredParams = new Set(props && typeof props === "object" ? Object.keys(props as Record<string, unknown>) : []);
  const bindings = new Set<string>();
  const steps: SkillStep[] = [];

  for (const raw of plan.steps as unknown[]) {
    if (!raw || typeof raw !== "object") return null;
    const s = raw as { tool?: unknown; args?: unknown; as?: unknown };
    if (typeof s.tool !== "string") return null;
    if (!registry.getTool(s.tool) || registry.isMutation(s.tool)) return null; // G1
    const args = s.args && typeof s.args === "object" && !Array.isArray(s.args) ? (s.args as Record<string, unknown>) : {};
    for (const ref of collectRefs(args)) {
      const [root, key] = ref.split(".");
      if (root === "param") { if (!declaredParams.has(key ?? "")) return null; }
      else if (root === "steps") { if (!bindings.has(key ?? "")) return null; }
      else return null;
    }
    if (s.as !== undefined && typeof s.as !== "string") return null;
    if (typeof s.as === "string") bindings.add(s.as);
    steps.push({ tool: s.tool, args, ...(typeof s.as === "string" ? { as: s.as } : {}) });
  }

  const triggerExamples = Array.isArray(plan.triggerExamples)
    ? plan.triggerExamples.filter((t): t is string => typeof t === "string")
    : [];

  return {
    id: plan.name,
    name: plan.name,
    description: plan.description,
    signature,
    triggerExamples,
    parameters: plan.parameters as Json,
    steps,
    toolsUsed: Array.from(new Set(steps.map((s) => s.tool))),
    status: "active",
    uses: 0,
    createdAt,
  };
}

function safeJson(content: string): RawPlan | null {
  const fenced = content.replace(/```(?:json)?/gi, "").trim();
  const start = fenced.indexOf("{");
  const end = fenced.lastIndexOf("}");
  if (start === -1 || end === -1 || end < start) return null;
  try {
    const parsed: unknown = JSON.parse(fenced.slice(start, end + 1));
    return parsed && typeof parsed === "object" ? (parsed as RawPlan) : null;
  } catch {
    return null;
  }
}

const DISTILL_SYSTEM =
  "You convert a set of repeated user questions into ONE reusable macro over EXISTING read tools. " +
  "Respond with STRICT JSON only, matching: " +
  '{"name":"skill_<snake_case>","description":"<what it answers + when to use it>",' +
  '"parameters":{"type":"object","properties":{...}},"steps":[{"tool":"<read tool name>",' +
  '"args":{...},"as":"<binding>"}],"triggerExamples":["..."]}. ' +
  "Rules: use ONLY the listed read tools; never a tool not listed. " +
  "Reference macro inputs as {{param.<name>}} and earlier step outputs as {{steps.<binding>.<field>}}. " +
  "Keep the plan minimal. Output nothing but the JSON object.";

function buildDistillPrompt(episodes: SkillEpisode[], availableTools: ToolSchema[]): string {
  const toolList = availableTools.map((t) => `- ${t.function.name}: ${t.function.description}`).join("\n");
  const examples = episodes.slice(0, 8).map((e) => {
    const calls = e.toolCalls.map((c) => `${c.name}(${JSON.stringify(c.args)})`).join(", ");
    return `- "${e.query}" → [${calls}]`;
  }).join("\n");
  return `Available read tools:\n${toolList}\n\nRepeated questions and the read tools that answered them:\n${examples}\n\nProduce the macro JSON.`;
}

/** Model-assisted, one-time distillation. Returns null on any failure — no skill is saved. */
export async function distillSkill(opts: {
  episodes: SkillEpisode[];
  availableTools: ToolSchema[];
  registry: ToolRegistry;
  transport: ModelTransport;
  role?: string;
  signal?: AbortSignal;
}): Promise<LearnedSkill | null> {
  if (opts.episodes.length === 0) return null;
  const signature = opts.episodes[0]!.signature;
  const messages: ModelMessage[] = [
    { role: "system", content: DISTILL_SYSTEM },
    { role: "user", content: buildDistillPrompt(opts.episodes, opts.availableTools) },
  ];
  let content = "";
  try {
    const res = await opts.transport.stream({
      messages,
      tools: [],
      role: opts.role ?? "system",
      emit: () => {},
      signal: opts.signal ?? new AbortController().signal,
    });
    content = res.content;
  } catch {
    return null;
  }
  const parsed = safeJson(content);
  if (!parsed) return null;
  return validateSkillPlan(parsed, signature, opts.registry, new Date().toISOString());
}
```

- [ ] **Step 4: Run the distill test to verify it passes**

Run: `pnpm exec vitest run packages/skills/src/distill.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 5: Add the export to `packages/skills/src/index.ts`**

```ts
export * from "./types.js";
export * from "./matcher.js";
export * from "./store-memory.js";
export * from "./executor.js";
export * from "./distill.js";
```

- [ ] **Step 6: Commit**

```bash
git add packages/skills/src/distill.ts packages/skills/src/distill.test.ts packages/skills/src/index.ts
git commit -m "feat(skills): model-assisted distillation with hard read-only validation"
```

---

## Task 10: `createSkillEngine` — glue matcher + store + executor + distiller

**Files:**
- Create: `packages/skills/src/engine.ts`
- Test: `packages/skills/src/engine.test.ts`
- Modify: `packages/skills/src/index.ts`

- [ ] **Step 1: Write the failing test `packages/skills/src/engine.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { createToolRegistry, defaultRolePolicy, type LeoToolDef, type ModelTransport } from "@open-leo/core";
import { createSkillEngine } from "./engine.js";
import { createMemorySkillStore } from "./store-memory.js";
import { createDefaultMatcher } from "./matcher.js";

const policy = defaultRolePolicy({ readRoles: ["admin"], mutateRoles: ["admin"] });
const tools: LeoToolDef[] = [
  { name: "list_deals", description: "list deals", kind: "read", parameters: {}, run: async () => ({ deals: [] }) },
];
const registry = createToolRegistry(tools, policy);
const auth = { userId: "u", role: "admin" };

const planJson = JSON.stringify({
  name: "skill_open_deals", description: "count open deals",
  parameters: { type: "object", properties: {} },
  steps: [{ tool: "list_deals", args: {}, as: "found" }],
  triggerExamples: ["how many open deals"],
});
const transport: ModelTransport = { async stream() { return { content: planJson, toolCalls: [] }; } };

describe("createSkillEngine", () => {
  it("learns a skill after the threshold of distinct episodes and then exposes it", async () => {
    const store = createMemorySkillStore();
    // similarityThreshold 0.5 so a realistic paraphrase (~0.67 Jaccard) matches deterministically;
    // the shipped default stays 0.8.
    const engine = createSkillEngine({ store, matcher: createDefaultMatcher(), registry, transport, learnThreshold: 3, similarityThreshold: 0.5 });

    // Before learning: nothing to select.
    expect(await engine.select("how many open deals", auth)).toHaveLength(0);

    for (let i = 0; i < 3; i += 1) {
      await engine.record({ query: "how many open deals", auth, toolCalls: [{ name: "list_deals", args: {} }], ok: true });
    }

    const active = await store.listActiveSkills();
    expect(active.map((s) => s.name)).toEqual(["skill_open_deals"]);

    // A paraphrase now matches and is exposed as a macro tool.
    const offered = await engine.select("count of open deals", auth);
    expect(offered.map((t) => t.name)).toEqual(["skill_open_deals"]);
  });

  it("does not learn from failed turns", async () => {
    const store = createMemorySkillStore();
    const engine = createSkillEngine({ store, matcher: createDefaultMatcher(), registry, transport, learnThreshold: 2 });
    await engine.record({ query: "how many open deals", auth, toolCalls: [], ok: false });
    await engine.record({ query: "how many open deals", auth, toolCalls: [], ok: false });
    expect(await store.listActiveSkills()).toEqual([]);
  });

  it("drops mutating tool calls from recorded episodes", async () => {
    const withMutate = createToolRegistry([
      ...tools,
      { name: "delete_deal", description: "", kind: "mutate", parameters: {}, preview: async () => ({ title: "", preview: { kind: "delete", summary: "" } }), execute: async () => ({}) },
    ], policy);
    const store = createMemorySkillStore();
    const engine = createSkillEngine({ store, matcher: createDefaultMatcher(), registry: withMutate, transport, learnThreshold: 1 });
    await engine.record({ query: "remove a deal", auth, toolCalls: [{ name: "delete_deal", args: { id: "1" } }], ok: true });
    const eps = await store.listEpisodes(createDefaultMatcher().signature("remove a deal"));
    expect(eps[0]!.toolCalls).toEqual([]); // mutation filtered out
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm exec vitest run packages/skills/src/engine.test.ts`
Expected: FAIL — cannot find module `./engine.js`.

- [ ] **Step 3: Implement `packages/skills/src/engine.ts`**

```ts
import type { LeoAuth, LeoToolDef, ModelTransport, SkillEngine, SkillTurn, ToolRegistry } from "@open-leo/core";
import type { QueryMatcher } from "./matcher.js";
import type { SkillEvent, SkillStore } from "./types.js";
import { buildSkillTools } from "./executor.js";
import { distillSkill } from "./distill.js";

export interface SkillEngineOptions {
  store: SkillStore;
  matcher: QueryMatcher;
  registry: ToolRegistry;
  transport: ModelTransport;
  learnThreshold?: number;      // default 3
  similarityThreshold?: number; // default 0.8
  autoLearn?: boolean;          // default true
  onEvent?: (event: SkillEvent) => void;
}

export function createSkillEngine(opts: SkillEngineOptions): SkillEngine {
  const learnThreshold = opts.learnThreshold ?? 3;
  const similarityThreshold = opts.similarityThreshold ?? 0.8;
  const autoLearn = opts.autoLearn ?? true;
  const { store, matcher, registry, transport } = opts;

  const usableForRole = (toolsUsed: string[], role: string) =>
    toolsUsed.every((t) => registry.getTool(t) && !registry.isMutation(t) && registry.isToolAllowedForRole(t, role));

  return {
    async select(query: string, auth: LeoAuth): Promise<LeoToolDef[]> {
      const active = await store.listActiveSkills();
      const matched = active.filter((s) => {
        if (!usableForRole(s.toolsUsed, auth.role)) return false;
        const best = Math.max(matcher.similarity(query, s.signature), ...s.triggerExamples.map((e) => matcher.similarity(query, e)));
        return best >= similarityThreshold;
      });
      await Promise.all(matched.map((s) => store.bumpUse(s.id)));
      matched.forEach((s) => opts.onEvent?.({ type: "used", name: s.name }));
      return buildSkillTools(matched, auth, registry);
    },

    async record(turn: SkillTurn): Promise<void> {
      const signature = matcher.signature(turn.query);
      const readCalls = turn.toolCalls.filter((c) => registry.getTool(c.name) && !registry.isMutation(c.name));
      const { count, hasActiveSkill } = await store.recordEpisode({
        signature, query: turn.query, toolCalls: readCalls, ok: turn.ok, createdAt: new Date().toISOString(),
      });
      if (!turn.ok || hasActiveSkill || !autoLearn || count < learnThreshold) return;

      const episodes = await store.listEpisodes(signature);
      const availableTools = registry.buildModelTools(turn.auth.role).filter((t) => !registry.isMutation(t.function.name));
      const skill = await distillSkill({ episodes, availableTools, registry, transport, role: turn.auth.role });
      if (skill) {
        await store.saveSkill(skill);
        opts.onEvent?.({ type: "learned", skill });
      } else {
        opts.onEvent?.({ type: "rejected", signature });
      }
    },
  };
}
```

- [ ] **Step 4: Run the engine test to verify it passes**

Run: `pnpm exec vitest run packages/skills/src/engine.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Add the export to `packages/skills/src/index.ts`**

```ts
export * from "./types.js";
export * from "./matcher.js";
export * from "./store-memory.js";
export * from "./executor.js";
export * from "./distill.js";
export * from "./engine.js";
```

- [ ] **Step 6: Typecheck the whole package**

Run: `pnpm --filter @open-leo/skills run typecheck`
Expected: no errors.

- [ ] **Step 7: Commit**

```bash
git add packages/skills/src/engine.ts packages/skills/src/engine.test.ts packages/skills/src/index.ts
git commit -m "feat(skills): createSkillEngine wiring matcher + store + executor + distiller"
```

---

## Task 11: End-to-end integration test (learn → use through `runConversation`)

**Files:**
- Create: `packages/skills/src/integration.test.ts`

- [ ] **Step 1: Write the integration test `packages/skills/src/integration.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { runConversation, createToolRegistry, defaultRolePolicy, type LeoToolDef, type ModelTransport, type StreamEvent } from "@open-leo/core";
import { createSkillEngine } from "./engine.js";
import { createMemorySkillStore } from "./store-memory.js";
import { createDefaultMatcher } from "./matcher.js";

const policy = defaultRolePolicy({ readRoles: ["admin"], mutateRoles: ["admin"] });
const tools: LeoToolDef[] = [
  { name: "list_deals", description: "list deals", kind: "read", parameters: {}, run: async () => ({ deals: [1, 2, 3] }) },
];
const registry = createToolRegistry(tools, policy);
const auth = { userId: "u", role: "admin" };
const ac = new AbortController();

const planJson = JSON.stringify({
  name: "skill_open_deals", description: "list the open deals",
  parameters: { type: "object", properties: {} },
  steps: [{ tool: "list_deals", args: {}, as: "found" }],
  triggerExamples: ["how many open deals"],
});

/** Transport that (a) always answers a "how many open deals" turn by calling list_deals then replying,
 *  and (b) returns the distillation plan when asked for JSON (system prompt starts with "You convert"). */
function smartTransport(): ModelTransport {
  return {
    async stream({ messages }) {
      const sys = messages[0];
      if (sys && sys.role === "system" && sys.content.startsWith("You convert")) {
        return { content: planJson, toolCalls: [] };
      }
      const alreadyRead = messages.some((m) => m.role === "tool");
      if (!alreadyRead) {
        return { content: "", toolCalls: [{ id: "1", type: "function", function: { name: "list_deals", arguments: "{}" } }] };
      }
      return { content: "there are 3 open deals", toolCalls: [] };
    },
  };
}

describe("skills end-to-end", () => {
  it("learns skill_open_deals after 3 turns and then exposes it to the model", async () => {
    const store = createMemorySkillStore();
    const engine = createSkillEngine({ store, matcher: createDefaultMatcher(), registry, transport: smartTransport(), learnThreshold: 3, similarityThreshold: 0.5 });

    for (let i = 0; i < 3; i += 1) {
      await runConversation({
        systemPrompt: "sys", messages: [{ role: "user", content: "how many open deals" }],
        auth, registry, policy, transport: smartTransport(), store: {} as any,
        emit: () => {}, signal: ac.signal, skillEngine: engine,
      });
    }

    expect((await store.listActiveSkills()).map((s) => s.name)).toEqual(["skill_open_deals"]);

    // On the next matching turn, the macro is offered as a tool.
    let offered: string[] = [];
    const spyTransport: ModelTransport = {
      async stream({ tools: t, emit }) { offered = t.map((x) => x.function.name); emit({ type: "delta", text: "" }); return { content: "done", toolCalls: [] }; },
    };
    const events: StreamEvent[] = [];
    await runConversation({
      systemPrompt: "sys", messages: [{ role: "user", content: "count of open deals" }],
      auth, registry, policy, transport: spyTransport, store: {} as any,
      emit: (e) => events.push(e), signal: ac.signal, skillEngine: engine,
    });
    expect(offered).toContain("skill_open_deals");
    expect(events.at(-1)).toEqual({ type: "done" });
  });
});
```

- [ ] **Step 2: Run the integration test to verify it passes**

Run: `pnpm exec vitest run packages/skills/src/integration.test.ts`
Expected: PASS (1 test). If the macro is learned and offered, the pipeline is wired end-to-end.

- [ ] **Step 3: Run the entire workspace test suite (guards I2/I4)**

Run: `pnpm test`
Expected: PASS — the original 31 core/store tests plus all new skills tests are green.

- [ ] **Step 4: Typecheck the whole workspace**

Run: `pnpm typecheck`
Expected: no errors in any package.

- [ ] **Step 5: Commit**

```bash
git add packages/skills/src/integration.test.ts
git commit -m "test(skills): end-to-end learn→use through runConversation"
```

---

## Task 12: Document the feature

**Files:**
- Modify: `README.md`
- Create: `packages/skills/README.md`

- [ ] **Step 1: Add a package row to the "Packages" table in `README.md`**

Add this row after the `@open-leo/store-memory` row:

```markdown
| **`@open-leo/skills`** | Opt-in adaptive **skill-tools**: detects recurring queries and distills them into callable, read-only macro tools to cut token usage. Wires into `runConversation` via one optional `skillEngine` hook; mutations still flow through the approval gate. |
```

- [ ] **Step 2: Create `packages/skills/README.md`**

```markdown
# @open-leo/skills

Adaptive **skill-tools** for Open-leo. When the same kind of question recurs, the engine distills it
into a callable, read-only **macro tool** (`skill_<slug>`) whose body is a declarative plan over tools
you already registered. Repeated questions then cost one cheap tool call instead of multi-step
reasoning — with **fresh** data every time, because the plan re-runs the underlying reads.

## Safety

- Macros are **read-only by construction**; any mutation still goes through the confirm-then-execute
  approval gate. A macro can never call a mutating tool.
- Retrieval is **role-gated** and executes under the caller's own auth, so the shared library never
  crosses one user's data to another.
- Everything is **opt-in and additive**: with no `skillEngine` wired, `runConversation` is unchanged.

## Usage

```ts
import { createToolRegistry, defaultRolePolicy } from "@open-leo/core";
import { createSkillEngine, createMemorySkillStore, createDefaultMatcher } from "@open-leo/skills";

const registry = createToolRegistry(tools, policy);
const skillEngine = createSkillEngine({
  store: createMemorySkillStore(),
  matcher: createDefaultMatcher(),
  registry,
  transport,            // reuse your ModelTransport
  learnThreshold: 3,    // repeats before a skill is born
});

// pass `skillEngine` through to runConversation(opts)
```
```

- [ ] **Step 3: Commit**

```bash
git add README.md packages/skills/README.md
git commit -m "docs(skills): document adaptive skill-tools package"
```

---

## Self-review notes (already applied)

- **Spec coverage:** matcher seam (T6), SkillStore + memory impl (T5, T7), executor/`buildSkillTools` (T8), `distillSkill` + validation (T9), engine + learn-threshold + mutation-drop (T10), core `overlayRegistry` + `runConversation` hooks (T3, T4), end-to-end + backwards-compat (T4 step 10, T11 step 3), docs (T12). Guardrails G1 (read-only validation) tested in T8/T9; G3 (role-gated exposure) tested in T10/T4; I2 (unchanged path) tested in T4 step 10 + T11 step 3.
- **Deferred, by decision (noted in the spec §9/§12):** similarity-based retrieval is included now (cheap), but sqlite/pg `SkillStore` tables, out-of-band distillation, `compose`, and `suggestedFollowUp` are out of scope for this plan.
- **Type consistency:** `SkillEngine.select/record`, `SkillTurn`, `LearnedSkill`, `SkillStep`, `SkillEpisode`, `SkillStore`, `QueryMatcher`, `createSkillEngine`, `runSkill`, `buildSkillTools`, `validateSkillPlan`, `distillSkill`, and `overlayRegistry` are used with identical signatures across all tasks.
```
