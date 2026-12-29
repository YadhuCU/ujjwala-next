import { describe, expect, it } from "vitest";
import { toSaleLines, toSaleLinesWithEmpties } from "./report.lines";

const invoice = (id: number, items: string[]) => ({
  id,
  total: 100 * id,
  items: items.map((name) => ({ name })),
});

describe("toSaleLines", () => {
  it("gives one row per item, in order", () => {
    const lines = toSaleLines([invoice(1, ["a", "b"]), invoice(2, ["c"])]);

    expect(lines.map((l) => `${l.sale.id}:${l.item?.name}`)).toEqual([
      "1:a",
      "1:b",
      "2:c",
    ]);
  });

  // Otherwise a column of invoice totals would count invoice 1 twice.
  it("marks only the first line of each invoice as carrying its money", () => {
    const lines = toSaleLines([invoice(1, ["a", "b", "c"]), invoice(2, ["d"])]);

    expect(lines.map((l) => l.first)).toEqual([true, false, false, true]);

    const summed = lines.filter((l) => l.first).reduce((s, l) => s + l.sale.total, 0);
    expect(summed).toBe(300);
  });

  // A commercial visit where staff only collected cylinders has no items.
  it("keeps an invoice with no items as a single row", () => {
    const lines = toSaleLines([invoice(7, [])]);

    expect(lines).toHaveLength(1);
    expect(lines[0].item).toBeUndefined();
    expect(lines[0].first).toBe(true);
  });

  it("returns nothing for no invoices", () => {
    expect(toSaleLines([])).toEqual([]);
  });
});

describe("toSaleLinesWithEmpties", () => {
  const item = (productId: number, saleType: string, quantity: number) => ({
    productId,
    saleType,
    quantity,
  });

  it("adds a row for a product that was only collected", () => {
    const lines = toSaleLinesWithEmpties([
      {
        items: [item(3, "RENT", 10)],
        returns: [{ productId: 6, quantity: 4, product: { name: "47.5 kg" } }],
      },
    ]);
    expect(lines.map((l) => [l.item?.productId, l.collected?.productId, l.empties, l.first])).toEqual([
      [3, undefined, 0, true],
      [undefined, 6, 4, false],
    ]);
  });

  it("carries a collection-only visit's money on its first row", () => {
    const lines = toSaleLinesWithEmpties([
      { items: [], returns: [{ productId: 3, quantity: 2 }, { productId: 6, quantity: 1 }] },
    ]);
    expect(lines.map((l) => [l.first, l.index, l.empties])).toEqual([
      [true, 0, 2],
      [false, 1, 1],
    ]);
  });

  it("keeps an invoice with neither items nor empties as one row", () => {
    expect(toSaleLinesWithEmpties([{ items: [] }])).toHaveLength(1);
  });

  it("says what the customer holds once per product, not on the swap", () => {
    const lines = toSaleLinesWithEmpties([
      {
        items: [item(3, "RENT", 20), item(3, "REFILL", 50), item(6, "REFILL", 5)],
        custodyAfter: { 3: 40, 6: 0 },
      },
    ]);
    expect(lines.map((l) => l.withCustomer)).toEqual([40, undefined, 0]);
  });
});
