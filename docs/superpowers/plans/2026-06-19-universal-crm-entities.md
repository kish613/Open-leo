# Universal CRM — Entity Schema Registry Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a CRM builder *describe* their entities once and get role-gated, confirm-then-execute tools (`search`/`get`/`create`/`update`/`delete`) generated automatically — eliminating the need to hand-author a `LeoToolDef` per operation. This is what makes Humphrey drop onto any custom CRM with minimal glue.

**Architecture:** A new `@open-leo/entities` package depends only on `@open-leo/core` and emits `LeoToolDef[]`. It introduces two declarations — an `EntitySchema` (the *shape*: fields, types, PII, validation, capabilities) and an `EntityDataSource` (the *I/O* seam the builder implements against their backend). The generator turns a schema + data source into tools whose mutations flow through the existing confirm-then-execute machinery, with auto-generated JSON-Schema parameters, validation, field diffs, and PII masking. Nothing in the core loop changes — this is purely a new way to populate the tool registry.

**Tech Stack:** TypeScript (ESM), pnpm workspaces, tsup, Vitest. Zero runtime dependencies beyond `@open-leo/core`.

---

## Roadmap (the broader "universal CRM" effort)

The universality work is several independent subsystems. They are sequenced so each lands working, testable software and the earlier ones unblock the later ones. **This plan fully specifies Phase 1.** Each later phase gets its own spec + plan.

| Phase | Deliverable | Why / depends on |
|---|---|---|
| **1 (this plan)** | `@open-leo/entities` — schema registry → auto-generated tools | Removes the #1 barrier (hand-writing tools). Foundation for bulk ops, connectors. |
| 2 | Bulk operations + set-preview `ActionPreview` (`kind: "bulk"`) | Extends confirm-then-execute to "update all matching". Builds on Phase 1 entity tools. |
| 3 | Multi-step **plan preview** / batch approval | Stage several pending actions as one approvable plan. Touches the core loop + handler. |
| 4 | **Undo/rollback** tool from the audit before-state | Cheap once entities exist; uses the existing audit trail. |
| 5 | Connector generators: `openapiToTools`, `graphqlToTools`, `sqlTableToTools` | Auto-build `EntityDataSource`/tools from existing CRM APIs. Builds on Phase 1. |
| 6 | **MCP client** — map MCP server tools into the registry | Independent; rides the MCP ecosystem. |
| 7 | Rich result cards (`record`/`table`/`chart`) via `clientEvent` + renderer | Frontend; independent of 1–6. |
| 8 | Field-/record-level security policy seam + multi-tenant scoping | Hardening; generalizes Phase 1's PII masking. |

---

# Phase 1 — `@open-leo/entities`

## File structure

```
packages/entities/
  package.json          # @open-leo/entities — dep @open-leo/core
  tsconfig.json
  tsup.config.ts
  src/
    types.ts            # FieldDef, EntitySchema, EntityDataSource, EntityQuery
    naming.ts           # tool-name helpers (singular/plural)
    paramSchema.ts      # fields → JSON Schema for create/update/search params
    validate.ts         # validate input against fields → throws ToolError
    mask.ts             # PII masking of records by role
    defineEntity.ts     # the generator: (schema, dataSource) → LeoToolDef[]
    index.ts            # public API (defineEntity, buildEntityTools, types)
    *.test.ts           # colocated tests
```

> Assumes the foundation already creates `packages/entities/package.json`, `tsconfig.json`, `tsup.config.ts` (mirroring the other packages) and that deps are installed. If running standalone, create them first using the shape from any existing package (e.g. `packages/store-memory`), with `"name": "@open-leo/entities"`, `"author": "kiva"`, `"license": "Apache-2.0"`, dep `"@open-leo/core": "workspace:*"`.

---

## Task 1: Package scaffold

**Files:** Create `packages/entities/package.json`, `tsconfig.json`, `tsup.config.ts`, `src/index.ts`

- [ ] **Step 1: Write `packages/entities/package.json`**

```json
{
  "name": "@open-leo/entities",
  "version": "0.1.0",
  "type": "module",
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": { ".": { "types": "./dist/index.d.ts", "import": "./dist/index.js" } },
  "files": ["dist"],
  "scripts": {
    "build": "tsup src/index.ts --format esm --dts --clean",
    "typecheck": "tsc -p tsconfig.json --noEmit"
  },
  "dependencies": { "@open-leo/core": "workspace:*" },
  "author": "kiva",
  "license": "Apache-2.0"
}
```

- [ ] **Step 2: Write `tsconfig.json`** → `{ "extends": "../../tsconfig.base.json", "include": ["src"] }`

