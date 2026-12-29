import { emptiesOf, type EmptiesItem, type EmptiesReturn } from "@/lib/sale-empties";

/**
 * Sale reports list one row per item sold rather than one per invoice, so that
 * item, quantity and type each get a column of their own — and so an export
 * opens in Excel as rows that can be filtered and summed.
 *
 * The screen and the export both go through this, so they cannot disagree
 * about what a row is. Shared by a client component: import nothing that
 * reaches the server.
 */

export type SaleLine<S extends { items: readonly unknown[] }> = {
  sale: S;
  /** Undefined on a row that sold nothing: only empties were taken. */
  item: S["items"][number] | undefined;
  /**
   * The invoice's first line. Only it carries the invoice's discount, paid and
   * total, so a column of totals still adds up to the real figure instead of
   * counting each invoice once per item.
   */
  first: boolean;
  /** Position within the invoice, for a stable row key. */
  index: number;
};

export function toSaleLines<S extends { items: readonly unknown[] }>(
  sales: readonly S[],
): SaleLine<S>[] {
  return sales.flatMap((sale) =>
    sale.items.length === 0
      ? [{ sale, item: undefined, first: true, index: 0 }]
      : sale.items.map((item, index) => ({
          sale,
          item,
          first: index === 0,
          index,
        })),
  );
}

// ─── Lines with empties (domestic and commercial) ────────────────────────────

type CollectedRow = EmptiesReturn & { product?: { name: string | null } | null };

type SaleWithEmpties = {
  items: readonly EmptiesItem[];
  /** Commercial only: empties collected on the invoice, per product. */
  returns?: readonly CollectedRow[];
  /** Commercial only: product id → held once this invoice was done. */
  custodyAfter?: Record<number, number>;
};

export type EmptiesLine<S extends SaleWithEmpties> = SaleLine<S> & {
  /** What a row with no item took back. */
  collected?: CollectedRow;
  /** Empties taken on this line — see lib/sale-empties.ts. */
  empties: number;
  /**
   * What the customer holds of this product after the invoice. On one row per
   * product per invoice, so two lines of the same size do not repeat it.
   */
  withCustomer?: number;
};

/**
 * `toSaleLines` plus the empties. A product that was only collected — nothing
 * of it sold on the invoice — gets a row of its own after the items, so every
 * empty taken is on some row and the column adds up.
 */
export function toSaleLinesWithEmpties<S extends SaleWithEmpties>(
  sales: readonly S[],
): EmptiesLine<S>[] {
  return sales.flatMap((sale) => {
    const { onItem, unmatched } = emptiesOf(sale);

    const lines: EmptiesLine<S>[] = [
      ...sale.items.map((item, index) => ({
        sale,
        item: item as S["items"][number],
        first: false,
        index,
        empties: onItem[index],
      })),
      ...unmatched.map((collected, index) => ({
        sale,
        item: undefined,
        collected,
        first: false,
        index: sale.items.length + index,
        empties: collected.quantity,
      })),
    ];
    if (lines.length === 0)
      lines.push({ sale, item: undefined, first: true, index: 0, empties: 0 });
    lines[0].first = true;

    for (const [productId, held] of Object.entries(sale.custodyAfter ?? {})) {
      const ofProduct = lines.filter(
        (line) =>
          (line.item?.productId ?? line.collected?.productId) === Number(productId),
      );
      // A swap leaves the holding alone, so any other line says it better
      const target =
        ofProduct.findLast((line) => line.item?.saleType !== "REFILL") ??
        ofProduct.at(-1);
      if (target) target.withCustomer = held;
    }

    return lines;
  });
}
