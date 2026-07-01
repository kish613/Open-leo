# Open-leo — Learned skill-tools (adaptive macros) — Design

> **Status:** Feature design. Ready for an implementation plan.
> **Scope:** One coherent subsystem — a new `packages/skills` workspace folder plus additive,
> opt-in hooks in `runConversation`. No change to the existing safety contract or public path.
> **Distribution:** clone-and-integrate (workspace references). **This feature does not require,
> depend on, or introduce npm publishing** — that is a separate, independent roadmap concern.

## 1. Goal

When the harness notices that the *same kind of query* is being asked repeatedly, it should
automatically distill that query into a reusable **skill-tool** it can call — collapsing what used
to be many exploratory model round-trips into a single tool call. The result: **lower token usage
per repeated query, with answers that stay just as good** because the skill re-runs fresh reads
rather than serving a stale cached answer.

The user asked for "either a tool it can call or a skill it can use." This design implements the
**tool** form: each learned skill is a callable **read-tool** (a *macro*) whose body is a
declarative, model-free plan over tools the developer already registered.

## 2. Decisions (locked during brainstorming)

| # | Decision | Choice |
|---|---|---|
| D1 | **Detection scope** | **Global** — one shared skill library per deployment. |
| D2 | **Creation autonomy** | **Fully autonomous** — skills are created *and* used with no human gate… |
| D3 | **…the hard line** | …*but* a learned path is **read-only**; any mutation it leads to is still proposed by the model and **hits the approval card per-call**. I1 stays literally intact. |
| D4 | **Answer mechanism** | **Distilled procedure, fresh data** — the skill stores a *plan*, never any user's data. Reads re-run on every call. |
| D5 | **Matching mechanism** | **Pluggable `QueryMatcher` seam** with a zero-dependency deterministic default (normalize + token-set / MinHash). Embeddings are an optional plug-in, never required. |
| D6 | **Build approach** | **Skills as callable read-tools** (macros), refined with retrieval-gated exposure + read-only-macro validation. |
| D7 | **Code layout** | New `packages/skills` workspace folder, matching the existing monorepo convention. Opt-in; never coupled into safety-critical core state. |
| D8 | **Distribution** | Clone-and-integrate. No npm publishing required by this feature. |

## 3. Invariants respected

The project's four invariants (from the universal-adoption roadmap) all hold:

- **I1 — safety contract is sacred.** Macros are read-only by construction (§7, G1). A recurring
  flow that ends in a mutation gets only its *read/discovery* half collapsed; the mutation is still
  proposed by the model and goes through the existing preview → persist → approve → atomic execute →
  audit gate, unchanged.
- **I2 — the existing path keeps working.** The entire feature is additive and opt-in: with no
  `skillEngine` wired, `runConversation` behaves byte-for-byte as today. The SSE protocol and every
  public export are unchanged. Existing 31 tests + the store conformance kit stay green.
- **I3 — the five seams stay clean.** Two *new* optional seams (`QueryMatcher`, `SkillStore`) are
  added in their own package. Core gains only small interfaces it defines itself and one optional
  opts field; it takes no dependency on `packages/skills`, no framework, no provider, no datastore.
- **I4 — offline-testable.** The default matcher is deterministic; the executor runs against the
  memory `LeoStore` + a fake registry with no model; distillation uses the existing fake transport.

## 4. Architecture

```
                         incoming user query
                                 │
              ┌──────────────────┼───────────────────┐
              │   runConversation (core, unchanged    │
              │   except two optional hooks)          │
              │                                        │
  PRE-LOOP ── │  skillEngine.select(query, auth) ──────┼──► QueryMatcher picks 0–few
  (expose)    │      → LeoToolDef[] (read macros)       │    matching, role-allowed skills
              │      → overlaid on the base registry    │    → buildSkillTools()
              │        for THIS request only            │
              │                                          │
   (model calls skill_<slug> once)                       │
              │  registry.runReadTool ──► SkillExecutor ─┼──► runs declarative plan over
              │      returns composed result             │    existing READ tools (no model
              │                                          │    tokens for internal steps)
              │                                          │
  POST-LOOP ─ │  on {type:"done"} →                      │
  (learn)     │  skillEngine.record({query,auth,         │
              │     toolCalls, ok}) ─────────────────────┼──► SkillStore episode log;
              └──────────────────────────────────────────┘    if signature ≥ N distinct
                                                               episodes & no active skill
                                                               & autoLearn → distillSkill()
                                                               (fire-and-forget) → saveSkill()
```

