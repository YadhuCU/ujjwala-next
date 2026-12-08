import { beforeEach, describe, expect, it, vi } from "vitest";
import { LedgerEntryType, PaymentType, ProductType } from "@/generated/client";
import { prisma } from "@/lib/prisma";
import { businessDayKey } from "@/lib/business-day";
import {
  assertBalanceMatchesLedger,
  balanceOf,
  godownOf,
  makeCustomer,
  makeProduct,
  makeStock,
  makeUser,
} from "@/test/factories";
import * as ArbSaleService from "./arb-sale.service";

let userId: number;
let customerId: number;
let productId: number;
let stockId: number;

beforeEach(async () => {
  userId = (await makeUser()).id;
  customerId = (await makeCustomer()).id;

  const product = await makeProduct(ProductType.ARB);
  productId = product.id;
  stockId = (await makeStock(productId, 100)).id;
});

function saleInput(quantity = 5, paidAmount = 0, discount?: number) {
  return {
    customerId,
    paymentType: PaymentType.CASH,
    paidAmount,
    discount,
    notes: undefined,
    items: [{ stockId, quantity, salePrice: 200 }],
  };
}

describe("createArbSale", () => {
  it("numbers the invoice ARB-yyyymmdd-nnnnn", async () => {
    const sale = await ArbSaleService.createArbSale(saleInput(), userId);

    const stored = await prisma.arbSale.findUniqueOrThrow({
      where: { id: sale.id },
    });
    expect(stored.trNo).toMatch(/^ARB-\d{8}-\d{5}$/);
  });

  it("dates the number by the India day, not UTC", async () => {
    const sale = await atIndiaEarlyMorning(() =>
      ArbSaleService.createArbSale(saleInput(), userId),
    );

    const stored = await prisma.arbSale.findUniqueOrThrow({ where: { id: sale.id } });
    expect(stored.trNo).toMatch(/^ARB-20260815-\d{5}$/);
  });

  it("takes the discount off the total", async () => {
    await ArbSaleService.createArbSale(saleInput(5, 0, 100), userId);

    // 5 × 200 = 1000, less 100 discount
    expect(await balanceOf(customerId)).toBe(900);
  });

  // A customer often clears the last invoice's due on the next one
  it("puts a payment above the total toward what the customer already owed", async () => {
    await ArbSaleService.createArbSale(saleInput(5, 0), userId); // owes 1000
    await ArbSaleService.createArbSale(saleInput(1, 700), userId); // 200, pays 700

    expect(await balanceOf(customerId)).toBe(500);
    await assertBalanceMatchesLedger(customerId);
  });

  it("keeps a payment beyond everything owed as an advance, and unwinds it on delete", async () => {
    const sale = await ArbSaleService.createArbSale(saleInput(1, 500), userId);
    expect(await balanceOf(customerId)).toBe(-300);

    await ArbSaleService.deleteArbSale(sale.id, userId);
    expect(await balanceOf(customerId)).toBe(0);
    await assertBalanceMatchesLedger(customerId);
  });
});

// ARB is bulk LPG: stock and money move, the cylinder ledger never does. The
// update and delete paths have to hold that line too, not just create.
describe("getArbSales — dates", () => {
  // `?to=` names a whole day; as bare midnight UTC it used to leave the day out
  it("includes a sale made today when filtered to today", async () => {
    await ArbSaleService.createArbSale(saleInput(), userId);
    const today = new Date(businessDayKey(new Date()));

    const { meta } = await ArbSaleService.getArbSales({
      page: 1,
      limit: 20,
      from: today,
      to: today,
    });

    expect(meta.total).toBe(1);
  });
});

