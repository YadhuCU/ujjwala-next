import { beforeEach, describe, expect, it } from "vitest";
import {
  CommercialSaleType,
  LedgerEntryType,
  PaymentType,
  ProductType,
  RefType,
} from "@/generated/client";
import { businessDayKey } from "@/lib/business-day";
import { PERMISSIONS } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import {
  assertBalanceMatchesLedger,
  balanceOf,
  makeCustomer,
  makeProduct,
  makeStock,
  makeUser,
  seedGodown,
} from "@/test/factories";
import * as ArbSaleService from "@/module/arb-sale/arb-sale.service";
import * as CommercialSaleService from "@/module/commercial-sale/commercial-sale.service";
import * as DashboardService from "@/module/dashboard/dashboard.service";
import * as DomSaleService from "@/module/dom-sale/dom-sale.service";
import * as ReportService from "@/module/report/report.service";
import * as CustomerTxnService from "./customer-txn.service";

// =============================================================================
// A payment made on an invoice, followed through everything that can happen to
// that invoice. Editing one reverses and reposts it, so its payment is on the
// append-only ledger once per edit — but it was only ever received once.
// =============================================================================

const DAY = 24 * 60 * 60 * 1000;
const now = new Date();
const daysAgo = (n: number) => new Date(now.getTime() - n * DAY);

let ownerId: number;
let customerId: number;
let gasStock: number;
let arbStock: number;

const owner = () => ({ userId: ownerId, permissions: [], isOwner: true });

beforeEach(async () => {
  ownerId = (await makeUser("Owner")).id;
  customerId = (await makeCustomer({ name: "Hotel Aryaas" })).id;
  const kg19 = (await makeProduct(ProductType.COMMERCIAL)).id;
  await seedGodown(kg19, { filledQty: 50 });
  gasStock = (await makeStock(kg19, 50)).id;
  arbStock = (await makeStock((await makeProduct(ProductType.ARB)).id, 50)).id;
});

type Overrides = {
  customerId?: number;
  paidAmount?: number;
  price?: number;
  notes?: string;
  paymentType?: PaymentType;
};

// The two invoices behave alike, so every rule is tested on both
const commercial = {
  input: (o: Overrides = {}) => ({
    customerId: o.customerId ?? customerId,
    invoiceDate: now,
    paymentType: o.paymentType ?? PaymentType.CASH,
    paidAmount: o.paidAmount ?? 1000,
    fieldStaffId: undefined,
    notes: o.notes,
    returns: [],
    items: [
      {
        stockId: gasStock,
        saleType: CommercialSaleType.SALE,
        quantity: 1,
        salePrice: o.price ?? 1500,
        unitDiscount: undefined,
      },
    ],
  }),
  create: (o?: Overrides, by = ownerId) =>
    CommercialSaleService.createCommercialSale(commercial.input(o), by),
  edit: (id: number, o?: Overrides, by = ownerId) =>
    CommercialSaleService.updateCommercialSale(id, commercial.input(o), by),
  remove: (id: number) => CommercialSaleService.deleteCommercialSale(id, ownerId),
  paid: async (id: number) =>
    Number((await prisma.commercialSale.findUniqueOrThrow({ where: { id } })).paidAmount),
  backdate: (id: number, createdAt: Date) =>
    prisma.commercialSale.update({ where: { id }, data: { createdAt } }),
};
const arb = {
  input: (o: Overrides = {}) => ({
    customerId: o.customerId ?? customerId,
    paymentType: o.paymentType ?? PaymentType.CASH,
    paidAmount: o.paidAmount ?? 1000,
    discount: undefined,
    notes: o.notes,
    items: [{ stockId: arbStock, quantity: 1, salePrice: o.price ?? 1500 }],
  }),
  create: (o?: Overrides, by = ownerId) => ArbSaleService.createArbSale(arb.input(o), by),
  edit: (id: number, o?: Overrides, by = ownerId) =>
    ArbSaleService.updateArbSale(id, arb.input(o), by),
  remove: (id: number) => ArbSaleService.deleteArbSale(id, ownerId),
  paid: async (id: number) =>
    Number((await prisma.arbSale.findUniqueOrThrow({ where: { id } })).paidAmount),
  backdate: (id: number, createdAt: Date) =>
    prisma.arbSale.update({ where: { id }, data: { createdAt } }),
};
const kinds = [
  ["commercial", commercial],
  ["ARB", arb],
] as const;