### 4.1 New package: `packages/skills` (`@open-leo/skills` workspace name)

| Unit | Responsibility | Depends on |
|---|---|---|
| **`QueryMatcher`** (seam + default) | `signature(query)` (cluster key) + `similarity(a,b)`→0..1. Default: normalize (lowercase, strip punctuation/stopwords, collapse whitespace) + token-set Jaccard / MinHash. Pluggable for embeddings. | nothing |
| **`SkillStore`** (seam + memory impl) | Episode log + learned-skill CRUD + `status: active\|disabled` kill switch + `bumpUse`. Memory impl ships now; sqlite/pg tables are a follow-on phase. | nothing |
| **`SkillExecutor`** | Runs a `LearnedSkill.steps` plan via `registry.runReadTool`, threading params + prior-step outputs; composes the final result. Pure & deterministic. | core `ToolRegistry` |
| **`distillSkill`** | One-time, model-assisted: turn ≥N successful episodes into `{ parameters, steps, description, triggerExamples }`; then **validate** (steps ⊆ registered *read* tools). | core `ToolRegistry`, `ModelTransport` |
| **`buildSkillTools`** | Turn matched skills into ephemeral read `LeoToolDef`s for one turn only (never mutated into the shared registry). | core `LeoToolDef` |
| **`createSkillEngine`** | Wire the above into the `SkillEngine` interface core expects. | all of the above |

### 4.2 Core changes (additive only)

Core defines two small interfaces and one optional opts field. Core does **not** import
`packages/skills`.

```ts
// packages/core/src/skills.ts  (new — interfaces only, no logic)
import type { Json, LeoAuth } from "./types.js";
import type { LeoToolDef } from "./tools.js";

export interface SkillTurn {
  query: string;
  auth: LeoAuth;
  toolCalls: { name: string; args: Json }[];
  ok: boolean;
}

export interface SkillEngine {
  /** Pre-loop: read-macro tool defs to expose this turn, already role-filtered for auth. */
  select(query: string, auth: LeoAuth): Promise<LeoToolDef[]>;
  /** Post-loop: record the turn so the library can learn. Never throws into the loop. */
  record(turn: SkillTurn): Promise<void>;
}
```

```ts
// runConversation gains ONE optional field:
export async function runConversation(opts: {
  /* …all existing fields, unchanged… */
  skillEngine?: SkillEngine;   // NEW, optional
}): Promise<void>;
```

Loop wiring (surgical):

1. **Before the step loop**, if `opts.skillEngine`:
   - `query = latestUserText(opts.messages)` (last `role:"user"` message).
   - `skillDefs = await opts.skillEngine.select(query, opts.auth)` (guarded; on throw → `[]`).
   - Use `registry = overlayRegistry(opts.registry, skillDefs, opts.policy)` for this run —
     an overlay that answers `getTool`/`runReadTool`/`buildModelTools` from `skillDefs` first,
     then delegates to the base. Skill defs are `kind:"read"`, so they dispatch through the
     existing `runReadTool` path with **no new branch** in the step loop.
