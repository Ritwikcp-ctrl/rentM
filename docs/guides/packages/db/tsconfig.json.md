# `packages/db/tsconfig.json` Guide

**File:** [`packages/db/tsconfig.json`](../../../../packages/db/tsconfig.json)

## Purpose
Configures TypeScript compilation for the runtime source of `@compute/db`.

## Key Settings
- **`"extends": "../../tsconfig.base.json"`**: Inherits strict checks (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `NodeNext`).
- **`"rootDir": "src"` & `"outDir": "dist"`**: Emits compiled `.js`, `.d.ts`, and source map files cleanly under `dist/` without including test files in the published workspace artifact.
