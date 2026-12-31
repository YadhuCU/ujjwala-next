// How many empty cylinders came back on a sale, line by line. Shared by the
// sale lists, the detail dialogs, the reports and their exports, so none of
// them can count differently. No imports: client components use it too.
//
// Empties reach a sale four ways:
// - a REFILL line is a swap, so it takes one empty per cylinder;
// - a domestic RENT line carries its own count (`emptiesCollected`);
// - a commercial invoice records what was collected per *product*
//   (`returns`), because a customer can hand back cylinders no line on this
//   invoice dispatched;
// - a return recorded later against one commercial line (`cylindersReturned`).

export type EmptiesItem = {
  productId?: number | null;
  saleType?: string;
  quantity: number;
  /** Domestic lines. */
  emptiesCollected?: number;
  /** Commercial lines: returns recorded against the line afterwards. */
  cylindersReturned?: number;
};

export type EmptiesReturn = { productId: number; quantity: number };

/**
 * Puts each product's collected empties on its first RENT line. A REFILL line
 * already took its own, and a SALE (Full) line sells a cylinder the customer
 * keeps, so neither receives any. What has no such line is `unmatched`:
 * empties of a product nothing was rented of, shown as a line of their own.
 *
 * SALE lines took them too until 2026-12-31, when Full got a security deposit:
 * its cylinder comes back as a refund, and an empty beside it on the same line
 * read as that cylinder already returned.
 */
export function assignReturns<R extends EmptiesReturn>(
  items: readonly Pick<EmptiesItem, "productId" | "saleType">[],
  returns: readonly R[],
): { onItem: number[]; unmatched: R[] } {
  const onItem = items.map(() => 0);
  const unmatched: R[] = [];

  for (const collected of returns) {
    const index = items.findIndex(
      (item) =>
        item.productId === collected.productId && item.saleType === "RENT",
    );
    if (index === -1) unmatched.push(collected);
    else onItem[index] += collected.quantity;
  }

  return { onItem, unmatched };
}

/** Empties per line, plus the collections that belong to no line. */
export function emptiesOf<R extends EmptiesReturn>(sale: {
  items: readonly EmptiesItem[];
  returns?: readonly R[];
}): { onItem: number[]; unmatched: R[]; total: number } {
  const { onItem, unmatched } = assignReturns(sale.items, sale.returns ?? []);

  const perItem = sale.items.map(
    (item, index) =>
      onItem[index] +
      (item.saleType === "REFILL" ? item.quantity : 0) +
      (item.emptiesCollected ?? 0) +
      (item.cylindersReturned ?? 0),
  );
  const total =
    perItem.reduce((sum, qty) => sum + qty, 0) +
    unmatched.reduce((sum, row) => sum + row.quantity, 0);

  return { onItem: perItem, unmatched, total };
}

// ─── Lines for the sale lists ────────────────────────────────────────────────

/** What a line that only took empties is called — the form's own word. */
export const COLLECT_ONLY = "COLLECT";

export type SaleListLine = {
  key: string;
  name: string;
  type: string;
  /** Cylinders sold; undefined on a line that only took empties. */
  quantity?: number;
  empties: number;
};

/**
 * A sale as the lines its list row shows: one per item, then one per product
 * that was only collected. Every column of the row is drawn from this, so the
 * item, type, quantity and empties of a line always sit level.
 */
export function toSaleListLines(sale: {
  items: readonly (EmptiesItem & {
    id: number;
    saleType: string;
    product?: { name: string } | null;
  })[];
  returns?: readonly (EmptiesReturn & {
    id: number;
    product?: { name: string } | null;
  })[];
}): SaleListLine[] {
  const { onItem, unmatched } = emptiesOf(sale);

  return [
    ...sale.items.map((item, index) => ({
      key: `item-${item.id}`,
      name: item.product?.name ?? "—",
      type: item.saleType,
      quantity: item.quantity,
      empties: onItem[index],
    })),
    ...unmatched.map((row) => ({
      key: `return-${row.id}`,
      name: row.product?.name ?? "—",
      type: COLLECT_ONLY,
      empties: row.quantity,
    })),
  ];
}
