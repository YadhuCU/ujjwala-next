import { describe, expect, it } from "vitest";
import { CommercialSaleType, PaymentType, PurchaseType } from "@/generated/enums";
import { CreateCommercialSaleSchema, UpdateCommercialSaleSchema } from "@/module/commercial-sale/commercial-sale.payload.schema";
import { CreateExpenseSchema, UpdateExpenseSchema } from "@/module/expense/expense.payload.schema";
import {
  CreatePurchasePayloadSchema,
  UpdatePurchasePayloadSchema,
} from "@/module/purchase/purchase.payload.schema";

// Writes to the three date-only (`@db.Date`) columns. Postgres keeps the UTC
// date of what it is given, so the payload has to arrive as midnight UTC of
// the India day the user meant.
const DEC_16 = new Date("2026-12-16T00:00:00.000Z");

const SENT = {
  // What a browser in India sent for a picked 16 Dec before the fix: local
  // midnight through JSON.stringify
  "a picked date sent as an ISO instant": "2026-12-15T18:30:00.000Z",
  // What the forms send now
  "a plain yyyy-MM-dd": "2026-12-16",
  // "Today" left as the default, saved at 02:00 in India
  "an early-morning instant": "2026-12-15T20:30:00.000Z",
  // ...and late in the evening
  "a late-evening instant": "2026-12-16T18:00:00.000Z",
};

const expense = (date: string) => ({ expense: "Fuel", date, amount: 10 });
const purchase = (purchaseDate: string) => ({
  vendorId: 1,
  purchaseDate,
  items: [{ productId: 1, quantity: 1, unitCost: 5, totalCost: 5, purchaseType: PurchaseType.FULL }],
});
const commercial = (invoiceDate: string) => ({
  customerId: 1,
  invoiceDate,
  paymentType: PaymentType.CASH,
  paidAmount: 0,
  items: [{ stockId: 1, saleType: CommercialSaleType.SALE, quantity: 1, salePrice: 100 }],
});

describe("date-only payload fields store the India day", () => {
  for (const [label, sent] of Object.entries(SENT)) {
    it(`expense date: ${label}`, () => {
      expect(CreateExpenseSchema.parse(expense(sent)).date).toEqual(DEC_16);
      expect(UpdateExpenseSchema.parse(expense(sent)).date).toEqual(DEC_16);
    });

    it(`purchase date: ${label}`, () => {
      expect(CreatePurchasePayloadSchema.parse(purchase(sent)).purchaseDate).toEqual(DEC_16);
      expect(UpdatePurchasePayloadSchema.parse(purchase(sent)).purchaseDate).toEqual(DEC_16);
    });

    it(`commercial invoice date: ${label}`, () => {
      expect(CreateCommercialSaleSchema.parse(commercial(sent)).invoiceDate).toEqual(DEC_16);
      expect(UpdateCommercialSaleSchema.parse(commercial(sent)).invoiceDate).toEqual(DEC_16);
    });
  }
});
