import { describe, expect, it } from "vitest";
import { emptiesOf, toSaleListLines } from "./sale-empties";

const NINETEEN = 3;
const LOT = 6;

describe("emptiesOf", () => {
  // The real COM-20261216-00004: 50 swapped, 20 rented out, 30 collected
  it("counts a refill's swap and puts a collection on the rent line", () => {
    const result = emptiesOf({
      items: [
        { productId: NINETEEN, saleType: "REFILL", quantity: 50 },
        { productId: NINETEEN, saleType: "RENT", quantity: 20 },
      ],
      returns: [{ productId: NINETEEN, quantity: 30 }],
    });

    expect(result).toEqual({ onItem: [50, 30], unmatched: [], total: 80 });
  });

  it("puts a collection on one line only when a product has several", () => {
    const { onItem } = emptiesOf({
      items: [
        { productId: LOT, saleType: "RENT", quantity: 5 },
        { productId: LOT, saleType: "SALE", quantity: 5 },
      ],
      returns: [{ productId: LOT, quantity: 7 }],
    });
    expect(onItem).toEqual([7, 0]);
  });

  // A Full line's own cylinder comes back as a deposit refund, so empties
  // handed over beside it are never shown on it
  it("never puts a collection on a Full line, whatever the order", () => {
    const first = emptiesOf({
      items: [
        { productId: LOT, saleType: "SALE", quantity: 5 },
        { productId: LOT, saleType: "RENT", quantity: 5 },
      ],
      returns: [{ productId: LOT, quantity: 7 }],
    });
    expect(first.onItem).toEqual([0, 7]);

    const only = emptiesOf({
      items: [{ productId: LOT, saleType: "SALE", quantity: 5 }],
      returns: [{ productId: LOT, quantity: 7 }],
    });
    expect(only).toEqual({
      onItem: [0],
      unmatched: [{ productId: LOT, quantity: 7 }],
      total: 7,
    });
  });

  it("keeps a collection of a product not sold here apart, still counted", () => {
    const result = emptiesOf({
      items: [{ productId: NINETEEN, saleType: "REFILL", quantity: 2 }],
      returns: [
        { productId: LOT, quantity: 4 },
        // Only a refill of it on the invoice: the swap already took its own
        { productId: NINETEEN, quantity: 1 },
      ],
    });
    expect(result.onItem).toEqual([2]);
    expect(result.unmatched.map((r) => r.quantity)).toEqual([4, 1]);
    expect(result.total).toBe(7);
  });

  it("counts a domestic line's empties and a later return against a line", () => {
    const result = emptiesOf({
      items: [
        { productId: 1, saleType: "RENT", quantity: 10, emptiesCollected: 9 },
        { productId: 3, saleType: "RENT", quantity: 6, cylindersReturned: 2 },
        { productId: 1, saleType: "SALE", quantity: 1 },
      ],
    });
    expect(result).toEqual({ onItem: [9, 2, 0], unmatched: [], total: 11 });
  });
});

describe("toSaleListLines", () => {
  it("shows a Full line and empties of the same size as two lines", () => {
    const lines = toSaleListLines({
      items: [
        { id: 1, productId: NINETEEN, saleType: "SALE", quantity: 2, product: { name: "19 kg" } },
      ],
      returns: [{ id: 9, productId: NINETEEN, quantity: 1, product: { name: "19 kg" } }],
    });
    expect(lines.map((l) => [l.type, l.quantity, l.empties])).toEqual([
      ["SALE", 2, 0],
      ["COLLECT", undefined, 1],
    ]);
  });

  it("lists the items, then each product that was only collected", () => {
    const lines = toSaleListLines({
      items: [
        { id: 1, productId: NINETEEN, saleType: "RENT", quantity: 10, product: { name: "19 kg" } },
      ],
      returns: [{ id: 9, productId: LOT, quantity: 3, product: { name: "47.5 kg" } }],
    });

    expect(lines).toEqual([
      { key: "item-1", name: "19 kg", type: "RENT", quantity: 10, empties: 0 },
      { key: "return-9", name: "47.5 kg", type: "COLLECT", empties: 3 },
    ]);
  });
});