- [ ] **Step 3: Write `tsup.config.ts`**

```ts
import { defineConfig } from "tsup";
export default defineConfig({ entry: ["src/index.ts"], format: ["esm"], dts: true, clean: true });
```

- [ ] **Step 4: Write a placeholder `src/index.ts`** → `export {};`

- [ ] **Step 5: Install + commit**

Run: `pnpm install`
```bash
git add packages/entities && git commit -m "chore(entities): scaffold @open-leo/entities"
```

---

## Task 2: Types

**Files:** Create `packages/entities/src/types.ts`; Test: `packages/entities/src/types.test.ts`

- [ ] **Step 1: Write `src/types.ts`**

```ts
import type { LeoAuth, Json } from "@open-leo/core";

export type FieldType = "string" | "text" | "number" | "boolean" | "date" | "enum" | "reference";

export interface FieldDef {
  type: FieldType;
  label?: string;
  description?: string;
  required?: boolean;
  enumValues?: string[];                 // when type === "enum"
  references?: string;                    // entity name, when type === "reference"
  pii?: boolean;                          // masked in results unless role allowed (see readableRoles)
  filterable?: boolean;                   // may appear in search filters
  sortable?: boolean;                     // may be sorted on
  readableRoles?: string[];              // roles allowed to SEE a pii field's value (default: none)
  writableRoles?: string[];             // roles allowed to SET this field (default: any mutate role)
  validate?: (value: unknown) => string | null;  // return an error message, or null if valid
}

export interface EntitySchema {
  name: string;                          // machine name, e.g. "contact"
  singular?: string;                     // default: name
  plural?: string;                       // default: name + "s"
  idField?: string;                      // default: "id"
  fields: Record<string, FieldDef>;
  capabilities?: {                       // default: all true
    read?: boolean; search?: boolean; create?: boolean; update?: boolean; delete?: boolean;
  };
  readRoles?: string[];                  // override RolePolicy for this entity's read tools
  mutateRoles?: string[];                // override RolePolicy for this entity's mutate tools
}

export interface EntityQuery {
  filters?: Record<string, unknown>;
  search?: string;
  sort?: { field: string; dir: "asc" | "desc" };
  limit?: number;
  offset?: number;
}

export interface EntityDataSource<T extends Record<string, unknown> = Record<string, unknown>> {
  search(query: EntityQuery, auth: LeoAuth): Promise<{ rows: T[]; total: number }>;
  get(id: string, auth: LeoAuth): Promise<T | null>;
  create(input: Record<string, unknown>, auth: LeoAuth): Promise<T>;
  update(id: string, patch: Record<string, unknown>, auth: LeoAuth): Promise<T>;
  delete(id: string, auth: LeoAuth): Promise<void>;
}

export type EntityRecord = Record<string, unknown>;
export type { Json };
```

- [ ] **Step 2: Write `src/types.test.ts`** (a compile-level smoke test — these are types, so assert a valid schema object is assignable)

```ts
import { describe, it, expect } from "vitest";
import type { EntitySchema } from "./types.js";

describe("types", () => {
  it("accepts a well-formed schema", () => {
    const schema: EntitySchema = {
      name: "contact",
      fields: {
        name: { type: "string", required: true },
        email: { type: "string", pii: true, readableRoles: ["admin"] },
        stage: { type: "enum", enumValues: ["lead", "customer"], filterable: true },
      },
    };
    expect(schema.name).toBe("contact");
  });
});
```

- [ ] **Step 3: Run + commit**

Run: `pnpm vitest run packages/entities/src/types.test.ts` → PASS
```bash
git add packages/entities/src && git commit -m "feat(entities): add schema + data-source types"
```

---

## Task 3: Naming helpers

**Files:** Create `packages/entities/src/naming.ts`; Test: `packages/entities/src/naming.test.ts`

- [ ] **Step 1: Write the failing test `src/naming.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { singularOf, pluralOf, toolNames } from "./naming.js";

describe("naming", () => {
  it("derives singular/plural with overrides", () => {
    expect(singularOf({ name: "contact", fields: {} })).toBe("contact");
    expect(pluralOf({ name: "contact", fields: {} })).toBe("contacts");
    expect(pluralOf({ name: "company", plural: "companies", fields: {} })).toBe("companies");
  });
  it("builds the five tool names", () => {
    const n = toolNames({ name: "contact", fields: {} });
    expect(n).toEqual({
      search: "search_contacts", get: "get_contact",
      create: "create_contact", update: "update_contact", delete: "delete_contact",
    });
  });
});
```

- [ ] **Step 2: Run → FAIL** (`pnpm vitest run packages/entities/src/naming.test.ts`)