const collections = async (actor: Parameters<typeof DashboardService.getDashboard>[1] = owner()) => {
  const { kpis, trend } = await DashboardService.getDashboard(
    { view: "day", from: businessDayKey(daysAgo(40)), to: businessDayKey(now) },
    actor,
  );
  const byDay = Object.fromEntries(
    trend.filter((b) => b.collections !== 0).map((b) => [b.date, b.collections]),
  );
  return { total: kpis.totalCollections, byDay };
};

/** The customer wise row, checked against its own rule and the ledger. */
const customerRow = async (from = daysAgo(40)) => {
  const { data } = await ReportService.getCustomerWiseReport({ from, to: now, page: 1, limit: 10 });
  const row = data.find((r) => r.customerId === customerId);
  expect(row?.outstanding ?? 0).toBe(await balanceOf(customerId));
  if (row)
    expect(row.openingBalance + row.salesAmount + row.deposits - row.receipts).toBe(row.outstanding);
  const [balance, ledger] = await assertBalanceMatchesLedger(customerId);
  expect(balance).toBe(ledger);
  return {
    sales: row?.salesAmount ?? 0,
    receipts: row?.receipts ?? 0,
    types: row?.receiptTypes ?? [],
  };
};

const paymentRows = () =>
  prisma.customerPaymentLedger.findMany({
    where: { entryType: LedgerEntryType.PAYMENT },
    orderBy: { id: "asc" },
  });
const reverse = async (id?: number) =>
  CustomerTxnService.reversePayment(
    customerId,
    id ?? (await paymentRows()).at(-1)!.id,
    ownerId,
  );

/** Moves an invoice and its rows into the past, as if it had been made then. */
async function madeOn(kind: typeof commercial | typeof arb, id: number, at: Date) {
  await kind.backdate(id, at);
  await prisma.customerPaymentLedger.updateMany({ data: { createdAt: at } });
}

// =============================================================================
// EDITED AND DELETED INVOICES
// =============================================================================

