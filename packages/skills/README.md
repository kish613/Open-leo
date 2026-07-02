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
