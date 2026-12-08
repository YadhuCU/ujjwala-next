import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CommercialSaleType,
  PaymentType,
  ProductType,
  RefType,
  TxnType,
} from "@/generated/client";
import { prisma } from "@/lib/prisma";
import {
  assertBalanceMatchesLedger,
  assertGodownMatchesLedger,
  balanceOf,
  custodyOf,
  godownOf,
  makeCustomer,
  makeFieldStaff,
  makeProduct,
  makeStock,
  makeUser,
  seedGodown,
} from "@/test/factories";
import { PERMISSIONS } from "@/lib/permissions";
import * as CommercialSaleService from "./commercial-sale.service";
import * as DomSaleService from "@/module/dom-sale/dom-sale.service";

let userId: number;
let customerId: number;
let productId: number;
let stockId: number;

beforeEach(async () => {
  userId = (await makeUser()).id;
  customerId = (await makeCustomer()).id;

  const product = await makeProduct(ProductType.COMMERCIAL);
  productId = product.id;
  await seedGodown(productId, { filledQty: 100 });
  stockId = (await makeStock(productId, 100)).id;
});

function saleInput(
  saleType: CommercialSaleType,
  quantity = 10,
  paidAmount = 0,
) {
  return {
    customerId,
    invoiceDate: new Date("2026-08-14"),
    paymentType: PaymentType.CASH,
    paidAmount,
    notes: undefined,
    items: [{ stockId, saleType, quantity, salePrice: 100 }],
    returns: [],
  };
}

describe("createCommercialSale — numbering", () => {
  it("dates the invoice number by the India day, not UTC", async () => {
    const sale = await atIndiaEarlyMorning(() =>
      CommercialSaleService.createCommercialSale(saleInput(CommercialSaleType.SALE, 1), userId),
    );

    const stored = await prisma.commercialSale.findUniqueOrThrow({ where: { id: sale.id } });
    expect(stored.trNo).toMatch(/^COM-20260815-\d{5}$/);
  });
});

describe("createCommercialSale — RENT", () => {
  it("dispatches cylinders and records the customer's custody", async () => {
    await CommercialSaleService.createCommercialSale(
      saleInput(CommercialSaleType.RENT),
      userId,
    );

    expect((await godownOf(productId)).filledQty).toBe(90);
    expect(await custodyOf(customerId, productId)).toBe(10);
    expect(await balanceOf(customerId)).toBe(1000);

    const txn = await prisma.cylinderTransaction.findFirstOrThrow({
      where: { productId, refType: RefType.COMMERCIAL_SALE },
    });
    expect(txn.txnType).toBe(TxnType.RENT_DELIVERY);
    expect(txn.filledDelta).toBe(-10);
    expect(txn.emptyDelta).toBe(0);

    const item = await prisma.commercialSaleItem.findFirstOrThrow({});
    expect(item.cylindersDispatched).toBe(10);
    expect(item.cylindersReturned).toBe(0);
  });
});

describe("createCommercialSale — REFILL", () => {
  it("swaps a filled cylinder for the customer's empty and tracks no custody", async () => {
    await CommercialSaleService.createCommercialSale(
      saleInput(CommercialSaleType.REFILL, 6),
      userId,
    );

    const godown = await godownOf(productId);
    expect(godown.filledQty).toBe(94);
    expect(godown.emptyQty).toBe(6);
    expect(await custodyOf(customerId, productId)).toBe(0);
    expect(await balanceOf(customerId)).toBe(600);

    // One row carries both halves of the swap
    const txns = await prisma.cylinderTransaction.findMany({
      where: { productId, refType: RefType.COMMERCIAL_SALE },
    });
    expect(txns).toHaveLength(1);
    expect(txns[0].txnType).toBe(TxnType.REFILL);
    expect(txns[0].filledDelta).toBe(-6);
    expect(txns[0].emptyDelta).toBe(6);

    const item = await prisma.commercialSaleItem.findFirstOrThrow({});
    expect(item.cylindersDispatched).toBe(0);
    await assertGodownMatchesLedger(productId);
  });

  it("unwinds both halves of the swap on update and delete", async () => {
    const sale = await CommercialSaleService.createCommercialSale(
      saleInput(CommercialSaleType.REFILL, 6),
      userId,
    );

    await CommercialSaleService.updateCommercialSale(
      sale.id,
      saleInput(CommercialSaleType.REFILL, 2),
      userId,
    );
    let godown = await godownOf(productId);
    expect(godown.filledQty).toBe(98);
    expect(godown.emptyQty).toBe(2);
    await assertGodownMatchesLedger(productId);

    await CommercialSaleService.deleteCommercialSale(sale.id, userId);
    godown = await godownOf(productId);
    expect(godown.filledQty).toBe(100);
    expect(godown.emptyQty).toBe(0);
    expect(await balanceOf(customerId)).toBe(0);
    await assertGodownMatchesLedger(productId);
  });
});

