# Compute Network — Architecture Overview

## 1. Control Plane vs. Data Plane
- **Control Plane (`apps/api`, `packages/db`)**:
  Handles authentication, worker enrollment, heartbeats, hardware inventory, job state transitions, scheduling, artifact transfer coordination, and double-entry billing using **Prisma ORM** over a local SQLite database (`file:./dev.db`).
- **Data Plane (`agent/`, `storage/`)**:
  Handles input datasets, sandboxed workload execution on provider machines, log uploads, and output artifacts.

## 2. Core Design Rules
1. **Modular Monolith First**: `apps/api` houses all backend domain modules (`auth`, `workers`, `resources`, `jobs`, `scheduler`, `billing`) in one codebase with zero external infrastructure services required locally.
2. **Outbound-Only Agent Networking**: Provider machines sit behind consumer NATs; the TypeScript worker agent initiates all connections outbound and never opens inbound ports.
3. **Least Privilege & Resource Isolation**: Strict allowlisted runtime commands, environment isolation, CPU/RAM limits, and hard execution timeouts.
4. **Prisma ORM as Source of Truth**: Authoritative job states, fencing tokens (`JobAssignment`), and double-entry financial records live in the Prisma-managed database.