describe("updateArbSale", () => {
  it("reposts stock and money without ever touching the godown", async () => {
    const sale = await ArbSaleService.createArbSale(saleInput(5), userId);

    await ArbSaleService.updateArbSale(sale.id, saleInput(2), userId);

    expect(
      (await prisma.stock.findUniqueOrThrow({ where: { id: stockId } }))
        .quantity,
    ).toBe(98);
    expect(await balanceOf(customerId)).toBe(400);

    expect(
      await prisma.cylinderTransaction.count({ where: { productId } }),
    ).toBe(0);
    expect((await godownOf(productId)).filledQty).toBe(0);

    const [cached, summed] = await assertBalanceMatchesLedger(customerId);
    expect(cached).toBe(summed);
  });

  it("appends an ADJUSTMENT rather than editing the original charge", async () => {
    const sale = await ArbSaleService.createArbSale(saleInput(5), userId);

    await ArbSaleService.updateArbSale(sale.id, saleInput(2), userId);

    const entries = await prisma.customerPaymentLedger.findMany({
      where: { customerId },
      orderBy: { id: "asc" },
    });

    expect(entries.map((e) => e.entryType)).toEqual([
      LedgerEntryType.SALE_CHARGE,
      LedgerEntryType.ADJUSTMENT,
      LedgerEntryType.SALE_CHARGE,
    ]);
    // The reversal cancels the original exactly
    expect(Number(entries[1].amount)).toBe(-1000);
  });

  it("keeps the original id and trNo", async () => {
    const sale = await ArbSaleService.createArbSale(saleInput(5), userId);
    const before = await prisma.arbSale.findUniqueOrThrow({
      where: { id: sale.id },
    });

    const updated = await ArbSaleService.updateArbSale(
      sale.id,
      saleInput(2),
      userId,
    );

    expect(updated.id).toBe(sale.id);
    expect(updated.trNo).toBe(before.trNo);
  });
});

describe("deleteArbSale", () => {
  it("puts the batch back and clears the balance", async () => {
    const sale = await ArbSaleService.createArbSale(saleInput(5), userId);

    await ArbSaleService.deleteArbSale(sale.id, userId);

    expect(
      (await prisma.stock.findUniqueOrThrow({ where: { id: stockId } }))
        .quantity,
    ).toBe(100);
    expect(await balanceOf(customerId)).toBe(0);

    const deleted = await prisma.arbSale.findUniqueOrThrow({
      where: { id: sale.id },
    });
    expect(deleted.isDeleted).toBe(true);

    const [cached, summed] = await assertBalanceMatchesLedger(customerId);
    expect(cached).toBe(summed);
  });

  it("hides the sale from the list but keeps its items for audit", async () => {
    const sale = await ArbSaleService.createArbSale(saleInput(5), userId);

    await ArbSaleService.deleteArbSale(sale.id, userId);

    const { meta } = await ArbSaleService.getArbSales({ page: 1, limit: 20 });
    expect(meta.total).toBe(0);

    expect(
      await prisma.arbSaleItem.count({ where: { arbSaleId: sale.id } }),
    ).toBe(1);
  });

  it("refuses to act on a sale that is already deleted", async () => {
    const sale = await ArbSaleService.createArbSale(saleInput(5), userId);
    await ArbSaleService.deleteArbSale(sale.id, userId);

    await expect(
      ArbSaleService.deleteArbSale(sale.id, userId),
    ).rejects.toThrow(/not found/);
  });
});

// 20:00 UTC on 14 Aug is 01:30 on 15 Aug in India — the agency's day
async function atIndiaEarlyMorning<T>(run: () => Promise<T>): Promise<T> {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-08-14T20:00:00Z"));
  try {
    return await run();
  } finally {
    vi.useRealTimers();
  }
}

describe("ARB sale activity log", () => {
  it("logs a delete with the total that was voided", async () => {
    const sale = await ArbSaleService.createArbSale(saleInput(5, 300), userId);
    await ArbSaleService.deleteArbSale(sale.id, userId);

    const entries = await prisma.activityLog.findMany({
      where: { module: "ARB_SALE", entityId: sale.id },
      orderBy: { id: "asc" },
    });
    expect(entries.map((e) => e.action)).toEqual(["CREATE", "DELETE"]);
    expect(entries[1].reference).toBe(sale.trNo);
    expect(entries[1].summary).toContain("Total ₹1,000.00");
    expect(entries[1].summary).toContain("Paid ₹300.00");
  });
});
