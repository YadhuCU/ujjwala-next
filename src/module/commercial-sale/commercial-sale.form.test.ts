import { describe, expect, it } from "vitest";
import { CommercialSaleType, PaymentType } from "@/generated/enums";
import {
  COLLECT,
  CommercialSaleFormSchema,
  rowsFromSale,
  toCommercialSalePayload,
  type CommercialSaleFormValues,
} from "./commercial-sale.form.schema";

const header = {
  customerId: 1,
  invoiceDate: new Date("2026-12-08"),
  paymentType: PaymentType.CASH,
  paidAmount: 0,
};
// stock 10 is product 1 (19 kg), stock 20 is product 2 (47.5 kg)
const PRODUCT_OF_STOCK: Record<number, number> = { 10: 1, 20: 2 };
const productOfStock = (stockId: number): number | undefined =>
  PRODUCT_OF_STOCK[stockId];

describe("toCommercialSalePayload", () => {
  it("sends sale rows as lines and sums empties per product into returns", () => {
    const values: CommercialSaleFormValues = {
      ...header,
      items: [
        {
          saleType: CommercialSaleType.RENT,
          stockId: 10,
          quantity: 3,
          salePrice: 1800,
          unitDiscount: 50,
          emptiesCollected: 2,
        },
        {
          saleType: CommercialSaleType.SALE,
          stockId: 10,
          quantity: 1,
          salePrice: 1800,
          emptiesCollected: 1,
        },
        { saleType: COLLECT, productId: 2, emptiesCollected: 4 },
      ],
    };

    const payload = toCommercialSalePayload(values, productOfStock);
    expect(payload.items).toEqual([
      { stockId: 10, saleType: "RENT", quantity: 3, salePrice: 1800, unitDiscount: 50 },
      { stockId: 10, saleType: "SALE", quantity: 1, salePrice: 1800 },
    ]);
    expect(payload.returns).toEqual([
      { productId: 1, quantity: 3 },
      { productId: 2, quantity: 4 },
    ]);
  });

  it("ignores empties on a refill row — the swap already took the empty", () => {
    const payload = toCommercialSalePayload(
      {
        ...header,
        items: [
          {
            saleType: CommercialSaleType.REFILL,
            stockId: 10,
            quantity: 2,
            salePrice: 1800,
            emptiesCollected: 2,
          },
        ],
      },
      productOfStock,
    );
    expect(payload.returns).toEqual([]);
  });

  it("sends a collect-only visit with no sale lines", () => {
    const payload = toCommercialSalePayload(
      { ...header, items: [{ saleType: COLLECT, productId: 2, emptiesCollected: 5 }] },
      productOfStock,
    );
    expect(payload.items).toEqual([]);
    expect(payload.returns).toEqual([{ productId: 2, quantity: 5 }]);
  });

  it("sends the invoice date as the day picked, not an ISO instant", () => {
    // The date picker gives local midnight; toISOString() would make it the
    // day before in India
    const payload = toCommercialSalePayload(
      { ...header, invoiceDate: new Date(2026, 11, 16), items: [] },
      productOfStock,
    );
    expect(payload.invoiceDate).toBe("2026-12-16");
  });
});

describe("rowsFromSale", () => {
  it("puts collected empties back on the line of the same product, else a collect row", () => {
    const rows = rowsFromSale(
      [
        {
          stockId: 10,
          productId: 1,
          saleType: CommercialSaleType.RENT,
          quantity: 3,
          salePrice: 1800,
        },
      ],
      [
        { productId: 1, quantity: 2 },
        { productId: 2, quantity: 4 },
      ],
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ saleType: "RENT", emptiesCollected: 2 });
    expect(rows[1]).toMatchObject({ saleType: COLLECT, productId: 2, emptiesCollected: 4 });
  });

  it("round-trips through the payload unchanged", () => {
    const returns = [
      { productId: 1, quantity: 2 },
      { productId: 2, quantity: 4 },
    ];
    const rows = rowsFromSale(
      [
        {
          stockId: 10,
          productId: 1,
          saleType: CommercialSaleType.SALE,
          quantity: 1,
          salePrice: 1800,
        },
      ],
      returns,
    );
    const payload = toCommercialSalePayload({ ...header, items: rows }, productOfStock);
    expect(payload.returns).toEqual(returns);
  });
});

describe("CommercialSaleFormSchema rows", () => {
  it("asks a collect row for a product and a count, not a stock", () => {
    const result = CommercialSaleFormSchema.safeParse({
      ...header,
      items: [{ saleType: COLLECT }],
    });
    expect(result.success).toBe(false);
    const paths = result.error!.issues.map((i) => i.path.join("."));
    expect(paths).toEqual(
      expect.arrayContaining(["items.0.productId", "items.0.emptiesCollected"]),
    );
    expect(paths).not.toContain("items.0.stockId");
  });

  it("refuses an invoice with no rows at all", () => {
    expect(CommercialSaleFormSchema.safeParse({ ...header, items: [] }).success).toBe(false);
  });
});