describe("createCommercialSale — SALE", () => {
  it("sells outright and tracks no custody", async () => {
    await CommercialSaleService.createCommercialSale(
      saleInput(CommercialSaleType.SALE),
      userId,
    );

    expect((await godownOf(productId)).filledQty).toBe(90);
    expect(await custodyOf(customerId, productId)).toBe(0);

    const txn = await prisma.cylinderTransaction.findFirstOrThrow({
      where: { productId, refType: RefType.COMMERCIAL_SALE },
    });
    expect(txn.txnType).toBe(TxnType.SALE_OUT);
  });

  it("refuses to dispatch more filled cylinders than the godown holds", async () => {
    // A second product with only 4 in the godown, but a batch big enough to
    // pass the stock check — so it is the godown guard that fires.
    const scarce = await makeProduct(ProductType.COMMERCIAL);
    await seedGodown(scarce.id, { filledQty: 4 });
    const scarceStock = await makeStock(scarce.id, 100);

    await expect(
      CommercialSaleService.createCommercialSale(
        {
          ...saleInput(CommercialSaleType.SALE, 10),
          items: [
            {
              stockId: scarceStock.id,
              saleType: CommercialSaleType.SALE,
              quantity: 10,
              salePrice: 100,
            },
          ],
        },
        userId,
      ),
    ).rejects.toThrow(/Insufficient filled cylinders/);

    expect(await prisma.commercialSale.count()).toBe(0);
  });
});

describe("returnCylinders", () => {
  it("brings empties back and reduces custody", async () => {
    const sale = await CommercialSaleService.createCommercialSale(
      saleInput(CommercialSaleType.RENT),
      userId,
    );
    const item = await prisma.commercialSaleItem.findFirstOrThrow({});

    await CommercialSaleService.returnCylinders(
      sale.id,
      { items: [{ itemId: item.id, returnQty: 4 }] },
      userId,
    );

    const godown = await godownOf(productId);
    expect(godown.emptyQty).toBe(4);
    // Filled stays down — the cylinders came back empty
    expect(godown.filledQty).toBe(90);
    expect(await custodyOf(customerId, productId)).toBe(6);

    const { filled, empty } = await assertGodownMatchesLedger(productId);
    expect(filled[0]).toBe(filled[1]);
    expect(empty[0]).toBe(empty[1]);
  });

  it("refuses to take back more than the customer holds", async () => {
    const sale = await CommercialSaleService.createCommercialSale(
      saleInput(CommercialSaleType.RENT),
      userId,
    );
    const item = await prisma.commercialSaleItem.findFirstOrThrow({});

    await expect(
      CommercialSaleService.returnCylinders(
        sale.id,
        { items: [{ itemId: item.id, returnQty: 11 }] },
        userId,
      ),
    ).rejects.toThrow(/exceeds cylinders held/);

    expect(await custodyOf(customerId, productId)).toBe(10);
  });

  it("refuses to return against an outright sale line", async () => {
    const sale = await CommercialSaleService.createCommercialSale(
      saleInput(CommercialSaleType.SALE),
      userId,
    );
    const item = await prisma.commercialSaleItem.findFirstOrThrow({});

    await expect(
      CommercialSaleService.returnCylinders(
        sale.id,
        { items: [{ itemId: item.id, returnQty: 1 }] },
        userId,
      ),
    ).rejects.toThrow(/Only rented cylinders/);
  });
});

