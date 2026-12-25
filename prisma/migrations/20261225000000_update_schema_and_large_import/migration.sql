-- CreateEnum
CREATE TYPE "ImportJobStatus" AS ENUM ('UPLOADED', 'STAGING', 'REVIEW', 'APPLY_QUEUED', 'APPLYING', 'COMPLETED', 'FAILED', 'CANCELLED');

-- DropForeignKey
ALTER TABLE "Category" DROP CONSTRAINT "Category_brandId_fkey";

-- DropForeignKey
ALTER TABLE "Product" DROP CONSTRAINT "Product_brandId_fkey";

-- DropForeignKey
ALTER TABLE "Product" DROP CONSTRAINT "Product_categoryId_fkey";

-- DropIndex
DROP INDEX "Category_kind_slug_key";

-- AlterTable
ALTER TABLE "Brand" DROP COLUMN "websiteUrl",
ADD COLUMN     "extra" JSONB;

-- AlterTable
ALTER TABLE "Category" DROP COLUMN "fsg",
DROP COLUMN "group",
DROP COLUMN "kind",
ADD COLUMN     "extra" JSONB;

-- AlterTable
ALTER TABLE "ImportJob" ADD COLUMN     "applyCheckpointRow" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "brandsToCreate" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "cancelRequested" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "checkpointRow" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "completedAt" TIMESTAMP(3),
ADD COLUMN     "createMissingBrands" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "expiresAt" TIMESTAMP(3),
ADD COLUMN     "filePath" TEXT,
ADD COLUMN     "fileSize" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "format" TEXT NOT NULL DEFAULT 'json',
ADD COLUMN     "inserted" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "lastError" TEXT,
ADD COLUMN     "rejected" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "sampleErrors" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "sha256Actual" TEXT,
ADD COLUMN     "sha256Expected" TEXT,
ADD COLUMN     "skipped" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "startedAt" TIMESTAMP(3),
ADD COLUMN     "status" "ImportJobStatus" NOT NULL DEFAULT 'UPLOADED',
ADD COLUMN     "toInsert" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "toReject" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "toSkip" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "toUpdate" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "uploadId" TEXT,
ADD COLUMN     "warnings" JSONB NOT NULL DEFAULT '[]',
ALTER COLUMN "totalRows" SET DEFAULT 0,
ALTER COLUMN "created" SET DEFAULT 0,
ALTER COLUMN "updated" SET DEFAULT 0,
ALTER COLUMN "failed" SET DEFAULT 0,
ALTER COLUMN "errors" SET DEFAULT '[]';

-- AlterTable
ALTER TABLE "Product" DROP COLUMN "currency",
DROP COLUMN "datasheetUrl",
DROP COLUMN "unitPrice",
ADD COLUMN     "extra" JSONB;

-- DropEnum
DROP TYPE "CategoryKind";

-- CreateTable
CREATE TABLE "import_staging" (
    "jobId" TEXT NOT NULL,
    "rowNumber" INTEGER NOT NULL,
    "matchKey" TEXT,
    "applyOrder" INTEGER NOT NULL DEFAULT 0,
    "raw" JSONB,
    "parsed" JSONB,
    "action" TEXT,
    "existingId" TEXT,
    "error" TEXT,
    "warnings" JSONB,

    CONSTRAINT "import_staging_pkey" PRIMARY KEY ("jobId","rowNumber")
);

-- CreateIndex
CREATE INDEX "import_staging_jobId_action_applyOrder_rowNumber_idx" ON "import_staging"("jobId", "action", "applyOrder", "rowNumber");

-- CreateIndex
CREATE INDEX "import_staging_jobId_matchKey_idx" ON "import_staging"("jobId", "matchKey");

-- CreateIndex
CREATE UNIQUE INDEX "Category_slug_key" ON "Category"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "ImportJob_uploadId_key" ON "ImportJob"("uploadId");

-- CreateIndex
CREATE INDEX "ImportJob_status_createdAt_idx" ON "ImportJob"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "Category" ADD CONSTRAINT "Category_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_staging" ADD CONSTRAINT "import_staging_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "ImportJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;

