-- A commercial invoice now names the field staff whose round it was, as a
-- domestic sale does. Until now only its author was known, so that is who
-- every existing invoice is backfilled with.
ALTER TABLE "commercial_sales" ADD COLUMN "field_staff_id" INTEGER;

UPDATE "commercial_sales" SET "field_staff_id" = "created_by_id" WHERE "field_staff_id" IS NULL;

CREATE INDEX "commercial_sales_field_staff_id_invoice_date_idx" ON "commercial_sales"("field_staff_id", "invoice_date");

ALTER TABLE "commercial_sales" ADD CONSTRAINT "commercial_sales_field_staff_id_fkey" FOREIGN KEY ("field_staff_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
