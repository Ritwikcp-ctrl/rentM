# `packages/db/tsconfig.test.json` Guide

**File:** [`packages/db/tsconfig.test.json`](../../../../packages/db/tsconfig.test.json)

## Purpose
Extends `tsconfig.json` to typecheck and compile the integration tests in `packages/db/test/` alongside `src/`.

## Why Separate From `tsconfig.json`?
- Keeps `dist/` clean of compiled test files so `apps/api` only resolves production package exports.
- Outputs compiled test artifacts into `build/` (already ignored by `.gitignore`) while enforcing the exact same strict TypeScript rules on test code.