describe.each(kinds)("a payment on %s invoice", (_name, kind) => {
  it("is counted once, however often the invoice is edited", async () => {
    const sale = await kind.create();
    await kind.edit(sale.id, { notes: "typo" });
    await kind.edit(sale.id, { notes: "another" });

    expect((await collections()).total).toBe(1000);
    expect(await customerRow()).toEqual({ sales: 1500, receipts: 1000, types: ["CASH"] });
  });

  it("follows a corrected amount", async () => {
    const sale = await kind.create();
    await kind.edit(sale.id, { paidAmount: 400, price: 1600 });

    expect((await collections()).total).toBe(400);
    expect(await customerRow()).toEqual({ sales: 1600, receipts: 400, types: ["CASH"] });
  });

  it("is right when the invoice was paid in full, where the reversal nets to zero", async () => {
    const sale = await kind.create({ paidAmount: 1500 });
    await kind.edit(sale.id, { paidAmount: 1500, notes: "typo" });

    expect((await collections()).total).toBe(1500);
    expect(await customerRow()).toEqual({ sales: 1500, receipts: 1500, types: ["CASH"] });
  });

  it("shows only the way it was corrected to", async () => {
    const sale = await kind.create();
    await kind.edit(sale.id, { paymentType: PaymentType.CHEQUE });
    expect(await customerRow()).toMatchObject({ receipts: 1000, types: ["CHEQUE"] });
  });

  it("goes with a deleted invoice", async () => {
    const sale = await kind.create();
    await kind.edit(sale.id, { notes: "typo" });
    await kind.remove(sale.id);

    expect((await collections()).total).toBe(0);
    expect(await customerRow()).toEqual({ sales: 0, receipts: 0, types: [] });
  });

  it("stays on the invoice's own day when it is edited later", async () => {
    const sale = await kind.create();
    await madeOn(kind, sale.id, daysAgo(20));
    await kind.edit(sale.id, { paidAmount: 700 });

    expect(await collections()).toEqual({
      total: 700,
      byDay: { [businessDayKey(daysAgo(20))]: 700 },
    });
  });

  it("stays with whoever collected it when somebody else edits the invoice", async () => {
    const staffId = (await makeUser("Ravi")).id;
    const sale = await kind.create({}, staffId);
    await kind.edit(sale.id, { notes: "typo" }, ownerId);

    const own = (userId: number) => ({
      userId,
      permissions: [PERMISSIONS.DASHBOARD_READ_OWN, PERMISSIONS.DASHBOARD_KPIS],
    });
    expect((await collections(own(staffId))).total).toBe(1000);
    expect((await collections(own(ownerId))).total).toBe(0);
  });

  it("does not make an old debt look recently paid when the invoice is edited", async () => {
    const sale = await kind.create();
    await madeOn(kind, sale.id, daysAgo(35));
    await kind.edit(sale.id, { notes: "typo" });

    const { pendingPaymentLong } = await DashboardService.getCommercialAlerts({ paymentDays: 30 });
    expect(pendingPaymentLong).toMatchObject([
      { id: customerId, pendingAmount: 500, neverPaid: false, daysSinceLastPayment: 35 },
    ]);
  });

  // ─── Reversed ──────────────────────────────────────────────────────────────

  it("comes off the invoice when it is reversed", async () => {
    const sale = await kind.create({ paymentType: PaymentType.CHEQUE });
    await reverse();

    expect(await balanceOf(customerId)).toBe(1500);
    expect(await kind.paid(sale.id)).toBe(0);
    expect((await collections()).total).toBe(0);
    expect(await customerRow()).toEqual({ sales: 1500, receipts: 0, types: [] });
  });

  it("leaves a right balance when the invoice is then deleted or edited", async () => {
    const deleted = await kind.create();
    await reverse();
    await kind.remove(deleted.id);
    expect(await balanceOf(customerId)).toBe(0);
    expect(await customerRow()).toEqual({ sales: 0, receipts: 0, types: [] });

    const edited = await kind.create();
    await reverse();
    await kind.edit(edited.id, { paidAmount: 0 });
    expect(await balanceOf(customerId)).toBe(1500);
    // The bounced cheque made good on the invoice itself
    await kind.edit(edited.id, { paidAmount: 1000 });
    expect(await balanceOf(customerId)).toBe(500);
    expect((await collections()).total).toBe(1000);
    expect(await customerRow()).toEqual({ sales: 1500, receipts: 1000, types: ["CASH"] });
  });

  // An edit already took the first row back; doing it again would charge them
  it("cannot be reversed from the row an edit replaced, only from the new one", async () => {
    const sale = await kind.create();
    const [first] = await paymentRows();
    await kind.edit(sale.id, { notes: "typo" });

    await expect(reverse(first.id)).rejects.toThrow(/already taken back when its invoice was edited or deleted/i);
    expect(await balanceOf(customerId)).toBe(500);
    await reverse();
    expect(await balanceOf(customerId)).toBe(1500);
  });

  it("cannot be reversed once its invoice is deleted", async () => {
    const sale = await kind.create();
    await kind.remove(sale.id);
    await expect(reverse()).rejects.toThrow(/already taken back/i);
    expect(await balanceOf(customerId)).toBe(0);
  });
});

