# `.gitignore` Guide

**File:** [`.gitignore`](../../.gitignore)

## Purpose
Prevents sensitive secrets, local SQLite database files, build artifacts, installed dependencies, and OS/IDE noise from being committed to Git.

## Key Sections Explained
1. **`node_modules/`, `dist/`, `build/`, `.next/`**: Reproducible dependencies and build outputs should never live in version control.
2. **`.env`, `.env.local` (while allowing `!.env.example`)**: Protects JWT secrets and local paths. Only the safe template `.env.example` is tracked.
3. **`*.db`, `*.db-journal`, `*.db-shm`, `*.db-wal`, `storage/`**: Keeps local SQLite databases and uploaded job artifacts out of version control.
4. **`agent/bin/`, `credentials.json`, `*.pem`, `*.key`**: Critical for the Go worker agent—ensures compiled binaries and a provider machine's `deviceSecret` (`credentials.json`) are never accidentally pushed to a repo.
5. **`logs/`, `*.log`**: Prevents runtime log files from polluting commits.