- [ ] **Step 3: Write `src/naming.ts`**

```ts
import type { EntitySchema } from "./types.js";

export function singularOf(s: EntitySchema): string {
  return s.singular ?? s.name;
}
export function pluralOf(s: EntitySchema): string {
  return s.plural ?? `${s.name}s`;
}
export function toolNames(s: EntitySchema) {
  const one = singularOf(s);
  const many = pluralOf(s);
  return {
    search: `search_${many}`,
    get: `get_${one}`,
    create: `create_${one}`,
    update: `update_${one}`,
    delete: `delete_${one}`,
  };
}
```

- [ ] **Step 4: Run → PASS; commit**

```bash
git add packages/entities/src/naming.* && git commit -m "feat(entities): tool-name helpers"
```

---

## Task 4: Parameter JSON-Schema generator

**Files:** Create `packages/entities/src/paramSchema.ts`; Test: `packages/entities/src/paramSchema.test.ts`

- [ ] **Step 1: Write the failing test `src/paramSchema.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { createParams, updateParams, searchParams } from "./paramSchema.js";
import type { EntitySchema } from "./types.js";

const schema: EntitySchema = {
  name: "contact",
  fields: {
    name: { type: "string", required: true },
    age: { type: "number" },
    stage: { type: "enum", enumValues: ["lead", "customer"], filterable: true },
  },
};

describe("paramSchema", () => {
  it("create: required fields are required, types map to JSON Schema", () => {
    const p = createParams(schema) as any;
    expect(p.type).toBe("object");
    expect(p.properties.name).toEqual({ type: "string" });
    expect(p.properties.age).toEqual({ type: "number" });
    expect(p.properties.stage).toEqual({ type: "string", enum: ["lead", "customer"] });
    expect(p.required).toEqual(["name"]);
  });
  it("update: id required, all fields optional", () => {
    const p = updateParams(schema) as any;
    expect(p.required).toEqual(["id"]);
    expect(p.properties.id).toEqual({ type: "string" });
    expect(p.properties.name).toEqual({ type: "string" });
  });
  it("search: only filterable fields appear as filters", () => {
    const p = searchParams(schema) as any;
    expect(Object.keys(p.properties.filters.properties)).toEqual(["stage"]);
    expect(p.properties).toHaveProperty("search");
    expect(p.properties).toHaveProperty("limit");
  });
});
```

- [ ] **Step 2: Run → FAIL**

- [ ] **Step 3: Write `src/paramSchema.ts`**

```ts
import type { EntitySchema, FieldDef, Json } from "./types.js";

function fieldToJsonSchema(f: FieldDef): Json {
  switch (f.type) {
    case "number": return { type: "number" };
    case "boolean": return { type: "boolean" };
    case "enum": return { type: "string", enum: f.enumValues ?? [] };
    case "date": return { type: "string", description: f.description ?? "ISO 8601 date-time" };
    case "reference": return { type: "string", description: f.description ?? `id of a ${f.references ?? "record"}` };
    case "text":
    case "string":
    default: return { type: "string" };
  }
}

export function createParams(schema: EntitySchema): Json {
  const properties: Record<string, Json> = {};
  const required: string[] = [];
  for (const [name, f] of Object.entries(schema.fields)) {
    properties[name] = fieldToJsonSchema(f);
    if (f.required) required.push(name);
  }
  return { type: "object", properties, ...(required.length ? { required } : {}) };
}

export function updateParams(schema: EntitySchema): Json {
  const properties: Record<string, Json> = { id: { type: "string" } };
  for (const [name, f] of Object.entries(schema.fields)) properties[name] = fieldToJsonSchema(f);
  return { type: "object", properties, required: ["id"] };
}

export function searchParams(schema: EntitySchema): Json {
  const filterProps: Record<string, Json> = {};
  for (const [name, f] of Object.entries(schema.fields)) {
    if (f.filterable) filterProps[name] = fieldToJsonSchema(f);
  }
  return {
    type: "object",
    properties: {
      search: { type: "string", description: "Free-text search." },
      filters: { type: "object", properties: filterProps },
      limit: { type: "number", description: "Max rows (default 20)." },
      offset: { type: "number" },
    },
  };
}
```

- [ ] **Step 4: Run → PASS; commit**

```bash
git add packages/entities/src/paramSchema.* && git commit -m "feat(entities): JSON-Schema param generation"
```

---

## Task 5: Validation

**Files:** Create `packages/entities/src/validate.ts`; Test: `packages/entities/src/validate.test.ts`

