-- Create join table
CREATE TABLE "BrandCategory" (
    "brandId" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BrandCategory_pkey" PRIMARY KEY ("brandId","categoryId")
);
ALTER TABLE "BrandCategory" ADD CONSTRAINT "BrandCategory_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BrandCategory" ADD CONSTRAINT "BrandCategory_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "BrandCategory_categoryId_brandId_idx" ON "BrandCategory"("categoryId","brandId");

-- Migrate existing brandId
INSERT INTO "BrandCategory" ("brandId","categoryId")
SELECT "brandId", "id" FROM "Category" WHERE "brandId" IS NOT NULL
ON CONFLICT DO NOTHING;

-- Drop old column and index
ALTER TABLE "Category" DROP COLUMN "brandId";
