# Compute Network (Distributed Compute Marketplace)

A distributed computing marketplace connecting **Providers** (sharing underutilized CPU/GPU/RAM) with **Consumers** (running isolated remote workloads).

## Architecture Overview

- **Control Plane (`apps/api`, `packages/db`)**: Node.js + TypeScript + Express modular monolith backed by **Prisma ORM** (SQLite locally, zero external database server required) and an in-process job scheduler.
- **Frontend (`apps/web`)**: Unified Next.js + React + Tailwind CSS + shadcn/ui marketplace & dashboards.
- **Worker Agent (`agent/`)**: Standalone TypeScript/Node.js worker daemon handling hardware discovery, outbound heartbeats, resource limits, and allowlisted sandboxed command execution.
- **Data Plane (`storage/`)**: Local filesystem artifact storage during development (replaceable with S3-compatible object storage later).

## Documentation

Every code and configuration file has a companion guide in [`docs/guides/`](./docs/guides/) explaining its purpose, design decisions, and details.

## Quick Start (Zero-Docker Local Setup)

1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
2. Install dependencies, generate the Prisma client, and initialize the local SQLite database:
   ```bash
   npm install
   npm run db:generate
   npm run db:migrate -- --name init
   ```
3. Run tests and typechecks:
   ```bash
   npm run typecheck
   npm test
   ```
