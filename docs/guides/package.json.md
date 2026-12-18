# `package.json` Guide

**File:** [`package.json`](../../package.json)

## Purpose
Configures the root **npm workspace** monorepo so TypeScript packages (`apps/*` and `packages/*`) can share local code without publishing packages to npm.

## Key Configuration Explained
- **`"private": true`**: Required by npm workspaces; prevents accidentally publishing the root monorepo package.
- **`"workspaces": ["apps/*", "packages/*", "agent"]`**: Tells npm to link packages like `@compute/db`, `@compute/shared-types`, `@compute/validation`, and `@compute/agent` locally inside the root `node_modules/`.
- **`"engines"`**: Documents the minimum Node.js (`>=20`) and npm (`>=10`) versions expected.
- **Root Scripts**:
  - `db:generate` / `db:migrate`: Delegates Prisma generation and SQLite migrations to the `@compute/db` workspace.
  - `build` / `typecheck` / `test`: Runs those scripts across every workspace that defines them (`--if-present` prevents failure if a workspace hasn't added a script yet).
