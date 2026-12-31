import { beforeEach, describe, expect, it } from "vitest";
import {
  CommercialSaleType,
  LedgerEntryType,
  PaymentType,
  ProductType,
  RefType,
  TxnType,
} from "@/generated/client";
import { prisma } from "@/lib/prisma";
import { PERMISSIONS } from "@/lib/permissions";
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
import * as CommercialSaleService from "@/module/commercial-sale/commercial-sale.service";
import * as CustomerService from "@/module/customer/customer.service";
import * as DomSaleService from "@/module/dom-sale/dom-sale.service";
import * as StockAdjustmentService from "@/module/stock-adjustment/stock-adjustment.service";
import * as SecurityDepositService from "./security-deposit.service";

const { SALE, RENT, REFILL } = CommercialSaleType;

let userId: number;
let customerId: number;
let productId: number;
let stockId: number;

beforeEach(async () => {
  userId = (await makeUser("Office")).id;
  customerId = (await makeCustomer({ name: "Hotel Aryaas" })).id;
  productId = (await makeProduct(ProductType.COMMERCIAL, { name: "19 kg" })).id;
  await seedGodown(productId, { filledQty: 50 });
  stockId = (await makeStock(productId, 50)).id;
});

type Line = {
  stockId?: number;
  saleType?: CommercialSaleType;
  quantity?: number;
  salePrice?: number;
  unitDiscount?: number;
  securityDeposit?: number;
};

const invoice = (lines: Line[], paidAmount = 0, customer = customerId) => ({
  customerId: customer,
  invoiceDate: new Date(),
  paymentType: PaymentType.CASH,
  paidAmount,
  fieldStaffId: undefined,
  notes: undefined,
  items: lines.map((line) => ({
    stockId,
    saleType: SALE as CommercialSaleType,
    quantity: 1,
    salePrice: 2900,
    unitDiscount: undefined,
    ...line,
  })),
  returns: [],
});

const sell = (lines: Line[], paidAmount = 0, customer = customerId) =>
  CommercialSaleService.createCommercialSale(
    invoice(lines, paidAmount, customer),
    userId,
  );

const refund = (
  overrides: Partial<{
    customerId: number;
    productId: number;
    quantity: number;
    unitAmount: number;
    settlement: "CASH" | "CHEQUE" | "DUES";
  }> = {},
) =>
  SecurityDepositService.createRefund(
    {
      source: "COMMERCIAL",
      customerId,
      productId,
      quantity: 1,
      unitAmount: 2000,
      settlement: "DUES",
      notes: undefined,
      ...overrides,
    },
    userId,
  );

const heldBy = (customer = customerId) =>
  SecurityDepositService.getHeldDeposits({
    source: "COMMERCIAL",
    customerId: customer,
  });

const entries = (customer = customerId) =>
  prisma.customerPaymentLedger.findMany({
    where: { customerId: customer },
    orderBy: { id: "asc" },
  });

/** Both caches agree with the ledgers they are derived from. */
async function expectLedgersAgree(customer = customerId, product = productId) {
  const [balance, ledger] = await assertBalanceMatchesLedger(customer);
  expect(balance).toBe(ledger);
  const godown = await assertGodownMatchesLedger(product);
  expect(godown.filled[0]).toBe(godown.filled[1]);
  expect(godown.empty[0]).toBe(godown.empty[1]);
}

// =============================================================================
// COMMERCIAL: THE DEPOSIT ON THE SALE
// =============================================================================

