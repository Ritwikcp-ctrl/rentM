# `packages/db/prisma/migrations/20261218140334_add_job_output_summary/migration.sql` Guide

**File:** [`packages/db/prisma/migrations/20261218140334_add_job_output_summary/migration.sql`](../../../../../../../packages/db/prisma/migrations/20261218140334_add_job_output_summary/migration.sql)

## Purpose
Adds the nullable `outputSummary` column to the `Job` table so stdout/stderr summaries returned by worker agents are stored directly alongside execution metadata.
