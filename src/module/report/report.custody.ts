/**
 * What a customer holds of each cylinder once an invoice was done — the "With
 * customer" figure of the commercial sale report.
 *
 * It used to be the line's own dispatched − returned, which leaves out the
 * empties collected on invoices (`CommercialSaleReturn`, kept per product and
 * not per line). A customer who took 20 and gave back 20 on the next visit
 * still read as holding 40.
 *
 * Starts from what the customer holds now (`CustomerCylinderLedger`) and walks
 * back through their invoices, newest first, undoing each one. Working back
 * means only the invoices since the oldest one shown are needed, and an
 * opening holding needs no special case.
 *
 * A return recorded later against one line counts on that line's invoice, as
 * the report's "Empties taken" does, so a row's own figures always add up:
 * before + rented − empties taken = with customer.
 */

export type CustodySale = {
  id: number;
  customerId: number | null;
  createdAt: Date;
  items: {
    productId: number | null;
    cylindersDispatched: number;
    cylindersReturned: number;
  }[];
  returns: { productId: number; quantity: number }[];
};

export type CustodyHolding = {
  customerId: number;
  productId: number;
  pendingCylinder: number;
};

/** Product id → cylinders held, for each invoice id. */
export type CustodyAfter = Record<number, number>;

/**
 * `sales` must hold every live invoice of these customers from the oldest one
 * of interest up to now; a gap would shift every figure before it.
 */
export function custodyAfterEachSale(
  holdings: readonly CustodyHolding[],
  sales: readonly CustodySale[],
): Map<number, CustodyAfter> {
  const held = new Map<string, number>();
  const key = (customerId: number, productId: number) =>
    `${customerId}:${productId}`;

  for (const row of holdings)
    held.set(key(row.customerId, row.productId), row.pendingCylinder);

  const newestFirst = [...sales].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id,
  );

  const result = new Map<number, CustodyAfter>();

  for (const sale of newestFirst) {
    if (sale.customerId === null) continue;

    // What this invoice changed, per product
    const change = new Map<number, number>();
    const add = (productId: number, qty: number) =>
      change.set(productId, (change.get(productId) ?? 0) + qty);

    for (const item of sale.items)
      if (item.productId !== null)
        add(item.productId, item.cylindersDispatched - item.cylindersReturned);
    for (const row of sale.returns) add(row.productId, -row.quantity);

    const after: CustodyAfter = {};
    for (const [productId, qty] of change) {
      const k = key(sale.customerId, productId);
      const now = held.get(k) ?? 0;
      after[productId] = now;
      held.set(k, now - qty);
    }
    result.set(sale.id, after);
  }

  return result;
}