describe("updateCommercialSale", () => {
  it("reverses custody and reposts the corrected quantity", async () => {
    const sale = await CommercialSaleService.createCommercialSale(
      saleInput(CommercialSaleType.RENT, 10),
      userId,
    );

    await CommercialSaleService.updateCommercialSale(
      sale.id,
      saleInput(CommercialSaleType.RENT, 3),
      userId,
    );

    expect((await godownOf(productId)).filledQty).toBe(97);
    expect(await custodyOf(customerId, productId)).toBe(3);
    expect(await balanceOf(customerId)).toBe(300);

    const { filled } = await assertGodownMatchesLedger(productId);
    expect(filled[0]).toBe(filled[1]);
  });

  // Its rentals were collected on a later invoice, which never touches this
  // invoice's lines; renting out fewer would leave the customer holding -6
  it("refuses an edit that would leave the customer holding a negative count", async () => {
    const sale = await CommercialSaleService.createCommercialSale(
      saleInput(CommercialSaleType.RENT, 10),
      userId,
    );
    await CommercialSaleService.createCommercialSale(
      { ...saleInput(CommercialSaleType.SALE, 1), items: [], returns: [{ productId, quantity: 10 }] },
      userId,
    );
    expect(await custodyOf(customerId, productId)).toBe(0);

    await expect(
      CommercialSaleService.updateCommercialSale(
        sale.id,
        saleInput(CommercialSaleType.RENT, 4),
        userId,
      ),
    ).rejects.toThrow(/collected on a later invoice/);

    // Refused whole: nothing moved
    expect(await custodyOf(customerId, productId)).toBe(0);
    expect((await godownOf(productId)).filledQty).toBe(90);
  });

  it("still allows an edit that leaves those rentals as they were", async () => {
    const sale = await CommercialSaleService.createCommercialSale(
      saleInput(CommercialSaleType.RENT, 10),
      userId,
    );
    await CommercialSaleService.createCommercialSale(
      { ...saleInput(CommercialSaleType.SALE, 1), items: [], returns: [{ productId, quantity: 10 }] },
      userId,
    );

    await CommercialSaleService.updateCommercialSale(
      sale.id,
      { ...saleInput(CommercialSaleType.RENT, 10), notes: "price corrected" },
      userId,
    );

    expect(await custodyOf(customerId, productId)).toBe(0);
    const { filled } = await assertGodownMatchesLedger(productId);
    expect(filled[0]).toBe(filled[1]);
  });

  it("refuses moving those rentals to another customer", async () => {
    const sale = await CommercialSaleService.createCommercialSale(
      saleInput(CommercialSaleType.RENT, 10),
      userId,
    );
    await CommercialSaleService.createCommercialSale(
      { ...saleInput(CommercialSaleType.SALE, 1), items: [], returns: [{ productId, quantity: 10 }] },
      userId,
    );
    const other = (await makeCustomer()).id;

    await expect(
      CommercialSaleService.updateCommercialSale(
        sale.id,
        { ...saleInput(CommercialSaleType.RENT, 10), customerId: other },
        userId,
      ),
    ).rejects.toThrow(/collected on a later invoice/);
  });

  // Rewriting an invoice whose custody has already moved on cannot be made
  // correct, so it is refused rather than guessed at.
  it("refuses once a return has been recorded", async () => {
    const sale = await CommercialSaleService.createCommercialSale(
      saleInput(CommercialSaleType.RENT),
      userId,
    );
    const item = await prisma.commercialSaleItem.findFirstOrThrow({});

    await CommercialSaleService.returnCylinders(
      sale.id,
      { items: [{ itemId: item.id, returnQty: 2 }] },
      userId,
    );

    await expect(
      CommercialSaleService.updateCommercialSale(
        sale.id,
        saleInput(CommercialSaleType.RENT, 5),
        userId,
      ),
    ).rejects.toThrow(/already has cylinder returns/);
  });
});