describe("a commercial Full sale with a deposit", () => {
  // The worked example the feature was agreed on
  it("charges the gas and the deposit, and keeps them apart", async () => {
    const sale = await sell([{ quantity: 2, securityDeposit: 2000 }], 7000);

    expect(Number(sale.totalAmount)).toBe(5800);
    expect(Number(sale.depositAmount)).toBe(4000);
    expect(Number(sale.paidAmount)).toBe(7000);
    expect(Number(sale.items[0].netTotal)).toBe(5800);
    expect(Number(sale.items[0].securityDeposit)).toBe(2000);

    expect(await balanceOf(customerId)).toBe(2800);
    expect(
      (await entries()).map((e) => [e.entryType, Number(e.amount)]),
    ).toEqual([
      [LedgerEntryType.SALE_CHARGE, 5800],
      [LedgerEntryType.DEPOSIT, 4000],
      [LedgerEntryType.PAYMENT, -7000],
    ]);
    expect(await heldBy()).toEqual([
      { productId, productName: "19 kg", quantity: 2, amount: 4000, suggestedUnit: 2000 },
    ]);
    // Sold, not rented: it is never counted as a cylinder they hold
    expect(await custodyOf(customerId, productId)).toBe(0);
    await expectLedgersAgree();
  });

  it("then refunds one against what they owe", async () => {
    const sale = await sell([{ quantity: 2, securityDeposit: 2000 }], 7000);
    const made = await refund();

    expect(made.refundNo).toMatch(/^SDR-\d{8}-00001$/);
    expect(Number(made.amount)).toBe(2000);
    expect(await balanceOf(customerId)).toBe(800);
    expect(await heldBy()).toMatchObject([{ quantity: 1, amount: 2000 }]);
    expect((await godownOf(productId)).emptyQty).toBe(1);
    expect(await custodyOf(customerId, productId)).toBe(0);

    // The sale itself is untouched
    const after = await prisma.commercialSale.findUniqueOrThrow({
      where: { id: sale.id },
    });
    expect(Number(after.totalAmount)).toBe(5800);
    expect(Number(after.depositAmount)).toBe(4000);
    await expectLedgersAgree();
  });

  it("writes no deposit row when there is none", async () => {
    await sell([{ quantity: 1, securityDeposit: 0 }], 2900);
    expect((await entries()).map((e) => e.entryType)).toEqual([
      LedgerEntryType.SALE_CHARGE,
      LedgerEntryType.PAYMENT,
    ]);
    expect(await heldBy()).toEqual([]);
  });

  it("never discounts a deposit", async () => {
    const sale = await sell([
      { quantity: 2, unitDiscount: 100, securityDeposit: 2050 },
    ]);
    expect(Number(sale.totalAmount)).toBe(5600);
    expect(Number(sale.discount)).toBe(200);
    expect(Number(sale.depositAmount)).toBe(4100);
    expect(await balanceOf(customerId)).toBe(9700);
  });

  it.each([RENT, REFILL])("refuses a deposit on a %s line", async (saleType) => {
    await expect(
      sell([{ saleType, securityDeposit: 2000 }]),
    ).rejects.toThrow(/only taken on a Full line/i);
    expect(await prisma.commercialSale.count()).toBe(0);
  });

  it("ignores a zero deposit on another kind of line", async () => {
    const sale = await sell([{ saleType: RENT, securityDeposit: 0 }]);
    expect(sale.items[0].securityDeposit).toBeNull();
  });
});