- [ ] **Step 1: Write the failing test `src/validate.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { validateInput } from "./validate.js";
import { ToolError } from "@open-leo/core";
import type { EntitySchema } from "./types.js";

const schema: EntitySchema = {
  name: "contact",
  fields: {
    name: { type: "string", required: true },
    age: { type: "number" },
    stage: { type: "enum", enumValues: ["lead", "customer"] },
    nickname: { type: "string", validate: (v) => (typeof v === "string" && v.length <= 10 ? null : "too long") },
  },
};

describe("validateInput", () => {
  it("passes a valid create payload (returns a cleaned object)", () => {
    const out = validateInput(schema, { name: "Ada", age: 30, stage: "lead" }, { mode: "create" });
    expect(out).toEqual({ name: "Ada", age: 30, stage: "lead" });
  });
  it("throws ToolError when a required field is missing on create", () => {
    expect(() => validateInput(schema, { age: 1 }, { mode: "create" })).toThrow(ToolError);
  });
  it("does NOT require fields on update", () => {
    expect(validateInput(schema, { age: 2 }, { mode: "update" })).toEqual({ age: 2 });
  });
  it("rejects a bad enum value and a wrong type and a failed custom validator", () => {
    expect(() => validateInput(schema, { name: "x", stage: "nope" }, { mode: "create" })).toThrow(/stage/);
    expect(() => validateInput(schema, { name: "x", age: "old" }, { mode: "create" })).toThrow(/age/);
    expect(() => validateInput(schema, { name: "x", nickname: "wayyytoolong" }, { mode: "create" })).toThrow(/too long/);
  });
  it("ignores unknown fields", () => {
    expect(validateInput(schema, { name: "x", bogus: 1 }, { mode: "create" })).toEqual({ name: "x" });
  });
});
```

- [ ] **Step 2: Run → FAIL**

- [ ] **Step 3: Write `src/validate.ts`**

```ts
import { ToolError } from "@open-leo/core";
import type { EntitySchema, FieldDef } from "./types.js";

function checkType(name: string, f: FieldDef, value: unknown): void {
  if (value === null || value === undefined) return;
  const fail = (msg: string) => { throw new ToolError(`"${name}" ${msg}.`); };
  switch (f.type) {
    case "number": if (typeof value !== "number" || Number.isNaN(value)) fail("must be a number"); break;
    case "boolean": if (typeof value !== "boolean") fail("must be true or false"); break;
    case "enum": if (!(f.enumValues ?? []).includes(String(value))) fail(`must be one of: ${(f.enumValues ?? []).join(", ")}`); break;
    case "date": if (typeof value !== "string" || Number.isNaN(Date.parse(value))) fail("must be an ISO date"); break;
    default: if (typeof value !== "string") fail("must be a string");
  }
}

export function validateInput(
  schema: EntitySchema,
  input: Record<string, unknown>,
  opts: { mode: "create" | "update" },
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, f] of Object.entries(schema.fields)) {
    const present = Object.prototype.hasOwnProperty.call(input, name);
    if (!present) {
      if (opts.mode === "create" && f.required) throw new ToolError(`"${name}" is required.`);
      continue;
    }
    const value = input[name];
    checkType(name, f, value);
    if (f.validate) {
      const msg = f.validate(value);
      if (msg) throw new ToolError(`"${name}": ${msg}.`);
    }
    out[name] = value;
  }
  return out;
}
```

- [ ] **Step 4: Run → PASS; commit**

```bash
git add packages/entities/src/validate.* && git commit -m "feat(entities): input validation -> ToolError"
```

---

## Task 6: PII masking

**Files:** Create `packages/entities/src/mask.ts`; Test: `packages/entities/src/mask.test.ts`

- [ ] **Step 1: Write the failing test `src/mask.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { maskRecord } from "./mask.js";
import type { EntitySchema } from "./types.js";

const schema: EntitySchema = {
  name: "contact",
  fields: {
    name: { type: "string" },
    email: { type: "string", pii: true, readableRoles: ["admin"] },
    phone: { type: "string", pii: true },           // no readableRoles → masked for everyone
  },
};

describe("maskRecord", () => {
  it("masks pii unless the role may read it", () => {
    const row = { id: "1", name: "Ada", email: "a@x.com", phone: "0700" };
    expect(maskRecord(schema, row, "viewer")).toEqual({ id: "1", name: "Ada", email: "•••", phone: "•••" });
    expect(maskRecord(schema, row, "admin")).toEqual({ id: "1", name: "Ada", email: "a@x.com", phone: "•••" });
  });
  it("leaves non-pii rows untouched and tolerates missing fields", () => {
    expect(maskRecord(schema, { id: "2", name: "Bo" }, "viewer")).toEqual({ id: "2", name: "Bo" });
  });
});
```

