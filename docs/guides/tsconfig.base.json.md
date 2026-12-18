# `tsconfig.base.json` Guide

**File:** [`tsconfig.base.json`](../../tsconfig.base.json)

## Purpose
Provides a shared, strict TypeScript compiler baseline extended by `apps/api` and `packages/*`.

## Why These Compiler Flags Matter
- **`target: "ES2022"` & `module: "NodeNext"`**: Matches modern Node.js 20+ ESM/module resolution rules cleanly.
- **`strict: true`**: Enables all core type-safety checks (`strictNullChecks`, `noImplicitAny`, etc.).
- **`noUncheckedIndexedAccess: true`**: Accessing `array[0]` or `record[key]` yields `T | undefined`, forcing explicit bounds checks and preventing subtle runtime `TypeError` crashes.
- **`exactOptionalPropertyTypes: true`**: Distinguishes between a missing optional property and one explicitly set to `undefined`—especially important for PATCH endpoints and Prisma partial updates.
- **`declaration` & `sourceMap`**: Generates `.d.ts` type definitions and source maps so stack traces point to original `.ts` lines.
