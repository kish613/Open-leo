# Stream E — npm Release Pipeline (Design)

> **Program:** Universal-Adoption Roadmap (`2026-06-26-universal-adoption-roadmap-design.md`), Stream E.
> **Status:** Detailed design, ready to convert to an implementation plan.
> **Chosen scope:** **Build the pipeline, DEFER the actual publish.** Nothing is published to npm by this
> work. The repo stays private/pre-release; first publish is a deliberate, documented later step.

## 1. Goal

Make the six `@open-leo/*` packages *publish-ready* and give the repo a one-command, CI-driven release
flow (Changesets + GitHub Actions with npm provenance), **without publishing anything yet**. After this
lands, the first public release is: claim the npm org → add a token secret → flip the repo public → merge
the version PR. Everything else is wired.

## 2. Decisions & hard constraints (grounded)

- **No publish happens in this stream.** The release workflow is present but *inert* until (a) a maintainer
  accumulates changesets and merges the generated "Version Packages" PR, and (b) the `NPM_TOKEN` secret +
  `@open-leo` org exist. Absent those, nothing is pushed to npm.
- **Provenance requires a PUBLIC source repo.** npm generates provenance attestations only for packages
  published from a public repository. Since the first publish is deferred until the repo is flipped public
  (per the launch checklist), provenance will work at that time. If a maintainer ever wants to publish while
  still private, they must drop `--provenance` (documented in `RELEASING.md`).
- **Scoped packages default to restricted.** `@open-leo/*` will publish *private/restricted* unless each
  declares `publishConfig.access = "public"`. This is the #1 silent failure mode and is fixed per package.
- **Provenance needs `repository`.** npm refuses `--provenance` without a `repository` field whose URL matches
  the building repo. All packages gain `repository` (+ `directory`), `homepage`, `bugs`.
- **Apache-2.0 attribution must ship in every tarball.** The README stresses this. Each published package
  tarball must contain `LICENSE` and `NOTICE` (npm only auto-includes a LICENSE that physically sits in the
  package dir; the root one is not enough).
- **pnpm workspace protocol.** Internal deps use `workspace:*`. `changeset publish` replaces these with the
  real version at publish time — no manual handling needed, but the release must run `changeset version`
  before `changeset publish`.
- **`examples/demo` (`@open-leo/demo`) must never publish.** It is set `"private": true` so Changesets and npm
  both skip it. The root package is already `"private": true`.

## 3. Current state

- 6 packages: `core`, `react`, `server`, `store-memory`, `store-postgres`, `transport-ai-sdk` — all `0.1.0`,
  ESM, with `main`/`types`/`exports`/`files:["dist"]`, `author:"kiva"`, `license:"Apache-2.0"`.
- Missing on every package: `publishConfig`, `repository`, `homepage`, `bugs`, `description`, LICENSE/NOTICE
  in `files`.
- Root: no `packageManager`, no release scripts, no `.changeset/`, no `.github/workflows/`. pnpm 9.12.3.
- Repo: `github.com/kish613/Open-leo` (PRIVATE).

## 4. Deliverables

### 4a. Per-package publish metadata

Add to **each of the 6 publishable** package.jsons (NOT root, NOT `examples/demo`):

```jsonc
"description": "<one line — see table>",
"keywords": ["ai", "agents", "llm", "human-in-the-loop", "approval", "open-leo"],
"repository": { "type": "git", "url": "git+https://github.com/kish613/Open-leo.git", "directory": "packages/<dir>" },
"homepage": "https://github.com/kish613/Open-leo#readme",
"bugs": "https://github.com/kish613/Open-leo/issues",
"publishConfig": { "access": "public", "provenance": true },
"files": ["dist", "LICENSE", "NOTICE"]   // store-postgres keeps "src/migrations" too
```

Descriptions:

| dir | name | description |
|---|---|---|
| `core` | `@open-leo/core` | Confirm-then-execute AI agent harness — loop, tool registry, role policy, store & transport interfaces. |
| `transport-ai-sdk` | `@open-leo/transport-ai-sdk` | Vercel AI SDK transport for the Open-leo agent harness. |
| `store-postgres` | `@open-leo/store-postgres` | Postgres-backed durable approvals & audit store for Open-leo. |
| `store-memory` | `@open-leo/store-memory` | In-memory store for Open-leo demos and tests. |
| `server` | `@open-leo/server` | Framework-neutral chat handler + Fetch/Express/Vercel SSE adapters for Open-leo. |
| `react` | `@open-leo/react` | React hook, chat panel, and approval-card UI for Open-leo. |

`store-postgres`'s `files` becomes `["dist", "src/migrations", "LICENSE", "NOTICE"]`.

### 4b. LICENSE + NOTICE in every tarball

A small script `scripts/sync-license.mjs` copies the root `LICENSE` and `NOTICE` into each
`packages/*` directory. The copies are git-ignored (`.gitignore` += `packages/*/LICENSE`,
`packages/*/NOTICE`) and regenerated before pack/publish. Wire it as a prepublish step so the
tarball always carries them (see release script in 4d).

### 4c. Changesets

