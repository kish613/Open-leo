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