- [ ] **Step 2: Run → FAIL**

- [ ] **Step 3: Write `src/mask.ts`**

```ts
import type { EntitySchema } from "./types.js";

export const MASK = "•••";

/** Returns a shallow copy with PII fields replaced by MASK unless `role` is in
 *  that field's readableRoles. PII with no readableRoles is masked for everyone. */
export function maskRecord(schema: EntitySchema, record: Record<string, unknown>, role: string): Record<string, unknown> {
  const out: Record<string, unknown> = { ...record };
  for (const [name, f] of Object.entries(schema.fields)) {
    if (!f.pii) continue;
    if (!(name in out)) continue;
    const allowed = (f.readableRoles ?? []).includes(role);
    if (!allowed) out[name] = MASK;
  }
  return out;
}

export function maskRows(schema: EntitySchema, rows: Record<string, unknown>[], role: string): Record<string, unknown>[] {
  return rows.map((r) => maskRecord(schema, r, role));
}
```

- [ ] **Step 4: Run → PASS; commit**

```bash
git add packages/entities/src/mask.* && git commit -m "feat(entities): role-aware PII masking"
```

---

## Task 7: The generator — `defineEntity`

**Files:** Create `packages/entities/src/defineEntity.ts`; Test: `packages/entities/src/defineEntity.test.ts`

This is the payload: turn a schema + data source into role-gated `LeoToolDef[]` whose mutations preview a real field diff and execute only after approval.

- [ ] **Step 1: Write the failing test `src/defineEntity.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { defineEntity } from "./defineEntity.js";
import { MASK } from "./mask.js";
import type { EntitySchema, EntityDataSource } from "./types.js";

const schema: EntitySchema = {
  name: "contact",
  fields: {
    name: { type: "string", required: true },
    email: { type: "string", pii: true, readableRoles: ["admin"] },
    stage: { type: "enum", enumValues: ["lead", "customer"], filterable: true },
  },
  readRoles: ["admin", "viewer"],
  mutateRoles: ["admin"],
};

function memSource(seed: Record<string, unknown>[] = []): EntityDataSource {
  const rows = new Map(seed.map((r) => [String(r.id), { ...r }]));
  let n = seed.length;
  return {
    async search() { return { rows: [...rows.values()], total: rows.size }; },
    async get(id) { return rows.get(id) ?? null; },
    async create(input) { const id = `c${++n}`; const row = { id, ...input }; rows.set(id, row); return row; },
    async update(id, patch) { const row = { ...rows.get(id), ...patch, id }; rows.set(id, row); return row; },
    async delete(id) { rows.delete(id); },
  };
}

const auth = (role: string) => ({ userId: "u", role });

describe("defineEntity", () => {
  it("generates the five tools with correct names/kinds/roles", () => {
    const tools = defineEntity(schema, memSource());
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    expect(Object.keys(byName).sort()).toEqual(
      ["create_contact", "delete_contact", "get_contact", "search_contacts", "update_contact"].sort(),
    );
    expect(byName.search_contacts.kind).toBe("read");
    expect(byName.create_contact.kind).toBe("mutate");
    expect(byName.create_contact.allowedRoles).toEqual(["admin"]);
    expect(byName.search_contacts.allowedRoles).toEqual(["admin", "viewer"]);
  });

  it("read tools mask PII by role", async () => {
    const tools = defineEntity(schema, memSource([{ id: "c1", name: "Ada", email: "a@x.com", stage: "lead" }]));
    const search = tools.find((t) => t.name === "search_contacts")!;
    const asViewer = (await search.run!({}, auth("viewer"))) as any;
    expect(asViewer.rows[0].email).toBe(MASK);
    const asAdmin = (await search.run!({}, auth("admin"))) as any;
    expect(asAdmin.rows[0].email).toBe("a@x.com");
  });

  it("create previews a side-effect-free diff and executes only on demand", async () => {
    const src = memSource();
    const tools = defineEntity(schema, src);
    const create = tools.find((t) => t.name === "create_contact")!;
    const { title, preview } = await create.preview!({ name: "Bo", stage: "lead" }, auth("admin"));
    expect(title).toMatch(/contact/i);
    expect(preview.kind).toBe("create");
    expect(preview.after).toMatchObject({ name: "Bo", stage: "lead" });
    expect((await src.search({}, auth("admin"))).total).toBe(0);  // preview did not write
    await create.execute!({ name: "Bo", stage: "lead" }, auth("admin"));
    expect((await src.search({}, auth("admin"))).total).toBe(1);
  });

  it("update preview computes changedFields against the current row", async () => {
    const tools = defineEntity(schema, memSource([{ id: "c1", name: "Ada", stage: "lead" }]));
    const update = tools.find((t) => t.name === "update_contact")!;
    const { preview } = await update.preview!({ id: "c1", stage: "customer" }, auth("admin"));
    expect(preview.kind).toBe("update");
    expect(preview.changedFields).toEqual(["stage"]);
  });

  it("validation errors surface from preview", async () => {
    const tools = defineEntity(schema, memSource());
    const create = tools.find((t) => t.name === "create_contact")!;
    await expect(create.preview!({ stage: "lead" }, auth("admin"))).rejects.toThrow(/name/);
  });

  it("respects disabled capabilities", () => {
    const tools = defineEntity({ ...schema, capabilities: { read: true, search: true } }, memSource());
    expect(tools.map((t) => t.name).sort()).toEqual(["get_contact", "search_contacts"]);
  });
});
```