- Add root devDependency `@changesets/cli` (`-w`).
- `.changeset/config.json`:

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

- `.changeset/README.md` (the default Changesets explainer) is created by `changeset init`.
- **No changeset entries are added in this stream** → the release workflow stays inert (no version PR,
  no publish) until a maintainer authors the first changeset when ready to release.

### 4d. Root package.json additions

```jsonc
"packageManager": "pnpm@9.12.3",
"scripts": {
  // ...existing build/typecheck/test/dev...
  "changeset": "changeset",
  "version": "changeset version",
  "release": "node scripts/sync-license.mjs && pnpm build && changeset publish"
}
```

`changeset publish` only publishes packages whose current version is not yet on npm and for which a
version bump has landed — so it is safe and idempotent.

### 4e. CI workflow — `.github/workflows/ci.yml`

Runs on `pull_request` and `push` to `main`: checkout → setup pnpm + Node 20 → `pnpm install
--frozen-lockfile` → `pnpm run typecheck` → `pnpm run build` → `pnpm run test`. Gates quality so `main`
is always releasable. No secrets, no publish.

### 4f. Release workflow — `.github/workflows/release.yml`

```yaml
name: Release
on:
  push: { branches: [main] }
  workflow_dispatch: {}
concurrency: { group: release, cancel-in-progress: false }
permissions:
  contents: write        # push the version PR / tags
  pull-requests: write   # open the "Version Packages" PR
  id-token: write        # OIDC → npm provenance
jobs:
  release:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20, registry-url: "https://registry.npmjs.org" }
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

Behavior: with **pending changesets**, the action opens/updates a "Version Packages" PR and does NOT
publish. When that PR is **merged** (no pending changesets remain), the action runs `publish`. Until
`NPM_TOKEN` exists and the repo is public, the publish step would fail — so the *effective* gate on going
live is "maintainer merges the version PR after completing npm setup." `workflow_dispatch` lets the
maintainer trigger the first release manually.

### 4g. `examples/demo` privacy

Ensure `examples/demo/package.json` has `"private": true` (add if missing). Confirms demo is never
published and is excluded by the Changesets `ignore`.

### 4h. `SECURITY.md` (template)

Add a root `SECURITY.md` with a responsible-disclosure section and a **`<SECURITY-CONTACT>` placeholder**
for the maintainer's email — flagged in `RELEASING.md` as a required pre-public-launch fill-in. (The
README already promises this file.)

### 4i. `RELEASING.md`

Documents: semver policy; the everyday flow (`pnpm changeset` → commit → merge to main → review the
auto "Version Packages" PR → merge it → CI publishes); the **first-release bootstrap**; and two checklists:

- **npm setup (one-time):** `npm login` → create `open-leo` org at npmjs.com/org/create → generate an
  Automation token → add as the GitHub Actions secret `NPM_TOKEN`.
- **Public-launch checklist:** fill `SECURITY.md` contact → flip repo public (`gh repo edit
  kish613/Open-leo --visibility public`) → confirm provenance prerequisites → author the first changeset
  → merge the version PR.

## 5. Verification / test strategy

A release pipeline is config, so the anchor is an **invariant meta-test** plus manual gates.

1. **Meta-test** `tools/publish-readiness.test.ts` (run by the existing `vitest` workspace): globs every
   `packages/*/package.json`, and for each NON-private package asserts: `name` starts with `@open-leo/`,
   `version` present, `publishConfig.access === "public"`, `repository.url` contains
   `github.com/kish613/Open-leo`, `repository.directory` matches its folder, `license === "Apache-2.0"`,
   and `files` includes `"LICENSE"` and `"NOTICE"`. Also asserts `@open-leo/demo` is `private`. This fails
   loudly if a future package forgets publish metadata.
2. **`changeset status`** runs without error (config is valid).
3. **`npm pack --dry-run`** in each package lists `dist/**`, `LICENSE`, `NOTICE` (and `src/migrations` for
   store-postgres) — confirms tarball contents after `node scripts/sync-license.mjs && pnpm build`.
4. **`pnpm run typecheck && pnpm run build && pnpm run test`** stay green (the meta-test is part of the
   suite; expected count rises from 48 → 49).
5. Optional: the workflow YAML is syntactically valid (no actual run needed; CI will exercise it once a
   remote runs it).

Definition of done: meta-test green; full suite green; `npm pack --dry-run` shows LICENSE+NOTICE in every
publishable tarball; `.changeset/config.json`, `ci.yml`, `release.yml`, `RELEASING.md`, `SECURITY.md`,
`scripts/sync-license.mjs` all present; **no package published**; demo private.

## 6. Invariants

- **No publish, no public exposure** by this stream (consistent with the private/pre-release state).
- Existing build/test/typecheck behavior unchanged except the added meta-test and the new fields/files.
- Safety contract & all runtime code untouched — this is packaging/CI only.

## 7. Out of scope

- The actual first publish; claiming the npm org; creating tokens (all maintainer actions, documented).
- Flipping the GitHub repo public (a deliberate launch decision).
- A docs site / playground (Streams F/G).