2. **Collect** each successfully-parsed `(name, args)` into a per-turn list.
3. **On `{type:"done"}`**, if `opts.skillEngine`: `await record({ query, auth, toolCalls, ok })`
   (guarded; failure to learn never affects the user's answer).

`overlayRegistry(base, defs, policy)` is a tiny pure helper in core (its own file + test). It is the
only new moving part inside core besides the interface and the two hook calls.

## 5. Data model

```ts
export interface SkillStep {
  tool: string;                       // MUST be a registered READ tool
  args: Record<string, unknown>;      // JSON template; "{{param.x}}" / "{{steps.y.field}}" refs
  as?: string;                        // bind this step's output under a name for later refs
}

export interface LearnedSkill {
  id: string;
  name: string;                       // e.g. "skill_open_deal_count" (the model-facing tool name)
  description: string;                // what it answers + when to use it (trigger examples inline)
  signature: string;                  // QueryMatcher cluster key
  triggerExamples: string[];          // sample queries that produced it
  parameters: Json;                   // JSON schema for the macro's inputs (the query's variables)
  steps: SkillStep[];                 // declarative, model-free, READ-only plan
  compose?: string;                   // optional result-shaping template
  toolsUsed: string[];                // distinct steps[].tool — for role gating + validation
  suggestedFollowUp?: string;         // OPTIONAL untrusted hint for mutation-ending flows (§7 G2)
  status: "active" | "disabled";      // instant kill switch
  uses: number;
  createdAt: string;
}

export interface SkillEpisode {
  signature: string;
  query: string;
  toolCalls: { name: string; args: Json }[];  // what the model actually did (read tools only kept)
  ok: boolean;
  createdAt: string;
}
```

```ts
export interface SkillStore {
  recordEpisode(ep: SkillEpisode): Promise<{ count: number; hasActiveSkill: boolean }>;
  listActiveSkills(): Promise<LearnedSkill[]>;   // small library; matcher scores in memory
  saveSkill(skill: LearnedSkill): Promise<string>;
  bumpUse(id: string): Promise<void>;
  setStatus(id: string, status: "active" | "disabled"): Promise<void>;
}
```

## 6. Distillation

Triggered from `record()` when `recordEpisode` reports `count ≥ learnThreshold` (default **3**),
`hasActiveSkill === false`, and `autoLearn !== false`. Runs **fire-and-forget** so the user's turn
is never slowed (a rejected/failed distillation just means no skill is created this time).

```ts
distillSkill(opts: {
  episodes: SkillEpisode[];
  registry: ToolRegistry;
  transport: ModelTransport;      // default: reuse the conversation's transport
}): Promise<LearnedSkill | null>;
```

Steps:
1. Prompt the model with the ≥N episodes and the set of **read** tools available, asking for a
   `{ name, description, parameters, steps, compose?, triggerExamples }` JSON.
2. **Validate hard** (reject → return `null`, no skill saved):
   - every `steps[].tool` is a registered tool **and** `registry.isMutation(tool) === false`;
   - `name` is unique and matches `^skill_[a-z0-9_]+$`;
   - `parameters` is a valid JSON schema; every `{{param.*}}` ref resolves to a declared param;
     every `{{steps.*}}` ref resolves to an earlier `as` binding.
3. On pass, `toolsUsed = distinct(steps[].tool)`, `status:"active"`, `uses:0`, save.

Distillation is model-assisted but **amortized**: it runs once per learned skill, not per turn.
That one-time cost is repaid every subsequent time the cheap macro replaces multi-step reasoning.

## 7. Safety analysis

The two risks I flagged for the "callable tool" approach — per-turn decision cost and
poisoning/blast-radius — plus the invariant guardrails:

- **G1 — read-only macros.** A macro can *only* orchestrate already-registered **read** tools.
  Distillation rejects any plan touching an unknown or mutating tool (§6, step 2). The executor also
  re-checks `registry.isMutation(step.tool) === false` and `isToolAllowedForRole(step.tool,
  auth.role)` at run time and aborts the skill (falling back to normal reasoning) if either fails —
  defense in depth. A macro therefore can never change state and never reach a tool the caller
  wasn't already allowed to call.
- **G2 — skill content is untrusted guidance.** A skill's `description` / `suggestedFollowUp` are
  treated like any tool description: they cannot override the system prompt's safety rules or the
  loop's checks. If a skill leads the model to *propose a mutation*, that mutation flows through the
  unchanged approval gate — the hint just pre-shapes the proposal; the human still approves.
- **G3 — retrieval-gated exposure** (kills the per-turn decision cost). `select()` exposes only the
  0–few skills whose signature/similarity matches the incoming query **and** whose `toolsUsed` are
  all allowed for `auth.role`. The tool list barely grows, so the model's "call it?" decision stays
  cheap, and role-gating happens before the model ever sees the skill.
- **G4 — no cross-user leak** (the global-library concern). Because D4 stores a *procedure, never
  data*, the shared library holds no user's records. Every execution re-runs reads under the
  **current caller's own auth**, so a global skill cannot surface one user's data to another.
- **G5 — poisoning resistance.** Learn only from **≥N distinct** successful episodes (not a single
  conversation). Worst case a bad skill orchestrates *allowed reads* in a silly way or phrases a
  weak answer — it cannot exfiltrate or mutate. Every learn and every use is recorded; `disabled`
  status is an instant kill switch; the whole feature is opt-in per deployment.

## 8. Testing strategy (all offline, no live model, no DB)

- **QueryMatcher:** deterministic unit tests — paraphrase vs. non-match, normalization, signature
  stability, similarity thresholds.
- **overlayRegistry (core):** skill defs shadow/append correctly; base tools still resolve;
  `buildModelTools(role)` includes only role-allowed skill defs; unknown names still error.
- **SkillExecutor:** runs a plan over fake read tools; param + prior-step ref substitution; aborts
  on a mutating or disallowed step (G1); returns composed result — no model involved.
- **distillSkill:** fake transport returns a plan → validation accepts a good plan, **rejects** a
  plan referencing a mutating/unknown tool, a bad name, or an unresolved ref (G1/§6, step 2).
- **runConversation integration:** with a `skillEngine`, (a) a matched skill is exposed and callable
  and returns fresh data; (b) `record` is invoked on `done`; (c) after N episodes a skill is
  learned; (d) a mutation reached *via* a learned path still emits `{type:"action"}` and never
  executes inline (I1); (e) **with no `skillEngine`, output is identical to today** (I2 snapshot).
- **SkillStore:** memory impl unit tests for episode counting, `hasActiveSkill`, kill switch.

## 9. Phasing (for the implementation plan)

1. **MVP** — `QueryMatcher` default (exact normalized signature), memory `SkillStore`,
   `SkillStep`/`LearnedSkill` model, `SkillExecutor`, `overlayRegistry` in core, the two
   `runConversation` hooks, **inline** distillation. End-to-end learn→use offline.
2. **Similarity matching** — token-set/MinHash `similarity`, `similarityThreshold` (default ~0.8),
   candidate scoring in `select()`.
3. **Durable stores** — sqlite + pg `SkillStore` tables (their own migrations), mirroring the
   existing store adapters. Optional; memory suffices for the golden path.
4. **Deferred distillation** — a fire-and-forget queue hook so distillation can run out-of-band.

## 10. Configuration & defaults

```ts
createSkillEngine({
  store, matcher, registry, transport,
  learnThreshold = 3,          // ≥N distinct episodes before a skill is born
  similarityThreshold = 0.8,   // matcher hit threshold (phase 2)
  autoLearn = true,            // D2: fully autonomous
  onEvent?,                    // optional: observe { learned | used | rejected } for audit/telemetry
});
```

## 11. Out of scope

- **npm publishing** — explicitly *not* required by this feature (D8); a separate roadmap concern.
- Cached final answers / TTL invalidation (D4 chose distilled procedures instead).
- Embedding-based matching as a *default* (kept as an optional plug-in behind the seam).
- Cross-deployment / shared-online skill libraries.
- Any weakening of the mutation approval gate (I1).

## 12. Open defaults to confirm at plan time

- `learnThreshold` default (proposed **3**).
- Whether MVP distillation is inline (proposed **yes**, simplest) vs. deferred from day one.
- Whether `suggestedFollowUp` ships in MVP or is deferred to a later phase.