- [ ] **Step 2: Run → FAIL**

- [ ] **Step 3: Write `src/defineEntity.ts`**

```ts
import { ToolError, type LeoToolDef, type ActionPreview } from "@open-leo/core";
import type { EntitySchema, EntityDataSource, EntityQuery } from "./types.js";
import { toolNames, singularOf, pluralOf } from "./naming.js";
import { createParams, updateParams, searchParams } from "./paramSchema.js";
import { validateInput } from "./validate.js";
import { maskRecord, maskRows } from "./mask.js";

const ALL_CAPS = { read: true, search: true, create: true, update: true, delete: true };

export function defineEntity(schema: EntitySchema, source: EntityDataSource): LeoToolDef[] {
  const names = toolNames(schema);
  const one = singularOf(schema);
  const idField = schema.idField ?? "id";
  const caps = { ...ALL_CAPS, ...(schema.capabilities ?? {}) };
  const readRoles = schema.readRoles;       // undefined → falls back to RolePolicy
  const mutateRoles = schema.mutateRoles;
  const tools: LeoToolDef[] = [];

  const idOf = (rec: Record<string, unknown>) => String(rec[idField]);
  const labelOf = (rec: Record<string, unknown>) =>
    String(rec.name ?? rec.title ?? rec[idField] ?? one);

  if (caps.search) {
    tools.push({
      name: names.search, description: `Search ${pluralOf(schema)}.`, kind: "read",
      ...(readRoles ? { allowedRoles: readRoles } : {}),
      parameters: searchParams(schema),
      run: async (args, auth) => {
        const query: EntityQuery = {
          search: typeof args.search === "string" ? args.search : undefined,
          filters: (args.filters as Record<string, unknown>) ?? undefined,
          limit: typeof args.limit === "number" ? args.limit : 20,
          offset: typeof args.offset === "number" ? args.offset : 0,
        };
        const { rows, total } = await source.search(query, auth);
        return { rows: maskRows(schema, rows, auth.role), total };
      },
    });
  }

  if (caps.read) {
    tools.push({
      name: names.get, description: `Get one ${one} by id.`, kind: "read",
      ...(readRoles ? { allowedRoles: readRoles } : {}),
      parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
      run: async (args, auth) => {
        const row = await source.get(reqId(args), auth);
        return { [one]: row ? maskRecord(schema, row, auth.role) : null };
      },
    });
  }

  if (caps.create) {
    tools.push({
      name: names.create, description: `Create a ${one}.`, kind: "mutate",
      ...(mutateRoles ? { allowedRoles: mutateRoles } : {}),
      parameters: createParams(schema),
      preview: async (args, auth) => {
        const clean = validateInput(schema, args, { mode: "create" });
        const preview: ActionPreview = { kind: "create", summary: `Create ${one}`, after: maskRecord(schema, clean, auth.role) };
        return { title: `Create ${one}`, preview };
      },
      execute: async (args, auth) => {
        const clean = validateInput(schema, args, { mode: "create" });
        const row = await source.create(clean, auth);
        return { [one]: row, id: idOf(row) };
      },
    });
  }

  if (caps.update) {
    tools.push({
      name: names.update, description: `Update a ${one}.`, kind: "mutate",
      ...(mutateRoles ? { allowedRoles: mutateRoles } : {}),
      parameters: updateParams(schema),
      preview: async (args, auth) => {
        const id = reqId(args);
        const before = await source.get(id, auth);
        if (!before) throw new ToolError(`No ${one} "${id}".`);
        const patch = validateInput(schema, args, { mode: "update" });
        const after = { ...before, ...patch };
        const changedFields = Object.keys(patch).filter((k) => before[k] !== (patch as Record<string, unknown>)[k]);
        const preview: ActionPreview = {
          kind: "update", summary: `Update ${one} "${labelOf(before)}"`,
          before: maskRecord(schema, before, auth.role), after: maskRecord(schema, after, auth.role), changedFields,
        };
        return { title: `Update ${one}`, preview };
      },
      execute: async (args, auth) => {
        const id = reqId(args);
        const patch = validateInput(schema, args, { mode: "update" });
        const row = await source.update(id, patch, auth);
        return { [one]: row };
      },
    });
  }

  if (caps.delete) {
    tools.push({
      name: names.delete, description: `Delete a ${one} by id.`, kind: "mutate",
      ...(mutateRoles ? { allowedRoles: mutateRoles } : {}),
      parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
      preview: async (args, auth) => {
        const id = reqId(args);
        const before = await source.get(id, auth);
        if (!before) throw new ToolError(`No ${one} "${id}".`);
        const preview: ActionPreview = { kind: "delete", summary: `Delete ${one} "${labelOf(before)}"`, before: maskRecord(schema, before, auth.role) };
        return { title: `Delete ${one}`, preview };
      },
      execute: async (args, auth) => { await source.delete(reqId(args), auth); return { deleted: true }; },
    });
  }

  return tools;
}

function reqId(args: Record<string, unknown>): string {
  const v = args.id;
  if (typeof v !== "string" || !v.trim()) throw new ToolError(`"id" is required.`);
  return v.trim();
}

/** Flatten several entity definitions into one tool catalog for the registry. */
export function buildEntityTools(defs: Array<{ schema: EntitySchema; source: EntityDataSource }>): LeoToolDef[] {
  return defs.flatMap((d) => defineEntity(d.schema, d.source));
}
```

