# `agent/src/credentials.ts` Guide

**File:** [`agent/src/credentials.ts`](../../../../agent/src/credentials.ts)

## Purpose
Reads and writes `credentials.json` (`workerId`, `deviceId`, `deviceSecret`) with strict `0600` file permissions so worker secrets stay private on disk.