describe("editing a commercial sale with a deposit", () => {
  const edit = (id: number, input: ReturnType<typeof invoice>) =>
    CommercialSaleService.updateCommercialSale(id, input, userId);

  it("adds, changes and removes one", async () => {
    const sale = await sell([{ quantity: 2, securityDeposit: 0 }]);
    expect(await balanceOf(customerId)).toBe(5800);

    await edit(sale.id, invoice([{ quantity: 2, securityDeposit: 2000 }], 1000));
    expect(await balanceOf(customerId)).toBe(8800);
    expect(await heldBy()).toMatchObject([{ quantity: 2, amount: 4000 }]);
    await expectLedgersAgree();

    await edit(sale.id, invoice([{ quantity: 1, securityDeposit: 2500 }], 1000));
    expect(await balanceOf(customerId)).toBe(4400);
    expect(await heldBy()).toMatchObject([{ quantity: 1, amount: 2500 }]);
    await expectLedgersAgree();

    await edit(sale.id, invoice([{ quantity: 1, securityDeposit: 0 }]));
    expect(await balanceOf(customerId)).toBe(2900);
    expect(await heldBy()).toEqual([]);
    await expectLedgersAgree();
  });

  it("drops the deposit when the line is no longer Full", async () => {
    const sale = await sell([{ quantity: 2, securityDeposit: 2000 }]);
    const updated = await edit(sale.id, invoice([{ quantity: 2, saleType: RENT }]));

    expect(Number(updated.depositAmount)).toBe(0);
    expect(await balanceOf(customerId)).toBe(5800);
    expect(await custodyOf(customerId, productId)).toBe(2);
    await expectLedgersAgree();
  });

  it("moves the deposit with the invoice to another customer", async () => {
    const other = (await makeCustomer()).id;
    const sale = await sell([{ quantity: 2, securityDeposit: 2000 }], 1000);

    await edit(
      sale.id,
      invoice([{ quantity: 2, securityDeposit: 2000 }], 1000, other),
    );

    expect(await balanceOf(customerId)).toBe(0);
    expect(await balanceOf(other)).toBe(8800);
    expect(await heldBy()).toEqual([]);
    expect(await heldBy(other)).toMatchObject([{ quantity: 2, amount: 4000 }]);
    await expectLedgersAgree();
    await expectLedgersAgree(other);
  });

  it("takes the deposit off the balance on delete", async () => {
    const sale = await sell([{ quantity: 2, securityDeposit: 2000 }], 7000);
    await CommercialSaleService.deleteCommercialSale(sale.id, userId);

    expect(await balanceOf(customerId)).toBe(0);
    expect(await heldBy()).toEqual([]);
    await expectLedgersAgree();
  });

  it("logs the change of deposit", async () => {
    const sale = await sell([{ quantity: 1, securityDeposit: 2000 }]);
    await edit(sale.id, invoice([{ quantity: 1, securityDeposit: 1500 }]));

    const [created, updated] = await prisma.activityLog.findMany({
      where: { module: "COMMERCIAL_SALE" },
      orderBy: { id: "asc" },
    });
    expect(created.summary).toContain("Deposit ₹2,000.00");
    expect(updated.summary).toBe("Deposit ₹2,000.00 → ₹1,500.00");
  });
});

describe("a sale whose deposit has been refunded", () => {
  const REFUSED = /already been refunded. Reverse the refund first/i;

  it("cannot be deleted, until the refund is reversed", async () => {
    const sale = await sell([{ quantity: 2, securityDeposit: 2000 }]);
    const made = await refund();

    await expect(
      CommercialSaleService.deleteCommercialSale(sale.id, userId),
    ).rejects.toThrow(REFUSED);
    // Rolled back whole: the sale still stands
    expect(await balanceOf(customerId)).toBe(7800);
    await expectLedgersAgree();

    await SecurityDepositService.reverseRefund(made.id, userId);
    await CommercialSaleService.deleteCommercialSale(sale.id, userId);
    expect(await balanceOf(customerId)).toBe(0);
    await expectLedgersAgree();
  });

  it("cannot be cut down below what was refunded, in cylinders or money", async () => {
    const sale = await sell([{ quantity: 2, securityDeposit: 2000 }]);
    await refund({ quantity: 2 });
    const edit = (line: Line) =>
      CommercialSaleService.updateCommercialSale(sale.id, invoice([line]), userId);

    await expect(edit({ quantity: 1, securityDeposit: 4000 })).rejects.toThrow(REFUSED);
    await expect(edit({ quantity: 2, securityDeposit: 1999 })).rejects.toThrow(REFUSED);
    await expect(edit({ quantity: 2, saleType: RENT })).rejects.toThrow(REFUSED);
    // The gas can still be corrected
    await edit({ quantity: 2, salePrice: 2800, securityDeposit: 2000 });
    expect(await balanceOf(customerId)).toBe(5600);
    await expectLedgersAgree();
  });

  it("cannot be moved to another customer", async () => {
    const other = (await makeCustomer()).id;
    const sale = await sell([{ quantity: 1, securityDeposit: 2000 }]);
    await refund();

    await expect(
      CommercialSaleService.updateCommercialSale(
        sale.id,
        invoice([{ quantity: 1, securityDeposit: 2000 }], 0, other),
        userId,
      ),
    ).rejects.toThrow(REFUSED);
  });

  it("can go when another sale still covers the refund", async () => {
    const first = await sell([{ quantity: 1, securityDeposit: 2000 }]);
    await sell([{ quantity: 1, securityDeposit: 2000 }]);
    await refund();

    await CommercialSaleService.deleteCommercialSale(first.id, userId);
    expect(await heldBy()).toEqual([]);
    await expectLedgersAgree();
  });
});

