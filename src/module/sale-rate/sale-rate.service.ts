import { Prisma } from "@/generated/client";
import { prisma } from "@/lib/prisma";
import type { SaleRateModule, SaleRateQuery } from "./sale-rate.payload.schema";

// A sale form fills each line's rate from the product's sale price. When that
// is not set — LPG rates change every month, so it often is not — the form
// falls back to the last rate actually charged: to this customer first, then
// to anyone. Read-only; nothing here writes.

// =============================================================================
// CONSTANTS
// =============================================================================

// Line and header tables per module. Fixed strings, never user input.
const TABLES: Record<SaleRateModule, { items: string; sales: string; fk: string }> = {
  COMMERCIAL: {
    items: "commercial_sale_items",
    sales: "commercial_sales",
    fk: "commercial_sale_id",
  },
  ARB: { items: "arb_sale_items", sales: "arb_sales", fk: "arb_sale_id" },
  DOMESTIC: { items: "dom_sale_items", sales: "dom_sales", fk: "dom_sale_id" },
};

// =============================================================================
// INTERNAL TYPES
// =============================================================================

type RateRow = { product_id: number; sale_price: Prisma.Decimal | null };

// =============================================================================
// PURE HELPERS
// =============================================================================

function toMap(rows: RateRow[]): Record<number, number> {
  const map: Record<number, number> = {};
  for (const row of rows)
    if (row.sale_price !== null) map[row.product_id] = Number(row.sale_price);
  return map;
}

// The newest line per product on a live sale, optionally for one customer
async function lastRates(module: SaleRateModule, customerId?: number) {
  const t = TABLES[module];
  const byCustomer =
    customerId !== undefined
      ? Prisma.sql`AND s.customer_id = ${customerId}`
      : Prisma.empty;

  const rows = await prisma.$queryRaw<RateRow[]>`
    SELECT DISTINCT ON (i.product_id) i.product_id, i.sale_price
    FROM ${Prisma.raw(`"${t.items}"`)} i
    JOIN ${Prisma.raw(`"${t.sales}"`)} s ON s.id = i.${Prisma.raw(`"${t.fk}"`)}
    WHERE s.is_deleted = false
      AND i.product_id IS NOT NULL
      AND i.sale_price IS NOT NULL
      AND i.sale_price > 0
      ${byCustomer}
    ORDER BY i.product_id, i.id DESC
  `;
  return toMap(rows);
}

// =============================================================================
// LIST
// =============================================================================

/** productId → the rate to suggest: this customer's last, else anyone's last. */
export async function getSuggestedRates(
  query: SaleRateQuery,
): Promise<Record<number, number>> {
  const anyone = await lastRates(query.module);
  if (query.customerId === undefined || query.module === "DOMESTIC")
    return anyone;

  const customer = await lastRates(query.module, query.customerId);
  return { ...anyone, ...customer };
}
