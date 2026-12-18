# `apps/web/next.config.ts` Guide

**File:** [`apps/web/next.config.ts`](../../../../apps/web/next.config.ts)

## Purpose
Configures Next.js to transpile the local `@compute/shared-types` and `@compute/validation` monorepo packages and pins `outputFileTracingRoot` to the workspace root so unrelated lockfiles outside the repository do not trigger root-inference warnings.