describe("deleteCommercialSale", () => {
  it("refuses while the customer still holds cylinders", async () => {
    const sale = await CommercialSaleService.createCommercialSale(
      saleInput(CommercialSaleType.RENT),
      userId,
    );

    await expect(
      CommercialSaleService.deleteCommercialSale(sale.id, userId),
    ).rejects.toThrow(/still with the customer/);
  });

  it("unwinds both the dispatch and the return once everything is back", async () => {
    const sale = await CommercialSaleService.createCommercialSale(
      saleInput(CommercialSaleType.RENT),
      userId,
    );
    const item = await prisma.commercialSaleItem.findFirstOrThrow({});

    await CommercialSaleService.returnCylinders(
      sale.id,
      { items: [{ itemId: item.id, returnQty: 10 }] },
      userId,
    );

    await CommercialSaleService.deleteCommercialSale(sale.id, userId);

    // Back exactly where we started: filled restored, empties removed again
    const godown = await godownOf(productId);
    expect(godown.filledQty).toBe(100);
    expect(godown.emptyQty).toBe(0);
    expect(await balanceOf(customerId)).toBe(0);

    const { filled, empty } = await assertGodownMatchesLedger(productId);
    expect(filled[0]).toBe(filled[1]);
    expect(empty[0]).toBe(empty[1]);
  });
});

// =============================================================================
// CYLINDERS COLLECTED ON THE INVOICE
//
// The field workflow: staff arrive, collect empties, deliver full, write one
// invoice. Collections come off the customer's overall holding rather than off
// a line item, because custody can also come from an opening balance that has
// no invoice behind it at all.
// =============================================================================

/** Give the customer cylinders to hand back, without any invoice behind it. */
async function giveCustomerHolding(qty: number, product = productId) {
  await prisma.customerCylinderLedger.upsert({
    where: { productId_customerId: { productId: product, customerId } },
    update: { pendingCylinder: qty },
    create: { customerId, productId: product, pendingCylinder: qty },
  });
}

describe("collecting cylinders on a new invoice", () => {
  it("reduces what the customer holds and puts empties in the godown", async () => {
    await giveCustomerHolding(7);
    const emptiesBefore = (await godownOf(productId)).emptyQty;

    await CommercialSaleService.createCommercialSale(
      { ...saleInput(CommercialSaleType.SALE, 2), returns: [{ productId, quantity: 5 }] },
      userId,
    );

    expect(await custodyOf(customerId, productId)).toBe(2);
    expect((await godownOf(productId)).emptyQty).toBe(emptiesBefore + 5);
    await assertGodownMatchesLedger(productId);
  });

  it("records the collection on the invoice", async () => {
    await giveCustomerHolding(7);

    const sale = await CommercialSaleService.createCommercialSale(
      { ...saleInput(CommercialSaleType.SALE, 2), returns: [{ productId, quantity: 5 }] },
      userId,
    );

    expect(sale.returns).toHaveLength(1);
    expect(sale.returns[0].quantity).toBe(5);
  });

  it("writes a CYLINDER_RETURN row against the invoice", async () => {
    await giveCustomerHolding(7);

    const sale = await CommercialSaleService.createCommercialSale(
      { ...saleInput(CommercialSaleType.SALE, 2), returns: [{ productId, quantity: 5 }] },
      userId,
    );

    const txns = await prisma.cylinderTransaction.findMany({
      where: {
        refType: RefType.COMMERCIAL_SALE,
        refId: sale.id,
        txnType: TxnType.CYLINDER_RETURN,
      },
    });

    expect(txns).toHaveLength(1);
    expect(txns[0].emptyDelta).toBe(5);
    expect(txns[0].filledDelta).toBe(0);
  });

  // Cylinders delivered full on this visit cannot be the ones handed back on
  // the same visit, so the check is against the holding beforehand.
  it("refuses to collect more than the customer holds", async () => {
    await giveCustomerHolding(3);

    await expect(
      CommercialSaleService.createCommercialSale(
        { ...saleInput(CommercialSaleType.RENT, 10), returns: [{ productId, quantity: 5 }] },
        userId,
      ),
    ).rejects.toThrow(/the customer holds 3/i);
  });

  it("does not let this invoice's own dispatch cover the collection", async () => {
    await giveCustomerHolding(0);

    await expect(
      CommercialSaleService.createCommercialSale(
        { ...saleInput(CommercialSaleType.RENT, 10), returns: [{ productId, quantity: 4 }] },
        userId,
      ),
    ).rejects.toThrow(/the customer holds 0/i);
  });

  it("handles a rental and a collection on the same invoice", async () => {
    await giveCustomerHolding(6);

    await CommercialSaleService.createCommercialSale(
      { ...saleInput(CommercialSaleType.RENT, 4), returns: [{ productId, quantity: 6 }] },
      userId,
    );

    // 6 held, 6 came back, 4 went out
    expect(await custodyOf(customerId, productId)).toBe(4);
    await assertGodownMatchesLedger(productId);
  });

  // The visit where nothing was sold — staff only collected.
  it("allows an invoice with no sale lines at all", async () => {
    await giveCustomerHolding(9);

    const sale = await CommercialSaleService.createCommercialSale(
      { ...saleInput(CommercialSaleType.SALE, 1), items: [], returns: [{ productId, quantity: 9 }] },
      userId,
    );

    expect(sale.items).toHaveLength(0);
    expect(Number(sale.totalAmount)).toBe(0);
    expect(await custodyOf(customerId, productId)).toBe(0);
    expect(await balanceOf(customerId)).toBe(0);
    await assertGodownMatchesLedger(productId);
  });
});