- [ ] **Step 4: Run → PASS** (`pnpm vitest run packages/entities/src/defineEntity.test.ts`)

- [ ] **Step 5: Commit**

```bash
git add packages/entities/src/defineEntity.* && git commit -m "feat(entities): generate confirm-then-execute tools from a schema"
```

---

## Task 8: Public API + build

**Files:** Modify `packages/entities/src/index.ts`

- [ ] **Step 1: Write `src/index.ts`**

```ts
export * from "./types.js";
export { toolNames, singularOf, pluralOf } from "./naming.js";
export { createParams, updateParams, searchParams } from "./paramSchema.js";
export { validateInput } from "./validate.js";
export { maskRecord, maskRows, MASK } from "./mask.js";
export { defineEntity, buildEntityTools } from "./defineEntity.js";
```

- [ ] **Step 2: Typecheck + build + full suite**

Run: `pnpm --filter @open-leo/entities run typecheck && pnpm --filter @open-leo/entities run build && pnpm vitest run packages/entities`
Expected: no type errors; `dist/index.js` + `.d.ts`; all entities tests green.

- [ ] **Step 3: Commit**

```bash
git add packages/entities && git commit -m "feat(entities): export public API and build"
```

---

## Task 9: Prove it — migrate the demo's Notes tools to the registry

**Files:** Modify `examples/demo/src/notesTools.ts` (add an entity-based variant); Modify `examples/demo/src/server.ts`; Modify `examples/demo/package.json` (add `@open-leo/entities`); Test: extend `examples/demo/src/notesTools.test.ts`

Goal: replace the five hand-written Notes `LeoToolDef`s with a single `EntitySchema` + an `EntityDataSource` over the existing `createNotesDb()`, demonstrating the LOC reduction and that behavior is unchanged.

- [ ] **Step 1: Add the dep** — in `examples/demo/package.json` add `"@open-leo/entities": "workspace:*"` to dependencies. Run `pnpm install`.

- [ ] **Step 2: Write the failing test** (append to `examples/demo/src/notesTools.test.ts`)

```ts
import { createNotesEntityTools, createNotesDb } from "./notesTools.js";

describe("notes entity tools", () => {
  it("exposes the five generated tools and creates via execute", async () => {
    const db = createNotesDb();
    const tools = createNotesEntityTools(db);
    expect(tools.map((t) => t.name).sort()).toEqual(
      ["create_note", "delete_note", "get_note", "search_notes", "update_note"].sort(),
    );
    const create = tools.find((t) => t.name === "create_note")!;
    await create.execute!({ title: "Groceries" }, { userId: "u", role: "admin" });
    expect(db.list()).toHaveLength(1);
  });
});
```

- [ ] **Step 3: Run → FAIL** (`createNotesEntityTools` not exported)

- [ ] **Step 4: Implement `createNotesEntityTools` in `examples/demo/src/notesTools.ts`**

