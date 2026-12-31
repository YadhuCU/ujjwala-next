import { describe, expect, it } from "vitest";
import { CommercialSaleType, PaymentType } from "@/generated/enums";
import {
  buildFieldStaffDays,
  summarizeFieldStaffDays,
  type FieldStaffInput,
} from "./report.field-staff";
import { toFieldStaffLines } from "./report.export";

const ravi = { staffId: 1, staffName: "Ravi" };
const anu = { staffId: 2, staffName: "Anu" };
const DAY = "2026-12-08";

const sale = (
  overrides: Partial<FieldStaffInput["sales"][number]>,
): FieldStaffInput["sales"][number] => ({
  category: "COMMERCIAL",
  day: DAY,
  ...ravi,
  paidAmount: 0,
  paymentType: PaymentType.CASH,
  items: [],
  ...overrides,
});

const empty: FieldStaffInput = { sales: [], arbSales: [], payments: [] };

describe("buildFieldStaffDays", () => {
  it("takes refunds out of the way they were paid, and counts the cylinder in", () => {
    const refund = {
      category: "DOMESTIC" as const,
      day: DAY,
      ...ravi,
      productId: 5,
      productName: "14.2 kg",
      quantity: 1,
      amount: 2200,
    };
    const [day] = buildFieldStaffDays({
      ...empty,
      sales: [sale({ depositAmount: 4000, paidAmount: 9800 })],
      refunds: [
        { ...refund, paidBy: "CASH" },
        { ...refund, paidBy: "CHEQUE" },
        // Off a customer's dues: a cylinder, but no money
        { ...refund, paidBy: null },
      ],
    });
    expect(day).toMatchObject({
      deposits: 4000,
      refunds: 4400,
      cash: 7600,
      cheque: -2200,
      total: 5400,
      invoices: 1,
    });
    expect(day.lines).toMatchObject([{ category: "DOMESTIC", emptiesIn: 3, sale: 0 }]);
    expect(summarizeFieldStaffDays([day])).toMatchObject({
      deposits: 4000,
      refunds: 4400,
      total: 5400,
      cylindersOut: 0,
    });
  });

  it("counts each sale type, and the empty a refill swap brings back", () => {
    const [day] = buildFieldStaffDays({
      ...empty,
      sales: [
        sale({
          items: [
            { productId: 1, productName: "19 kg", saleType: CommercialSaleType.RENT, quantity: 3 },
            { productId: 1, productName: "19 kg", saleType: CommercialSaleType.SALE, quantity: 1 },
            { productId: 1, productName: "19 kg", saleType: CommercialSaleType.REFILL, quantity: 2 },
          ],
          returns: [{ productId: 1, productName: "19 kg", quantity: 4 }],
        }),
      ],
    });

    expect(day.lines).toEqual([
      {
        productId: 1,
        productName: "19 kg",
        category: "COMMERCIAL",
        rent: 3,
        sale: 1,
        refill: 2,
        emptiesIn: 6,
      },
    ]);
  });

  it("keeps a domestic product apart from a commercial one", () => {
    const [day] = buildFieldStaffDays({
      ...empty,
      sales: [
        sale({
          category: "DOMESTIC",
          items: [
            {
              productId: 5,
              productName: "14.2 kg",
              saleType: CommercialSaleType.RENT,
              quantity: 10,
              emptiesCollected: 9,
            },
          ],
        }),
        sale({
          items: [
            { productId: 1, productName: "19 kg", saleType: CommercialSaleType.SALE, quantity: 1 },
          ],
        }),
      ],
    });

    expect(day.lines.map((l) => [l.category, l.productName, l.emptiesIn])).toEqual([
      ["COMMERCIAL", "19 kg", 0],
      ["DOMESTIC", "14.2 kg", 9],
    ]);
  });

  it("splits money into cash and cheque; a payment with no method is cash", () => {
    const [day] = buildFieldStaffDays({
      sales: [sale({ paidAmount: 1000 }), sale({ paidAmount: 250.5, paymentType: PaymentType.CHEQUE })],
      arbSales: [{ day: DAY, ...ravi, paidAmount: 400, paymentType: PaymentType.CASH }],
      payments: [
        { day: DAY, ...ravi, amount: 300, paymentMethod: PaymentType.CHEQUE },
        { day: DAY, ...ravi, amount: 50, paymentMethod: null },
      ],
    });

    expect(day).toMatchObject({ invoices: 3, cash: 1450, cheque: 550.5, total: 2000.5 });
  });

  it("gives each staff member each day a row, in date then name order", () => {
    const days = buildFieldStaffDays({
      ...empty,
      sales: [
        sale({ ...ravi, day: "2026-12-08" }),
        sale({ ...anu, day: "2026-12-08" }),
        sale({ ...ravi, day: "2026-12-07" }),
      ],
    });

    expect(days.map((d) => `${d.day} ${d.staffName}`)).toEqual([
      "2026-12-07 Ravi",
      "2026-12-08 Anu",
      "2026-12-08 Ravi",
    ]);
  });
});

describe("summarizeFieldStaffDays", () => {
  it("totals cylinders out, empties in and money over every day", () => {
    const days = buildFieldStaffDays({
      ...empty,
      sales: [
        sale({
          paidAmount: 100,
          items: [{ productId: 1, productName: "19 kg", saleType: CommercialSaleType.REFILL, quantity: 2 }],
        }),
        sale({
          ...anu,
          paidAmount: 50,
          paymentType: PaymentType.CHEQUE,
          items: [{ productId: 1, productName: "19 kg", saleType: CommercialSaleType.RENT, quantity: 1 }],
        }),
      ],
    });

    expect(summarizeFieldStaffDays(days)).toEqual({
      staffDays: 2,
      invoices: 2,
      cylindersOut: 3,
      emptiesIn: 2,
      deposits: 0,
      refunds: 0,
      cash: 100,
      cheque: 50,
      total: 150,
    });
  });
});

describe("toFieldStaffLines", () => {
  it("puts the day's money on its first line, and keeps a money-only day", () => {
    const days = buildFieldStaffDays({
      ...empty,
      sales: [
        sale({
          paidAmount: 100,
          items: [
            { productId: 1, productName: "19 kg", saleType: CommercialSaleType.SALE, quantity: 1 },
            { productId: 2, productName: "47.5 kg", saleType: CommercialSaleType.SALE, quantity: 1 },
          ],
        }),
      ],
      payments: [{ day: DAY, ...anu, amount: 80, paymentMethod: PaymentType.CASH }],
    });

    const lines = toFieldStaffLines(days);
    expect(lines.map((l) => [l.day.staffName, l.line?.productName, l.first])).toEqual([
      ["Anu", undefined, true],
      ["Ravi", "19 kg", true],
      ["Ravi", "47.5 kg", false],
    ]);
  });
});
