# Stream E — npm Release Pipeline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the six `@open-leo/*` packages publish-ready and add a CI-driven Changesets release pipeline with npm provenance — **without publishing anything**. First publish stays a deliberate, documented later step.

**Architecture:** Per-package publish metadata (`publishConfig`, `repository`, LICENSE/NOTICE in tarball) + a Changesets config + two GitHub Actions workflows (CI gate + release) + `RELEASING.md`/`SECURITY.md`. A vitest "publish-readiness" meta-test enforces the package invariants so a future package can't silently ship misconfigured.

**Tech Stack:** pnpm 9.12.3 workspaces, Changesets, GitHub Actions, Vitest, Node ESM.

**Spec:** `docs/superpowers/specs/2026-06-26-stream-e-release-pipeline-design.md`

**Invariants:** Nothing is published. No runtime/safety code touched. Existing build/test behavior unchanged except added metadata + the meta-test. `examples/demo` stays private. Provenance is gated on the repo being public (documented, not enforced here).

**Repo:** `github.com/kish613/Open-leo` (currently PRIVATE).

**Commands (from repo root):** single test `pnpm exec vitest run <file>`; full suite `pnpm run test`; build `pnpm run build`. Commit trailer on every commit:
```
Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
```

---

## Task 1: Publish-readiness meta-test (TDD anchor)

**Files:**
- Create: `tools/publish-readiness.test.ts`
- Create: `tools/vitest.config.ts`
- Modify: `vitest.workspace.ts`

- [ ] **Step 1: Wire a `tools` vitest project**

Create `tools/vitest.config.ts`:
```ts
import { defineConfig } from "vitest/config";
export default defineConfig({ test: { include: ["*.test.ts"] } });
```

Replace `vitest.workspace.ts` contents with:
```ts
export default ["packages/*", "examples/*", "tools"];
```

- [ ] **Step 2: Write the failing meta-test** — create `tools/publish-readiness.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const packagesDir = fileURLToPath(new URL("../packages", import.meta.url));
const dirs = readdirSync(packagesDir).filter((d) => existsSync(join(packagesDir, d, "package.json")));

function readPkg(dir: string) {
  return JSON.parse(readFileSync(join(packagesDir, dir, "package.json"), "utf8"));
}

describe("publish readiness", () => {
  for (const dir of dirs) {
    const p = readPkg(dir);
    if (p.private) continue;
    describe(p.name, () => {
      it("is scoped under @open-leo and versioned", () => {
        expect(p.name.startsWith("@open-leo/")).toBe(true);
        expect(typeof p.version).toBe("string");
      });
      it("publishes publicly with provenance", () => {
        expect(p.publishConfig?.access).toBe("public");
        expect(p.publishConfig?.provenance).toBe(true);
      });
      it("declares repository pointing at the monorepo subdir", () => {
        expect(String(p.repository?.url)).toContain("github.com/kish613/Open-leo");
        expect(p.repository?.directory).toBe(`packages/${dir}`);
      });
      it("ships license + attribution in the tarball", () => {
        expect(p.license).toBe("Apache-2.0");
        expect(p.files).toContain("LICENSE");
        expect(p.files).toContain("NOTICE");
      });
    });
  }
});

describe("examples/demo", () => {
  it("is private (never published)", () => {
    const demo = JSON.parse(
      readFileSync(fileURLToPath(new URL("../examples/demo/package.json", import.meta.url)), "utf8"),
    );
    expect(demo.private).toBe(true);
  });
});
```

- [ ] **Step 3: Run it to verify it FAILS** — `pnpm exec vitest run tools/publish-readiness.test.ts`
Expected: the `@open-leo/*` package assertions FAIL (no `publishConfig`/`repository`, `files` lacks LICENSE/NOTICE). The `examples/demo` test passes (already private).