describe("correcting an invoice that collected cylinders", () => {
  it("gives the cylinders back before reposting the new figure", async () => {
    await giveCustomerHolding(8);

    const sale = await CommercialSaleService.createCommercialSale(
      { ...saleInput(CommercialSaleType.SALE, 2), returns: [{ productId, quantity: 5 }] },
      userId,
    );
    expect(await custodyOf(customerId, productId)).toBe(3);

    await CommercialSaleService.updateCommercialSale(
      sale.id,
      { ...saleInput(CommercialSaleType.SALE, 2), returns: [{ productId, quantity: 2 }] },
      userId,
    );

    // 8 held, corrected to 2 collected
    expect(await custodyOf(customerId, productId)).toBe(6);
    await assertGodownMatchesLedger(productId);
  });

  it("restores the holding when the collection is removed entirely", async () => {
    await giveCustomerHolding(8);

    const sale = await CommercialSaleService.createCommercialSale(
      { ...saleInput(CommercialSaleType.SALE, 2), returns: [{ productId, quantity: 5 }] },
      userId,
    );

    await CommercialSaleService.updateCommercialSale(
      sale.id,
      { ...saleInput(CommercialSaleType.SALE, 2), returns: [] },
      userId,
    );

    expect(await custodyOf(customerId, productId)).toBe(8);
    expect(
      await prisma.commercialSaleReturn.count({ where: { commercialSaleId: sale.id } }),
    ).toBe(0);
    await assertGodownMatchesLedger(productId);
  });

  it("puts the cylinders back on the customer when the invoice is deleted", async () => {
    await giveCustomerHolding(8);

    const sale = await CommercialSaleService.createCommercialSale(
      { ...saleInput(CommercialSaleType.SALE, 2), returns: [{ productId, quantity: 5 }] },
      userId,
    );

    await CommercialSaleService.deleteCommercialSale(sale.id, userId);

    expect(await custodyOf(customerId, productId)).toBe(8);
    await assertGodownMatchesLedger(productId);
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

// =============================================================================
// A DOMESTIC SALE WITH THE SAME NUMBER
// The sale modules number their documents separately, so domestic sale #1 and
// commercial invoice #1 coexist. Both used to post to the cylinder ledger as
// "INVOICE 1", and editing or deleting one voided the other's rows too — the
// godown then disagreed with the batches (production, 2026-11-26).
// =============================================================================

describe("a domestic sale carrying the same number", () => {
  async function domesticSaleNumberedLikeTheInvoice() {
    const officeId = (await makeUser("Office")).id;
    const staffId = (await makeFieldStaff("Ravi")).id;
    const office = {
      userId: officeId,
      permissions: [
        PERMISSIONS.DOMESTIC_SALE_CREATE,
        PERMISSIONS.DOMESTIC_SALE_READ,
        PERMISSIONS.DOMESTIC_SALE_READ_ALL,
        PERMISSIONS.DOMESTIC_SALE_UPDATE,
        PERMISSIONS.DOMESTIC_SALE_DELETE,
      ],
    };

    const domestic = await makeProduct(ProductType.DOMESTIC);
    await seedGodown(domestic.id, { filledQty: 50 });
    const domesticStock = await makeStock(domestic.id, 50);

    const round = (quantity: number) => ({
      paymentType: PaymentType.CASH,
      discount: undefined,
      notes: undefined,
      fieldStaffId: staffId,
      items: [
        {
          stockId: domesticStock.id,
          quantity,
          salePrice: 900,
          saleType: CommercialSaleType.RENT,
          emptiesCollected: quantity,
        },
      ],
    });

    const invoice = await CommercialSaleService.createCommercialSale(
      saleInput(CommercialSaleType.RENT, 10),
      userId,
    );
    const domSale = await DomSaleService.createDomSale(round(3), office);
    expect(domSale.id).toBe(invoice.id);

    return { invoice, domSale, domestic, office, round };
  }

  /** The godown's filled count agrees with what the batches hold. */
  async function expectFilledMatchesBatches(id: number) {
    const batches = await prisma.stock.aggregate({
      where: { productId: id, isDeleted: false },
      _sum: { quantity: true },
    });
    expect((await godownOf(id)).filledQty).toBe(batches._sum.quantity);
    await assertGodownMatchesLedger(id);
  }

  it("deleting the domestic sale leaves the invoice's movements alone", async () => {
    const { domSale, domestic, office } = await domesticSaleNumberedLikeTheInvoice();

    await DomSaleService.deleteDomSale(domSale.id, office);

    expect((await godownOf(productId)).filledQty).toBe(90);
    await expectFilledMatchesBatches(productId);
    expect((await godownOf(domestic.id)).filledQty).toBe(50);
    await expectFilledMatchesBatches(domestic.id);
  });

  it("editing the invoice leaves the domestic sale's movements alone", async () => {
    const { invoice, domestic } = await domesticSaleNumberedLikeTheInvoice();

    await CommercialSaleService.updateCommercialSale(
      invoice.id,
      saleInput(CommercialSaleType.RENT, 4),
      userId,
    );

    expect((await godownOf(productId)).filledQty).toBe(96);
    await expectFilledMatchesBatches(productId);
    const domesticGodown = await godownOf(domestic.id);
    expect(domesticGodown.filledQty).toBe(47);
    expect(domesticGodown.emptyQty).toBe(3);
    await expectFilledMatchesBatches(domestic.id);
  });

  it("editing the domestic sale leaves the invoice's movements alone", async () => {
    const { domSale, domestic, office, round } =
      await domesticSaleNumberedLikeTheInvoice();

    await DomSaleService.updateDomSale(domSale.id, round(5), office);

    expect((await godownOf(productId)).filledQty).toBe(90);
    await expectFilledMatchesBatches(productId);
    expect((await godownOf(domestic.id)).filledQty).toBe(45);
    await expectFilledMatchesBatches(domestic.id);
  });

  it("labels each module's rows with its own reference type", async () => {
    const { invoice, domestic } = await domesticSaleNumberedLikeTheInvoice();

    // Leave out the seed stock adjustment, which is MANUAL with its own id
    const saleRows = { refId: invoice.id, txnType: { not: TxnType.ADJUSTMENT } };
    const commercialRows = await prisma.cylinderTransaction.findMany({
      where: { productId, ...saleRows },
    });
    const domesticRows = await prisma.cylinderTransaction.findMany({
      where: { productId: domestic.id, ...saleRows },
    });
    expect(commercialRows.map((r) => r.refType)).toEqual([RefType.COMMERCIAL_SALE]);
    expect(new Set(domesticRows.map((r) => r.refType))).toEqual(
      new Set([RefType.DOMESTIC_SALE]),
    );
  });
});

// Each line carries its own unit discount: pre-filled from the customer, but
// one product's rate can differ from the rest.
describe("commercial sale — unit discount", () => {
  let otherStockId: number;

  beforeEach(async () => {
    const other = await makeProduct(ProductType.COMMERCIAL);
    await seedGodown(other.id, { filledQty: 100 });
    otherStockId = (await makeStock(other.id, 100)).id;
  });

  function discountedInput(rate: number, otherRate = rate) {
    return {
      ...saleInput(CommercialSaleType.RENT),
      items: [
        { stockId, saleType: CommercialSaleType.RENT, quantity: 4, salePrice: 100, unitDiscount: rate },
        { stockId, saleType: CommercialSaleType.REFILL, quantity: 1, salePrice: 100, unitDiscount: rate },
        { stockId: otherStockId, saleType: CommercialSaleType.SALE, quantity: 2, salePrice: 500, unitDiscount: otherRate },
      ],
    };
  }

  it("takes each line's own rate off its cylinders", async () => {
    const sale = await CommercialSaleService.createCommercialSale(
      discountedInput(10, 40),
      userId,
    );

    // 5 × (100 − 10) + 2 × (500 − 40) = 450 + 920
    const stored = await prisma.commercialSale.findUniqueOrThrow({
      where: { id: sale.id },
      include: { items: { orderBy: { id: "asc" } } },
    });
    expect(Number(stored.discount)).toBe(130);
    expect(Number(stored.totalAmount)).toBe(1370);
    expect(stored.items.map((i) => [Number(i.unitDiscount), Number(i.netTotal)])).toEqual([
      [10, 360],
      [10, 90],
      [40, 920],
    ]);
    expect(await balanceOf(customerId)).toBe(1370);
  });

  it("recomputes from the corrected lines on edit", async () => {
    const sale = await CommercialSaleService.createCommercialSale(
      discountedInput(10, 40),
      userId,
    );
    await CommercialSaleService.updateCommercialSale(
      sale.id,
      {
        ...saleInput(CommercialSaleType.SALE),
        items: [{ stockId, saleType: CommercialSaleType.SALE, quantity: 3, salePrice: 100, unitDiscount: 20 }],
      },
      userId,
    );

    const stored = await prisma.commercialSale.findUniqueOrThrow({ where: { id: sale.id } });
    expect(Number(stored.discount)).toBe(60);
    expect(Number(stored.totalAmount)).toBe(240);
    expect(await balanceOf(customerId)).toBe(240);
    await assertBalanceMatchesLedger(customerId);
  });

  it("has no discount on a line without a rate", async () => {
    const sale = await CommercialSaleService.createCommercialSale(
      saleInput(CommercialSaleType.SALE, 2),
      userId,
    );
    const stored = await prisma.commercialSale.findUniqueOrThrow({ where: { id: sale.id } });
    expect(stored.discount).toBeNull();
    expect(Number(stored.totalAmount)).toBe(200);
  });

  it("refuses a rate above the line's price", async () => {
    await expect(
      CommercialSaleService.createCommercialSale(discountedInput(10, 600), userId),
    ).rejects.toThrow(/more than the line's price/i);
  });
});

// A customer may pay part of an invoice now and settle the rest on the next.
describe("commercial sale — paid amount", () => {
  it("records a part payment, leaving the rest on the customer's balance", async () => {
    await CommercialSaleService.createCommercialSale(
      saleInput(CommercialSaleType.SALE, 10, 400),
      userId,
    );
    expect(await balanceOf(customerId)).toBe(600);
    await assertBalanceMatchesLedger(customerId);
  });

  it("puts a payment above the invoice toward the earlier due", async () => {
    await CommercialSaleService.createCommercialSale(
      saleInput(CommercialSaleType.SALE, 10, 400),
      userId,
    ); // owes 600
    const second = await CommercialSaleService.createCommercialSale(
      saleInput(CommercialSaleType.SALE, 2, 800),
      userId,
    ); // 200, pays 800

    expect(await balanceOf(customerId)).toBe(0);
    const payment = await prisma.customerPaymentLedger.findFirstOrThrow({
      where: { refId: second.id, entryType: "PAYMENT" },
    });
    expect(Number(payment.amount)).toBe(-800);
    await assertBalanceMatchesLedger(customerId);
  });

  it("keeps a payment beyond everything owed as an advance, through edit and delete", async () => {
    const sale = await CommercialSaleService.createCommercialSale(
      saleInput(CommercialSaleType.SALE, 2, 500),
      userId,
    );
    expect(await balanceOf(customerId)).toBe(-300);

    await CommercialSaleService.updateCommercialSale(
      sale.id,
      saleInput(CommercialSaleType.SALE, 2, 200),
      userId,
    );
    expect(await balanceOf(customerId)).toBe(0);

    await CommercialSaleService.updateCommercialSale(
      sale.id,
      saleInput(CommercialSaleType.SALE, 1, 600),
      userId,
    );
    expect(await balanceOf(customerId)).toBe(-500);

    await CommercialSaleService.deleteCommercialSale(sale.id, userId);
    expect(await balanceOf(customerId)).toBe(0);
    await assertBalanceMatchesLedger(customerId);
  });
});

// Whose round an invoice is: the office names the field staff; anyone else is
// recorded as themselves.
describe("commercial sale — field staff", () => {
  const office = (userId: number) => ({
    userId,
    permissions: [
      PERMISSIONS.COMMERCIAL_SALE_CREATE,
      PERMISSIONS.COMMERCIAL_SALE_RECORD_FOR_OTHERS,
    ],
  });
  const fieldUser = (userId: number) => ({
    userId,
    permissions: [PERMISSIONS.COMMERCIAL_SALE_CREATE],
  });

  it("records whoever enters it when nobody is named", async () => {
    const sale = await CommercialSaleService.createCommercialSale(
      saleInput(CommercialSaleType.SALE, 1),
      userId,
    );
    expect(sale.fieldStaffId).toBe(userId);
  });

  it("lets the office record an invoice for a field staff member", async () => {
    const staff = await makeFieldStaff();
    const sale = await CommercialSaleService.createCommercialSale(
      { ...saleInput(CommercialSaleType.SALE, 1), fieldStaffId: staff.id },
      office(userId),
    );
    expect(sale.fieldStaffId).toBe(staff.id);
    expect(sale.createdById).toBe(userId);
  });

  it("refuses a field staff member booking a round under a colleague's name", async () => {
    const me = await makeFieldStaff("Me");
    const colleague = await makeFieldStaff("Colleague");
    await expect(
      CommercialSaleService.createCommercialSale(
        { ...saleInput(CommercialSaleType.SALE, 1), fieldStaffId: colleague.id },
        fieldUser(me.id),
      ),
    ).rejects.toThrow(/made yourself/i);
  });

  it("refuses naming someone who cannot make commercial sales", async () => {
    const outsider = await makeUser("No role");
    await expect(
      CommercialSaleService.createCommercialSale(
        { ...saleInput(CommercialSaleType.SALE, 1), fieldStaffId: outsider.id },
        office(userId),
      ),
    ).rejects.toThrow(/cannot make commercial sales/i);
  });

  it("keeps the field staff when an edit names nobody", async () => {
    const staff = await makeFieldStaff();
    const sale = await CommercialSaleService.createCommercialSale(
      { ...saleInput(CommercialSaleType.SALE, 1), fieldStaffId: staff.id },
      office(userId),
    );
    const updated = await CommercialSaleService.updateCommercialSale(
      sale.id,
      saleInput(CommercialSaleType.SALE, 2),
      office(userId),
    );
    expect(updated.fieldStaffId).toBe(staff.id);
  });
});

describe("commercial sale activity log", () => {
  it("logs a return against a line as an edit of the invoice", async () => {
    const sale = await CommercialSaleService.createCommercialSale(
      saleInput(CommercialSaleType.RENT, 10),
      userId,
    );
    const product = await prisma.product.findUniqueOrThrow({ where: { id: productId } });

    await CommercialSaleService.returnCylinders(
      sale.id,
      { items: [{ itemId: sale.items[0].id, returnQty: 2 }] },
      userId,
    );

    const entries = await prisma.activityLog.findMany({
      where: { module: "COMMERCIAL_SALE", entityId: sale.id },
      orderBy: { id: "asc" },
    });
    expect(entries.map((e) => e.action)).toEqual(["CREATE", "UPDATE"]);
    expect(entries[0].summary).toContain("Total ₹1,000.00");
    expect(entries[1].reference).toBe(sale.trNo);
    expect(entries[1].summary).toBe(`2 × ${product.name} empties returned`);
  });
});
