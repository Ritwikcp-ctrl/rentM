-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_HardwareSpec" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "workerId" TEXT NOT NULL,
    "cpuModel" TEXT NOT NULL,
    "cpuCores" INTEGER NOT NULL,
    "cpuThreads" INTEGER NOT NULL,
    "ramTotalMb" INTEGER NOT NULL,
    "ramAvailableMb" INTEGER NOT NULL,
    "diskTotalGb" INTEGER NOT NULL,
    "diskAvailableGb" INTEGER NOT NULL,
    "gpuCount" INTEGER NOT NULL DEFAULT 0,
    "gpuModel" TEXT,
    "gpuVramMb" INTEGER,
    "runtimeVersion" TEXT,
    "supportsGvisor" BOOLEAN NOT NULL DEFAULT false,
    "supportsNvidiaRuntime" BOOLEAN NOT NULL DEFAULT false,
    "rawCapabilities" JSONB,
    "reportedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "HardwareSpec_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "Worker" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_HardwareSpec" ("cpuCores", "cpuModel", "cpuThreads", "diskAvailableGb", "diskTotalGb", "gpuCount", "gpuModel", "gpuVramMb", "id", "ramAvailableMb", "ramTotalMb", "rawCapabilities", "reportedAt", "runtimeVersion", "supportsNvidiaRuntime", "updatedAt", "workerId") SELECT "cpuCores", "cpuModel", "cpuThreads", "diskAvailableGb", "diskTotalGb", "gpuCount", "gpuModel", "gpuVramMb", "id", "ramAvailableMb", "ramTotalMb", "rawCapabilities", "reportedAt", "runtimeVersion", "supportsNvidiaRuntime", "updatedAt", "workerId" FROM "HardwareSpec";
DROP TABLE "HardwareSpec";
ALTER TABLE "new_HardwareSpec" RENAME TO "HardwareSpec";
CREATE UNIQUE INDEX "HardwareSpec_workerId_key" ON "HardwareSpec"("workerId");
CREATE TABLE "new_Job" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "consumerId" TEXT NOT NULL,
    "offerId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "jobType" TEXT NOT NULL DEFAULT 'OFFLINE_BATCH',
    "imageRef" TEXT NOT NULL,
    "command" JSONB NOT NULL,
    "envVars" JSONB,
    "egressAllowlist" JSONB,
    "inputArtifactUris" JSONB,
    "outputArtifactUris" JSONB,
    "cpuCoresLimit" INTEGER NOT NULL,
    "ramMbLimit" INTEGER NOT NULL,
    "diskGbLimit" INTEGER NOT NULL,
    "pidsLimit" INTEGER NOT NULL DEFAULT 64,
    "ioMaxBps" INTEGER,
    "gpuCountLimit" INTEGER NOT NULL DEFAULT 0,
    "timeoutSec" INTEGER NOT NULL DEFAULT 3600,
    "deterministic" BOOLEAN NOT NULL DEFAULT false,
    "redundancyCount" INTEGER NOT NULL DEFAULT 1,
    "verifiedOutputSha256" TEXT,
    "maxBudgetCents" BIGINT NOT NULL,
    "exitCode" INTEGER,
    "outputSummary" TEXT,
    "errorMessage" TEXT,
    "queuedAt" DATETIME,
    "startedAt" DATETIME,
    "finishedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Job_consumerId_fkey" FOREIGN KEY ("consumerId") REFERENCES "ConsumerProfile" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Job_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "ResourceOffer" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Job" ("command", "consumerId", "cpuCoresLimit", "createdAt", "diskGbLimit", "envVars", "errorMessage", "exitCode", "finishedAt", "gpuCountLimit", "id", "imageRef", "maxBudgetCents", "offerId", "outputSummary", "queuedAt", "ramMbLimit", "startedAt", "status", "timeoutSec", "updatedAt") SELECT "command", "consumerId", "cpuCoresLimit", "createdAt", "diskGbLimit", "envVars", "errorMessage", "exitCode", "finishedAt", "gpuCountLimit", "id", "imageRef", "maxBudgetCents", "offerId", "outputSummary", "queuedAt", "ramMbLimit", "startedAt", "status", "timeoutSec", "updatedAt" FROM "Job";
DROP TABLE "Job";
ALTER TABLE "new_Job" RENAME TO "Job";
CREATE INDEX "Job_consumerId_status_idx" ON "Job"("consumerId", "status");
CREATE INDEX "Job_status_createdAt_idx" ON "Job"("status", "createdAt");
CREATE TABLE "new_JobAssignment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "jobId" TEXT NOT NULL,
    "workerId" TEXT NOT NULL,
    "fencingToken" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'OFFERED',
    "leaseExpiresAt" DATETIME NOT NULL,
    "claimedAt" DATETIME,
    "completedAt" DATETIME,
    "exitCode" INTEGER,
    "billableSeconds" INTEGER NOT NULL DEFAULT 0,
    "outputSha256" TEXT,
    "outputSummary" TEXT,
    "runtimeUsed" TEXT,
    "failureReason" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "JobAssignment_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "JobAssignment_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "Worker" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_JobAssignment" ("claimedAt", "completedAt", "createdAt", "failureReason", "fencingToken", "id", "jobId", "leaseExpiresAt", "status", "updatedAt", "workerId") SELECT "claimedAt", "completedAt", "createdAt", "failureReason", "fencingToken", "id", "jobId", "leaseExpiresAt", "status", "updatedAt", "workerId" FROM "JobAssignment";
DROP TABLE "JobAssignment";
ALTER TABLE "new_JobAssignment" RENAME TO "JobAssignment";
CREATE INDEX "JobAssignment_workerId_status_idx" ON "JobAssignment"("workerId", "status");
CREATE INDEX "JobAssignment_status_leaseExpiresAt_idx" ON "JobAssignment"("status", "leaseExpiresAt");
CREATE UNIQUE INDEX "JobAssignment_jobId_fencingToken_key" ON "JobAssignment"("jobId", "fencingToken");
CREATE TABLE "new_Worker" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "providerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "hostname" TEXT,
    "os" TEXT,
    "arch" TEXT,
    "agentVersion" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OFFLINE',
    "missedHeartbeats" INTEGER NOT NULL DEFAULT 0,
    "lastHeartbeatAt" DATETIME,
    "enrolledAt" DATETIME,
    "wgPublicKey" TEXT,
    "wgTunnelIp" TEXT,
    "wgLastHandshakeAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Worker_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "ProviderProfile" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_Worker" ("agentVersion", "arch", "createdAt", "enrolledAt", "hostname", "id", "lastHeartbeatAt", "name", "os", "providerId", "status", "updatedAt", "wgLastHandshakeAt", "wgPublicKey", "wgTunnelIp") SELECT "agentVersion", "arch", "createdAt", "enrolledAt", "hostname", "id", "lastHeartbeatAt", "name", "os", "providerId", "status", "updatedAt", "wgLastHandshakeAt", "wgPublicKey", "wgTunnelIp" FROM "Worker";
DROP TABLE "Worker";
ALTER TABLE "new_Worker" RENAME TO "Worker";
CREATE INDEX "Worker_providerId_idx" ON "Worker"("providerId");
CREATE INDEX "Worker_status_lastHeartbeatAt_idx" ON "Worker"("status", "lastHeartbeatAt");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