Add (keep the existing `createNotesDb`; you may keep or remove the old hand-written `createNotesTools`):

```ts
import { defineEntity, type EntitySchema, type EntityDataSource } from "@open-leo/entities";
import type { LeoToolDef } from "@open-leo/core";

const noteSchema: EntitySchema = {
  name: "note", plural: "notes",
  fields: {
    title: { type: "string", required: true, filterable: true },
    body: { type: "text" },
  },
  readRoles: ["admin", "viewer"],
  mutateRoles: ["admin"],
};

export function createNotesEntityTools(db: ReturnType<typeof createNotesDb>): LeoToolDef[] {
  const source: EntityDataSource = {
    async search() { const rows = db.list(); return { rows, total: rows.length }; },
    async get(id) { return db.get(id) ?? null; },
    async create(input) { return db.create({ title: String(input.title), body: String(input.body ?? "") }); },
    async update(id, patch) { return db.update(id, patch as Partial<{ title: string; body: string }>); },
    async delete(id) { db.remove(id); },
  };
  return defineEntity(noteSchema, source);
}
```

- [ ] **Step 5: Switch the server to the generated tools** — in `examples/demo/src/server.ts` replace `createNotesTools(db)` with `createNotesEntityTools(db)` in the `createToolRegistry(...)` call (update the import).

- [ ] **Step 6: Run + typecheck**

Run: `pnpm vitest run examples/demo && pnpm --filter @open-leo/demo run typecheck`
Expected: PASS; no type errors.

- [ ] **Step 7: Commit**

```bash
git add examples/demo && git commit -m "feat(demo): drive Notes via @open-leo/entities (schema instead of hand-written tools)"
```

---

## Task 10: Docs + full verification

**Files:** Create `packages/entities/README.md`; Modify root `README.md` (package table + a short "auto-generate tools from a schema" section)

- [ ] **Step 1: Write `packages/entities/README.md`** — document `EntitySchema`, `FieldDef` (incl. `pii`/`readableRoles`, `validate`, `filterable`), the `EntityDataSource` seam, `defineEntity`/`buildEntityTools`, and a complete copy-paste example (the Notes entity). Note PII fields are masked by default unless a role is granted via `readableRoles`.

- [ ] **Step 2: Update root `README.md`** — add `@open-leo/entities` to the Packages table (“Describe entities once; get role-gated, confirm-then-execute CRUD/search tools generated for any CRM”), and add a short subsection under "Adding a tool" showing `defineEntity(schema, dataSource)` as the zero-boilerplate path for CRMs.

- [ ] **Step 3: Full-repo gate**

Run: `pnpm run typecheck && pnpm run build && pnpm run test`
Expected: every package typechecks and builds; the whole Vitest suite passes (existing 31 + the new entities tests + the new demo test).

- [ ] **Step 4: No-traces check still clean**

Run: `grep -rniE "enquirykey|neondatabase|clerk|lettings" --include="*.ts" --include="*.tsx" packages examples | grep -v "/dist/"` → no matches.

- [ ] **Step 5: Commit**

```bash
git add README.md packages/entities/README.md && git commit -m "docs(entities): document schema-driven tool generation"
```

---

## Self-review (author)

- **Spec coverage:** schema declaration → Task 2; tool-name derivation → Task 3; model-facing params → Task 4; validation → Task 5; PII masking → Task 6; the generator with confirm-then-execute previews/diffs/role-gating → Task 7; aggregation/exports → Task 8; real-world proof + LOC reduction → Task 9; docs + full gate → Task 10.
- **Placeholder scan:** no TBD/TODO; every code step has complete code; the only prose-only steps are the two READMEs (Task 10), which are documentation by nature.
- **Type consistency:** `EntitySchema`, `FieldDef`, `EntityDataSource`, `EntityQuery` are defined in Task 2 and used unchanged in Tasks 4–9; generated tools conform to core's `LeoToolDef`/`ActionPreview`; `defineEntity`/`buildEntityTools`/`maskRecord`/`validateInput`/`toolNames` names match across tasks and the index.
- **Confirm-then-execute integrity:** generated mutate tools only `validate` + build an `ActionPreview` in `preview` (the create test asserts `preview` does not write); `execute` re-validates before calling the data source. The core loop and approval handler are untouched — this only adds tools.
- **Scope:** Phase 1 is one coherent package + a demo migration; Phases 2–8 are explicitly deferred to their own plans.
- **Decision (flag for reviewer):** PII fields with no `readableRoles` are masked for *all* roles by default (safe default). Builders opt specific roles in. Matches the spec's "masked by default."
```
</content>
