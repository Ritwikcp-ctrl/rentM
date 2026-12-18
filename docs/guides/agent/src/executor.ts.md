# `agent/src/executor.ts` Guide

**File:** [`agent/src/executor.ts`](../../../../agent/src/executor.ts)

## Purpose
Runs allowlisted job binaries (`node`, `python3`, `python`, `echo`) without shell expansion (`shell: false`), inside an isolated per-job temp directory pre-populated with any `INPUT` files, collects files written to `out/` as `OUTPUT` artifacts, and enforces a hard `SIGKILL` timeout.
