# `packages/db/package.json` Guide

**File:** [`packages/db/package.json`](../../../../packages/db/package.json)

## Purpose
Defines the `@compute/db` workspace package, exposing the generated Prisma Client and database helpers to `apps/api` and background workers.

## Key Configuration Explained
- **`"type": "module"` & `"exports"`**: Publishes native ESM entrypoints (`./dist/index.js`) and TypeScript declarations (`./dist/index.d.ts`) matching `tsconfig.base.json`'s `NodeNext` module resolution.
- **`generate`**: Runs `prisma generate` to produce typed TypeScript models and query builders in `node_modules/@prisma/client`.
- **`migrate` / `migrate:deploy` / `migrate:status`**: Uses `dotenv-cli` (`dotenv -e ../../.env --`) so Prisma CLI commands executed inside `packages/db` load `DATABASE_URL` (`file:./dev.db`) from the root `.env` file.
- **`build` & `typecheck`**: Compiles `src/` into `dist/` and typechecks both `src/` and `test/` with strict TypeScript flags.
- **`test`**: Compiles the package and runs the Prisma/SQLite integration suite using Node's built-in `node --test` runner.
