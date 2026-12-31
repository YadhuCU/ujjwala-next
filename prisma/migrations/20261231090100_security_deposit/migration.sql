-- Security deposits on Full (SALE) lines, and their refunds. Additive only: the
-- version already running ignores the new columns and keeps working.
--
-- No backfill: total_amount stays gas only, and a sale from before this simply
-- has no deposit.

-- What each line took per cylinder, and what the sale took altogether.
ALTER TABLE "dom_sale_items" ADD COLUMN "security_deposit" DECIMAL(10,2);
ALTER TABLE "commercial_sale_items" ADD COLUMN "security_deposit" DECIMAL(10,2);

ALTER TABLE "dom_sales" ADD COLUMN "deposit_amount" DECIMAL(10,2) NOT NULL DEFAULT 0;
ALTER TABLE "commercial_sales" ADD COLUMN "deposit_amount" DECIMAL(10,2) NOT NULL DEFAULT 0;

-- CreateEnum
CREATE TYPE "security_deposit_source" AS ENUM ('COMMERCIAL', 'DOMESTIC');

-- CreateEnum
CREATE TYPE "deposit_settlement" AS ENUM ('CASH', 'CHEQUE', 'DUES');

-- CreateTable
CREATE TABLE "security_deposit_refunds" (
    "id" SERIAL NOT NULL,
    "refund_no" VARCHAR(30),
    "source" "security_deposit_source" NOT NULL,
    "customer_id" INTEGER,
    "field_staff_id" INTEGER,
    "product_id" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unit_amount" DECIMAL(10,2) NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "settlement" "deposit_settlement" NOT NULL,
    "notes" TEXT,
    "created_by_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reversed_at" TIMESTAMP(3),
    "reversed_by_id" INTEGER,

    CONSTRAINT "security_deposit_refunds_pkey" PRIMARY KEY ("id")
);

-- Whose deposit it was follows from where it came from: a customer's
-- (commercial) or a field staff member's (domestic), never both. A domestic
-- round has no customer account, so there are no dues to take it off.
ALTER TABLE "security_deposit_refunds"
  ADD CONSTRAINT "security_deposit_refunds_party_check" CHECK (
    ("source" = 'COMMERCIAL' AND "customer_id" IS NOT NULL AND "field_staff_id" IS NULL)
    OR ("source" = 'DOMESTIC' AND "field_staff_id" IS NOT NULL AND "customer_id" IS NULL
        AND "settlement" <> 'DUES')
  );

-- CreateIndex
CREATE UNIQUE INDEX "security_deposit_refunds_refund_no_key" ON "security_deposit_refunds"("refund_no");

-- CreateIndex
CREATE INDEX "security_deposit_refunds_customer_id_idx" ON "security_deposit_refunds"("customer_id");

-- CreateIndex
CREATE INDEX "security_deposit_refunds_field_staff_id_created_at_idx" ON "security_deposit_refunds"("field_staff_id", "created_at");

-- CreateIndex
CREATE INDEX "security_deposit_refunds_source_product_id_idx" ON "security_deposit_refunds"("source", "product_id");

-- AddForeignKey
ALTER TABLE "security_deposit_refunds" ADD CONSTRAINT "security_deposit_refunds_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "security_deposit_refunds" ADD CONSTRAINT "security_deposit_refunds_field_staff_id_fkey" FOREIGN KEY ("field_staff_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "security_deposit_refunds" ADD CONSTRAINT "security_deposit_refunds_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "security_deposit_refunds" ADD CONSTRAINT "security_deposit_refunds_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "security_deposit_refunds" ADD CONSTRAINT "security_deposit_refunds_reversed_by_id_fkey" FOREIGN KEY ("reversed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
