-- AlterTable
ALTER TABLE "Worker" ADD COLUMN "wgLastHandshakeAt" DATETIME;
ALTER TABLE "Worker" ADD COLUMN "wgPublicKey" TEXT;
ALTER TABLE "Worker" ADD COLUMN "wgTunnelIp" TEXT;

-- CreateTable
CREATE TABLE "DiskOffer" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "workerId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "diskGbAllocated" INTEGER NOT NULL,
    "pricePerHourCents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "minDurationSec" INTEGER NOT NULL DEFAULT 3600,
    "maxDurationSec" INTEGER NOT NULL DEFAULT 2592000,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "DiskOffer_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "Worker" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "DiskSliceLease" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "consumerId" TEXT NOT NULL,
    "offerId" TEXT NOT NULL,
    "workerId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PROVISIONING',
    "sizeGb" INTEGER NOT NULL,
    "quotaBytes" BIGINT NOT NULL,
    "usedBytes" BIGINT NOT NULL DEFAULT 0,
    "consumerPublicKey" TEXT NOT NULL,
    "sftpHost" TEXT,
    "sftpPort" INTEGER,
    "sftpUsername" TEXT,
    "sftpRemotePath" TEXT,
    "loopbackPath" TEXT,
    "mountPath" TEXT,
    "maxBudgetCents" BIGINT NOT NULL,
    "heldAmountCents" BIGINT NOT NULL,
    "hourlyRateCents" INTEGER NOT NULL,
    "grossAmountCents" BIGINT NOT NULL DEFAULT 0,
    "platformFeeCents" BIGINT NOT NULL DEFAULT 0,
    "providerNetCents" BIGINT NOT NULL DEFAULT 0,
    "billingStatus" TEXT NOT NULL DEFAULT 'HELD',
    "errorMessage" TEXT,
    "provisionedAt" DATETIME,
    "terminatedAt" DATETIME,
    "expiresAt" DATETIME NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "DiskSliceLease_consumerId_fkey" FOREIGN KEY ("consumerId") REFERENCES "ConsumerProfile" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "DiskSliceLease_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "DiskOffer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "DiskSliceLease_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "Worker" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Transaction" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "walletId" TEXT NOT NULL,
    "jobId" TEXT,
    "diskLeaseId" TEXT,
    "type" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "amountCents" BIGINT NOT NULL,
    "balanceAfterCents" BIGINT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "referenceId" TEXT,
    "description" TEXT,
    "metadata" JSONB,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Transaction_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES "Wallet" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Transaction_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Transaction_diskLeaseId_fkey" FOREIGN KEY ("diskLeaseId") REFERENCES "DiskSliceLease" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Transaction" ("amountCents", "balanceAfterCents", "createdAt", "description", "id", "idempotencyKey", "jobId", "metadata", "referenceId", "status", "type", "updatedAt", "walletId") SELECT "amountCents", "balanceAfterCents", "createdAt", "description", "id", "idempotencyKey", "jobId", "metadata", "referenceId", "status", "type", "updatedAt", "walletId" FROM "Transaction";
DROP TABLE "Transaction";
ALTER TABLE "new_Transaction" RENAME TO "Transaction";
CREATE UNIQUE INDEX "Transaction_idempotencyKey_key" ON "Transaction"("idempotencyKey");
CREATE INDEX "Transaction_walletId_createdAt_idx" ON "Transaction"("walletId", "createdAt");
CREATE INDEX "Transaction_jobId_idx" ON "Transaction"("jobId");
CREATE INDEX "Transaction_diskLeaseId_idx" ON "Transaction"("diskLeaseId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "DiskOffer_workerId_idx" ON "DiskOffer"("workerId");

-- CreateIndex
CREATE INDEX "DiskOffer_status_pricePerHourCents_idx" ON "DiskOffer"("status", "pricePerHourCents");

-- CreateIndex
CREATE INDEX "DiskSliceLease_consumerId_status_idx" ON "DiskSliceLease"("consumerId", "status");

-- CreateIndex
CREATE INDEX "DiskSliceLease_workerId_status_idx" ON "DiskSliceLease"("workerId", "status");