// =============================================================================
// TWO INVOICES WITH THE SAME NUMBER
// Commercial and ARB invoices are numbered separately, and the money ledger
// calls both "INVOICE #1".
// =============================================================================

describe("a commercial and an ARB invoice with the same number", () => {
  // Both leave 500 owing, so the amounts alone would not tell them apart
  it("keep their payments apart", async () => {
    const com = await commercial.create({ price: 1500, paidAmount: 1000 });
    const other = await arb.create({ price: 800, paidAmount: 300, paymentType: PaymentType.CHEQUE });
    expect(other.id).toBe(com.id);

    await commercial.edit(com.id, { price: 1500, paidAmount: 1000, notes: "typo" });
    expect((await collections()).total).toBe(1300);
    expect(await customerRow()).toEqual({ sales: 2300, receipts: 1300, types: ["CASH", "CHEQUE"] });

    // The cheque was on the ARB one
    const cheque = (await paymentRows()).find((p) => p.paymentMethod === "CHEQUE")!;
    await reverse(cheque.id);
    expect(await arb.paid(other.id)).toBe(0);
    expect(await commercial.paid(com.id)).toBe(1000);
  });

  it("are not guessed between when nothing tells them apart", async () => {
    const com = await commercial.create();
    const other = await arb.create();
    // A charge from before they said which kind of invoice they were for
    await prisma.customerPaymentLedger.updateMany({ data: { notes: null } });
    await expect(reverse()).rejects.toThrow(/change the paid amount on the invoice/i);
    expect([await commercial.paid(com.id), await arb.paid(other.id)]).toEqual([1000, 1000]);
    expect(await balanceOf(customerId)).toBe(1000);
  });
});

// =============================================================================
// PAYMENTS ON THE ACCOUNT, AND OLD DOMESTIC SALES
// =============================================================================

describe("a payment on the customer's account", () => {
  it("leaves collections when it is reversed, and touches no invoice", async () => {
    const sale = await commercial.create();
    await CustomerTxnService.recordPayment(
      customerId,
      { amount: 500, paymentMethod: PaymentType.CHEQUE, notes: undefined },
      ownerId,
    );
    expect((await collections()).total).toBe(1500);
    expect(await customerRow()).toMatchObject({ receipts: 1500, types: ["CASH", "CHEQUE"] });

    await reverse();
    expect((await collections()).total).toBe(1000);
    expect(await customerRow()).toEqual({ sales: 1500, receipts: 1000, types: ["CASH"] });
    expect(await commercial.paid(sale.id)).toBe(1000);
  });
});

describe("a domestic sale from when they had a customer", () => {
  it("still counts once, and its payment can be reversed", async () => {
    const product = await makeProduct(ProductType.DOMESTIC);
    const stock = await makeStock(product.id, 10);
    const sale = await prisma.domSale.create({
      data: {
        customerId,
        fieldStaffId: ownerId,
        createdById: ownerId,
        totalAmount: 900,
        paidAmount: 600,
        items: {
          create: { productId: product.id, stockId: stock.id, quantity: 1, salePrice: 900, netTotal: 900 },
        },
      },
    });
    const row = { customerId, refType: RefType.INVOICE, refId: sale.id, createdById: ownerId };
    await prisma.customerPaymentLedger.create({
      data: { ...row, entryType: LedgerEntryType.SALE_CHARGE, amount: 900 },
    });
    await prisma.customerPaymentLedger.create({
      data: { ...row, entryType: LedgerEntryType.PAYMENT, amount: -600, paymentMethod: PaymentType.CASH },
    });
    await prisma.customerBalance.update({ where: { customerId }, data: { pendingAmount: 300 } });

    expect((await collections()).total).toBe(600);
    await reverse();
    expect((await collections()).total).toBe(0);
    await DomSaleService.deleteDomSale(sale.id, owner());
    expect(await balanceOf(customerId)).toBe(0);
    expect(await customerRow()).toEqual({ sales: 0, receipts: 0, types: [] });
  });
});
