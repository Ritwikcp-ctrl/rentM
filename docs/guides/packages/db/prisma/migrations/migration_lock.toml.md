# `packages/db/prisma/migrations/migration_lock.toml` Guide

**File:** [`packages/db/prisma/migrations/migration_lock.toml`](../../../../../../packages/db/prisma/migrations/migration_lock.toml)

## Purpose
Records the database provider (`sqlite`) used when generating Prisma SQL migrations.

## Why It Matters
Prisma checks this file before running or creating migrations so SQLite migrations cannot accidentally be mixed with another database provider. It must be committed to version control and never edited manually.