// =============================================================================
// COMMERCIAL: REFUNDS
// =============================================================================

describe("refunding a commercial deposit", () => {
  it.each([PaymentType.CASH, PaymentType.CHEQUE])(
    "in %s leaves what they owe alone: the money was handed over",
    async (settlement) => {
      await sell([{ quantity: 2, securityDeposit: 2000 }], 7000);
      const made = await refund({ settlement });

      expect(await balanceOf(customerId)).toBe(2800);
      const rows = (await entries()).filter(
        (e) => e.refType === RefType.DEPOSIT_REFUND,
      );
      expect(
        rows.map((e) => [e.entryType, Number(e.amount), e.paymentMethod, e.refId]),
      ).toEqual([
        [LedgerEntryType.DEPOSIT_REFUND, -2000, null, made.id],
        [LedgerEntryType.REFUND_PAID, 2000, settlement, made.id],
      ]);
      await expectLedgersAgree();
    },
  );

  it("brings the cylinder into the godown as an empty, under its own reference", async () => {
    await sell([{ quantity: 3, securityDeposit: 2000 }]);
    const made = await refund({ quantity: 2 });

    const txn = await prisma.cylinderTransaction.findFirstOrThrow({
      where: { refType: RefType.DEPOSIT_REFUND },
    });
    expect(txn).toMatchObject({
      txnType: TxnType.CYLINDER_RETURN,
      filledDelta: 0,
      emptyDelta: 2,
      refId: made.id,
    });
    expect((await godownOf(productId)).emptyQty).toBe(2);
    await expectLedgersAgree();
  });

  it("allows less than the deposit, and does not offer the rest with the next cylinder", async () => {
    await sell([{ quantity: 1, securityDeposit: 2000 }]);
    await refund({ unitAmount: 1500 });
    expect(await heldBy()).toEqual([]);

    await sell([{ quantity: 1, securityDeposit: 2000 }]);
    expect(await heldBy()).toMatchObject([
      { quantity: 1, amount: 2500, suggestedUnit: 2000 },
    ]);
  });

  it("refuses more cylinders than a deposit is held for", async () => {
    await sell([{ quantity: 2, securityDeposit: 2000 }]);
    await expect(refund({ quantity: 3, unitAmount: 100 })).rejects.toThrow(
      /a deposit is held for 2/i,
    );
  });

  it("refuses more money than is held", async () => {
    await sell([{ quantity: 2, securityDeposit: 2000 }]);
    await expect(refund({ quantity: 1, unitAmount: 4000.01 })).rejects.toThrow(
      /only ₹4,000.00 is held/i,
    );
  });

  it("refuses another customer's deposit, and a size nothing was taken for", async () => {
    await sell([{ quantity: 2, securityDeposit: 2000 }]);
    const other = (await makeCustomer()).id;
    const small = (await makeProduct(ProductType.COMMERCIAL)).id;

    await expect(refund({ customerId: other })).rejects.toThrow(/no security deposit is held/i);
    await expect(refund({ productId: small })).rejects.toThrow(/no security deposit is held/i);
    expect(await prisma.securityDepositRefund.count()).toBe(0);
  });

  it("lets only one of two refunds at once have the last deposit", async () => {
    await sell([{ quantity: 1, securityDeposit: 2000 }]);

    const results = await Promise.allSettled([refund(), refund()]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await prisma.securityDepositRefund.count()).toBe(1);
    await expectLedgersAgree();
  });

  it("does not let a delete and a refund of the same deposit both through", async () => {
    const sale = await sell([{ quantity: 1, securityDeposit: 2000 }]);

    const results = await Promise.allSettled([
      CommercialSaleService.deleteCommercialSale(sale.id, userId),
      refund(),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    await expectLedgersAgree();
  });

  it("keeps a customer whose deposit is held from being deleted", async () => {
    // Paid in full, nothing rented: only the deposit stands in the way
    await sell([{ quantity: 1, securityDeposit: 2000 }], 4900);
    await expect(CustomerService.deleteCustomer(customerId, userId)).rejects.toThrow(
      /security deposit is still held.*1 × 19 kg/i,
    );

    await refund({ settlement: "CASH" });
    await CustomerService.deleteCustomer(customerId, userId);
    expect(
      (await prisma.customer.findUniqueOrThrow({ where: { id: customerId } })).isDeleted,
    ).toBe(true);
  });
});

// =============================================================================
// REVERSING
// =============================================================================

describe("reversing a refund", () => {
  it.each(["CASH", "CHEQUE", "DUES"] as const)(
    "puts everything back (%s)",
    async (settlement) => {
      await sell([{ quantity: 2, securityDeposit: 2000 }], 7000);
      const made = await refund({ settlement });

      const reversed = await SecurityDepositService.reverseRefund(made.id, userId);

      expect(reversed.reversedAt).not.toBeNull();
      expect(reversed.reversedBy?.id).toBe(userId);
      expect(await balanceOf(customerId)).toBe(2800);
      expect((await godownOf(productId)).emptyQty).toBe(0);
      expect(await heldBy()).toMatchObject([{ quantity: 2, amount: 4000 }]);

      // Every row of the refund has its opposite, pointing back at it
      const rows = (await entries()).filter((e) => e.refType === RefType.DEPOSIT_REFUND);
      const originals = rows.filter((e) => e.voidedEntryId === null);
      expect(rows).toHaveLength(originals.length * 2);
      for (const original of originals) {
        const undo = rows.find((e) => e.voidedEntryId === original.id)!;
        expect(undo.entryType).toBe(original.entryType);
        expect(Number(undo.amount)).toBe(-Number(original.amount));
      }
      await expectLedgersAgree();
    },
  );

  it("works once only, even when pressed twice at once", async () => {
    await sell([{ quantity: 2, securityDeposit: 2000 }]);
    const made = await refund();

    const results = await Promise.allSettled([
      SecurityDepositService.reverseRefund(made.id, userId),
      SecurityDepositService.reverseRefund(made.id, userId),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    await expect(
      SecurityDepositService.reverseRefund(made.id, userId),
    ).rejects.toThrow(/already reversed/i);
    expect(await balanceOf(customerId)).toBe(9800);
    await expectLedgersAgree();
  });

  it("is refused once the empty has left the godown", async () => {
    await sell([{ quantity: 1, securityDeposit: 2000 }]);
    const made = await refund();
    await StockAdjustmentService.createStockAdjustment(
      { productId, filledDelta: 0, emptyDelta: -1, reason: "Sent to the vendor" },
      userId,
    );

    await expect(
      SecurityDepositService.reverseRefund(made.id, userId),
    ).rejects.toThrow(/the godown has 0 of these empties left/i);
    expect((await godownOf(productId)).emptyQty).toBe(0);
  });

  it("logs the refund and the reversal", async () => {
    await sell([{ quantity: 1, securityDeposit: 2000 }]);
    const made = await refund();
    await SecurityDepositService.reverseRefund(made.id, userId);

    const logs = await prisma.activityLog.findMany({
      where: { module: "SECURITY_DEPOSIT" },
      orderBy: { id: "asc" },
    });
    expect(logs.map((l) => [l.action, l.reference])).toEqual([
      ["CREATE", made.refundNo],
      ["DELETE", made.refundNo],
    ]);
    expect(logs[0].summary).toBe(
      "Customer Hotel Aryaas; Returned 1 × 19 kg; Refunded ₹2,000.00 (taken off what they owe)",
    );
  });
});

// =============================================================================
// DOMESTIC
// =============================================================================

describe("domestic deposits", () => {
  let staffId: number;
  let domProductId: number;
  let domStockId: number;

  beforeEach(async () => {
    staffId = (await makeFieldStaff("Ravi")).id;
    domProductId = (await makeProduct(ProductType.DOMESTIC, { name: "14.2 kg" })).id;
    await seedGodown(domProductId, { filledQty: 20 });
    domStockId = (await makeStock(domProductId, 20)).id;
  });

  const office = () => ({
    userId,
    permissions: [
      PERMISSIONS.DOMESTIC_SALE_CREATE,
      PERMISSIONS.DOMESTIC_SALE_READ_ALL,
      PERMISSIONS.DOMESTIC_SALE_UPDATE,
      PERMISSIONS.DOMESTIC_SALE_DELETE,
    ],
  });
  const round = (
    lines: { saleType?: CommercialSaleType; quantity?: number; securityDeposit?: number }[],
    discount?: number,
  ) => ({
    paymentType: PaymentType.CASH,
    fieldStaffId: staffId,
    discount,
    notes: undefined,
    items: lines.map((line) => ({
      stockId: domStockId,
      quantity: 1,
      salePrice: 900,
      saleType: SALE as CommercialSaleType,
      emptiesCollected: 0,
      ...line,
    })),
  });
  const domRefund = (overrides: { quantity?: number; unitAmount?: number } = {}) =>
    SecurityDepositService.createRefund(
      {
        source: "DOMESTIC",
        fieldStaffId: staffId,
        productId: domProductId,
        quantity: 1,
        unitAmount: 2200,
        settlement: "CASH",
        notes: "House 12, Beach Road",
        ...overrides,
      },
      userId,
    );
  const domHeld = () => SecurityDepositService.getHeldDeposits({ source: "DOMESTIC" });

  it("collects the gas and the deposit at the door, and owes nothing", async () => {
    const sale = await DomSaleService.createDomSale(
      round([{ quantity: 2, securityDeposit: 2200 }, { saleType: REFILL }], 50),
      office(),
    );

    expect(Number(sale.totalAmount)).toBe(2650);
    expect(Number(sale.depositAmount)).toBe(4400);
    expect(Number(sale.paidAmount)).toBe(7050);
    expect(await prisma.customerPaymentLedger.count()).toBe(0);
    expect(await domHeld()).toMatchObject([
      { productName: "14.2 kg", quantity: 2, amount: 4400, suggestedUnit: 2200 },
    ]);
    // Kept apart from the commercial ones
    expect(await heldBy()).toEqual([]);
  });

  it("refuses a deposit on a refill", async () => {
    await expect(
      DomSaleService.createDomSale(
        round([{ saleType: REFILL, securityDeposit: 2200 }]),
        office(),
      ),
    ).rejects.toThrow(/only taken on a Full line/i);
  });

  it("follows an edit, both ways", async () => {
    const sale = await DomSaleService.createDomSale(
      round([{ quantity: 1, securityDeposit: 2200 }]),
      office(),
    );
    const updated = await DomSaleService.updateDomSale(
      sale.id,
      round([{ quantity: 2, securityDeposit: 2000 }]),
      office(),
    );
    expect(Number(updated.depositAmount)).toBe(4000);
    expect(Number(updated.paidAmount)).toBe(5800);

    const cleared = await DomSaleService.updateDomSale(
      sale.id,
      round([{ saleType: REFILL, quantity: 2 }]),
      office(),
    );
    expect(Number(cleared.depositAmount)).toBe(0);
    expect(Number(cleared.paidAmount)).toBe(1800);
    expect(await domHeld()).toEqual([]);
  });

  it("refunds one through a field staff member, with no customer account", async () => {
    await DomSaleService.createDomSale(
      round([{ quantity: 2, securityDeposit: 2200 }]),
      office(),
    );
    const made = await domRefund();

    expect(made.fieldStaff?.id).toBe(staffId);
    expect(made.customerId).toBeNull();
    expect(made.notes).toBe("House 12, Beach Road");
    expect(await domHeld()).toMatchObject([{ quantity: 1, amount: 2200 }]);
    expect((await godownOf(domProductId)).emptyQty).toBe(1);
    expect(await prisma.customerPaymentLedger.count()).toBe(0);
    const godown = await assertGodownMatchesLedger(domProductId);
    expect(godown.empty[0]).toBe(godown.empty[1]);

    await expect(domRefund({ quantity: 2 })).rejects.toThrow(/a deposit is held for 1/i);

    await SecurityDepositService.reverseRefund(made.id, userId);
    expect(await domHeld()).toMatchObject([{ quantity: 2, amount: 4400 }]);
    expect((await godownOf(domProductId)).emptyQty).toBe(0);
  });

  it("refuses a refund in the name of someone who makes no domestic sales", async () => {
    await DomSaleService.createDomSale(round([{ securityDeposit: 2200 }]), office());
    await expect(
      SecurityDepositService.createRefund(
        {
          source: "DOMESTIC",
          fieldStaffId: userId,
          productId: domProductId,
          quantity: 1,
          unitAmount: 2200,
          settlement: "CASH",
          notes: undefined,
        },
        userId,
      ),
    ).rejects.toThrow(/cannot make domestic sales/i);
  });

  it("lets only one of two refunds at once have the last deposit", async () => {
    await DomSaleService.createDomSale(round([{ securityDeposit: 2200 }]), office());
    const results = await Promise.allSettled([domRefund(), domRefund()]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  it("keeps a sale whose deposit was refunded from being deleted or cut down", async () => {
    const sale = await DomSaleService.createDomSale(
      round([{ quantity: 1, securityDeposit: 2200 }]),
      office(),
    );
    await domRefund();

    await expect(DomSaleService.deleteDomSale(sale.id, office())).rejects.toThrow(
      /already been refunded/i,
    );
    await expect(
      DomSaleService.updateDomSale(
        sale.id,
        round([{ quantity: 1, securityDeposit: 100 }]),
        office(),
      ),
    ).rejects.toThrow(/already been refunded/i);
  });
});

// =============================================================================
// LIST AND DATABASE RULES
// =============================================================================

describe("getRefunds", () => {
  it("lists newest first, reversed ones included, per customer and source", async () => {
    const other = (await makeCustomer()).id;
    await sell([{ quantity: 2, securityDeposit: 2000 }]);
    await sell([{ quantity: 1, securityDeposit: 1000 }], 0, other);
    const first = await refund();
    await SecurityDepositService.reverseRefund(first.id, userId);
    const second = await refund();
    await refund({ customerId: other, unitAmount: 1000 });

    const page = { page: 1, limit: 20 };
    const mine = await SecurityDepositService.getRefunds({ ...page, customerId });
    expect(mine.data.map((r) => [r.id, r.reversedAt !== null])).toEqual([
      [second.id, false],
      [first.id, true],
    ]);
    const domestic = await SecurityDepositService.getRefunds({ ...page, source: "DOMESTIC" });
    expect(domestic.meta.total).toBe(0);
    const old = await SecurityDepositService.getRefunds({ ...page, to: new Date("2020-01-01") });
    expect(old.meta.total).toBe(0);
  });
});

describe("the refund table's own check", () => {
  const row = {
    quantity: 1,
    unitAmount: 1,
    amount: 1,
    settlement: "CASH" as const,
  };

  it("refuses a refund with the wrong party, or dues on a domestic one", async () => {
    const make = (data: object) =>
      prisma.securityDepositRefund.create({ data: { ...row, productId, ...data } as never });

    await expect(make({ source: "COMMERCIAL" })).rejects.toThrow();
    await expect(make({ source: "COMMERCIAL", customerId, fieldStaffId: userId })).rejects.toThrow();
    await expect(make({ source: "DOMESTIC", customerId })).rejects.toThrow();
    await expect(
      make({ source: "DOMESTIC", fieldStaffId: userId, settlement: "DUES" }),
    ).rejects.toThrow();
    await make({ source: "DOMESTIC", fieldStaffId: userId });
  });
});
