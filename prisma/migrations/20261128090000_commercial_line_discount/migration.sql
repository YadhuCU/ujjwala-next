-- The unit discount moves from the invoice to each line, so one product's rate
-- can differ from the rest.
ALTER TABLE "commercial_sale_items" ADD COLUMN "unit_discount" DECIMAL(10,2);

-- Invoices written while the rate lived on the invoice: give each live line
-- that rate, and make its net total the after-discount figure the new code
-- writes. Idempotent — only lines still without a rate are touched.
UPDATE "commercial_sale_items" AS i
SET "unit_discount" = s."unit_discount",
    "net_total" = ROUND(i."quantity" * (i."sale_price" - s."unit_discount"), 2)
FROM "commercial_sales" AS s
WHERE i."commercial_sale_id" = s."id"
  AND s."unit_discount" IS NOT NULL
  AND i."unit_discount" IS NULL;
