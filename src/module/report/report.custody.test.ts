import { describe, expect, it } from "vitest";
import { custodyAfterEachSale, type CustodySale } from "./report.custody";

const LULU = 1;
const SUBEESH = 2;
const LOT = 6;
const NINETEEN = 3;

const sale = (
  id: number,
  customerId: number,
  productId: number,
  rented: number,
  collected = 0,
  returnedLater = 0,
): CustodySale => ({
  id,
  customerId,
  createdAt: new Date(2026, 11, id),
  items: rented
    ? [{ productId, cylindersDispatched: rented, cylindersReturned: returnedLater }]
    : [],
  returns: collected ? [{ productId, quantity: collected }] : [],
});

describe("custodyAfterEachSale", () => {
  // The production invoices that showed the fault: 60 rented and 50 handed
  // back, yet the old column read 20 + 20 + 10 + 10 with the customer
  it("follows the holding down when empties come back on a later invoice", () => {
    const after = custodyAfterEachSale(
      [{ customerId: LULU, productId: LOT, pendingCylinder: 10 }],
      [
        sale(1, LULU, LOT, 20),
        sale(3, LULU, LOT, 20, 20),
        sale(6, LULU, LOT, 10),
        sale(7, LULU, LOT, 10, 30),
      ],
    );
    expect([1, 3, 6, 7].map((id) => after.get(id)![LOT])).toEqual([20, 20, 30, 10]);
  });

  it("carries an opening holding without being told about it", () => {
    // Holds 12 now after renting 5: the other 7 were there before
    const after = custodyAfterEachSale(
      [{ customerId: LULU, productId: LOT, pendingCylinder: 7 }],
      [sale(1, LULU, LOT, 5), sale(2, LULU, LOT, 0, 5)],
    );
    expect(after.get(1)![LOT]).toBe(12);
    expect(after.get(2)![LOT]).toBe(7);
  });

  it("keeps customers and sizes apart", () => {
    const after = custodyAfterEachSale(
      [
        { customerId: LULU, productId: LOT, pendingCylinder: 4 },
        { customerId: LULU, productId: NINETEEN, pendingCylinder: 9 },
        { customerId: SUBEESH, productId: LOT, pendingCylinder: 1 },
      ],
      [sale(1, LULU, LOT, 4), sale(2, SUBEESH, LOT, 1), sale(3, LULU, NINETEEN, 9)],
    );
    expect(after.get(1)).toEqual({ [LOT]: 4 });
    expect(after.get(2)).toEqual({ [LOT]: 1 });
    expect(after.get(3)).toEqual({ [NINETEEN]: 9 });
  });

  it("counts a later return against a line on that line's invoice", () => {
    const after = custodyAfterEachSale(
      [{ customerId: LULU, productId: LOT, pendingCylinder: 8 }],
      [sale(1, LULU, LOT, 6, 0, 2), sale(2, LULU, LOT, 4)],
    );
    expect(after.get(1)![LOT]).toBe(4);
    expect(after.get(2)![LOT]).toBe(8);
  });
});