- [ ] **Step 4: Commit**
```bash
git add tools/publish-readiness.test.ts tools/vitest.config.ts vitest.workspace.ts
git commit -m "test(release): add publish-readiness meta-test (failing) + tools vitest project

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 2: Add publish metadata to all 6 packages

**Files (modify each):** `packages/core/package.json`, `packages/transport-ai-sdk/package.json`, `packages/store-postgres/package.json`, `packages/store-memory/package.json`, `packages/server/package.json`, `packages/react/package.json`

- [ ] **Step 1: Add fields to each package.json**

To EACH of the six, add these keys (place `description`/`keywords` near `version`; `repository`/`homepage`/`bugs`/`publishConfig` anywhere top-level; update the existing `files` array). Use the per-package `description` and `directory` from the table below. `keywords`, `homepage`, `bugs`, and `publishConfig` are identical for all six:

```jsonc
"description": "<from table>",
"keywords": ["ai", "agents", "llm", "human-in-the-loop", "approval", "open-leo"],
"repository": { "type": "git", "url": "git+https://github.com/kish613/Open-leo.git", "directory": "packages/<dir>" },
"homepage": "https://github.com/kish613/Open-leo#readme",
"bugs": "https://github.com/kish613/Open-leo/issues",
"publishConfig": { "access": "public", "provenance": true }
```

| dir | name | description |
|---|---|---|
| `core` | `@open-leo/core` | `Confirm-then-execute AI agent harness — loop, tool registry, role policy, store & transport interfaces.` |
| `transport-ai-sdk` | `@open-leo/transport-ai-sdk` | `Vercel AI SDK transport for the Open-leo agent harness.` |
| `store-postgres` | `@open-leo/store-postgres` | `Postgres-backed durable approvals & audit store for Open-leo.` |
| `store-memory` | `@open-leo/store-memory` | `In-memory store for Open-leo demos and tests.` |
| `server` | `@open-leo/server` | `Framework-neutral chat handler + Fetch/Express/Vercel SSE adapters for Open-leo.` |
| `react` | `@open-leo/react` | `React hook, chat panel, and approval-card UI for Open-leo.` |

- [ ] **Step 2: Update each `files` array to include LICENSE + NOTICE**

- `core`, `transport-ai-sdk`, `store-memory`, `server`, `react`: `"files": ["dist", "LICENSE", "NOTICE"]`
- `store-postgres`: `"files": ["dist", "src/migrations", "LICENSE", "NOTICE"]`

- [ ] **Step 3: Validate JSON + run the meta-test** — `pnpm exec vitest run tools/publish-readiness.test.ts`
Expected: PASS for all six packages and the demo. (If a JSON parse error occurs, a comma/brace is wrong — fix it.)

- [ ] **Step 4: Commit**
```bash
git add packages/*/package.json
git commit -m "chore(release): add publish metadata to @open-leo packages (publishConfig, repository, license files)

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 3: LICENSE/NOTICE sync script

**Files:**
- Create: `scripts/sync-license.mjs`
- Modify: `.gitignore`

- [ ] **Step 1: Write the sync script** — create `scripts/sync-license.mjs`:

```js
import { copyFileSync, readdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const packagesDir = join(repoRoot, "packages");

for (const name of readdirSync(packagesDir)) {
  const dir = join(packagesDir, name);
  if (!existsSync(join(dir, "package.json"))) continue;
  for (const file of ["LICENSE", "NOTICE"]) {
    copyFileSync(join(repoRoot, file), join(dir, file));
  }
}
console.log("Synced LICENSE + NOTICE into packages/*");
```

- [ ] **Step 2: Git-ignore the generated copies** — append to `.gitignore`:

```
# Generated per-package license copies (see scripts/sync-license.mjs)
packages/*/LICENSE
packages/*/NOTICE
```

- [ ] **Step 3: Run it and verify tarball contents** — from repo root:
```bash
node scripts/sync-license.mjs
pnpm run build
cd packages/core && npm pack --dry-run 2>&1 | grep -E "LICENSE|NOTICE|dist/index.js" ; cd ../..
```
Expected: the dry-run lists `LICENSE`, `NOTICE`, and `dist/index.js`. Confirm `git status` does NOT show the copied `packages/*/LICENSE` or `packages/*/NOTICE` (they're ignored).

- [ ] **Step 4: Commit**
```bash
git add scripts/sync-license.mjs .gitignore
git commit -m "build(release): sync LICENSE+NOTICE into each package tarball

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 4: Changesets setup + root scripts

**Files:**
- Modify: `package.json` (root)
- Create: `.changeset/config.json`, `.changeset/README.md`

- [ ] **Step 1: Add Changesets as a root dev dependency**

Run: `pnpm add -D -w @changesets/cli`
Expected: root `package.json` gains `@changesets/cli` under devDependencies; lockfile updates. (If the registry is unreachable, report BLOCKED.)

- [ ] **Step 2: Initialize, then overwrite the config**

Run: `pnpm exec changeset init` (creates `.changeset/config.json` + `.changeset/README.md`).
Then replace `.changeset/config.json` with:
```json
{
  "$schema": "https://unpkg.com/@changesets/config@3.0.0/schema.json",
  "changelog": "@changesets/cli/changelog",
  "commit": false,
  "fixed": [],
  "linked": [],
  "access": "public",
  "baseBranch": "main",
  "updateInternalDependencies": "patch",
  "ignore": ["@open-leo/demo"]
}
```

- [ ] **Step 3: Add `packageManager` + release scripts to root `package.json`**

Add the top-level field `"packageManager": "pnpm@9.12.3"`, and add these three scripts to the existing `scripts` block (keep build/typecheck/test/dev):
```jsonc
"changeset": "changeset",
"version": "changeset version",
"release": "node scripts/sync-license.mjs && pnpm build && changeset publish"
```

- [ ] **Step 4: Verify Changesets is happy** — run `pnpm exec changeset status --since=main 2>&1 | head -5`
Expected: it runs without a config error (it may report "No changesets present" — that's fine and intended; we add none here).

- [ ] **Step 5: Run the full suite (nothing should break)** — `pnpm run test`
Expected: green, including the publish-readiness tests.

- [ ] **Step 6: Commit**
```bash
git add package.json pnpm-lock.yaml .changeset
git commit -m "build(release): add Changesets config + release scripts + packageManager

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 5: GitHub Actions workflows (CI + Release)

**Files:**
- Create: `.github/workflows/ci.yml`
- Create: `.github/workflows/release.yml`

- [ ] **Step 1: Write the CI workflow** — create `.github/workflows/ci.yml`:

```yaml
name: CI
on:
  push:
    branches: [main]
  pull_request:
permissions:
  contents: read
jobs:
  build-test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - run: pnpm run typecheck
      - run: pnpm run build
      - run: pnpm run test
```

- [ ] **Step 2: Write the Release workflow** — create `.github/workflows/release.yml`:

```yaml
name: Release
on:
  push:
    branches: [main]
  workflow_dispatch: {}
concurrency:
  group: release
  cancel-in-progress: false
permissions:
  contents: write
  pull-requests: write
  id-token: write
jobs:
  release:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: pnpm
          registry-url: "https://registry.npmjs.org"
      - run: pnpm install --frozen-lockfile
      - run: pnpm run build
      - uses: changesets/action@v1
        with:
          version: pnpm run version
          publish: pnpm run release
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}
```

- [ ] **Step 3: Sanity-check YAML parses**

Run: `node -e "const fs=require('fs');for(const f of ['.github/workflows/ci.yml','.github/workflows/release.yml']){fs.readFileSync(f,'utf8')};console.log('files present & readable')"`
Expected: prints "files present & readable". (Full YAML validity is exercised by GitHub when a remote runs it; there is no local action runner.)

- [ ] **Step 4: Commit**
```bash
git add .github/workflows/ci.yml .github/workflows/release.yml
git commit -m "ci(release): add CI gate + Changesets release workflow (provenance via OIDC)

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 6: SECURITY.md + RELEASING.md

**Files:**
- Create: `SECURITY.md`
- Create: `RELEASING.md`

- [ ] **Step 1: Write `SECURITY.md`**:

```md
# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in Open-leo, please report it privately.
**Do not open a public issue for security problems.**

- Email: `<SECURITY-CONTACT>`  <!-- maintainer: fill in before going public -->
- Or use GitHub's private vulnerability reporting (Security → Report a vulnerability).

Please include: affected package/version, a description, and reproduction steps if possible.
We aim to acknowledge reports within 5 business days.

## Scope

Open-leo's core guarantee is **confirm-then-execute**: a model can propose any mutation but cannot
change state without a fresh, ownership-/role-/expiry-checked, atomically-claimed, audited human
approval. Reports that demonstrate a bypass of this guarantee are especially valued.

## Supported Versions

Pre-1.0: only the latest published `0.x` line receives fixes.
```

- [ ] **Step 2: Write `RELEASING.md`**:

```md
# Releasing Open-leo

Releases use [Changesets](https://github.com/changesets/changesets). Internal `workspace:*` deps are
resolved to real versions automatically at publish time.

## Everyday flow

1. After a change, add a changeset: `pnpm changeset` — pick the affected packages and bump type, write a
   summary. Commit the generated `.changeset/*.md`.
2. Merge to `main`. The **Release** workflow opens/updates a "Version Packages" PR that bumps versions and
   updates changelogs.
3. Review and merge that PR. CI then runs `pnpm run release` and publishes the bumped packages to npm with
   provenance.

## One-time npm setup (required before the first publish)

1. `npm login` (or create an account at npmjs.com).
2. Create the org: https://www.npmjs.com/org/create → name it **`open-leo`** (free; this only reserves the
   `@open-leo` scope and publishes nothing).
3. Generate an **Automation** access token (npmjs.com → avatar → Access Tokens → Generate New Token →
   Automation).
4. Add it as a GitHub Actions secret named **`NPM_TOKEN`** (repo → Settings → Secrets and variables →
   Actions).

## Public-launch checklist (the deliberate "go public" step)

- [ ] Fill the `<SECURITY-CONTACT>` placeholder in `SECURITY.md`.
- [ ] Make the repo public: `gh repo edit kish613/Open-leo --visibility public`
      (npm **provenance requires a public source repo**; while private, drop `--provenance` or expect the
      publish to fail provenance generation).
- [ ] Complete the one-time npm setup above.
- [ ] Author the first changeset (e.g. `pnpm changeset` → minor for all packages for the `0.1.0` line),
      merge to main, then merge the resulting "Version Packages" PR to publish.

## First-release bootstrap note

For the very first publish you may alternatively run `pnpm run release` locally once (after `npm login`
and creating the org) to push the initial `0.1.0` tarballs, then switch to the CI flow above.
```

- [ ] **Step 3: Commit**
```bash
git add SECURITY.md RELEASING.md
git commit -m "docs(release): add SECURITY.md + RELEASING.md (npm setup & launch checklist)

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 7: Final verification gate

- [ ] **Step 1: Full typecheck + build + test**
```bash
pnpm run typecheck && pnpm run build && pnpm run test
```
Expected: all green; the publish-readiness meta-test passes.

- [ ] **Step 2: Confirm no accidental publish config drift**
```bash
node scripts/sync-license.mjs
for d in core transport-ai-sdk store-postgres store-memory server react; do
  echo "== $d =="; (cd packages/$d && npm pack --dry-run 2>&1 | grep -E "LICENSE|NOTICE" || echo "MISSING LICENSE/NOTICE");
done
```
Expected: every package lists both `LICENSE` and `NOTICE`.

- [ ] **Step 3: Confirm nothing is staged for publish / no secrets committed**
```bash
git status --porcelain
git log --oneline -8
```
Expected: clean tree; the Stream E commits present; no `NPM_TOKEN` or credentials anywhere.

---

## Definition of done

- `pnpm run typecheck && pnpm run build && pnpm run test` all green (publish-readiness meta-test included).
- All 6 packages carry `publishConfig.access=public` + `provenance`, `repository` (+ `directory`), and
  `files` including `LICENSE`/`NOTICE`; `npm pack --dry-run` shows both attribution files.
- `.changeset/config.json` valid (`changeset status` clean), root has `packageManager` + `changeset`/`version`/`release` scripts.
- `.github/workflows/ci.yml` + `release.yml` present; release wired for Changesets + OIDC provenance, inert until a version PR is merged with `NPM_TOKEN` set.
- `SECURITY.md` + `RELEASING.md` present; `examples/demo` still private.
- **Nothing published to npm. No secrets committed.**

## Self-review notes (completed)

- **Spec coverage:** 4a → Task 2; 4b → Task 3; 4c → Task 4; 4d → Task 4; 4e → Task 5 Step 1; 4f → Task 5 Step 2; 4g → Task 1 meta-test asserts demo private (already private, no edit needed); 4h → Task 6 Step 1; 4i → Task 6 Step 2; §5 meta-test → Task 1; §5 pack/status gates → Tasks 3/4/7. No gaps.
- **Type/name consistency:** script `scripts/sync-license.mjs` referenced identically in Task 3, root `release` script (Task 4), and Task 7; secret name `NPM_TOKEN` consistent in release.yml + RELEASING.md; org name `open-leo` consistent.
- **Placeholder scan:** the only `<SECURITY-CONTACT>` / `<from table>` / `<dir>` tokens are deliberate fill-ins resolved by the adjacent table or flagged as maintainer actions — no unresolved plan placeholders.
