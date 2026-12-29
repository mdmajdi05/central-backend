-- DropIndex
DROP INDEX "Product_partNumber_key";

-- CreateIndex
CREATE UNIQUE INDEX "Product_partNumber_brandId_key" ON "Product"("partNumber", "brandId") NULLS NOT DISTINCT;
